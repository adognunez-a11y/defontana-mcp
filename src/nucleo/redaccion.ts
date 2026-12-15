/**
 * Logger con redacción (§5.3). Escribe SIEMPRE a stderr: en modo MCP, stdout
 * queda reservado al protocolo JSON-RPC.
 */
import type { Writable } from "node:stream";

export type Nivel = "debug" | "info" | "aviso" | "error";
const ORDEN: Record<Nivel, number> = { debug: 10, info: 20, aviso: 30, error: 40 };

export const REDACTADO = "[REDACTADO]";

/** Claves que nunca se registran, ni su valor. */
const CLAVES_SECRETAS =
  /^(pass(word)?|contrase(n|ñ)a|clave|secret(o)?|defontana_pass|authorization|cookie|set-cookie|x-api-key|api[-_]?key|token|access[-_]?token|refresh[-_]?token|id[-_]?token|storage[-_]?state|confirmacion)$/i;

const PATRONES: Array<[RegExp, string | ((m: string, ...g: string[]) => string)]> = [
  // JWT en cualquier texto
  [/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, "[JWT]"],
  // Authorization: Bearer xxx / Basic xxx
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, (_m, tipo: string) => `${tipo} ${REDACTADO}`],
  // Headers en texto: "authorization: ...", "cookie=...", "set-cookie: ..."
  [
    /\b(authorization|cookie|set-cookie|x-api-key)\b(\s*[:=]\s*)("[^"]*"|[^\n,;}]+(?:;[^\n,}]*)*)/gi,
    (_m, h: string, sep: string) => `${h}${sep}${REDACTADO}`,
  ],
  // pares clave=valor sensibles en texto: password=..., pass: ..., token=...
  [
    /\b(password|pass|contrase(?:n|ñ)a|clave|token|secret|api[_-]?key)\b(\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;&}]+)/gi,
    (_m, k: string, sep: string) => `${k}${sep}${REDACTADO}`,
  ],
  // Valores escritos por Playwright en sus mensajes de error: fill("…"), type("…")… (hallazgo H1:
  // ahí viaja la contraseña). Antes que el patrón de correo, con comillas y escapes.
  [
    /\b(fill|type|pressSequentially|press|insertText|selectOption|setInputFiles)\(\s*("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)/g,
    (_m, f: string) => `${f}(${REDACTADO}`,
  ],
  // Token de confirmación propio
  [/\bcf_[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "cf_[REDACTADO]"],
  // RUT chileno, con o sin puntos, con o sin guion (7-8 dígitos + DV)
  [/\b\d{1,2}\.\d{3}\.\d{3}-?[\dkK]\b/g, "**.***.***-*"],
  [/\b\d{7,8}-[\dkK]\b/g, "**.***.***-*"],
  // Correo: j***@dominio
  [
    /\b([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g,
    (_m, p: string, d: string) => `${p}***@${d}`,
  ],
];

/** Deja solo origen + ruta, con segmentos numéricos largos como `:id`, sin query ni hash. */
export function redactarUrl(url: string): string {
  try {
    const u = new URL(url);
    const ruta = u.pathname
      .split("/")
      .map((s) => (/^\d{5,}$/.test(s) || /^[0-9a-f-]{20,}$/i.test(s) ? ":id" : s))
      .join("/");
    return `${u.origin}${ruta}`;
  } catch {
    return url;
  }
}

/** Segmento de ruta que se conserva en `redactarUrlEstricta`: minúsculas, sin dígitos, corto. */
const SEGMENTO_SEGURO = /^[a-z_][a-z0-9_.-]{0,40}$/;
export const URL_OMITIDA = "<url>";

/**
 * Únicos segmentos de ruta (en minúsculas) que `redactarUrlEstricta` deja
 * pasar: los que de verdad usan el mock y el ERP, según el código (ver
 * `mock/servidor.ts`, `mock/graphql.ts`, `mock/asp.ts` y `mock/paginas.ts`).
 * Cualquier otro segmento en minúsculas (nombre de cliente, de informe nuevo,
 * subcarpeta desconocida…) se reemplaza por `:id`, igual que uno con dígitos
 * o mayúsculas.
 */
const SEGMENTOS_CONOCIDOS = new Set([
  "inventario-informes",
  "login",
  "logout",
  "dashboard",
  "erp",
  "erp-shell",
  "graphql",
  "sistema",
  "ventas",
  "compras",
  "inventario",
  "contabilidad",
  "balance.asp",
  "libros.asp",
  // Etapa 1: módulos del mock con la forma real de inventario y OC (`mock/inventario.ts`).
  "inventario-cl",
  "inventario-bodegas",
  "oc",
  "appsync",
  // Etapa 2A: módulos del mock de Ventas (`mock/ventas.ts`).
  "ov",
  "cotizaciones",
]);

/** Dominio registrable del portal real: una subida como `cliente-x.portal.defontana.com` se reduce a `*.defontana.com`. */
const DOMINIOS_REGISTRABLES_CONOCIDOS = ["defontana.com"];

/** Hosts exactos que `redactarUrlEstricta` deja intactos: el portal real y el mock (siempre en loopback). */
const HOSTS_PERMITIDOS = new Set(["portal.defontana.com", "127.0.0.1", "localhost"]);

/**
 * Host para el archivo de forma: intacto si es exactamente uno de los
 * esperados; si es un subdominio de un dominio registrable conocido (p. ej.
 * un portal por cliente), se reduce a `*.<dominio>`; cualquier otro host se
 * reemplaza por el literal `<host>` (nunca se imprime un host desconocido).
 */
export function redactarHost(host: string): string {
  if (HOSTS_PERMITIDOS.has(host)) return host;
  for (const dominio of DOMINIOS_REGISTRABLES_CONOCIDOS) {
    if (host === dominio || host.endsWith(`.${dominio}`)) return `*.${dominio}`;
  }
  return "<host>";
}

/**
 * Versión estricta para archivos que el humano va a compartir (forma de
 * `--debug`): origen + ruta, y cada segmento que no calce `SEGMENTO_SEGURO`,
 * que contenga algún dígito o que no esté en `SEGMENTOS_CONOCIDOS` se
 * reemplaza por `:id` (RUT, folios, correos, nombres con mayúsculas, rutas
 * desconocidas…). El host se pasa por `redactarHost`. Sin query, hash ni
 * usuario/clave. Si no es una URL absoluta http(s), devuelve `"<url>"`.
 */
export function redactarUrlEstricta(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return URL_OMITIDA;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return URL_OMITIDA;
  const ruta = u.pathname
    .split("/")
    .map((s) => (s === "" || (SEGMENTO_SEGURO.test(s) && !/\d/.test(s) && SEGMENTOS_CONOCIDOS.has(s)) ? s : ":id"))
    .join("/");
  const host = redactarHost(u.hostname);
  const puerto = u.port ? `:${u.port}` : "";
  return `${u.protocol}//${host}${puerto}${ruta}`;
}

/**
 * Segmento sin dato para `redactarRuta`: minúsculas, sin dígitos; puede tener
 * `.`, `_` o `-`. A diferencia de `redactarUrlEstricta`, no exige una lista
 * blanca de segmentos conocidos: la usa la traza de `--debug` (ciclo 6, P1)
 * para mostrar la forma de CUALQUIER request vista mientras se esperaba
 * (incluida una ruta nueva, no solo las que ya usa el mock o el ERP de hoy).
 */
const SEGMENTO_SIN_DATO = /^[a-z][a-z._-]*$/;

/**
 * Reemplaza por `:id` cualquier segmento de ruta con dígitos, mayúsculas, `@`
 * u otro carácter raro (RUT, folios, tokens, correos, IDs largos de AppSync…).
 * Sin query ni hash (se espera que ya vengan recortados, como en
 * `Request.url()` sin `search`, o se ignoran si están presentes).
 */
export function redactarRuta(pathname: string): string {
  return pathname
    .split("/")
    .map((s) => (s === "" || SEGMENTO_SIN_DATO.test(s) ? s : ":id"))
    .join("/");
}

const PATRON_URL = /\bhttps?:\/\/[^\s"'<>]+/g;

export function redactarTexto(texto: string): string {
  let t = texto.replace(PATRON_URL, (u) => redactarUrl(u));
  for (const [re, reemplazo] of PATRONES) {
    t = t.replace(re, reemplazo as never);
  }
  return t;
}

/** Redacta en profundidad cualquier valor (objetos, arreglos, errores, texto). */
export function redactar(valor: unknown, profundidad = 0): unknown {
  if (profundidad > 8) return "[...]";
  if (valor == null) return valor;
  if (typeof valor === "string") return redactarTexto(valor);
  if (typeof valor === "number" || typeof valor === "boolean") return valor;
  if (valor instanceof Error) {
    return { nombre: valor.name, mensaje: redactarTexto(valor.message) };
  }
  if (Array.isArray(valor)) return valor.map((v) => redactar(v, profundidad + 1));
  if (typeof valor === "object") {
    const salida: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(valor as Record<string, unknown>)) {
      salida[k] = CLAVES_SECRETAS.test(k) ? REDACTADO : redactar(v, profundidad + 1);
    }
    return salida;
  }
  return String(valor);
}

export interface Logger {
  debug(mensaje: string, campos?: Record<string, unknown>): void;
  info(mensaje: string, campos?: Record<string, unknown>): void;
  aviso(mensaje: string, campos?: Record<string, unknown>): void;
  error(mensaje: string, campos?: Record<string, unknown>): void;
  hijo(campos: Record<string, unknown>): Logger;
}

export interface OpcionesLogger {
  nivel?: Nivel;
  /** Por defecto process.stderr. Nunca stdout. */
  destino?: Writable;
  campos?: Record<string, unknown>;
}

export function crearLogger(opciones: OpcionesLogger = {}): Logger {
  const nivel = opciones.nivel ?? "info";
  const destino = opciones.destino ?? process.stderr;
  const base = opciones.campos ?? {};

  const escribir = (n: Nivel, mensaje: string, campos?: Record<string, unknown>) => {
    if (ORDEN[n] < ORDEN[nivel]) return;
    const todos = { ...base, ...(campos ?? {}) };
    const extra = Object.keys(todos).length ? " " + JSON.stringify(redactar(todos)) : "";
    destino.write(`[defontana-mcp] ${n} ${redactarTexto(mensaje)}${extra}\n`);
  };

  return {
    debug: (m, c) => escribir("debug", m, c),
    info: (m, c) => escribir("info", m, c),
    aviso: (m, c) => escribir("aviso", m, c),
    error: (m, c) => escribir("error", m, c),
    hijo: (campos) => crearLogger({ nivel, destino, campos: { ...base, ...campos } }),
  };
}
