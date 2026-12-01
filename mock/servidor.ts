/**
 * Defontana SIMULADO para tests y para el modo demo. Imita la FORMA del portal
 * (no sus datos): todo lo que sirve sale de `mock/fixtures/`, escrito a mano.
 *
 * Contrato (ver `src/sesion/navegador.ts`), relativo a la URL base:
 * - `GET /login`: correo (placeholder "Correo"), contraseña y botón "Confirmar",
 *   que se habilita al llenar ambos (como el portal real desde 2026-11). `POST /login` con las credenciales del mock deja la
 *   cookie `sesion_mock` y redirige a `/dashboard`.
 * - `GET /dashboard`: sin sesión redirige a `/login`. Tarjeta "ERP Digital"
 *   que abre `/erp#/inicio` en una pestaña nueva.
 * - `GET /erp`: SPA con menú `a[href="#/..."]` (Ventas › Documentos,
 *   Compras › Documentos, Inventario › Artículos, Contabilidad › Balance y
 *   Libros de compra y venta). Al abrir una pantalla Angular, la
 *   SPA hace `POST /graphql/<modulo>` con el header `authorization`.
 * - `POST /graphql/<modulo>`: 401 sin token válido; responde por
 *   `operationName` (ver `mock/graphql.ts`); rechaza cualquier `mutation`.
 * - `GET|POST /sistema/<informe>.asp`: pantallas ASP en iframe (formulario que
 *   recuerda la última selección, vista previa y export .xls-HTML). Ver `mock/asp.ts`.
 * - Fallos para probar reintentos: `?falla=429|500|lento` en la URL GraphQL,
 *   o `mock.fallar("429", veces)` desde un test.
 *
 * Escucha solo en 127.0.0.1, en un puerto libre (puerto 0) salvo que se pida otro.
 */
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { pathToFileURL } from "node:url";
import { atenderAsp, MemoriaAsp } from "./asp.js";
import { CREDENCIALES_MOCK } from "./credenciales.js";
import { resolvers } from "./graphql.js";
import { ErrorConsultaMock, resolverInventario, resolversPorCampo } from "./inventario.js";
import { crearApiInformes, tokenInformesMock } from "./informes.js";
import { paginaDashboard, paginaErp, paginaErpShell, paginaLogin } from "./paginas.js";

/** Credenciales fijas del mock (ver `mock/credenciales.ts`). */
export const USUARIO_MOCK = CREDENCIALES_MOCK;

export type Falla = "429" | "500" | "lento";

export interface OpcionesMock {
  /** 0 (por defecto) = puerto libre. */
  puerto?: number;
  /** Demora de `?falla=lento`, en ms. */
  demoraLentoMs?: number;
  /**
   * Nombre de operación (y ruta) que usa la pantalla Ventas › Documentos al
   * abrirse; ver `paginaErp` en `mock/paginas.ts`. Solo para el e2e del ciclo
   * 6 que prueba el ensanche de `esApiDocumentos` con los nombres reales
   * hipotéticos (`listSaleDocuments`, `getSalesByCompany`).
   */
  operacionVentas?: string;
  /**
   * Dónde "ERP Digital" lleva a la app real (ciclo 7, P3): `"pestana"` (por
   * defecto, pestaña nueva, el caso de siempre), `"iframe"` (la misma
   * pestaña navega a una página envoltorio sin menú, con el ERP real dentro
   * de un iframe), `"colapsado"` (ciclo 8, P3: pestaña nueva como
   * `"pestana"`, pero el menú real queda escondido tras un botón
   * "hamburguesa" hasta que se hace clic) o `"angular"` (ciclo 9, P4:
   * pestaña nueva como `"pestana"`, pero el menú imita la estructura
   * Angular real, con etiquetas distintas de `PANTALLAS_CONOCIDAS`). Solo la
   * usan los e2e de la búsqueda genérica del objetivo y del buscador
   * tolerante.
   */
  modoApertura?: "pestana" | "iframe" | "colapsado" | "angular";
  /** Ciclo 10, P1: ver `OpcionesErp.aspRutaOpaca` en `mock/paginas.ts`. */
  aspRutaOpaca?: boolean;
  aspPantallaPrevia?: boolean;
  /** Ciclo 10, P1: ver `atenderAsp`/`OpcionesAsp.sinFormulario` en `mock/asp.ts`. */
  aspSinFormulario?: boolean;
  /** Ciclo 11, P1: quita del formulario ASP de Balance estos campos (para probar `asp_campo_faltante`). */
  aspSinCampos?: string[];
  /** Ciclo 11, P4: añade tablas FICTICIAS al formulario ASP (ver `OpcionesInforme.conTabla` en `mock/asp.ts`). */
  aspConTabla?: boolean;
  /** Ciclo 10, P2: ver `OpcionesErp.menuAngularAmbiguo` en `mock/paginas.ts` (solo con `modoApertura: "angular"`). */
  menuAngularAmbiguo?: boolean;
  /** Ciclo 10, P3: ver `OpcionesErp.menuAngularEmpate` en `mock/paginas.ts` (solo con `modoApertura: "angular"`). */
  menuAngularEmpate?: boolean;
  /** C13: menú ficticio de 325 enlaces sin href. */
  menuDuro?: boolean;
}

