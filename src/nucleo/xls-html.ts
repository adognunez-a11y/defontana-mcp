/**
 * Parseo de los `.xls` que exportan las pantallas ASP: en realidad son HTML
 * (windows-1252 casi siempre) y a veces les faltan `<tr>` o `</tr>`. Puro y sin
 * efectos (portado de `filas()` y `monto()` del prototipo).
 */
import { normalizarTexto } from "./parseo.js";

const ENTIDADES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  aacute: "á",
  eacute: "é",
  iacute: "í",
  oacute: "ó",
  uacute: "ú",
  Aacute: "Á",
  Eacute: "É",
  Iacute: "Í",
  Oacute: "Ó",
  Uacute: "Ú",
  ntilde: "ñ",
  Ntilde: "Ñ",
  uuml: "ü",
  Uuml: "Ü",
  deg: "°",
};

function decodificarEntidades(t: string): string {
  return t.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTIDADES[e] ?? m;
  });
}

/**
 * Bytes del export → texto. Si el HTML declara utf-8 se lee como utf-8; si no,
 * como latin1 (lo que manda el ERP: windows-1252).
 */
export function decodificarXls(contenido: Buffer): string {
  const cabeza = contenido.subarray(0, 2048).toString("latin1");
  return /charset\s*=\s*["']?utf-?8/i.test(cabeza) ? contenido.toString("utf8") : contenido.toString("latin1");
}

/**
 * Filas de un informe exportado: cada fila es la lista de textos de sus celdas.
 * Una fila es lo que queda entre dos etiquetas `<tr>` o `</tr>`, y una celda
 * llega hasta la siguiente `<td>`/`<th>` (tolera filas y celdas sin cerrar).
 */
export function filasXlsHtml(html: string): string[][] {
  const limpio = (c: string) =>
    decodificarEntidades(c.replace(/<[^>]*>/g, " "))
      .replace(/\s+/g, " ")
      .trim();
  return html
    .split(/<\/?tr\b[^>]*>/i)
    .map((r) => (r.match(/<t[dh][\s>][\s\S]*?(?=<t[dh][\s>]|<\/table|$)/gi) ?? []).map(limpio))
    .filter((r) => r.length > 0);
}

/**
 * Monto entero de una celda: "1,234,567", "1.234.567", "$ 1.234", "(119,000)"
 * (paréntesis = negativo), "-5". Celda vacía o "-" = 0. Los montos de estos
 * informes son CLP enteros: comas y puntos se tratan como separador de miles.
 */
export function montoXls(t: string): number {
  const s = t.replace(/[\s$]/g, "");
  if (s === "" || s === "-") return 0;
  const negativo = /^\(.*\)$/.test(s) || s.startsWith("-");
  const digitos = s.replace(/[(),.-]/g, "");
  if (!/^\d+$/.test(digitos)) throw new Error("monto inválido en el informe");
  const n = Number(digitos);
  return negativo ? -n : n;
}

/**
 * Busca la fila de cabecera que contenga todas las `columnas` (comparación sin
 * tildes ni mayúsculas, por prefijo) y devuelve su posición y el índice de cada
 * columna. `null` si el informe no la trae (cambió de forma).
 */
export function ubicarCabecera<K extends string>(
  filas: string[][],
  columnas: Record<K, readonly string[]>,
): { fila: number; indice: Record<K, number> } | null {
  for (let i = 0; i < filas.length; i++) {
    const celdas = filas[i]!.map(normalizarTexto);
    const indice = {} as Record<K, number>;
    let ok = true;
    for (const clave of Object.keys(columnas) as K[]) {
      const j = celdas.findIndex((c) => columnas[clave].some((n) => c.startsWith(normalizarTexto(n))));
      if (j < 0) {
        ok = false;
        break;
      }
      indice[clave] = j;
    }
    if (ok) return { fila: i, indice };
  }
  return null;
}
