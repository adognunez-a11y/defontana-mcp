/**
 * Flags de CLI derivados del esquema zod de entrada de una acción, para que
 * cada acción sea también un subcomando:
 *
 *   defontana-mcp inventario_buscar_productos --texto perno --conStockCero
 *
 * Regla: cada campo del `z.object` es un flag con su mismo nombre (`--conStockCero`).
 * - string → `--campo <valor>`; enum → con `choices`;
 * - number → `--campo <n>` (zod valida que sea entero, rango, etc.);
 * - boolean → `--campo` (true) o `--campo false`.
 * Campos de otros tipos (arreglos, objetos) solo se pasan con `--json '{...}'`.
 */
import { Option } from "commander";
import { z } from "zod";
import type { AccionCualquiera } from "../nucleo/accion.js";

/** Nombres que ya usan las opciones comunes de los subcomandos. */
export const FLAGS_RESERVADOS = new Set([
  "entorno",
  "urlBase",
  "ritmo",
  "maxFilas",
  "ver",
  "debug",
  "permitirEscritura",
  "json",
  "si",
  "help",
  "version",
  "confirmacion",
]);

export type TipoFlag = "string" | "number" | "boolean" | "enum";

export interface Flag {
  clave: string;
  tipo: TipoFlag;
  descripcion: string;
  opciones?: string[];
  defecto?: unknown;
  obligatorio: boolean;
}

function desenvolver(e: z.ZodType): { base: z.ZodType; opcional: boolean; defecto?: unknown } {
  let actual = e;
  let opcional = false;
  let defecto: unknown;
  for (;;) {
    const def = (actual as unknown as { def: { type: string; innerType?: z.ZodType; defaultValue?: unknown } }).def;
    if (def.type === "optional" || def.type === "nullable") {
      opcional = true;
      actual = def.innerType!;
    } else if (def.type === "default" || def.type === "prefault") {
      opcional = true;
      defecto = typeof def.defaultValue === "function" ? (def.defaultValue as () => unknown)() : def.defaultValue;
      actual = def.innerType!;
    } else return { base: actual, opcional, defecto };
  }
}

/** Lista los flags de una acción. Lanza si un campo choca con una opción común. */
export function flagsDeAccion(a: AccionCualquiera): Flag[] {
  const forma = (a.entrada as z.ZodObject).shape as Record<string, z.ZodType>;
  const flags: Flag[] = [];
  for (const [clave, esquema] of Object.entries(forma)) {
    if (FLAGS_RESERVADOS.has(clave)) {
      throw new Error(`${a.nombre}: el campo "${clave}" choca con una opción de la CLI; renómbralo`);
    }
    const { base, opcional, defecto } = desenvolver(esquema);
    const tipoZod = (base as unknown as { def: { type: string } }).def.type;
    const descripcion = esquema.description ?? base.description ?? "";
    let tipo: TipoFlag | null = null;
    let opciones: string[] | undefined;
    if (tipoZod === "string") tipo = "string";
    else if (tipoZod === "number" || tipoZod === "int") tipo = "number";
    else if (tipoZod === "boolean") tipo = "boolean";
    else if (tipoZod === "enum") {
      tipo = "enum";
      opciones = (base as z.ZodEnum).options.map(String);
    }
    if (!tipo) continue; // solo por --json
    flags.push({ clave, tipo, descripcion, opciones, defecto, obligatorio: !opcional });
  }
  return flags;
}

const FALSOS = new Set(["false", "no", "0"]);

/** Option de commander para un flag. */
export function opcionCommander(f: Flag): Option {
  const extra = f.obligatorio ? " (obligatorio)" : f.defecto !== undefined ? ` (por defecto: ${String(f.defecto)})` : "";
  let o: Option;
  if (f.tipo === "boolean") {
    o = new Option(`--${f.clave} [si|no]`, f.descripcion + extra).argParser((v: string) => !FALSOS.has(v.toLowerCase()));
  } else if (f.tipo === "number") {
    o = new Option(`--${f.clave} <n>`, f.descripcion + extra).argParser((v: string) => (v.trim() === "" ? NaN : Number(v)));
  } else {
    o = new Option(`--${f.clave} <valor>`, f.descripcion + extra);
    if (f.opciones) o = o.choices(f.opciones);
  }
  // El valor por defecto lo aplica zod (no commander); solo se muestra en la ayuda.
  return o;
}

/** Arma la entrada de la acción con los flags que el usuario pasó (los demás los completa zod). */
export function entradaDesdeFlags(flags: Flag[], op: Record<string, unknown>, base: Record<string, unknown> = {}) {
  const entrada: Record<string, unknown> = { ...base };
  for (const f of flags) if (op[f.clave] !== undefined) entrada[f.clave] = op[f.clave];
  return entrada;
}