export interface EstadoMock {
  logins: number;
  /** Cada llamada GraphQL recibida (módulo y operación; nunca el token). */
  consultas: Array<{ modulo: string; operacion: string | null; estado: number }>;
  /** Cada request a una pantalla ASP (ruta y `accion` enviada: vista/exportar; null en GET). */
  /** `wce`: solo "V" o "C" (parámetro del link del menú para Libros), o null. Nunca valores de datos. */
  asp: Array<{ ruta: string; accion: string | null; estado: number; wce: string | null }>;
}

export interface MockEnEjecucion {
  url: string;
  estado: EstadoMock;
  /** Las próximas `veces` llamadas GraphQL fallan con `tipo`. */
  fallar(tipo: Falla, veces?: number): void;
  cerrar(): Promise<void>;
}

const MAX_CUERPO = 1_000_000;

function leerCuerpo(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let cuerpo = "";
    req.setEncoding("utf8");
    req.on("data", (d: string) => {
      cuerpo += d;
      if (cuerpo.length > MAX_CUERPO) {
        reject(new Error("cuerpo demasiado grande"));
        req.destroy();
      }
    });
    req.on("end", () => resolve(cuerpo));
    req.on("error", reject);
  });
}

function leerCookie(req: http.IncomingMessage, nombre: string): string | null {
  for (const parte of (req.headers.cookie ?? "").split(";")) {
    const [k, ...v] = parte.trim().split("=");
    if (k === nombre) return v.join("=");
  }
  return null;
}

