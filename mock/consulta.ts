/** Tipos y error comunes de los mocks que responden por campo raíz (inventario, OC, ventas). */
export type Variables = Record<string, unknown>;
export type ResolverCampo = (variables: Variables) => unknown;

/** Error de validación de la consulta (el servidor lo devuelve en `errors`). */
export class ErrorConsultaMock extends Error {}

/** Lista de nombres de campo escrita como en la consulta ("a b c" → ["a", "b", "c"]). */
export const campos = (texto: string): readonly string[] => texto.trim().split(/\s+/);
