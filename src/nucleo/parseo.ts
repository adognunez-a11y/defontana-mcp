/**
 * Helpers de parseo compartidos por las acciones. Puros y sin efectos.
 * (Viven en `nucleo/` porque `src/acciones/**` solo contiene acciones registradas.)
 */
import { z } from "zod";

// Los errores de validación de zod salen en español (los agentes y los usuarios los leen tal cual).
z.config(z.locales.es());

/** Fecha `AAAA-MM-DD` que existe en el calendario (rechaza `2000-00-01`, `2026-99-99` y `2026-02-30`). */
export const Fecha = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, "debe ser una fecha AAAA-MM-DD válida")
  .refine((t) => {
    const [a, m, d] = t.split("-").map(Number) as [number, number, number];
    const f = new Date(Date.UTC(a, m - 1, d));
    return f.getUTCFullYear() === a && f.getUTCMonth() === m - 1 && f.getUTCDate() === d;
  }, "esa fecha no existe en el calendario");

/** RUT chileno con o sin puntos y con guion: "11.111.111-1" o "11111111-1". */
export const RutEntrada = z.string().regex(/^\d{1,2}\.?\d{3}\.?\d{3}-[\dkK]$/, "RUT inválido (p. ej. 11.111.111-1)");

/** "22.222.222-2" o "222222222" → "22222222-2". DV en mayúscula. */
export function normalizarRut(rut: string): string {
  const limpio = rut.replace(/[.\s]/g, "").toUpperCase();
  return limpio.includes("-") ? limpio : `${limpio.slice(0, -1)}-${limpio.slice(-1)}`;
}

/** Minúsculas, sin tildes y sin espacios sobrantes. */
export function normalizarTexto(t: string): string {
  return t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

/** Quita el apóstrofo que algunos informes anteponen a los códigos ("'ART-1" → "ART-1"). */
export function limpiarCodigo(c: string): string {
  return c.replace(/^'+/, "").trim();
}

/** Entero CLP desde número o texto ("$1.190.000" → 1190000). */
export function monto(v: unknown): number {
  if (typeof v === "number") return Math.round(v);
  if (typeof v === "string") {
    const n = Number(v.replace(/[$\s.]/g, "").replace(",", "."));
    if (Number.isFinite(n)) return Math.round(n);
  }
  throw new Error("monto inválido");
}

/** Formato CLP para personas: 1190000 → "$1.190.000". */
export function formatoClp(n: number): string {
  const s = Math.abs(Math.round(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return (n < 0 ? "-$" : "$") + s;
}

/**
 * GraphQL sin strings (de bloque y normales) ni comentarios, en UNA pasada de izquierda a derecha:
 * así un `#` dentro de un string o una comilla dentro de un comentario no esconden nada (hallazgo
 * H4 de la revisión independiente).
 */
export function sinStringsNiComentarios(consulta: string): string {
  // En un block string, `\"""` es un escape y no lo cierra (revisión de 9b966f5).
  return consulta.replace(/"""(?:\\"""|[\s\S])*?(?:"""|$)|"(?:\\.|[^"\\\n\r])*(?:"|$)|#[^\n\r]*/g, " ");
}

/**
 * Campos raíz de un documento GraphQL que es UNA sola mutation, sin fragmentos (Mis Informes).
 * `null` si no es exactamente eso: más de una operación, fragmentos, `...` en la raíz, una query o
 * una sintaxis que no se reconoce. Así se permite una mutation solo por lo que hace (sus campos),
 * nunca por el nombre de la operación, que lo elige quien escribe la consulta.
 */
export function camposRaizMutation(consulta: string): string[] | null {
  const t = sinStringsNiComentarios(consulta).replace(/,/g, " ");
  if (/\bfragment\b|\.\.\./.test(t)) return null;
  const m = /^\s*mutation\b\s*([A-Za-z_]\w*)?\s*/.exec(t);
  if (!m) return null;
  let i = m[0].length;
  // Variables: (...) balanceados.
  if (t[i] === "(") {
    let p = 0;
    for (; i < t.length; i++) {
      if (t[i] === "(") p++;
      else if (t[i] === ")" && --p === 0) break;
    }
    if (p !== 0) return null;
    i++;
  }
  while (/\s/.test(t[i] ?? "")) i++;
  if (t[i] === "@") return null; // directivas en la operación: no se reconocen
  if (t[i] !== "{") return null;
  i++;
  const campos: string[] = [];
  const saltar = (abre: string, cierra: string) => {
    let p = 0;
    for (; i < t.length; i++) {
      if (t[i] === abre) p++;
      else if (t[i] === cierra && --p === 0) {
        i++;
        return true;
      }
    }
    return false;
  };
  for (;;) {
    while (/\s/.test(t[i] ?? "")) i++;
    if (t[i] === "}") {
      i++;
      break;
    }
    const nombre = /^[A-Za-z_]\w*/.exec(t.slice(i));
    if (!nombre) return null;
    i += nombre[0].length;
    while (/\s/.test(t[i] ?? "")) i++;
    let campo = nombre[0];
    if (t[i] === ":") {
      // alias: campo
      i++;
      while (/\s/.test(t[i] ?? "")) i++;
      const real = /^[A-Za-z_]\w*/.exec(t.slice(i));
      if (!real) return null;
      campo = real[0];
      i += real[0].length;
      while (/\s/.test(t[i] ?? "")) i++;
    }
    if (t[i] === "(" && !saltar("(", ")")) return null;
    while (/\s/.test(t[i] ?? "")) i++;
    if (t[i] === "@") return null;
    if (t[i] === "{" && !saltar("{", "}")) return null;
    campos.push(campo);
  }
  // Nada después de la operación (una sola operación por documento).
  if (t.slice(i).trim() !== "") return null;
  return campos.length ? campos : null;
}
