/** Salida de la CLI en tabla o JSON. */

export function tabla(filas: ReadonlyArray<Record<string, unknown>>, columnas?: string[]): string {
  if (filas.length === 0) return "(sin filas)";
  const cols = columnas ?? Array.from(new Set(filas.flatMap((f) => Object.keys(f))));
  const celda = (v: unknown) =>
    v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
  const anchos = cols.map((c) => Math.max(c.length, ...filas.map((f) => celda(f[c]).length)));
  const linea = (vals: string[]) => vals.map((v, i) => v.padEnd(anchos[i]!)).join("  ").trimEnd();
  return [
    linea(cols),
    linea(anchos.map((a) => "-".repeat(a))),
    ...filas.map((f) => linea(cols.map((c) => celda(f[c])))),
  ].join("\n");
}

export function json(v: unknown): string {
  return JSON.stringify(v, null, 2);
}
