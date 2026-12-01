#!/usr/bin/env node
/**
 * Busca secretos en el repo antes de que lleguen a un commit o al remoto.
 * Node puro, sin dependencias. Uso (desde cualquier carpeta del repo):
 *
 *   node scripts/secretos.mjs              archivos versionados (git ls-files)
 *   node scripts/secretos.mjs --staged     solo lo que está en el índice (pre-commit)
 *   node scripts/secretos.mjs --historial  todo el historial (git log --all)
 *   node scripts/secretos.mjs --sin-gitleaks   fuerza el grep propio aunque haya gitleaks
 *
 * 1. Si `gitleaks` está en el PATH, lo corre (`detect --no-banner --redact`;
 *    `protect --staged` con --staged; `--log-opts=--all` con --historial).
 *    Si no, avisa en stderr y sigue solo con el grep.
 * 2. Siempre corre además el grep de patrones de este archivo (PATRONES y
 *    ARCHIVOS_PROHIBIDOS): cubre cosas que gitleaks no mira, como un `.env`,
 *    un `auth.json` o un storageState de Playwright versionados.
 *
 * Sale con 0 si no encontró nada y con 1 si encontró algo (o con el código de
 * gitleaks). Muestra archivo:línea y la regla, NUNCA el valor completo.
 *
 * Excepciones (mínimas y explícitas): el marcador `MARCADOR_PERMITIDO` (ver
 * abajo) acepta un hallazgo SOLO si se cumplen las dos condiciones:
 *   (a) está en un comentario al final de la línea (`// <marcador>` o
 *       `# <marcador>`, opcionalmente seguido de una nota entre paréntesis) y
 *       el valor detectado está antes de ese comentario;
 *   (b) el archivo está bajo `test/` o `mock/`.
 * Fuera de eso el marcador se ignora y el hallazgo se reporta. Cada corrida
 * imprime en stderr cuántas líneas tienen el marcador, con archivo:línea
 * (nunca el valor), separando las aceptadas de las ignoradas; los archivos
 * `.md` no cuentan en esa lista de "ignoradas" (ver `anotarMarcadas`): citar
 * el marcador en prosa, para explicarlo, no es un intento de abrir la
 * excepción. Úsalo solo para valores de prueba evidentemente falsos (p. ej.
 * el JWT de juguete de `test/unit/redaccion.test.ts`) y nunca para silenciar
 * un secreto real. En `--historial`, un valor que hoy está marcado bajo
 * `test/` o `mock/` NO excusa el mismo valor si en el historial aparece bajo
 * una ruta que no admite el marcador (ver `revisarHistorial`).
 * Los `.env.example`/`.env.sample`/`.env.template` sí pueden versionarse.
 */
import { spawnSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Marcador de excepción por línea. Se arma por partes para que este archivo no se excluya a sí mismo. */
export const MARCADOR_PERMITIDO = ["secretos", "permitido"].join(":");

/** Únicos archivos donde el marcador vale (rutas relativas a la raíz del repo, con `/`). */
export const RUTAS_CON_EXCEPCION = [/^test\//, /^mock\//];

/** Comentario final con el marcador: `// <marcador>` o `# <marcador>`, con nota opcional entre paréntesis. */
const COMENTARIO_MARCADOR = new RegExp("(?:\\/\\/|#)[ \\t]*" + MARCADOR_PERMITIDO + "(?:[ \\t]+\\([^)]*\\))?[ \\t]*$");

/** ¿En este archivo vale el marcador? (sin ruta: nunca) */
export function rutaAdmiteMarcador(ruta) {
  if (!ruta) return false;
  const r = ruta.replace(/\\/g, "/").replace(/^\.\//, "");
  return RUTAS_CON_EXCEPCION.some((re) => re.test(r));
}

/**
 * Columna donde empieza el comentario final con el marcador si el marcador
 * VALE en esta línea (condiciones (a) y (b)); -1 si no.
 */
export function inicioMarcadorValido(linea, ruta) {
  if (!rutaAdmiteMarcador(ruta)) return -1;
  const m = COMENTARIO_MARCADOR.exec(linea);
  return m ? m.index : -1;
}

/**
 * Patrones de contenido. Los literales se arman por partes para que este
 * archivo no se detecte a sí mismo.
 */
// Fuente única compartida con la validación de grabaciones; mismas expresiones y banderas.
const especificaciones = JSON.parse(readFileSync(new URL("../src/cli/comandos/patrones-secretos.json", import.meta.url), "utf8"));
if (!Array.isArray(especificaciones) || especificaciones.length === 0) {
  throw new Error("PATRONES requiere un arreglo no vacío");
}
export const PATRONES = especificaciones.map(({ regla, fuente, flags }) => ({ regla, re: new RegExp(fuente, flags) }));

/** Nombres de archivo que nunca deben versionarse (se revisa la ruta, no el contenido). */
export const ARCHIVOS_PROHIBIDOS = [
  { regla: "archivo-env", re: /(^|\/)\.env(\.(?!example$|sample$|template$)[^/]+)?$/i },
  { regla: "auth-json", re: /(^|\/)auth\.json$/i },
  { regla: "storage-state", re: /(^|\/)[^/]*storage[-_. ]?state[^/]*\.json$/i },
  { regla: "clave-privada-archivo", re: /(^|\/)(id_(rsa|dsa|ecdsa|ed25519)|[^/]+\.(pem|p12|pfx|key))$/i },
];

/** `eyJhbGciOi…` → `eyJh…[52 caracteres]`: nunca el valor completo. */
export function enmascarar(valor) {
  const visibles = Math.min(4, Math.floor(valor.length / 4));
  return `${valor.slice(0, visibles)}…[${valor.length} caracteres]`;
}

/** Hallazgos de contenido en un texto: `{ linea, regla, muestra }` con la muestra enmascarada. */
export function detectar(texto, opciones = {}) {
  return coincidencias(texto, opciones).map(({ linea, regla, valor }) => ({ linea, regla, muestra: enmascarar(valor) }));
}

/**
 * Igual que `detectar` pero con el valor crudo (uso interno: nunca se imprime).
 * `permitidos`: valores exactos que se aceptan (los de líneas marcadas hoy; ver `revisarHistorial`)
 * SOLO si además `ruta` (la de ESTE commit/archivo) admite el marcador: un valor que hoy está
 * marcado bajo `test/` o `mock/` no excusa el mismo valor si en el historial aparece bajo una
 * ruta que no admite el marcador (p. ej. `src/`), aunque sea exactamente el mismo valor.
 * `marcadas: true` devuelve solo las coincidencias de líneas CON marcador.
 */
function coincidencias(texto, { permitidos, marcadas = false, ruta } = {}) {
  if (PATRONES.length === 0) throw new Error("PATRONES requiere un arreglo no vacío");
  const salida = [];
  const lineas = texto.split(/\r?\n/);
  for (let i = 0; i < lineas.length; i++) {
    const linea = lineas[i];
    const corte = linea.includes(MARCADOR_PERMITIDO) ? inicioMarcadorValido(linea, ruta) : -1;
    if (corte < 0 && marcadas) continue;
    for (const { regla, re } of PATRONES) {
      const m = re.exec(linea);
      if (!m) continue;
      // Aceptada solo si el valor está entero ANTES del comentario con el marcador.
      const aceptada = corte >= 0 && m.index + m[0].length <= corte;
      if (aceptada !== marcadas) continue;
      if (!marcadas && permitidos?.has(m[0]) && rutaAdmiteMarcador(ruta)) continue;
      salida.push({ linea: i + 1, regla, valor: m[0] });
    }
  }
  return salida;
}

/** Líneas que mencionan el marcador: `{ aceptadas, ignoradas }` (números de línea, sin valores). */
export function lineasMarcadas(texto, ruta) {
  const aceptadas = [];
  const ignoradas = [];
  const lineas = texto.split(/\r?\n/);
  for (let i = 0; i < lineas.length; i++) {
    if (!lineas[i].includes(MARCADOR_PERMITIDO)) continue;
    (inicioMarcadorValido(lineas[i], ruta) >= 0 ? aceptadas : ignoradas).push(i + 1);
  }
  return { aceptadas, ignoradas };
}

/** Regla que rompe la ruta (archivo que no debe versionarse) o null. */
export function rutaProhibida(ruta) {
  const r = ruta.replace(/\\/g, "/");
  for (const { regla, re } of ARCHIVOS_PROHIBIDOS) if (re.test(r)) return regla;
  return null;
}

/** ¿Parece binario? (un NUL en los primeros 8 KB) */
function esBinario(buf) {
  return buf.subarray(0, 8000).includes(0);
}

function git(args, opciones = {}) {
  const r = spawnSync("git", args, { maxBuffer: 512 * 1024 * 1024, ...opciones });
  if (r.status !== 0) {
    throw new Error(`git ${args[0]} falló: ${(r.stderr ?? "").toString().trim()}`);
  }
  return r.stdout;
}

/**
 * Revisa una lista de archivos con un lector de contenido; devuelve hallazgos con ruta.
 * Si se pasa `marcadas` ({ aceptadas: [], ignoradas: [] }), anota ahí `ruta:línea` de cada marcador.
 */
function revisarArchivos(rutas, leer, marcadas) {
  const hallazgos = [];
  for (const ruta of rutas) {
    const reglaRuta = rutaProhibida(ruta);
    if (reglaRuta) hallazgos.push({ ruta, linea: 0, regla: reglaRuta, muestra: "(archivo versionado)" });
    const buf = leer(ruta);
    if (!buf || esBinario(buf)) continue;
    const texto = buf.toString("utf8");
    for (const h of detectar(texto, { ruta })) hallazgos.push({ ruta, ...h });
    if (marcadas) anotarMarcadas(marcadas, ruta, texto);
  }
  return hallazgos;
}

function anotarMarcadas(marcadas, ruta, texto) {
  const { aceptadas, ignoradas } = lineasMarcadas(texto, ruta);
  for (const l of aceptadas) marcadas.aceptadas.push(`${ruta}:${l}`);
  // La documentación (.md) cita el marcador tal cual, en prosa, para explicar
  // cómo se usa (p. ej. CONTRIBUTING.md). Eso nunca abre la excepción (solo
  // código bajo test/ o mock/ puede) y no es un valor marcado por error: no
  // tiene sentido contarlo como "ignorado" junto a un código fuente que sí
  // intentó usar el marcador en una ruta que no lo admite.
  if (/\.md$/i.test(ruta)) return;
  for (const l of ignoradas) marcadas.ignoradas.push(`${ruta}:${l}`);
}

/** Líneas agregadas en todo el historial (`git log -p --all`), con commit y ruta. */
function revisarHistorial(raiz, marcadas) {
  // Los commits viejos no tienen el marcador: se aceptan exactamente los valores que HOY
  // están en una línea marcada de un archivo versionado (la excepción sigue siendo explícita).
  const permitidos = new Set();
  for (const r of git(["ls-files", "-z"], { cwd: raiz }).toString("utf8").split("\0").filter(Boolean)) {
    const buf = leerArchivoRegular(path.join(raiz, r));
    if (!buf || esBinario(buf)) continue;
    const texto = buf.toString("utf8");
    for (const c of coincidencias(texto, { marcadas: true, ruta: r })) permitidos.add(c.valor);
    if (marcadas) anotarMarcadas(marcadas, r, texto);
  }
  const salida = git(["log", "-p", "--all", "--no-color", "--no-ext-diff", "--format=commit %H"], { cwd: raiz }).toString("utf8");
  const hallazgos = [];
  const vistos = new Set();
  let commit = "";
  let ruta = "";
  let linea = 0;
  for (const l of salida.split("\n")) {
    if (l.startsWith("commit ")) {
      commit = l.slice(7, 19);
      continue;
    }
    if (l.startsWith("+++ ")) {
      ruta = l.startsWith("+++ b/") ? l.slice(6) : "";
      if (ruta) {
        const regla = rutaProhibida(ruta);
        const clave = `${regla}:${ruta}`;
        if (regla && !vistos.has(clave)) {
          vistos.add(clave);
          hallazgos.push({ ruta: `${commit}:${ruta}`, linea: 0, regla, muestra: "(archivo en el historial)" });
        }
      }
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(l);
    if (hunk) {
      linea = Number(hunk[1]);
      continue;
    }
    if (!ruta) continue;
    if (l.startsWith("+")) {
      for (const h of detectar(l.slice(1), { permitidos, ruta })) hallazgos.push({ ruta: `${commit}:${ruta}`, ...h, linea });
      linea++;
    } else if (!l.startsWith("-")) {
      linea++;
    }
  }
  return hallazgos;
}

function hayGitleaks() {
  const r = spawnSync("gitleaks", ["version"], { stdio: "ignore" });
  return !r.error && r.status === 0;
}

function correrGitleaks(modo, raiz) {
  const args =
    modo === "staged"
      ? ["protect", "--staged", "--no-banner", "--redact"]
      : ["detect", "--no-banner", "--redact", ...(modo === "historial" ? ["--log-opts=--all"] : [])];
  process.stderr.write(`[secretos] gitleaks ${args.join(" ")}\n`);
  const r = spawnSync("gitleaks", args, { cwd: raiz, stdio: "inherit" });
  return r.status ?? 1;
}

/**
 * Corre el grep propio en el modo pedido. `marcadas` (opcional) recibe
 * `ruta:línea` de las líneas con el marcador (en --historial, las de los
 * archivos versionados hoy, que son las que definen los valores aceptados).
 */
export function grepSecretos(modo, raiz, marcadas) {
  if (modo === "historial") return revisarHistorial(raiz, marcadas);
  if (modo === "staged") {
    const rutas = git(["diff", "--cached", "--name-only", "-z", "--diff-filter=ACMR"], { cwd: raiz })
      .toString("utf8")
      .split("\0")
      .filter(Boolean);
    return revisarArchivos(rutas, (r) => {
      const x = spawnSync("git", ["show", `:${r}`], { cwd: raiz, maxBuffer: 512 * 1024 * 1024 });
      return x.status === 0 ? x.stdout : null;
    }, marcadas);
  }
  // Archivos versionados, leídos del disco (incluye cambios sin commitear). Borrados, symlinks y submódulos se omiten.
  const rutas = git(["ls-files", "-z"], { cwd: raiz }).toString("utf8").split("\0").filter(Boolean);
  return revisarArchivos(rutas, (r) => leerArchivoRegular(path.join(raiz, r)), marcadas);
}

function leerArchivoRegular(ruta) {
  try {
    return lstatSync(ruta).isFile() ? readFileSync(ruta) : null;
  } catch {
    return null;
  }
}

export function main(argv = process.argv.slice(2)) {
  if (argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(
      "uso: node scripts/secretos.mjs [--staged | --historial] [--sin-gitleaks]\n" +
        "Corre gitleaks si está instalado y siempre el grep de patrones propio. Sale ≠0 si encuentra algo.\n",
    );
    return 0;
  }
  const desconocidos = argv.filter((a) => !["--staged", "--historial", "--sin-gitleaks"].includes(a));
  if (desconocidos.length) {
    process.stderr.write(`[secretos] opción desconocida: ${desconocidos.join(" ")}\n`);
    return 2;
  }
  const modo = argv.includes("--staged") ? "staged" : argv.includes("--historial") ? "historial" : "versionados";
  let raiz;
  try {
    raiz = git(["rev-parse", "--show-toplevel"]).toString("utf8").trim();
  } catch {
    process.stderr.write("[secretos] no estoy dentro de un repositorio git.\n");
    return 2;
  }

  let codigoGitleaks = 0;
  if (argv.includes("--sin-gitleaks")) {
    // Pedido explícito (p. ej. el CI, donde gitleaks ya corrió en otro paso).
  } else if (hayGitleaks()) {
    codigoGitleaks = correrGitleaks(modo, raiz);
  } else {
    process.stderr.write("[secretos] gitleaks no está instalado; corriendo el grep de patrones\n");
  }

  const marcadas = { aceptadas: [], ignoradas: [] };
  const hallazgos = grepSecretos(modo, raiz, marcadas);
  // Siempre a stderr, sin valores: qué líneas usan la excepción.
  process.stderr.write(
    `[secretos] ${marcadas.aceptadas.length} línea(s) con "${MARCADOR_PERMITIDO}" aceptada(s)` +
      (marcadas.aceptadas.length ? `: ${marcadas.aceptadas.join(", ")}` : "") +
      "\n",
  );
  if (marcadas.ignoradas.length) {
    process.stderr.write(
      `[secretos] ${marcadas.ignoradas.length} línea(s) con el marcador ignorado (no es un comentario final, o el archivo no está bajo test/ ni mock/): ${marcadas.ignoradas.join(", ")}\n`,
    );
  }
  const que = { versionados: "archivos versionados", staged: "cambios en el índice (staged)", historial: "todo el historial" }[modo];
  if (hallazgos.length) {
    process.stdout.write(`[secretos] ${hallazgos.length} posible(s) secreto(s) en ${que}:\n`);
    for (const h of hallazgos) {
      process.stdout.write(`  ${h.ruta}${h.linea ? `:${h.linea}` : ""}  ${h.regla}  ${h.muestra}\n`);
    }
    process.stdout.write(
      `[secretos] Si es un valor de prueba evidentemente falso, agrega el comentario final "// ${MARCADOR_PERMITIDO}" en esa línea (solo vale bajo test/ o mock/). ` +
        "Si es real: sácalo, rótalo y no lo commitees.\n",
    );
  } else {
    process.stdout.write(`[secretos] grep de patrones: 0 hallazgos en ${que}.\n`);
  }
  if (hallazgos.length) return 1;
  return codigoGitleaks;
}

const ejecutadoDirecto = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (ejecutadoDirecto) process.exitCode = main();
