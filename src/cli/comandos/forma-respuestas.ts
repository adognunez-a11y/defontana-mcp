/**
 * `doctor --verificar-acciones --debug`: registra la FORMA de lo que ve cada
 * acción, nunca sus valores, para que el humano pueda diagnosticar un fallo
 * contra el ERP real sin compartir datos.
 *
 * Qué se guarda por acción:
 * - `salida`: forma de lo que devolvió `ejecutar` (también si no validó contra
 *   el esquema: así se ve qué cambió).
 * - `apis`: por cada API capturada (`ctx.red`), la URL reducida a origen + ruta
 *   con `redactarUrlEstricta` (sin query ni hash; todo segmento con dígitos,
 *   mayúsculas o caracteres raros como `:id`; `"<url>"` si no se puede leer) y
 *   la forma del JSON.
 * - `asp`: por cada pantalla ASP, la URL del iframe reducida igual, y si se
 *   exportó, solo cuántas filas y columnas tenía la tabla.
 * - `archivos`: por cada Excel de informe bajado, cuántas filas tiene la hoja,
 *   en qué fila quedó el encabezado y el PATRÓN de las primeras y últimas filas
 *   de datos: una letra por celda (`T` texto, `N` número distinto de 0, `0` cero,
 *   `B` booleano, `-` vacía) y marcas si algún texto parece "total" o "sin datos".
 *
 * Una "forma" es: `"string" | "number" | "boolean" | "null"`, o
 * `{ tipo: "array", longitud, elemento }` (forma del primer elemento), o
 * `{ tipo: "object", campos: { nombre: forma } }`. Los nombres de campo que no
 * parecen identificadores (números, RUT, correos, textos con espacios, claves
 * que mezclan letras y dígitos como `ART001` o `cta1101`, o con guion seguido de
 * dígitos como `rut-76123456`) se reemplazan por `"<clave>"`: en algunos JSON
 * las claves son datos. Un objeto con más de `CLAVES_HOMOGENEAS_MAX` claves
 * cuyos valores tienen todos la misma forma (un diccionario indexado por dato)
 * se colapsa a `{ tipo: "object", claves: N, campos: { "<clave>": forma } }`.
 */
import type { AccionCualquiera, ApiCapturada, Contexto, FormularioAsp, RequestCapturada } from "../../nucleo/accion.js";
import { redactarUrlEstricta } from "../../nucleo/redaccion.js";
import { filasXlsHtml } from "../../nucleo/xls-html.js";
import { ErrorXlsx, indiceEncabezado, leerXlsx, type Celda } from "../../nucleo/xlsx.js";

export type Forma =
  | "string"
  | "number"
  | "boolean"
  | "null"
  | "undefined"
  | "otro"
  | { tipo: "array"; longitud: number; elemento: Forma | null }
  | { tipo: "object"; campos: Record<string, Forma>; claves?: number };

/** Nombre de campo con pinta de identificador de código (no de dato). */
const CLAVE_IDENTIFICADOR = /^[A-Za-z_$][A-Za-z0-9_$-]{0,63}$/;
export const CLAVE_OMITIDA = "<clave>";
const PROFUNDIDAD_MAX = 12;
const CAMPOS_MAX = 200;
/** Sobre este número de claves, un objeto homogéneo se trata como diccionario (claves = datos). */
export const CLAVES_HOMOGENEAS_MAX = 20;

/** ¿El nombre de campo se puede mostrar? (identificador, sin mezclar letras y dígitos ni guion+dígitos) */
export function claveVisible(k: string): boolean {
  if (!CLAVE_IDENTIFICADOR.test(k)) return false;
  if (/\d/.test(k) && /[A-Za-z]/.test(k)) return false;
  return !/-\d/.test(k);
}

