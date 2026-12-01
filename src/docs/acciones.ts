/**
 * Genera `docs/acciones.md` desde el registro de acciones (criterio P3).
 *
 * Función pura y determinista: mismo registro → mismo texto (orden estable,
 * sin fechas ni rutas locales). La usan `scripts/docs-acciones.mjs` (escribe el
 * archivo) y `test/unit/docs-acciones.test.ts` (falla si el versionado difiere).
 */
import type { AccionCualquiera } from "../nucleo/accion.js";
import { aJsonSchema } from "../mcp/servidor.js";

type Js = Record<string, unknown> & {
  type?: string | string[];
  properties?: Record<string, Js>;
  required?: string[];
  items?: Js;
  anyOf?: Js[];
  enum?: unknown[];
  description?: string;
};

const ENTERO_SEGURO = Number.MAX_SAFE_INTEGER;

export const ENCABEZADO = "<!-- Generado por `npm run docs:acciones` — no editar a mano. -->";

/** Escapa texto para una celda de tabla Markdown. */
function celda(texto: string): string {
  return texto.replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim() || "—";
}

const codigo = (v: unknown) => "`" + (typeof v === "string" ? v : JSON.stringify(v)) + "`";

function tipoDe(js: Js): string {
  if (js.anyOf) return js.anyOf.map(tipoDe).join(" \\| ");
  const t = Array.isArray(js.type) ? js.type.join(" \\| ") : js.type;
  if (t === "array") return `array<${js.items ? tipoDe(js.items) : "any"}>`;
  return t ?? "any";
}

/** Restricciones legibles: enum, rango, largo y patrón. */
function restricciones(js: Js): string[] {
  const r: string[] = [];
  if (Array.isArray(js.enum)) r.push("uno de " + js.enum.map(codigo).join(", "));
  const min = js.minimum as number | undefined;
  const max = js.maximum as number | undefined;
  const minOk = typeof min === "number" && Math.abs(min) < ENTERO_SEGURO;
  const maxOk = typeof max === "number" && Math.abs(max) < ENTERO_SEGURO;
  if (minOk && maxOk) r.push(`${min}–${max}`);
  else if (minOk) r.push(`≥ ${min}`);
  else if (maxOk) r.push(`≤ ${max}`);
  if (typeof js.minLength === "number" && typeof js.maxLength === "number") {
    r.push(`largo ${js.minLength}–${js.maxLength}`);
  } else if (typeof js.minLength === "number") r.push(`largo ≥ ${js.minLength}`);
  else if (typeof js.maxLength === "number") r.push(`largo ≤ ${js.maxLength}`);
  if (typeof js.pattern === "string") r.push(`patrón ${codigo(js.pattern)}`);
  return r;
}

function tablaEntrada(js: Js): string[] {
  const props = Object.entries(js.properties ?? {});
  if (props.length === 0) return ["Sin parámetros."];
  const requeridos = new Set(js.required ?? []);
  const filas = [
    "| Parámetro | Tipo | Requerido | Descripción | Default / valores |",
    "|---|---|---|---|---|",
  ];
  for (const [nombre, p] of props) {
    const extra = [...("default" in p ? [`default ${codigo(p.default)}`] : []), ...restricciones(p)];
    filas.push(
      `| \`${nombre}\` | ${tipoDe(p)} | ${requeridos.has(nombre) ? "sí" : "no"} | ${celda(p.description ?? "")} | ${celda(extra.join("; "))} |`,
    );
  }
  return filas;
}

function tablaSalida(js: Js): string[] {
  const props = Object.entries(js.properties ?? {});
  if (props.length === 0) return [`Tipo \`${tipoDe(js)}\`.`];
  const requeridos = new Set(js.required ?? []);
  const filas = ["| Campo | Tipo | Siempre presente | Descripción |", "|---|---|---|---|"];
  for (const [nombre, p] of props) {
    filas.push(
      `| \`${nombre}\` | ${tipoDe(p)} | ${requeridos.has(nombre) ? "sí" : "no"} | ${celda(p.description ?? "")} |`,
    );
  }
  return filas;
}

