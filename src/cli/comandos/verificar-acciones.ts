/**
 * `doctor --verificar-acciones`: corre cada acción de LECTURA que declara
 * `entradaVerificacion` (rango corto, límite bajo) e informa SOLO, por acción:
 * nombre, si la salida validó contra su esquema, número de filas, segundos y,
 * si falló, un código de error genérico.
 *
 * Nunca imprime valores de la respuesta ni mensajes de error crudos (pueden
 * traer nombres, RUT, montos o URLs). Los logs se descartan salvo `--debug`.
 *
 * Con `--debug` (herramienta para el humano cuando algo falla):
 * - stderr muestra solo eventos (mensaje fijo + acción, código, conteos), sin
 *   los mensajes de error ni URLs (`loggerSinValores`);
 * - se guarda la FORMA de las respuestas (nombres de campo, tipos, largos; ver
 *   `forma-respuestas.ts`) en `<dir de config>/verificacion/<fecha>.json`
 *   (0700/0600, respeta DEFONTANA_MCP_DIR, nunca dentro de un repo git sin
 *   ignorar). Nunca valores.
 *
 * En `--entorno real` no hay ningún camino al mock ni a datos de ejemplo: si el
 * ERP real falla, la fila dice el código de error y nada más.
 *
 * Las acciones que exportan archivos (en la v1.0 no hay ninguna registrada)
 * escriben en un directorio temporal privado que se borra al terminar: la
 * verificación nunca deja datos del ERP en la carpeta de descargas del usuario.
 * Ese temporal se crea, por defecto, dentro de `os.tmpdir()`; `DEFONTANA_MCP_VERIFICACION_TMP_DIR`
 * (si está definida) reemplaza esa carpeta base — la usan los tests para no
 * depender del `os.tmpdir()` global del sistema (ver `deps.tmpDir` más abajo).
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import type { AccionCualquiera } from "../../nucleo/accion.js";
import type { Configuracion, Entorno } from "../../nucleo/config.js";
import { ErrorConCodigo, type Resultado, type SubcodigoError } from "../../nucleo/ejecutor.js";
import { crearLogger, redactarTexto, type Logger } from "../../nucleo/redaccion.js";
import { escribirSinSobrescribir, fueraDeRepoOIgnorado } from "../../sesion/archivos.js";
import type { AlmacenSecretos } from "../../sesion/credenciales.js";
import { tabla } from "../formato.js";
import { accionesSegunConfig, montar, type ArrancadorMock, type CargadorCredencialesMock } from "../montaje.js";
import { RegistroFormas, type FormaAccion } from "./forma-respuestas.js";
import { ENTRADA_TRAZA_VACIA, RecolectorTraza, TOPE_ESPERA_PASO_VERIFICACION_MS } from "./traza.js";

/** Las únicas claves que puede tener cada fila (JSON y texto). */
export const CLAVES_VERIFICACION = ["accion", "esquema", "filas", "segundos", "error"] as const;

export interface FilaVerificacion {
  accion: string;
  /** true si la salida validó contra `salida`; false si no; null si falló antes. */
  esquema: boolean | null;
  /** Elementos del primer arreglo de la salida; null si no hay. */
  filas: number | null;
  segundos: number;
  /** Código genérico, nunca el mensaje. */
  error: string | null;
}

export interface DepsVerificar {
  entorno: Entorno;
  acciones: readonly AccionCualquiera[];
  ejecutar: (nombre: string, entrada: unknown) => Promise<Resultado>;
  salida: Writable;
  json?: boolean;
  ahora?: () => number;
  /** Recibe las filas al terminar (lo usa `--debug` para anotar esquema/error en el archivo de forma). */
  alTerminar?: (filas: readonly FilaVerificacion[]) => void;
}

/** Acciones que entran en la verificación: lectura y con `entradaVerificacion`. */
export function accionesVerificables(acciones: readonly AccionCualquiera[]): AccionCualquiera[] {
  return acciones.filter((a) => a.modo === "lectura" && a.entradaVerificacion !== undefined);
}