const esMutacion = (q: string) => /(^|[\s{}])mutation\b/.test(q.replace(/#[^\n]*/g, " "));

export async function iniciarMock(opciones: OpcionesMock = {}): Promise<MockEnEjecucion> {
  const estado: EstadoMock = { logins: 0, consultas: [], asp: [] };
  /** id de sesión (cookie) → token del módulo. */
  const sesiones = new Map<string, string>();
  /** id de sesión → token de Mis Informes (JWT ficticio con `company`, como el real). */
  const sesionesInformes = new Map<string, string>();
  const tokens = new Set<string>();
  const informes = crearApiInformes();
  const fallas: Falla[] = [];
  const demoraLento = opciones.demoraLentoMs ?? 3000;
  const memoriaAsp = new MemoriaAsp();

  const enviar = (res: http.ServerResponse, codigo: number, tipo: string, cuerpo: string | Buffer, extra: http.OutgoingHttpHeaders = {}) => {
    res.writeHead(codigo, { "content-type": tipo, "cache-control": "no-store", ...extra });
    res.end(cuerpo);
  };
  const html = (res: http.ServerResponse, cuerpo: string) => enviar(res, 200, "text/html; charset=utf-8", cuerpo);
  const redirigir = (res: http.ServerResponse, a: string, extra: http.OutgoingHttpHeaders = {}) => {
    res.writeHead(302, { location: a, ...extra });
    res.end();
  };
  const json = (res: http.ServerResponse, codigo: number, v: unknown) =>
    enviar(res, codigo, "application/json; charset=utf-8", JSON.stringify(v));

  async function manejar(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const idSesion = leerCookie(req, "sesion_mock");
    const token = idSesion ? sesiones.get(idSesion) : undefined;

    if (url.pathname === "/" && req.method === "GET") return redirigir(res, "/login");

    // Archivo firmado de Mis Informes (simula S3): sin sesión, solo la firma de la URL.
    if (url.pathname.startsWith("/s3/") && req.method === "GET") {
      const r = informes.archivo(url.pathname, url.searchParams.get("firma"));
      if (r.estado !== 200) return enviar(res, r.estado, "text/plain", String(r.estado));
      return enviar(res, 200, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", r.cuerpo!);
    }

    if (url.pathname === "/login" && req.method === "GET") return html(res, paginaLogin(url.searchParams.has("error")));

    if (url.pathname === "/login" && req.method === "POST") {
      const p = new URLSearchParams(await leerCuerpo(req));
      if (p.get("correo") !== USUARIO_MOCK.correo || p.get("clave") !== USUARIO_MOCK.contrasena) {
        return redirigir(res, "/login?error=1");
      }
      const id = crypto.randomBytes(16).toString("hex");
      const tk = "mock-" + crypto.randomBytes(16).toString("hex");
      sesiones.set(id, tk);
      tokens.add(tk);
      const tkInf = tokenInformesMock();
      sesionesInformes.set(id, tkInf);
      tokens.add(tkInf);
      estado.logins++;
      return redirigir(res, "/dashboard", { "set-cookie": `sesion_mock=${id}; Path=/; HttpOnly; SameSite=Lax` });
    }

    if (url.pathname === "/logout") {
      if (idSesion) {
        const tk = sesiones.get(idSesion);
        if (tk) tokens.delete(tk);
        sesiones.delete(idSesion);
      }
      return redirigir(res, "/login", { "set-cookie": "sesion_mock=; Path=/; Max-Age=0" });
    }

    if (url.pathname === "/dashboard" && req.method === "GET") {
      if (!token) return redirigir(res, "/login");
      return html(res, paginaDashboard({ modoApertura: opciones.modoApertura }));
    }

    if (url.pathname === "/erp" && req.method === "GET") {
      if (!token) return redirigir(res, "/login");
      return html(
        res,
        paginaErp(token, {
          tokenInformes: idSesion ? sesionesInformes.get(idSesion) : undefined,
          operacionVentas: opciones.operacionVentas,
          menuColapsado: opciones.modoApertura === "colapsado",
          menuAngular: opciones.modoApertura === "angular",
          menuDuro: opciones.modoApertura === "angular" && opciones.menuDuro,
          aspRutaOpaca: opciones.aspRutaOpaca,
          aspPantallaPrevia: opciones.aspPantallaPrevia,
          menuAngularAmbiguo: opciones.modoApertura === "angular" && opciones.menuAngularAmbiguo,
          menuAngularEmpate: opciones.modoApertura === "angular" && opciones.menuAngularEmpate,
        }),
      );
    }

    // Variante (b) del ciclo 7, P3: página envoltorio sin menú, con el ERP real en un iframe.
    if (url.pathname === "/erp-shell" && req.method === "GET") {
      if (!token) return redirigir(res, "/login");
      return html(res, paginaErpShell());
    }

    // `/appsync/<modulo>` simula el estilo de URL del real (ver coordinacion/ciclo6-navegacion.md
    // §3): el mismo manejador que `/graphql/<modulo>`, solo para el e2e de `operacionVentas`.
    const gql = /^\/(?:graphql|appsync)\/([a-z]+(?:-[a-z]+)*)$/.exec(url.pathname);
    if (gql && req.method === "POST") {
      const modulo = gql[1]!;
      const cuerpoCrudo = await leerCuerpo(req);
      let cuerpo: { query?: unknown; operationName?: unknown; variables?: unknown };
      try {
        cuerpo = JSON.parse(cuerpoCrudo) as typeof cuerpo;
      } catch {
        return json(res, 400, { errors: [{ message: "JSON inválido" }] });
      }
      const operacion = typeof cuerpo.operationName === "string" ? cuerpo.operationName : null;
      const registrar = (codigo: number) => estado.consultas.push({ modulo, operacion, estado: codigo });

      const falla = fallas.shift() ?? (url.searchParams.get("falla") as Falla | null);
      if (falla === "429" || falla === "500") {
        registrar(Number(falla));
        return json(res, Number(falla), { errors: [{ message: `falla simulada ${falla}` }] });
      }
      if (falla === "lento") await new Promise((r) => setTimeout(r, demoraLento));

      const auth = req.headers.authorization;
      if (!auth || !tokens.has(auth)) {
        registrar(401);
        return json(res, 401, { errors: [{ message: "Unauthorized" }] });
      }
      const query = typeof cuerpo.query === "string" ? cuerpo.query : "";
      if (modulo === "inventario-informes") {
        // Mis Informes: la única API con mutations (generar informe y archivo), como el real.
        registrar(200);
        try {
          const variablesInf = cuerpo.variables && typeof cuerpo.variables === "object" ? (cuerpo.variables as Record<string, unknown>) : {};
          return json(res, 200, { data: informes.resolver(query, variablesInf, auth, `http://127.0.0.1:${req.socket.localPort}`) });
        } catch (e) {
          if (e instanceof ErrorConsultaMock) return json(res, 200, { errors: [{ message: e.message }] });
          throw e;
        }
      }
      if (esMutacion(query)) {
        registrar(200);
        return json(res, 200, { errors: [{ message: "El mock no acepta mutations" }] });
      }
      const variablesInv = cuerpo.variables && typeof cuerpo.variables === "object" ? (cuerpo.variables as Record<string, unknown>) : {};
      if (resolversPorCampo[modulo]) {
        // Etapa 1: APIs de inventario con la forma real; responden por campo raíz y validan la firma.
        registrar(200);
        try {
          return json(res, 200, { data: resolverInventario(modulo, query, variablesInv) });
        } catch (e) {
          if (e instanceof ErrorConsultaMock) return json(res, 200, { errors: [{ message: e.message }] });
          throw e;
        }
      }
      const resolver = operacion ? resolvers[modulo]?.[operacion] : undefined;
      if (!resolver) {
        registrar(200);
        return json(res, 200, { errors: [{ message: `Operación desconocida en ${modulo}: ${operacion ?? "(sin operationName)"}` }] });
      }
      const variables = cuerpo.variables && typeof cuerpo.variables === "object" ? (cuerpo.variables as Record<string, unknown>) : {};
      registrar(200);
      return json(res, 200, { data: resolver(variables) });
    }

    // --- Pantallas ASP antiguas (iframe): formulario, vista previa y export .xls-HTML.
    if (url.pathname.startsWith("/sistema/")) {
      if (!token || !idSesion) return enviar(res, 401, "text/html; charset=utf-8", "Sesión expirada");
      const campos = req.method === "POST" ? Object.fromEntries(new URLSearchParams(await leerCuerpo(req))) : {};
      // `WCE` (ciclo 12, P3): lo pone el link del menú en la URL del iframe de Libros (solo "V" o "C").
      const wce = url.searchParams.get("WCE");
      const r = atenderAsp(url.pathname, req.method ?? "GET", idSesion, campos, memoriaAsp, {
        sinFormulario: opciones.aspSinFormulario,
        sinCampos: opciones.aspSinCampos,
        conTabla: opciones.aspConTabla,
        wce: wce ?? undefined,
      });
      if (r) {
        estado.asp.push({
          ruta: url.pathname,
          accion: req.method === "POST" ? (campos.accion ?? null) : null,
          estado: r.codigo,
          wce: wce === "V" || wce === "C" ? wce : null,
        });
        return enviar(res, r.codigo, r.tipo, r.cuerpo, r.extra);
      }
    }

    enviar(res, 404, "text/plain; charset=utf-8", "no encontrado (mock)");
  }

  const servidor = http.createServer((req, res) => {
    manejar(req, res).catch(() => {
      if (!res.headersSent) enviar(res, 500, "text/plain; charset=utf-8", "error interno del mock");
      else res.end();
    });
  });
  await new Promise<void>((resolve, reject) => {
    servidor.once("error", reject);
    servidor.listen(opciones.puerto ?? 0, "127.0.0.1", () => resolve());
  });
  const { port } = servidor.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    estado,
    fallar(tipo, veces = 1) {
      for (let i = 0; i < veces; i++) fallas.push(tipo);
    },
    cerrar: () =>
      new Promise<void>((resolve) => {
        servidor.close(() => resolve());
        servidor.closeAllConnections();
      }),
  };
}

// `node dist/mock/servidor.js` levanta el mock solo (útil con --url-base).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const puerto = Number(process.env.PUERTO ?? 0);
  iniciarMock({ puerto }).then((m) => {
    process.stderr.write(`Mock (datos ficticios) en ${m.url} · Ctrl+C para salir\n`);
    const salir = () => void m.cerrar().then(() => process.exit(0));
    process.on("SIGINT", salir);
    process.on("SIGTERM", salir);
  });
}