/** Comillas simples de shell solo si hacen falta. */
function argShell(v: string): string {
  return /^[A-Za-z0-9._\-/:@]+$/.test(v) ? v : `'${v.replace(/'/g, `'\\''`)}'`;
}

function ejemploCli(nombre: string, entrada: Record<string, unknown>): string[] {
  const flags: string[] = [];
  let soloJson = false;
  for (const [k, v] of Object.entries(entrada)) {
    if (v === true) flags.push(`--${k}`);
    else if (v === false) flags.push(`--${k} false`);
    else if (typeof v === "string" || typeof v === "number") flags.push(`--${k} ${argShell(String(v))}`);
    else soloJson = true;
  }
  const json = argShell(JSON.stringify(entrada));
  return [
    "```bash",
    ...(soloJson ? [] : [`defontana-mcp ${nombre}${flags.length ? " " + flags.join(" ") : ""}`]),
    `defontana-mcp run ${nombre} --json ${json}`,
    "```",
  ];
}

function ejemploMcp(nombre: string, entrada: Record<string, unknown>): string[] {
  const llamada = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: nombre, arguments: entrada } };
  return ["```json", JSON.stringify(llamada, null, 2), "```"];
}

function seccion(a: AccionCualquiera): string[] {
  const entrada = aJsonSchema(a.entrada, "input") as Js;
  const salida = aJsonSchema(a.salida, "output") as Js;
  const ejemplo = a.ejemplos?.[0];
  const args = (ejemplo?.entrada ?? {}) as Record<string, unknown>;
  return [
    `## \`${a.nombre}\``,
    "",
    `**${a.titulo}**`,
    "",
    a.descripcion,
    "",
    "| | |",
    "|---|---|",
    `| Dominio | ${a.dominio} |`,
    `| Modo | ${a.modo === "lectura" ? "lectura" : "escritura (requiere `--permitir-escritura` y confirmación)"} |`,
    `| Generación | ${a.generacion} |`,
    `| Pantalla | ${celda(a.pantalla)} |`,
    "",
    "### Entrada",
    "",
    ...tablaEntrada(entrada),
    "",
    "### Salida",
    "",
    ...tablaSalida(salida),
    "",
    "### Ejemplo",
    "",
    ...(ejemplo ? [`${ejemplo.descripcion}.`, ""] : []),
    "CLI (agrega `--entorno mock` para probar contra el Defontana simulado):",
    "",
    ...ejemploCli(a.nombre, args),
    "",
    "MCP (`tools/call`):",
    "",
    ...ejemploMcp(a.nombre, args),
    "",
  ];
}

/** Contenido completo de `docs/acciones.md` para las acciones dadas. */
export function generarDocsAcciones(acciones: readonly AccionCualquiera[]): string {
  const ordenadas = [...acciones].sort((x, y) => (x.nombre < y.nombre ? -1 : x.nombre > y.nombre ? 1 : 0));
  const lineas = [
    ENCABEZADO,
    "",
    "# Acciones de defontana-mcp",
    "",
    "> Generado por `npm run docs:acciones` — no editar a mano. La fuente es el registro (`src/acciones/index.ts`) y los esquemas zod de cada acción.",
    "",
    "Cada acción es a la vez una tool MCP y un subcomando de la CLI, con la misma entrada y la misma salida.",
    "Las de escritura no aparecen salvo que el servidor arranque con `--permitir-escritura <nombre>`.",
    "",
    "| Acción | Título | Dominio | Modo |",
    "|---|---|---|---|",
    ...ordenadas.map(
      (a) => `| [\`${a.nombre}\`](#${a.nombre}) | ${celda(a.titulo)} | ${a.dominio} | ${a.modo} |`,
    ),
    "",
    ...ordenadas.flatMap(seccion),
  ];
  return lineas.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}