/** Subcódigos que la verificación muestra tal cual (son identificadores fijos, sin datos). */
const SUBCODIGOS_VERIFICACION: ReadonlySet<SubcodigoError> = new Set<SubcodigoError>([
  "asp_sin_marco",
  "asp_marco_ambiguo",
  "asp_sin_formulario",
  "asp_campo_faltante",
  "asp_filtro_no_fijado",
  "asp_alerta",
  "asp_sin_descarga",
  "informe_no_cuadra",
  "informe_formato_inesperado",
  "respuesta_api_inesperada",
  "mutation_bloqueada",
  "menu_no_encontrado",
  "menu_ambiguo",
]);

/**
 * Todos los códigos que puede mostrar la columna `error` (además de
 * `http_<estado>`, p. ej. `http_503`). Documentación viva: lo revisa un test.
 */
export const CODIGOS_VERIFICACION = [
  "login_fallido",
  "sin_credenciales",
  "salida_invalida",
  "timeout",
  "cancelada",
  "entrada_invalida",
  "no_existe",
  "requiere_confirmacion",
  "no_se_capturo_api",
  "error_graphql",
  ...SUBCODIGOS_VERIFICACION,
  "fallo",
] as const;

/** Código genérico de un resultado con error. El mensaje se mira, nunca se devuelve. */
export function codigoGenerico(r: Extract<Resultado, { estado: "error" }>): string {
  switch (r.codigo) {
    case "no_se_pudo_entrar":
      return "login_fallido";
    case "sin_credenciales":
    case "salida_invalida":
    case "timeout":
    case "cancelada":
    case "entrada_invalida":
    case "no_existe":
      return r.codigo;
    default: {
      // Subcódigo explícito (ErrorConCodigo): tiene prioridad sobre mirar el mensaje.
      if (r.subcodigo && SUBCODIGOS_VERIFICACION.has(r.subcodigo)) return r.subcodigo;
      const m = r.mensaje;
      if (/no se capturó la API/i.test(m)) return "no_se_capturo_api";
      if (/cambió de forma/i.test(m)) return "respuesta_api_inesperada";
      if (/error\(es\) GraphQL/i.test(m)) return "error_graphql";
      const http = /respondió (\d{3})\b/.exec(m);
      if (http) return `http_${http[1]}`;
      return "fallo";
    }
  }
}

function contarFilas(datos: unknown): number | null {
  if (!datos || typeof datos !== "object") return null;
  for (const v of Object.values(datos)) if (Array.isArray(v)) return v.length;
  // Acciones que no devuelven filas sino su conteo (exportes): `filas` es un número.
  const n = (datos as { filas?: unknown }).filas;
  return typeof n === "number" && Number.isInteger(n) && n >= 0 ? n : null;
}

export async function verificarAcciones(deps: DepsVerificar): Promise<FilaVerificacion[]> {
  const ahora = deps.ahora ?? Date.now;
  const filas: FilaVerificacion[] = [];
  for (const a of accionesVerificables(deps.acciones)) {
    const inicio = ahora();
    let r: Resultado;
    try {
      r = await deps.ejecutar(a.nombre, a.entradaVerificacion);
    } catch {
      r = { estado: "error", accion: a.nombre, codigo: "fallo", mensaje: "" };
    }
    const segundos = Math.round((ahora() - inicio) / 100) / 10;
    if (r.estado === "ok") {
      filas.push({ accion: a.nombre, esquema: true, filas: contarFilas(r.datos), segundos, error: null });
    } else if (r.estado === "error") {
      const error = codigoGenerico(r);
      filas.push({ accion: a.nombre, esquema: error === "salida_invalida" ? false : null, filas: null, segundos, error });
      // Sin entrar al ERP, las demás acciones fallarían igual, y cada login fallido acerca el bloqueo
      // de la cuenta: se corta aquí (primera corrida real: 5 logins fallidos en una sola verificación).
      if (error === "login_fallido" || error === "sin_credenciales") break;
    } else {
      // Una acción de lectura nunca pide confirmación: se informa sin detalles.
      filas.push({ accion: a.nombre, esquema: null, filas: null, segundos, error: "requiere_confirmacion" });
    }
  }
  return filas;
}

const SIN_VALOR = "—";

