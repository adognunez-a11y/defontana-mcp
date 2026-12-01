/**
 * Credenciales (§5.1): keychain del SO con `@napi-rs/keyring` (servicio
 * "defontana-mcp"); si el keychain falla, archivo `credenciales.env` (0600) en
 * el directorio de configuración del usuario, fuera de cualquier repo.
 *
 * Orden de lectura: keychain → DEFONTANA_USER/DEFONTANA_PASS → credenciales.env
 * del directorio de configuración → `.env` del directorio de trabajo (solo si
 * git lo ignora o no está dentro de un repo).
 *
 * La contraseña nunca pasa por el logger ni por MCP.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { APP } from "../nucleo/config.js";
import { asegurarDirPrivado, escribirPrivado } from "./archivos.js";

const execFileP = promisify(execFile);

/** Interfaz mínima del keychain, inyectable en tests. */
export interface AlmacenSecretos {
  guardar(servicio: string, cuenta: string, secreto: string): Promise<void>;
  leer(servicio: string, cuenta: string): Promise<string | null>;
  borrar(servicio: string, cuenta: string): Promise<boolean>;
}

/** Keychain real del sistema (Llavero de macOS, Credential Manager, libsecret). */
export async function crearKeychainSistema(): Promise<AlmacenSecretos> {
  const { AsyncEntry } = await import("@napi-rs/keyring");
  return {
    guardar: (s, c, v) => new AsyncEntry(s, c).setPassword(v),
    leer: (s, c) => new AsyncEntry(s, c).getPassword(),
    borrar: (s, c) => new AsyncEntry(s, c).deletePassword(),
  };
}

export interface Credenciales {
  correo: string;
  contrasena: string;
}

export type OrigenCredenciales = "keychain" | "entorno" | "archivo-config" | "env-cwd";

/** En el keychain: (servicio, "cuenta-activa") → correo; (servicio, correo) → contraseña. */
const CUENTA_ACTIVA = "cuenta-activa";

export interface DepsCredenciales {
  keychain: () => Promise<AlmacenSecretos>;
  archivoFallback: string;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  /** ¿git ignora este archivo? null si no está dentro de un repo. Inyectable en tests. */
  gitIgnora?: (archivo: string) => Promise<boolean | null>;
}

export async function gitIgnoraSistema(archivo: string): Promise<boolean | null> {
  const dir = path.dirname(archivo);
  try {
    await execFileP("git", ["-C", dir, "rev-parse", "--is-inside-work-tree"]);
  } catch {
    return null; // no es un repo (o no hay git)
  }
  try {
    await execFileP("git", ["-C", dir, "check-ignore", "-q", path.basename(archivo)]);
    return true;
  } catch {
    return false;
  }
}

export interface ResultadoGuardar {
  donde: "keychain" | "archivo-config";
  /** Motivo por el que no se usó el keychain (sin secretos). */
  aviso?: string;
}

export async function guardarCredenciales(c: Credenciales, deps: DepsCredenciales): Promise<ResultadoGuardar> {
  validar(c);
  try {
    const k = await deps.keychain();
    await k.guardar(APP, c.correo, c.contrasena);
    await k.guardar(APP, CUENTA_ACTIVA, c.correo);
    // Si había un fallback viejo, se borra para no dejar la contraseña en disco.
    await fs.rm(deps.archivoFallback, { force: true });
    return { donde: "keychain" };
  } catch (e) {
    await asegurarDirPrivado(path.dirname(deps.archivoFallback));
    const contenido =
      "# defontana-mcp: credenciales locales (fallback porque el keychain falló). No compartir.\n" +
      `DEFONTANA_USER=${citar(c.correo)}\nDEFONTANA_PASS=${citar(c.contrasena)}\n`;
    await escribirPrivado(deps.archivoFallback, contenido);
    return {
      donde: "archivo-config",
      aviso: `El keychain no está disponible (${e instanceof Error ? e.name : "error"}); se guardó en un archivo con permisos 0600.`,
    };
  }
}

export async function leerCredenciales(
  deps: DepsCredenciales,
): Promise<{ credenciales: Credenciales; origen: OrigenCredenciales } | null> {
  const env = deps.env ?? process.env;
  try {
    const k = await deps.keychain();
    const correo = await k.leer(APP, CUENTA_ACTIVA);
    if (correo) {
      const contrasena = await k.leer(APP, correo);
      if (contrasena) return { credenciales: { correo, contrasena }, origen: "keychain" };
    }
  } catch {
    // keychain no disponible: se sigue con los fallbacks
  }
  if (env.DEFONTANA_USER && env.DEFONTANA_PASS) {
    return { credenciales: { correo: env.DEFONTANA_USER, contrasena: env.DEFONTANA_PASS }, origen: "entorno" };
  }
  const deArchivo = await leerEnv(deps.archivoFallback);
  if (deArchivo) return { credenciales: deArchivo, origen: "archivo-config" };

  const envCwd = path.join(deps.cwd ?? process.cwd(), ".env");
  if (await existe(envCwd)) {
    const ignora = await (deps.gitIgnora ?? gitIgnoraSistema)(envCwd);
    if (ignora === false) {
      // Dentro de un repo y sin ignorar: nos negamos a leerlo (doctor lo advierte).
      return null;
    }
    const c = await leerEnv(envCwd);
    if (c) return { credenciales: c, origen: "env-cwd" };
  }
  return null;
}

export async function borrarCredenciales(deps: DepsCredenciales): Promise<{ keychain: boolean; archivo: boolean }> {
  let keychain = false;
  try {
    const k = await deps.keychain();
    const correo = await k.leer(APP, CUENTA_ACTIVA);
    if (correo) keychain = (await k.borrar(APP, correo)) || keychain;
    keychain = (await k.borrar(APP, CUENTA_ACTIVA)) || keychain;
  } catch {
    // sin keychain
  }
  const archivo = await existe(deps.archivoFallback);
  await fs.rm(deps.archivoFallback, { force: true });
  return { keychain, archivo };
}

function validar(c: Credenciales) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.correo)) throw new Error("El correo no parece válido.");
  if (!c.contrasena) throw new Error("La contraseña está vacía.");
  if (/[\r\n]/.test(c.contrasena)) throw new Error("La contraseña no puede tener saltos de línea.");
}

function citar(v: string): string {
  return JSON.stringify(v);
}

async function existe(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/** Parser mínimo de .env: solo DEFONTANA_USER y DEFONTANA_PASS. */
export async function leerEnv(archivo: string): Promise<Credenciales | null> {
  let texto: string;
  try {
    texto = await fs.readFile(archivo, "utf8");
  } catch {
    return null;
  }
  const valores: Record<string, string> = {};
  for (const linea of texto.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?(DEFONTANA_USER|DEFONTANA_PASS)\s*=\s*(.*)\s*$/.exec(linea);
    if (!m) continue;
    let v = m[2]!.trim();
    if (v.startsWith('"') && v.endsWith('"')) {
      try {
        v = JSON.parse(v) as string;
      } catch {
        v = v.slice(1, -1);
      }
    } else if (v.startsWith("'") && v.endsWith("'")) v = v.slice(1, -1);
    valores[m[1]!] = v;
  }
  if (valores.DEFONTANA_USER && valores.DEFONTANA_PASS) {
    return { correo: valores.DEFONTANA_USER, contrasena: valores.DEFONTANA_PASS };
  }
  return null;
}
