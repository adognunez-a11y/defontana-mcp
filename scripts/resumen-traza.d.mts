/** Declaraciones de tipos para `resumen-traza.mjs`, usado desde `test/scripts/resumen-traza.test.ts`. */
export function resumirTraza(contenido: string): string;
export function main(
  argv?: readonly string[],
  salida?: { write(texto: string): unknown },
  error?: { write(texto: string): unknown },
): number;