export function formatearTexto(entorno: Entorno, filas: readonly FilaVerificacion[], omitidas: readonly string[]): string {
  const lineas = [
    `Verificación de acciones · entorno: ${entorno} · solo lectura · no se imprime ningún valor`,
    "",
    filas.length
      ? tabla(
          filas.map((f) => ({
            accion: f.accion,
            esquema: f.esquema === null ? SIN_VALOR : f.esquema ? "sí" : "no",
            filas: f.filas === null ? SIN_VALOR : String(f.filas),
            segundos: f.segundos.toFixed(1),
            error: f.error ?? "",
          })),
          [...CLAVES_VERIFICACION],
        )
      : "(ninguna acción declara entradaVerificacion)",
  ];
  if (omitidas.length) lineas.push("", `Sin entrada de verificación (no se corrieron): ${omitidas.join(", ")}`);
  if (filas.some((f) => f.error === "login_fallido" || f.error === "sin_credenciales")) {
    lineas.push("", "Se detuvo en el primer login fallido, para no bloquear la cuenta. Revisa la clave con `defontana-mcp login`.");
  }
  const ok = filas.filter((f) => f.error === null).length;
  lineas.push("", `${ok}/${filas.length} acciones respondieron con la forma esperada.`);
  return lineas.join("\n") + "\n";
}

/** Devuelve 0 si todas pasaron, 2 si no se pudo entrar al ERP, 1 en otro caso. */
export async function comandoVerificarAcciones(deps: DepsVerificar): Promise<number> {
  const filas = await verificarAcciones(deps);
  deps.alTerminar?.(filas);
  if (deps.json) {
    // Solo las claves permitidas, en orden fijo.
    const limpias = filas.map((f) => Object.fromEntries(CLAVES_VERIFICACION.map((k) => [k, f[k]])));
    deps.salida.write(JSON.stringify(limpias, null, 2) + "\n");
  } else {
    const omitidas = deps.acciones
      .filter((a) => a.modo === "lectura" && a.entradaVerificacion === undefined)
      .map((a) => a.nombre);
    deps.salida.write(formatearTexto(deps.entorno, filas, omitidas));
  }
  if (filas.some((f) => f.error === "login_fallido" || f.error === "sin_credenciales")) return 2;
  return filas.every((f) => f.error === null) ? 0 : 1;
}

export interface DepsCorrerVerificacion {
  salida: Writable;
  json?: boolean;
  /** Solo se usa con `--entorno mock`. */
  arrancadorMock?: ArrancadorMock;
  /** Solo se usa con `--entorno mock`. */
  credencialesMock?: CargadorCredencialesMock;
  keychain?: () => Promise<AlmacenSecretos>;
  /** Reemplaza la lista de acciones (tests). */
  acciones?: readonly AccionCualquiera[];
  /** Con `--debug`: adónde van los logs y el aviso de dónde quedó el archivo de forma. Por defecto stderr. */
  stderr?: Writable;
  /** Fecha del nombre del archivo de forma (tests). */
  ahora?: () => Date;
  /**
   * Carpeta base donde crear el temporal de descargas (prefijo
   * `defontana-mcp-verificacion-`). Por defecto `os.tmpdir()` (producción/CLI
   * real). Los tests la fijan a un directorio privado por test para no
   * depender del `os.tmpdir()` global, que puede tener otros procesos
   * creando y borrando carpetas con el mismo prefijo al mismo tiempo.
   */
  tmpDir?: string;
  /** Con `--accion <nombre>`: corre solo esa acción. Debe ser una acción verificable (ver `accionesVerificables`). */
  accion?: string;
}

/** Error de `--accion` con un nombre que no es verificable: ningún nombre del usuario se devuelve, solo la lista fija. */
function escribirAccionNoVerificable(deps: DepsCorrerVerificacion, verificables: readonly string[]): void {
  if (deps.json) {
    deps.salida.write(JSON.stringify({ error: "accion_no_verificable", acciones: verificables }, null, 2) + "\n");
  } else {
    deps.salida.write(
      `La acción indicada con --accion no existe o no es verificable (solo lectura con entrada de verificación). ` +
        `Acciones verificables: ${verificables.join(", ")}.\n`,
    );
  }
}

/** Claves de log que se muestran en verificación con `--debug`: identificadores y conteos chicos, nunca valores. */
const CLAVES_LOG_PERMITIDAS = new Set(["accion", "codigo", "subcodigo", "generacion", "informe", "estado", "intento", "problemas", "filas"]);

