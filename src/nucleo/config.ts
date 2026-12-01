/**
 * Configuración: entorno (real o mock), URL base, rutas de usuario y permisos.
 *
 * Variables de entorno reconocidas:
 * - DEFONTANA_MCP_URL_BASE      URL base del mock en ejecución (solo con --entorno mock; en real
 *                               solo se acepta el portal oficial).
 * - DEFONTANA_MCP_DIR           Directorio de configuración (por defecto XDG, ver `rutasUsuario`).
 * - DEFONTANA_PERMITIR_ESCRITURA lista separada por comas de acciones de escritura permitidas.
 * - DEFONTANA_MCP_ACCIONES_PRUEBA=1 registra las acciones de prueba (solo con --entorno mock).
 * - DEFONTANA_USER / DEFONTANA_PASS credenciales por entorno (fallback del keychain).
 */
import os from "node:os";
import path from "node:path";
import type { Ritmo } from "./limitador.js";

export const APP = "defontana-mcp";
export const VERSION = "1.0.0";

export const AVISO_NO_AFILIACION =
  "defontana-mcp no es un producto oficial de Defontana ni está afiliado a ella.";

export type Entorno = "real" | "mock";

export const URL_BASE_REAL = "https://portal.defontana.com";

export interface Configuracion {
  entorno: Entorno;
  /** null en mock sin URL: se resuelve al primer uso arrancando el mock en proceso. */
  urlBase: string | null;
  permitirEscritura: string[];
  accionesDePrueba: boolean;
  ritmo: Ritmo;
  /** Abre el navegador visible (--ver). */
  ver: boolean;
  debug: boolean;
  maxFilas: number;
  rutas: RutasUsuario;
}

export interface OpcionesCrudas {
  entorno?: string;
  urlBase?: string;
  permitirEscritura?: string | boolean;
  ritmo?: string;
  ver?: boolean;
  debug?: boolean;
  maxFilas?: string | number;
}

export class ErrorDeConfiguracion extends Error {}

export function parsearListaEscritura(v: string | boolean | undefined): string[] {
  if (v === undefined || v === false) return [];
  if (v === true) {
    throw new ErrorDeConfiguracion(
      "--permitir-escritura necesita la lista de acciones permitidas, p. ej. --permitir-escritura compras_aprobar_oc",
    );
  }
  return v
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function resolverConfiguracion(
  op: OpcionesCrudas,
  env: NodeJS.ProcessEnv = process.env,
): Configuracion {
  const entorno = (op.entorno ?? "real") as Entorno;
  if (entorno !== "real" && entorno !== "mock") {
    throw new ErrorDeConfiguracion(`--entorno debe ser "real" o "mock" (recibido: ${String(op.entorno)})`);
  }
  const urlCruda = op.urlBase ?? env.DEFONTANA_MCP_URL_BASE ?? (entorno === "real" ? URL_BASE_REAL : null);
  // Una URL vacía no es "sin URL": en real dejaría urlBase en null y se levantaría el mock con las
  // credenciales del keychain. Se rechaza siempre.
  if (urlCruda !== null && urlCruda.trim() === "") {
    throw new ErrorDeConfiguracion("La URL base no puede estar vacía (revisa --url-base o DEFONTANA_MCP_URL_BASE)");
  }
  let urlBase: string | null = null;
  if (urlCruda !== null) {
    let u: URL;
    try {
      u = new URL(urlCruda);
    } catch {
      throw new ErrorDeConfiguracion(`URL base inválida: ${urlCruda}`);
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") {
      throw new ErrorDeConfiguracion("La URL base debe ser http(s)");
    }
    if (entorno === "real" && u.protocol !== "https:") {
      throw new ErrorDeConfiguracion("En --entorno real la URL base debe ser https");
    }
    urlBase = u.origin;
    // En real, el login escribe ahí el correo y la contraseña del keychain: solo el portal oficial.
    // Una URL ajena (por flag o por variable de entorno) se rechaza antes de abrir el navegador.
    if (entorno === "real" && urlBase !== URL_BASE_REAL) {
      throw new ErrorDeConfiguracion(
        `En --entorno real la URL base solo puede ser ${URL_BASE_REAL}. Para un Defontana simulado usa --entorno mock.`,
      );
    }
  }
  const ritmo = (op.ritmo ?? "normal") as Ritmo;
  if (ritmo !== "normal" && ritmo !== "lento") {
    throw new ErrorDeConfiguracion('--ritmo debe ser "normal" o "lento"');
  }
  const permitir = parsearListaEscritura(op.permitirEscritura ?? env.DEFONTANA_PERMITIR_ESCRITURA ?? undefined);
  const prueba = env.DEFONTANA_MCP_ACCIONES_PRUEBA === "1";
  if (prueba && entorno !== "mock") {
    throw new ErrorDeConfiguracion("Las acciones de prueba solo existen con --entorno mock");
  }
  const maxFilas = Number(op.maxFilas ?? 500);
  if (!Number.isInteger(maxFilas) || maxFilas < 1 || maxFilas > 5000) {
    throw new ErrorDeConfiguracion("--max-filas debe ser un entero entre 1 y 5000");
  }
  return {
    entorno,
    urlBase,
    permitirEscritura: permitir,
    accionesDePrueba: prueba,
    ritmo,
    ver: Boolean(op.ver),
    debug: Boolean(op.debug),
    maxFilas,
    rutas: rutasUsuario(env),
  };
}

export interface RutasUsuario {
  /** Directorio de configuración (0700). */
  dir: string;
  /** storageState de Playwright para un entorno (0600). */
  sesion(entorno: Entorno): string;
  /** Fallback de credenciales si el keychain falla (0600). */
  envFallback: string;
  descargas: string;
  trazas: string;
  /** `doctor --verificar-acciones --debug`: forma (sin valores) de las respuestas (0700/0600). */
  verificacion: string;
}

/**
 * - DEFONTANA_MCP_DIR si está definido;
 * - Windows: %APPDATA%\defontana-mcp;
 * - resto (macOS, Linux): $XDG_CONFIG_HOME/defontana-mcp o ~/.config/defontana-mcp.
 * Nunca dentro del repo ni del directorio de trabajo.
 */
export function rutasUsuario(env: NodeJS.ProcessEnv = process.env, plataforma = process.platform): RutasUsuario {
  let dir: string;
  if (env.DEFONTANA_MCP_DIR) dir = path.resolve(env.DEFONTANA_MCP_DIR);
  else if (plataforma === "win32")
    dir = path.join(env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming"), APP);
  else dir = path.join(env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), APP);
  return {
    dir,
    sesion: (entorno) => path.join(dir, entorno === "real" ? "sesion.json" : "sesion-mock.json"),
    envFallback: path.join(dir, "credenciales.env"),
    descargas: path.join(dir, "descargas"),
    trazas: path.join(dir, "trazas"),
    verificacion: path.join(dir, "verificacion"),
  };
}
