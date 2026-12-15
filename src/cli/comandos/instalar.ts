/**
 * `instalar claude-desktop`: agrega (o actualiza) `mcpServers.defontana` en la
 * configuración de Claude Desktop.
 *
 * - Muestra el diff (antes/después) y escribe SOLO si la respuesta es
 *   exactamente "SI", o con `--si` (explícito, para uso no interactivo).
 * - Antes de escribir respalda el archivo en `<config>.bak-<timestamp>` (sin
 *   pisar un respaldo existente: si ya hay uno, agrega `-1`, `-2`…).
 * - Preserva los demás servidores y claves; crea el archivo si no existe.
 * - Si el JSON actual es inválido, no toca nada.
 * - El diff impreso muestra SOLO `mcpServers.defontana` (con `env` y claves tipo
 *   key/token/secret/pass/auth enmascaradas). Del resto del archivo (otros
 *   servidores, estado de la app) solo se cuentan las claves, nunca sus valores:
 *   Claude Desktop guarda ahí datos internos que no deben salir en pantalla.
 *   Lo escrito es el objeto real.
 * - Si la ruta es un enlace simbólico, escribe sobre su destino real y conserva
 *   sus permisos (0600 si el archivo es nuevo). La escritura es atómica: un
 *   temporal no predecible (`wx`) y `rename`; ante un fallo se borra el temporal
 *   y el original queda intacto.
 */
import { randomUUID } from "node:crypto";
import { constants as fsConst } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Writable } from "node:stream";
import { preguntar, type Terminal } from "../entrada.js";

export const NOMBRE_SERVIDOR = "defontana";

export interface ServidorMcp {
  command: string;
  args: string[];
}

/** Ruta por defecto de `claude_desktop_config.json` según la plataforma. */
export function rutaConfigClaudeDesktop(
  plataforma: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home: string = os.homedir(),
): string {
  if (plataforma === "darwin") return path.join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json");
  if (plataforma === "win32") {
    return path.win32.join(env.APPDATA ?? path.win32.join(home, "AppData", "Roaming"), "Claude", "claude_desktop_config.json");
  }
  return path.join(env.XDG_CONFIG_HOME || path.join(home, ".config"), "Claude", "claude_desktop_config.json");
}

/** Ruta absoluta de `dist/cli/index.js` (este archivo está en `dist/cli/comandos/`). */
export function rutaCliLocal(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "index.js");
}

export function servidorDefontana(op: {
  entorno?: "mock" | "real";
  comandoLocal?: boolean;
  rutaCli?: string;
  node?: string;
}): ServidorMcp {
  const extra = op.entorno === "mock" ? ["--entorno", "mock"] : [];
  if (op.comandoLocal) {
    // Ruta absoluta a node: Claude Desktop no siempre hereda el PATH de la terminal.
    return { command: op.node ?? process.execPath, args: [op.rutaCli ?? rutaCliLocal(), "mcp", ...extra] };
  }
  return { command: "npx", args: ["-y", "defontana-mcp", "mcp", ...extra] };
}

export class ErrorDeInstalacion extends Error {}

type Objeto = Record<string, unknown>;
const esObjeto = (v: unknown): v is Objeto => !!v && typeof v === "object" && !Array.isArray(v);

/** Nueva configuración: igual a `actual` salvo `mcpServers.defontana`. */
export function calcularConfig(actual: unknown, servidor: ServidorMcp): Objeto {
  if (!esObjeto(actual)) throw new ErrorDeInstalacion("la configuración no es un objeto JSON");
  const servidores = actual.mcpServers ?? {};
  if (!esObjeto(servidores)) throw new ErrorDeInstalacion("`mcpServers` no es un objeto JSON");
  return { ...actual, mcpServers: { ...servidores, [NOMBRE_SERVIDOR]: servidor } };
}

/** Diff de líneas (LCS) legible: "- " quitada, "+ " agregada, "  " igual. */
export function diffLineas(antes: string, despues: string): string {
  const a = antes === "" ? [] : antes.split("\n");
  const b = despues.split("\n");
  const n = a.length;
  const m = b.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const out: string[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      out.push(`  ${a[i]}`);
      i++;
      j++;
    } else if (i < n && (j === m || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) {
      out.push(`- ${a[i]}`);
      i++;
    } else {
      out.push(`+ ${b[j]}`);
      j++;
    }
  }
  return out.join("\n");
}

const aJson = (v: unknown) => JSON.stringify(v, null, 2);

export const MASCARA = "***";
const CLAVE_SECRETA = /key|token|secret|pass|auth/i;

/**
 * Copia de `config` para MOSTRAR: los valores de `mcpServers.*.env` y de toda
 * clave que parezca secreta quedan como "***". Nunca se usa para escribir.
 */