/**
 * Logger de la verificación con `--debug`: escribe el mensaje (textos fijos del
 * código) y solo las claves permitidas con valores simples. Se descartan
 * `error` (mensaje crudo de la excepción), `url`, duraciones y bytes.
 */
export function loggerSinValores(destino: Writable, base: Record<string, unknown> = {}): Logger {
  const escribir = (nivel: string, mensaje: string, campos?: Record<string, unknown>) => {
    const limpios: Record<string, unknown> = {};
    for (const [k, v] of Object.entries({ ...base, ...(campos ?? {}) })) {
      if (!CLAVES_LOG_PERMITIDAS.has(k)) continue;
      if (typeof v === "string" && /^[a-z0-9_]{1,64}$/.test(v)) limpios[k] = v;
      else if (typeof v === "number" && Number.isInteger(v) && v >= 0 && v < 1000) limpios[k] = v;
    }
    const extra = Object.keys(limpios).length ? " " + JSON.stringify(limpios) : "";
    destino.write(`[defontana-mcp] ${nivel} ${redactarTexto(mensaje)}${extra}\n`);
  };
  return {
    debug: (m, c) => escribir("debug", m, c),
    info: (m, c) => escribir("info", m, c),
    aviso: (m, c) => escribir("aviso", m, c),
    error: (m, c) => escribir("error", m, c),
    hijo: (campos) => loggerSinValores(destino, { ...base, ...campos }),
  };
}

/** `2026-10-31T16-20-34-123Z`: sirve como nombre de archivo en cualquier sistema. */
function sello(fecha: Date): string {
  return fecha.toISOString().replace(/[:.]/g, "-");
}

/** Monta el núcleo para `config.entorno` y corre la verificación. */
export async function correrVerificacion(config: Configuracion, deps: DepsCorrerVerificacion): Promise<number> {
  const silencioso = new Writable({
    write(_c, _e, cb) {
      cb();
    },
  });
  const stderr = deps.stderr ?? process.stderr;
  // Sin --debug no se escribe ningún log (los mensajes de error podrían traer datos).
  // Con --debug, solo eventos sin valores.
  const log = config.debug ? loggerSinValores(stderr) : crearLogger({ nivel: "error", destino: silencioso });
  const formas = config.debug ? new RegistroFormas() : null;
  // Traza de navegación (pasos, red, iframes, menú): solo con --debug, y con esperaMs acortado
  // para que cada acción falle rápido (ver `traza.ts`). Nunca toca el ritmo del limitador.
  const traza = config.debug ? new RecolectorTraza({ topeEsperaMs: TOPE_ESPERA_PASO_VERIFICACION_MS }) : null;
  const todas = deps.acciones ?? accionesSegunConfig(config);
  // `--accion`: se valida contra las acciones verificables ANTES de montar nada (sin navegador si no existe).
  let base = todas;
  if (deps.accion !== undefined) {
    const verificables = accionesVerificables(todas);
    if (!verificables.some((a) => a.nombre === deps.accion)) {
      escribirAccionNoVerificable(deps, verificables.map((a) => a.nombre));
      return 1;
    }
    base = verificables.filter((a) => a.nombre === deps.accion);
  }
  const acciones = base.map((a) => {
    let r = a;
    if (traza) r = traza.envolver(r);
    if (formas) r = formas.envolver(r);
    return r;
  });
  const arrancadorMock: ArrancadorMock | undefined =
    config.entorno === "real"
      ? // Defensa: en entorno real jamás se levanta el mock ni se usan datos de ejemplo.
        async () => {
          throw new ErrorConCodigo("no_se_pudo_entrar", "el mock no existe en entorno real");
        }
      : deps.arrancadorMock;
  // Los exportes de la verificación van a un directorio temporal (0700) que se borra al final,
  // nunca a la carpeta de descargas configurada.
  const temporal = await fs.mkdtemp(path.join(deps.tmpDir ?? os.tmpdir(), "defontana-mcp-verificacion-"));
  try {
    const configVerificacion: Configuracion = {
      ...config,
      rutas: { ...config.rutas, descargas: path.join(temporal, "descargas") },
    };
    const m = montar(configVerificacion, {
      log,
      arrancadorMock,
      credencialesMock: deps.credencialesMock,
      keychain: deps.keychain,
      acciones,
      anotador: traza ?? undefined,
    });
    let codigo: number;
    try {
      codigo = await comandoVerificarAcciones({
        entorno: config.entorno,
        acciones: m.registro.visibles(),
        ejecutar: (nombre, entrada) => m.ejecutor.ejecutar(nombre, sinDestino(entrada)),
        salida: deps.salida,
        json: deps.json,
        alTerminar: (filas) => {
          for (const f of filas) {
            formas?.resultado(f.accion, f.esquema, f.error);
            traza?.etapasAsp(f.accion, f.error);
          }
        },
      });
    } finally {
      await m.cerrar();
    }
    if (formas) await guardarFormas(config, formas, traza, stderr, (deps.ahora ?? (() => new Date()))());
    return codigo;
  } finally {
    await fs.rm(temporal, { recursive: true, force: true });
  }
}