export function formaDe(valor: unknown, profundidad = 0): Forma {
  if (valor === null) return "null";
  if (valor === undefined) return "undefined";
  if (typeof valor === "string") return "string";
  if (typeof valor === "number" || typeof valor === "bigint") return "number";
  if (typeof valor === "boolean") return "boolean";
  if (profundidad >= PROFUNDIDAD_MAX) return "otro";
  if (Array.isArray(valor)) {
    return { tipo: "array", longitud: valor.length, elemento: valor.length ? formaDe(valor[0], profundidad + 1) : null };
  }
  if (typeof valor === "object") {
    const entradas = Object.entries(valor as Record<string, unknown>);
    if (entradas.length > CLAVES_HOMOGENEAS_MAX) {
      const formas = entradas.slice(0, CAMPOS_MAX).map(([, v]) => formaDe(v, profundidad + 1));
      const primera = JSON.stringify(formas[0]);
      if (formas.every((f) => JSON.stringify(f) === primera)) {
        return { tipo: "object", claves: entradas.length, campos: { [CLAVE_OMITIDA]: formas[0]! } };
      }
    }
    const campos: Record<string, Forma> = {};
    let n = 0;
    for (const [k, v] of entradas) {
      if (n++ >= CAMPOS_MAX) break;
      const clave = claveVisible(k) ? k : CLAVE_OMITIDA;
      // Varias claves-dato se resumen en una sola entrada (la forma de la primera).
      if (clave === CLAVE_OMITIDA && clave in campos) continue;
      campos[clave] = formaDe(v, profundidad + 1);
    }
    return { tipo: "object", campos };
  }
  return "otro";
}

export interface FormaApi {
  url: string;
  forma: Forma;
}

export interface FormaAsp {
  url: string;
  exportar?: { filas: number; columnasMax: number };
}

export interface PatronFila {
  /** Posición entre las filas de datos (0 = primera tras el encabezado; negativas desde el final). */
  fila: number;
  celdas: string;
  marcas: string[];
}

export interface FormaArchivo {
  filasHoja: number;
  /** Fila de la hoja (0 = primera) donde quedó el encabezado; -1 si no se encontró. */
  filaEncabezado: number;
  patronEncabezado: string;
  filasDatos: number;
  patrones: PatronFila[];
  error?: string;
}

const MARCAS: ReadonlyArray<[string, RegExp]> = [
  ["texto-total", /\btotal(es)?\b/i],
  ["texto-sin-datos", /\b(sin (datos|movimientos|registros|informaci[oó]n|resultados)|no (hay|existen|se encontr))/i],
];

/** Patrón de una fila: una letra por celda, nunca el valor. */
export function patronCeldas(f: readonly Celda[]): string {
  return f
    .map((c) => (c === null || (typeof c === "string" && c.trim() === "") ? "-" : typeof c === "number" ? (c === 0 ? "0" : "N") : typeof c === "boolean" ? "B" : "T"))
    .join("")
    .replace(/-+$/, "");
}

/** Forma de un Excel de informe: tamaños, fila del encabezado y patrones de las filas de datos de los extremos. */
export function formaArchivo(buf: Buffer): FormaArchivo {
  let filas: Celda[][];
  try {
    filas = leerXlsx(buf);
  } catch (e) {
    return { filasHoja: 0, filaEncabezado: -1, patronEncabezado: "", filasDatos: 0, patrones: [], error: e instanceof ErrorXlsx ? "xlsx ilegible" : "error" };
  }
  const iEnc = indiceEncabezado(filas);
  const datos = filas.slice(iEnc + 1).filter((f) => f.some((c) => !(c === null || (typeof c === "string" && c.trim() === ""))));
  const elegidas = datos.length <= 6 ? datos.map((f, i) => [i, f] as const) : [...datos.slice(0, 3).map((f, i) => [i, f] as const), ...datos.slice(-3).map((f, i) => [i - 3, f] as const)];
  return {
    filasHoja: filas.length,
    filaEncabezado: iEnc,
    patronEncabezado: iEnc >= 0 ? patronCeldas(filas[iEnc] ?? []) : "",
    filasDatos: datos.length,
    patrones: elegidas.map(([i, f]) => ({
      fila: i,
      celdas: patronCeldas(f),
      marcas: MARCAS.filter(([, re]) => f.some((c) => typeof c === "string" && re.test(c))).map(([m]) => m),
    })),
  };
}

