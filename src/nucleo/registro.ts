/**
 * Registro de acciones: valida nombres, filtra por modo y busca por nombre.
 * Las acciones de escritura solo son visibles si están en la lista blanca
 * `--permitir-escritura a,b` (§5.4).
 */
import { z } from "zod";
import { PATRON_NOMBRE, type AccionCualquiera } from "./accion.js";

export class ErrorDeRegistro extends Error {}

export interface Registro {
  /** Todas las acciones cargadas (incluye escrituras no habilitadas). */
  todas(): readonly AccionCualquiera[];
  /** Lectura + escrituras habilitadas. Es lo único que ven MCP y CLI. */
  visibles(): readonly AccionCualquiera[];
  /** Busca entre las visibles. */
  buscar(nombre: string): AccionCualquiera | undefined;
  escrituraHabilitada(nombre: string): boolean;
}

export function crearRegistro(
  acciones: readonly AccionCualquiera[],
  opciones: { permitirEscritura?: readonly string[] } = {},
): Registro {
  const porNombre = new Map<string, AccionCualquiera>();
  for (const a of acciones) {
    if (!PATRON_NOMBRE.test(a.nombre)) {
      throw new ErrorDeRegistro(`Nombre de acción inválido: "${a.nombre}" (debe cumplir ${PATRON_NOMBRE})`);
    }
    if (porNombre.has(a.nombre)) throw new ErrorDeRegistro(`Acción repetida: ${a.nombre}`);
    if (!(a.entrada instanceof z.ZodObject)) {
      throw new ErrorDeRegistro(`La entrada de ${a.nombre} debe ser un z.object`);
    }
    if (a.modo === "escritura" && typeof a.resumir !== "function") {
      throw new ErrorDeRegistro(`La acción de escritura ${a.nombre} debe implementar resumir()`);
    }
    if (a.modo === "escritura" && a.generaEnErp) {
      throw new ErrorDeRegistro(`${a.nombre}: generaEnErp solo aplica a acciones de lectura`);
    }
    if ("confirmacion" in a.entrada.shape) {
      throw new ErrorDeRegistro(`${a.nombre}: "confirmacion" es un campo reservado`);
    }
    porNombre.set(a.nombre, a);
  }
  const permitidas = new Set(opciones.permitirEscritura ?? []);
  for (const n of permitidas) {
    const a = porNombre.get(n);
    if (!a) throw new ErrorDeRegistro(`--permitir-escritura: no existe la acción "${n}"`);
    if (a.modo !== "escritura") throw new ErrorDeRegistro(`--permitir-escritura: "${n}" no es de escritura`);
  }
  const visibles = acciones.filter((a) => a.modo === "lectura" || permitidas.has(a.nombre));
  const visiblesPorNombre = new Map(visibles.map((a) => [a.nombre, a]));
  return {
    todas: () => acciones,
    visibles: () => visibles,
    buscar: (n) => visiblesPorNombre.get(n),
    escrituraHabilitada: (n) => permitidas.has(n),
  };
}