export function enmascararSecretos(config: unknown): unknown {
  const visitar = (v: unknown, ruta: readonly string[]): unknown => {
    if (Array.isArray(v)) return v.map((x) => visitar(x, [...ruta, "[]"]));
    if (!esObjeto(v)) return v;
    const dentroDeEnv = ruta.length === 3 && ruta[0] === "mcpServers" && ruta[2] === "env";
    return Object.fromEntries(
      Object.entries(v).map(([k, x]) => [k, dentroDeEnv || CLAVE_SECRETA.test(k) ? MASCARA : visitar(x, [...ruta, k])]),
    );
  };
  return visitar(config, []);
}

/** Cuántos nombres de otros servidores se listan como máximo. */
export const MAX_NOMBRES = 20;

/**
 * Escapa como `\uXXXX` los caracteres que `JSON.stringify` deja pasar y un terminal puede
 * interpretar o reordenar: controles C1 (incluido el CSI de 8 bits), anchos cero y marcas de
 * dirección de texto. Así el resumen no se puede falsear a la vista.
 */
export function sinInvisibles(t: string): string {
  return t.replace(/[\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

/**
 * Lo que se muestra antes de escribir: el diff de `mcpServers.defontana` y un resumen del
 * resto, con los nombres de los otros servidores (hasta MAX_NOMBRES) y la cantidad de otras
 * claves. Ningún valor fuera de `mcpServers.defontana` aparece en el texto. De esa entrada solo
 * se ven `command` y `args`; cualquier otro valor (env, url, headers…) va como "***".
 */
export function vistaDeCambios(actual: unknown, nueva: Objeto): string {
  const servidores = (c: unknown): Objeto => (esObjeto(c) && esObjeto(c.mcpServers) ? c.mcpServers : {});
  const entrada = (c: unknown): string => {
    const s = servidores(c)[NOMBRE_SERVIDOR];
    if (s === undefined) return "";
    const vista = esObjeto(s)
      ? Object.fromEntries(Object.entries(s).map(([k, v]) => [k, k === "command" || k === "args" ? v : MASCARA]))
      : MASCARA;
    return `"${NOMBRE_SERVIDOR}": ${sinInvisibles(aJson(vista))}`
      .split("\n")
      .map((l) => `    ${l}`)
      .join("\n");
  };
  const otros = Object.keys(servidores(nueva)).filter((k) => k !== NOMBRE_SERVIDOR);
  const otrasClaves = Object.keys(nueva).filter((k) => k !== "mcpServers").length;
  const lineas = [diffLineas(entrada(actual), entrada(nueva)), ""];
  const nombres = otros.slice(0, MAX_NOMBRES).map((k) => sinInvisibles(JSON.stringify(k)));
  if (otros.length > MAX_NOMBRES) nombres.push(`y ${otros.length - MAX_NOMBRES} más`);
  lineas.push(
    `Sin cambios y sin mostrar: ${otros.length} servidor(es) más en mcpServers` +
      (otros.length ? ` (${nombres.join(", ")})` : "") +
      ` y ${otrasClaves} clave(s) más del archivo.`,
  );
  return lineas.join("\n");
}

const PERMISOS_NUEVO = 0o600;
const ES_WINDOWS = process.platform === "win32";

/** Copia `origen` a `base` (o `base-1`, `base-2`…) sin pisar nada. Devuelve la ruta usada. */
async function respaldar(origen: string, base: string): Promise<string> {
  for (let i = 0; ; i++) {
    const destino = i === 0 ? base : `${base}-${i}`;
    try {
      await fs.copyFile(origen, destino, fsConst.COPYFILE_EXCL);
      return destino;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST" || i >= 999) throw e;
    }
  }
}

/** `20261031-153005` (sin `:` para que sirva en Windows). */
export function marcaDeTiempo(d: Date): string {
  const dos = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}${dos(d.getMonth() + 1)}${dos(d.getDate())}-${dos(d.getHours())}${dos(d.getMinutes())}${dos(d.getSeconds())}`;
}

export interface OpcionesInstalar {
  config?: string;
  entorno?: "mock" | "real";
  comandoLocal?: boolean;
  /** Escribe sin preguntar. Solo para uso no interactivo y explícito. */
  si?: boolean;
}

export interface DepsInstalar {
  terminal: Terminal;
  salida: Writable;
  errores: Writable;
  ahora?: () => Date;
  plataforma?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  rutaCli?: string;
  node?: string;
}

/** 0 escrito (o ya estaba), 1 cancelado o error. */
export async function comandoInstalarClaudeDesktop(op: OpcionesInstalar, deps: DepsInstalar): Promise<number> {
  const out = (t = "") => deps.salida.write(t + "\n");
  const err = (t: string) => deps.errores.write(t + "\n");
  const ruta = path.resolve(op.config ?? rutaConfigClaudeDesktop(deps.plataforma, deps.env));

  // Enlace simbólico: se escribe sobre su destino real (rename sobre el enlace lo reemplazaría).
  let destino = ruta;
  try {
    if ((await fs.lstat(ruta)).isSymbolicLink()) destino = await fs.realpath(ruta);
  } catch (e) {
    const codigo = (e as NodeJS.ErrnoException).code;
    if (codigo !== "ENOENT" || (await fs.lstat(ruta).then((x) => x.isSymbolicLink(), () => false))) {
      err(`Error: no se pudo resolver ${ruta} (${codigo === "ENOENT" ? "enlace simbólico roto" : (codigo ?? "error")}). No se modificó nada.`);
      return 1;
    }
  }

  let textoAntes: string | null = null;
  try {
    textoAntes = await fs.readFile(destino, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") {
      err(`Error: no se pudo leer ${ruta} (${(e as NodeJS.ErrnoException).code ?? "error"}). No se modificó nada.`);
      return 1;
    }
  }

  let actual: unknown = {};
  if (textoAntes !== null && textoAntes.trim() !== "") {
    try {
      actual = JSON.parse(textoAntes);
    } catch {
      err(`Error: ${ruta} no es un JSON válido. Corrígelo a mano; no se modificó nada.`);
      return 1;
    }
  }

  let nueva: Objeto;
  try {
    nueva = calcularConfig(
      actual,
      servidorDefontana({ entorno: op.entorno, comandoLocal: op.comandoLocal, rutaCli: deps.rutaCli, node: deps.node }),
    );
  } catch (e) {
    err(`Error: ${(e as Error).message} en ${ruta}. No se modificó nada.`);
    return 1;
  }

  const antes = textoAntes === null ? "" : aJson(actual);
  const despues = aJson(nueva);
  const enlace = destino !== ruta ? ` (enlace simbólico → ${destino})` : "";
  out(`Configuración de Claude Desktop: ${ruta}${enlace}${textoAntes === null ? " (no existe: se creará)" : ""}`);
  if (antes === despues) {
    out(`\`mcpServers.${NOMBRE_SERVIDOR}\` ya está así. No hay nada que cambiar.`);
    return 0;
  }
  out("");
  out(`Cambio en mcpServers.${NOMBRE_SERVIDOR} (- se quita, + se agrega; los secretos se muestran como "${MASCARA}"):`);
  // Solo la VISTA va recortada y enmascarada; se escribe `despues` (el objeto real).
  out(vistaDeCambios(actual, nueva));
  out("");

  if (!op.si) {
    const r = await preguntar(deps.terminal, "¿Escribir estos cambios? Escribe SI (en mayúsculas) para confirmar: ");
    if (r !== "SI") {
      out("Cancelado: no se modificó nada.");
      return 1;
    }
  }

  let modo = PERMISOS_NUEVO;
  let tmp: string | null = null;
  try {
    if (textoAntes !== null) {
      modo = (await fs.stat(destino)).mode & 0o777;
      const respaldo = await respaldar(destino, `${destino}.bak-${marcaDeTiempo((deps.ahora ?? (() => new Date()))())}`);
      out(`Respaldo: ${respaldo}`);
    } else {
      await fs.mkdir(path.dirname(destino), { recursive: true });
    }
    // Temporal en la misma carpeta (rename atómico), con nombre no predecible y sin seguir enlaces existentes.
    const nombreTmp = `${destino}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(nombreTmp, despues + "\n", { flag: "wx", mode: modo });
    } catch (e) {
      // Con EEXIST el archivo no es nuestro: no se borra.
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") tmp = nombreTmp;
      throw e;
    }
    tmp = nombreTmp;
    if (!ES_WINDOWS) await fs.chmod(nombreTmp, modo); // el umask pudo recortar el modo
    await fs.rename(nombreTmp, destino);
    tmp = null;
  } catch (e) {
    if (tmp) await fs.rm(tmp, { force: true }).catch(() => undefined);
    const codigo = (e as NodeJS.ErrnoException).code ?? "error";
    err(
      `Error: no se pudo escribir ${destino} (${codigo}). ` +
        (textoAntes === null ? "No se creó el archivo." : "El archivo original quedó intacto."),
    );
    return 1;
  }
  out(`Listo: se escribió ${destino}. Reinicia Claude Desktop para que cargue el servidor "${NOMBRE_SERVIDOR}".`);
  return 0;
}
