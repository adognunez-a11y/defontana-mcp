/**
 * Archivos privados del usuario: directorio 0700 y archivos 0600 (§5.2).
 * En Windows se usa la ACL por defecto del perfil y no se verifican modos.
 */
import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileP = promisify(execFile);
const ES_WINDOWS = process.platform === "win32";

export async function asegurarDirPrivado(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  if (!ES_WINDOWS) await fs.chmod(dir, 0o700);
}

export async function escribirPrivado(archivo: string, contenido: string): Promise<void> {
  await asegurarDirPrivado(path.dirname(archivo));
  const tmp = `${archivo}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(tmp, contenido, { mode: 0o600, flag: "wx" });
    if (!ES_WINDOWS) await fs.chmod(tmp, 0o600);
    await fs.rename(tmp, archivo);
  } catch (e) {
    await fs.rm(tmp, { force: true });
    throw e;
  }
}

export interface EstadoPermisos {
  existe: boolean;
  /** Modo octal, p. ej. "600". */
  modo?: string;
  ok: boolean;
}

export async function permisos(ruta: string, esperado: number): Promise<EstadoPermisos> {
  try {
    const st = await fs.stat(ruta);
    if (ES_WINDOWS) return { existe: true, ok: true };
    const modo = st.mode & 0o777;
    return { existe: true, modo: modo.toString(8), ok: (modo & ~esperado) === 0 };
  } catch {
    return { existe: false, ok: true };
  }
}

/** Si los permisos son más abiertos que `esperado`, los corrige. Devuelve true si corrigió. */
export async function corregirPermisos(ruta: string, esperado: number): Promise<boolean> {
  const p = await permisos(ruta, esperado);
  if (!p.existe || p.ok) return false;
  await fs.chmod(ruta, esperado);
  return true;
}

/** ¿Está `dir` dentro de un work tree de git? (la sesión nunca debe quedar en un repo) */
export async function dentroDeRepoGit(dir: string): Promise<boolean> {
  let actual = path.resolve(dir);
  // Sube hasta un directorio existente (el de config puede no existir todavía).
  for (;;) {
    try {
      await fs.access(actual);
      break;
    } catch {
      const padre = path.dirname(actual);
      if (padre === actual) return false;
      actual = padre;
    }
  }
  try {
    const { stdout } = await execFileP("git", ["-C", actual, "rev-parse", "--is-inside-work-tree"]);
    return stdout.trim() === "true";
  } catch {
    return false;
  }
}

/** Directorio existente más cercano a `ruta` (ella misma o un ancestro). */
async function ancestroExistente(ruta: string): Promise<string> {
  let actual = path.resolve(ruta);
  for (;;) {
    try {
      if ((await fs.stat(actual)).isDirectory()) return actual;
    } catch {
      // no existe: sube
    }
    const padre = path.dirname(actual);
    if (padre === actual) return actual;
    actual = padre;
  }
}

/**
 * Ruta "real" de `ruta` aunque todavía no exista: `fs.realpath` del ancestro
 * existente más profundo (resuelve los symlinks de las carpetas intermedias)
 * más los componentes que faltan. Si `ruta` existe (archivo, carpeta o symlink
 * resoluble), se resuelve entera. Un symlink colgante al final queda tal cual.
 */
export async function rutaResuelta(ruta: string): Promise<string> {
  const abs = path.resolve(ruta);
  const faltan: string[] = [];
  let actual = abs;
  for (;;) {
    try {
      const real = await fs.realpath(actual);
      return faltan.length ? path.join(real, ...faltan.reverse()) : real;
    } catch {
      const padre = path.dirname(actual);
      if (padre === actual) return abs;
      faltan.push(path.basename(actual));
      actual = padre;
    }
  }
}

/** ¿Algún componente de la ruta empieza con punto (carpeta o archivo oculto)? */
export function tieneComponenteOculto(ruta: string): boolean {
  return path
    .resolve(ruta)
    .split(/[/\\]/)
    .some((c) => c.startsWith("."));
}

/**
 * ¿Se puede escribir `archivo` sin que quede versionado por accidente?
 * true si queda fuera de todo work tree de git, o si git lo ignora. Funciona
 * aunque el archivo y sus carpetas todavía no existan. Sin git instalado: true.
 *
 * Se evalúa la ruta tal como se pidió Y su ruta resuelta (`rutaResuelta`): un
 * symlink fuera de todo repo que apunta a una carpeta dentro de un repo sin
 * ignorar también se rechaza. Ambas deben pasar.
 */
export async function fueraDeRepoOIgnorado(archivo: string): Promise<boolean> {
  const abs = path.resolve(archivo);
  if (!(await fueraDeRepoOIgnoradoLiteral(abs))) return false;
  const real = await rutaResuelta(abs);
  return real === abs || fueraDeRepoOIgnoradoLiteral(real);
}

async function fueraDeRepoOIgnoradoLiteral(abs: string): Promise<boolean> {
  const base = await ancestroExistente(path.dirname(abs));
  let dentro: string;
  try {
    dentro = (await execFileP("git", ["-C", base, "rev-parse", "--is-inside-work-tree"])).stdout.trim();
  } catch {
    return true; // no es un repo (o no hay git)
  }
  if (dentro !== "true") return false; // dentro de .git/ u otro caso raro: no escribir
  try {
    await execFileP("git", ["-C", base, "check-ignore", "-q", "--", path.relative(base, abs)]);
    return true;
  } catch {
    return false;
  }
}

/** Códigos de `fs.link` que significan "este sistema de archivos no hace hardlinks". */
const SIN_HARDLINKS = new Set(["EPERM", "ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EXDEV", "EMLINK"]);

/** `base.ext` → `base-N.ext` (N = 0 deja la ruta igual). */
export function conSufijo(ruta: string, n: number): string {
  if (n === 0) return ruta;
  const ext = path.extname(ruta);
  return `${ruta.slice(0, ruta.length - ext.length)}-${n}${ext}`;
}

export interface OpcionesEscribirSinSobrescribir {
  /** La carpeta destino queda en 0700 (la de descargas de la config). */
  dirPrivado?: boolean;
  /**
   * Se llama con la carpeta destino ya resuelta (`fs.realpath`) después de
   * escribir el temporal y antes de publicar: si lanza, no se publica nada.
   * Achica la ventana entre validar la ruta y escribir (p. ej. una carpeta
   * cambiada por un symlink entretanto).
   */
  validarCarpeta?: (dirReal: string) => Promise<void>;
  /**
   * Se llama con CADA ruta candidata (`base.ext`, `base-1.ext`, …) justo antes
   * de intentar publicarla: si lanza, no se publica nada. Sirve para revisar
   * que el nombre final, y no solo el pedido, quede fuera de un repo git sin
   * ignorar (un `.gitignore` puede ignorar `libro.xls` pero no `libro-1.xls`).
   */
  validarCandidata?: (candidata: string) => Promise<void>;
  /** Solo tests: se llama justo antes de publicar cada candidata (para simular carreras). */
  antesDePublicar?: (candidata: string) => Promise<void> | void;
  /** Solo tests: reemplaza `fs.link` (p. ej. para simular un FS sin hardlinks). */
  link?: (desde: string, hacia: string) => Promise<void>;
  /** Sufijos (-1, -2…) que se prueban antes de rendirse. */
  maxIntentos?: number;
}

/**
 * Escribe bytes (0600) en `archivo` SIN sobrescribir nunca nada y devuelve la
 * ruta final (con sufijo -1, -2… si el nombre ya estaba ocupado).
 *
 * Sin TOCTOU: no se pregunta "¿existe?" para después escribir. El contenido
 * va a un temporal aleatorio (`wx`, 0600) en la misma carpeta y se publica con
 * `fs.link(tmp, final)`, que es atómico y falla con EEXIST si el destino ya
 * existe (aunque sea un symlink colgante). Con EEXIST se prueba el siguiente
 * sufijo. Así el archivo final aparece completo o no aparece, y nunca
 * reemplaza a otro.
 *
 * Fallback para sistemas de archivos sin hardlinks (FAT/exFAT, algunos
 * montajes de red, Windows sin permiso): `fs.copyFile(tmp, final,
 * COPYFILE_EXCL)`, que también falla con EEXIST si el destino existe (abre con
 * O_EXCL), así que tampoco sobrescribe. No es atómico: un lector podría ver el
 * archivo a medio copiar.
 *
 * El temporal se borra siempre, también si algo falla. No verifica git por sí
 * mismo: llamar antes a `fueraDeRepoOIgnorado` y pasar `validarCandidata` para
 * que cada nombre con sufijo también se revise.
 */
export async function escribirSinSobrescribir(
  archivo: string,
  contenido: Buffer,
  opciones: OpcionesEscribirSinSobrescribir = {},
): Promise<string> {
  const dir = path.dirname(archivo);
  if (opciones.dirPrivado) await asegurarDirPrivado(dir);
  else await fs.mkdir(dir, { recursive: true });
  const enlazar = opciones.link ?? ((desde: string, hacia: string) => fs.link(desde, hacia));
  const max = opciones.maxIntentos ?? 1000;
  const tmp = path.join(dir, `${path.basename(archivo)}.${randomUUID()}.tmp`);
  try {
    await fs.writeFile(tmp, contenido, { mode: 0o600, flag: "wx" });
    if (!ES_WINDOWS) await fs.chmod(tmp, 0o600);
    await opciones.validarCarpeta?.(await fs.realpath(dir));
    let conCopia = false;
    for (let i = 0; i < max; ) {
      const candidata = conSufijo(archivo, i);
      await opciones.validarCandidata?.(candidata);
      await opciones.antesDePublicar?.(candidata);
      try {
        if (conCopia) await fs.copyFile(tmp, candidata, fsConstants.COPYFILE_EXCL);
        else await enlazar(tmp, candidata);
        return candidata;
      } catch (e) {
        const codigo = (e as NodeJS.ErrnoException).code ?? "";
        if (codigo === "EEXIST") {
          i++;
          continue;
        }
        if (!conCopia && SIN_HARDLINKS.has(codigo)) {
          conCopia = true; // misma candidata, ahora con copyFile + COPYFILE_EXCL
          continue;
        }
        throw e;
      }
    }
    throw new ErrorDestinoOcupado("Demasiados archivos con el mismo nombre en el destino.");
  } finally {
    await fs.rm(tmp, { force: true });
  }
}

export class ErrorDestinoOcupado extends Error {}
