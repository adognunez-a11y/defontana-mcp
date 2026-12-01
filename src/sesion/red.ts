/**
 * Técnica red (criterio 4, fila 2): abrir la pantalla, interceptar la request
 * que trae el token del módulo y llamar la API directo desde Node.
 *
 * - El token vive solo en memoria y nunca pasa por el logger.
 * - En modo lectura se rechaza cualquier GraphQL con `mutation` (§5.4), salvo
 *   las de una lista blanca revisada (vacía en este ciclo).
 * - Llamadas a APIs: 2/s con ráfaga de 4 (limitador) y reintentos con backoff
 *   ante 429/5xx (1, 2, 4 s + jitter, 3 reintentos).
 */
import type { Request } from "playwright";
import type { ApiCapturada, HelpersRed, RequestCapturada } from "../nucleo/accion.js";
import { ErrorConCodigo } from "../nucleo/ejecutor.js";
import type { Limitador } from "../nucleo/limitador.js";
import type { Logger } from "../nucleo/redaccion.js";
import { redactarUrl } from "../nucleo/redaccion.js";
import { camposRaizMutation, sinStringsNiComentarios } from "../nucleo/parseo.js";
import { MUTACIONES_DE_INFORME, esUrlApiInformes, esUrlArchivoInforme } from "../nucleo/informes.js";
import { MAX_BYTES_ARCHIVO } from "../nucleo/accion.js";
import type { Sesion } from "./navegador.js";

/** Mutation GraphQL en modo lectura: `fallo` con subcódigo explícito `mutation_bloqueada`. */
export class ErrorMutacionBloqueada extends ErrorConCodigo {
  constructor(mensaje: string) {
    super("fallo", mensaje, "mutation_bloqueada");
    this.name = "ErrorMutacionBloqueada";
  }
}

/**
 * Mutation de Mis Informes permitida (`src/nucleo/informes.ts`): una sola operación cuyos campos raíz
 * están TODOS en la lista cerrada, y solo hacia la API de informes.
 */
export function esMutacionDeInforme(consulta: string, url: string, loopback = false): boolean {
  const campos = camposRaizMutation(consulta);
  return !!campos && esUrlApiInformes(url, loopback) && campos.every((c) => MUTACIONES_DE_INFORME.includes(c));
}

/** Si la consulta tiene una mutation en cualquier parte (también tras una coma, que GraphQL ignora). */
export function esMutacion(consulta: string): boolean {
  return /\bmutation\b/.test(sinStringsNiComentarios(consulta));
}

function aCapturada(r: Request): RequestCapturada {
  const headers = { ...r.headers() };
  delete headers["content-length"];
  return { url: r.url(), headers, post: r.postData() };
}

export interface OpcionesRed {
  sesion: Sesion;
  limitador: Limitador;
  log: Logger;
  senal: AbortSignal;
  /** Solo en `--entorno mock`: acepta la API de informes y su archivo en loopback (H5). */
  loopbackPermitido?: boolean;
  /**
   * La acción que usa estos helpers puede generar informes en el ERP (`generaEnErp`). Sin esto, toda
   * mutation se bloquea, aunque sea de la lista de informes: la anotación MCP y la guarda no pueden
   * divergir. Por defecto, no.
   */
  permitirMutacionesDeInforme?: boolean;
  fetch?: typeof fetch;
}

/** No llegó la request de la API en el tiempo de espera (la pantalla cargó lenta o no la pidió). */
class ErrorSinCaptura extends Error {}

/**
 * Intentos de abrir la pantalla y esperar su API. En la cuenta real (batería 2026-11-30) una pantalla
 * lenta dejó sin capturar la API una vez y funcionó al reintentar: el segundo intento vuelve a abrirla
 * pasando por el inicio, así que la pantalla pide su API de nuevo.
 */
const INTENTOS_CAPTURA = 2;