export interface FormaAccion {
  accion: string;
  /** Igual que en la tabla: true/false/null. */
  esquema: boolean | null;
  error: string | null;
  salida: Forma | null;
  apis: FormaApi[];
  asp: FormaAsp[];
  archivos: FormaArchivo[];
}

/**
 * Envuelve las acciones para registrar formas mientras corre la verificación.
 * Las acciones se ejecutan igual (mismo nombre, esquemas y entrada); solo se
 * observa lo que pasa por `ctx.red` y `ctx.asp`, y lo que devuelve `ejecutar`.
 */
export class RegistroFormas {
  readonly porAccion = new Map<string, FormaAccion>();

  private entrada(nombre: string): FormaAccion {
    let e = this.porAccion.get(nombre);
    if (!e) {
      e = { accion: nombre, esquema: null, error: null, salida: null, apis: [], asp: [], archivos: [] };
      this.porAccion.set(nombre, e);
    }
    return e;
  }

  /** Anota el resultado de la tabla (esquema y código de error). */
  resultado(nombre: string, esquema: boolean | null, error: string | null): void {
    const e = this.entrada(nombre);
    e.esquema = esquema;
    e.error = error;
  }

  envolver(accion: AccionCualquiera): AccionCualquiera {
    return {
      ...accion,
      ejecutar: async (ctx: Contexto, entrada: unknown) => {
        const e = this.entrada(accion.nombre);
        const crudo = await accion.ejecutar(this.contextoObservado(ctx, e), entrada as never);
        e.salida = formaDe(crudo);
        return crudo;
      },
    } as AccionCualquiera;
  }

  private contextoObservado(ctx: Contexto, e: FormaAccion): Contexto {
    const observarApi = (api: ApiCapturada): ApiCapturada => ({
      ...api,
      async graphql<T>(consulta: string, variables?: Record<string, unknown>): Promise<T> {
        const datos = await api.graphql<T>(consulta, variables);
        e.apis.push({ url: redactarUrlEstricta(api.request.url), forma: formaDe(datos) });
        return datos;
      },
    });
    const observarFormulario = (f: FormularioAsp, registroAsp: FormaAsp): FormularioAsp => ({
      ...f,
      fijar: (campos) => f.fijar(campos),
      leer: (nombres) => f.leer(nombres),
      async exportar(opciones) {
        const d = await f.exportar(opciones);
        const filas = filasXlsHtml(d.texto);
        registroAsp.exportar = { filas: filas.length, columnasMax: Math.max(0, ...filas.map((x) => x.length)) };
        return d;
      },
    });
    return {
      ...ctx,
      red: {
        // El archivo del informe es binario: se anota su forma (patrones de celdas), nunca su contenido.
        async descargarArchivo(url, opciones) {
          const buf = await ctx.red.descargarArchivo(url, opciones);
          if (buf) e.archivos.push(formaArchivo(buf));
          return buf;
        },
        async capturar(hash, filtro, opciones) {
          return observarApi(await ctx.red.capturar(hash, filtro, opciones));
        },
        async escucharRespuesta<T>(hash: string, filtro: (r: RequestCapturada) => boolean, opciones?: { esperaMs?: number }) {
          let url = "";
          const datos = await ctx.red.escucharRespuesta<T>(
            hash,
            (r) => {
              const si = filtro(r);
              if (si && !url) url = r.url;
              return si;
            },
            opciones,
          );
          e.apis.push({ url: redactarUrlEstricta(url), forma: formaDe(datos) });
          return datos;
        },
      },
      asp: {
        async abrir(hash, opciones) {
          const f = await ctx.asp.abrir(hash, opciones);
          const registroAsp: FormaAsp = { url: redactarUrlEstricta(f.frame.url()) };
          e.asp.push(registroAsp);
          return observarFormulario(f, registroAsp);
        },
      },
    };
  }

  /** Contenido del archivo: solo formas, nombres de campo, tipos y conteos. */
  documento(entorno: string): Record<string, unknown> {
    return {
      herramienta: "defontana-mcp doctor --verificar-acciones --debug",
      formato: 1,
      entorno,
      nota: "Solo la forma de las respuestas: nombres de campo, tipos y largos de arreglos. Ningún valor.",
      acciones: [...this.porAccion.values()],
    };
  }
}
