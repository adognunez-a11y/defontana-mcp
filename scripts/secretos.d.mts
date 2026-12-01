/** Tipos de `scripts/secretos.mjs` (para los tests en TypeScript). */
export interface Hallazgo {
  linea: number;
  regla: string;
  /** Valor enmascarado: nunca el valor completo. */
  muestra: string;
}
export interface HallazgoConRuta extends Hallazgo {
  ruta: string;
}
/** `ruta:línea` de las líneas con el marcador (sin valores). */
export interface LineasMarcadasConRuta {
  aceptadas: string[];
  ignoradas: string[];
}
export const MARCADOR_PERMITIDO: string;
export const RUTAS_CON_EXCEPCION: ReadonlyArray<RegExp>;
export const PATRONES: ReadonlyArray<{ regla: string; re: RegExp }>;
export const ARCHIVOS_PROHIBIDOS: ReadonlyArray<{ regla: string; re: RegExp }>;
export function enmascarar(valor: string): string;
/** `ruta` (relativa a la raíz del repo) decide si el marcador vale; sin ruta nunca vale. */
export function detectar(texto: string, opciones?: { permitidos?: ReadonlySet<string>; ruta?: string }): Hallazgo[];
export function rutaAdmiteMarcador(ruta: string | undefined): boolean;
export function inicioMarcadorValido(linea: string, ruta: string | undefined): number;
export function lineasMarcadas(texto: string, ruta: string | undefined): { aceptadas: number[]; ignoradas: number[] };
export function rutaProhibida(ruta: string): string | null;
export function grepSecretos(
  modo: "versionados" | "staged" | "historial",
  raiz: string,
  marcadas?: LineasMarcadasConRuta,
): HallazgoConRuta[];
export function main(argv?: string[]): number;