export function crearHelpersRed(o: OpcionesRed): HelpersRed {
  const f = o.fetch ?? fetch;

  async function esperarConReintento(
    hash: string,
    filtro: (r: RequestCapturada) => boolean,
    esperaMs: number,
    tipo: "request" | "response",
  ): Promise<Request> {
    for (let intento = 1; ; intento++) {
      try {
        return await esperarRequest(hash, filtro, esperaMs, tipo);
      } catch (e) {
        if (!(e instanceof ErrorSinCaptura) || intento >= INTENTOS_CAPTURA || o.senal.aborted) throw e;
        o.log.aviso("no llegó la API de la pantalla; se abre de nuevo", { intento });
      }
    }
  }

  async function esperarRequest(
    hash: string,
    filtro: (r: RequestCapturada) => boolean,
    esperaMs: number,
    tipo: "request" | "response",
  ): Promise<Request> {
    const ctx = await o.sesion.navegador();
    const erp = await o.sesion.pagina();
    let hallada: Request | null = null;
    const oir = (r: Request) => {
      if (!hallada && filtro(aCapturada(r))) hallada = r;
    };
    const oirRespuesta = (resp: { request(): Request }) => oir(resp.request());
    if (tipo === "request") ctx.on("request", oir);
    else ctx.on("response", oirRespuesta);
    try {
      // Ciclo 10, P3: si `ir()` no encontró el link del menú, se falla de inmediato (nunca se llega
      // a esperar una API que ya se sabe que no puede llegar).
      const resultadoIr = await o.sesion.ir(hash);
      if (!resultadoIr.encontrado) {
        throw new ErrorConCodigo(
          "fallo",
          `no se encontró el link del menú para abrir la pantalla ${hash}`,
          resultadoIr.motivo === "menu_ambiguo" ? "menu_ambiguo" : "menu_no_encontrado",
        );
      }
      for (let t = 0; t < esperaMs && !hallada && !o.senal.aborted; t += 250) await erp.waitForTimeout(250);
    } finally {
      if (tipo === "request") ctx.off("request", oir);
      else ctx.off("response", oirRespuesta);
    }
    if (!hallada) throw new ErrorSinCaptura(`no se capturó la API de la pantalla ${hash}`);
    return hallada;
  }

  function api(request: RequestCapturada): ApiCapturada {
    return {
      request,
      async graphql<T>(consulta: string, variables: Record<string, unknown> = {}): Promise<T> {
        // Nombre de la operación leído sin strings ni comentarios (N7 de la revisión de ca1c367).
        const op = /\b(?:query|mutation)\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(sinStringsNiComentarios(consulta))?.[1];
        const mutacion = esMutacion(consulta);
        // La ÚNICA excepción es generar informes (por campo raíz, nunca por nombre de operación: H7).
        if (mutacion && !(o.permitirMutacionesDeInforme === true && esMutacionDeInforme(consulta, request.url, o.loopbackPermitido))) {
          throw new ErrorMutacionBloqueada("Bloqueado: en modo lectura no se envían mutations GraphQL.");
        }
        const headers: Record<string, string> = { "content-type": "application/json" };
        for (const h of ["authorization", "x-api-key"]) {
          const v = request.headers[h];
          if (v) headers[h] = v;
        }
        const cuerpo = JSON.stringify({ query: consulta, variables, ...(op ? { operationName: op } : {}) });
        const esperas = [1000, 2000, 4000];
        for (let intento = 0; ; intento++) {
          await o.limitador.api();
          const r = await f(request.url, { method: "POST", headers, body: cuerpo, signal: o.senal });
          // Una mutation (generar un informe) no se reintenta: un 5xx podría haberla ejecutado igual.
          if (!mutacion && (r.status === 429 || r.status >= 500) && intento < esperas.length) {
            const ms = esperas[intento]! + Math.floor(Math.random() * 250);
            o.log.aviso("API respondió con error transitorio; reintentando", { estado: r.status, intento: intento + 1 });
            await o.limitador.reloj.dormir(ms);
            continue;
          }
          if (!r.ok) {
            throw new Error(`La API ${redactarUrl(request.url)} respondió ${r.status}`);
          }
          const json = (await r.json()) as { data?: T; errors?: Array<{ message?: string }> };
          if (json.errors?.length) {
            throw new Error(`La API respondió con ${json.errors.length} error(es) GraphQL`);
          }
          return json.data as T;
        }
      },
    };
  }

  return {
    async descargarArchivo(url, opciones = {}) {
      if (!esUrlArchivoInforme(url, o.loopbackPermitido)) {
        throw new ErrorConCodigo("fallo", "La URL del archivo del informe no es de un origen permitido.", "respuesta_api_inesperada");
      }
      const max = opciones.maxBytes ?? MAX_BYTES_ARCHIVO;
      await o.limitador.api();
      // Sin credenciales ni cookies: la URL firmada basta. Sin seguir redirecciones a otro sitio.
      const r = await f(url, { method: "GET", redirect: "error", signal: o.senal });
      const grande = () => new ErrorConCodigo("fallo", "El archivo del informe es demasiado grande.", "respuesta_api_inesperada");
      if (!r.ok) {
        await r.body?.cancel().catch(() => undefined);
        if (r.status === 403 || r.status === 404) return null;
        throw new Error(`El archivo del informe respondió ${r.status}`);
      }
      if (Number(r.headers.get("content-length") ?? "0") > max) {
        await r.body?.cancel().catch(() => undefined);
        throw grande();
      }
      // En partes y con contador: se corta al pasar el tope, sin cargar el resto (H3).
      if (!r.body) return Buffer.alloc(0);
      const partes: Uint8Array[] = [];
      let total = 0;
      const lector = r.body.getReader();
      for (;;) {
        const { done, value } = await lector.read();
        if (done) break;
        total += value.byteLength;
        if (total > max) {
          await lector.cancel().catch(() => undefined);
          throw grande();
        }
        partes.push(value);
      }
      return Buffer.concat(partes);
    },
    async capturar(hash, filtro, opciones = {}) {
      const r = await esperarConReintento(hash, filtro, opciones.esperaMs ?? 30_000, "request");
      return api(aCapturada(r));
    },
    async escucharRespuesta<T>(hash: string, filtro: (r: RequestCapturada) => boolean, opciones: { esperaMs?: number } = {}) {
      const r = await esperarConReintento(hash, filtro, opciones.esperaMs ?? 30_000, "response");
      const resp = await r.response();
      if (!resp) throw new Error(`la pantalla ${hash} no recibió respuesta`);
      return (await resp.json()) as T;
    },
  };
}