/**
 * Documento combinado: la forma de las respuestas (`formas`) y, por acción,
 * la traza de navegación (`traza`: pasos, red, iframes, menú). Mismo esquema
 * de siempre (`FormaAccion`) con esos cuatro campos agregados.
 */
function documentoCombinado(
  entorno: string,
  formas: RegistroFormas,
  traza: RecolectorTraza | null,
): { herramienta: string; formato: number; entorno: string; nota: string; acciones: unknown[] } {
  const vacia: FormaAccion = { accion: "", esquema: null, error: null, salida: null, apis: [], asp: [], archivos: [] };
  const acciones = [...formas.porAccion.values()].map((f) => ({
    ...f,
    ...(traza?.porAccion.get(f.accion) ?? ENTRADA_TRAZA_VACIA),
  }));
  // Acciones que solo aparecen en la traza (no debería pasar: formas.envolver siempre crea
  // la entrada primero), por si algún día se usa `traza` sin `formas`.
  for (const [nombre, t] of traza?.porAccion.entries() ?? []) {
    if (!formas.porAccion.has(nombre)) acciones.push({ ...vacia, accion: nombre, ...t });
  }
  return {
    herramienta: "defontana-mcp doctor --verificar-acciones --debug",
    formato: 1,
    entorno,
    nota: "Solo la forma de las respuestas y la traza de navegación: nombres de campo, tipos, largos y pasos. Ningún valor.",
    acciones,
  };
}

/**
 * Guarda el archivo de forma en `<config>/verificacion/` (0700/0600). Si esa
 * carpeta cae dentro de un repo git sin ignorar (DEFONTANA_MCP_DIR mal puesto),
 * no guarda nada y lo avisa. Nunca sobrescribe otro archivo.
 */
async function guardarFormas(
  config: Configuracion,
  formas: RegistroFormas,
  traza: RecolectorTraza | null,
  stderr: Writable,
  fecha: Date,
): Promise<void> {
  const destino = path.join(config.rutas.verificacion, `${sello(fecha)}.json`);
  if (!(await fueraDeRepoOIgnorado(destino))) {
    stderr.write(
      "[defontana-mcp] aviso: no guardé la forma de las respuestas porque la carpeta de configuración está dentro de un repositorio git sin ignorar.\n",
    );
    return;
  }
  const contenido = Buffer.from(JSON.stringify(documentoCombinado(config.entorno, formas, traza), null, 2) + "\n", "utf8");
  const ruta = await escribirSinSobrescribir(destino, contenido, { dirPrivado: true });
  stderr.write(`[defontana-mcp] forma de las respuestas (sin valores) guardada en ${ruta}\n`);
  stderr.write(`revisa el archivo antes de pegarlo en cualquier lado — nunca debería traer valores, pero una revisión de más no está de más: ${ruta}\n`);
}

/** Defensa: si una entrada de verificación trae `destino`, se quita para que caiga en el temporal. */
function sinDestino(entrada: unknown): unknown {
  if (!entrada || typeof entrada !== "object" || !("destino" in entrada)) return entrada;
  const { destino: _destino, ...resto } = entrada as Record<string, unknown>;
  return resto;
}
