/**
 * Lector mínimo de `.xlsx` (Mis Informes de Inventario), sin dependencias: ZIP (sin cifrar, sin
 * ZIP64; métodos store y deflate) y el XML de la primera hoja. Topes fijos contra archivos
 * maliciosos o enormes (zip bomb): tamaño, cantidad de entradas, celdas y filas.
 *
 * Devuelve las celdas tal cual (texto, número o booleano); las fechas con formato de fecha quedan
 * como número de serie de Excel salvo que el informe las escriba como texto. `tablaDesdeFilas`
 * arma una tabla (columnas + filas) detectando la fila de encabezados.
 */
import { inflateRawSync } from "node:zlib";

export type Celda = string | number | boolean | null;

const MAX_ENTRADAS = 2000;
/** Tope por parte descomprimida (la hoja o los strings compartidos). */
const MAX_DESCOMPRIMIDO = 64 * 1024 * 1024;
/** Tope de las partes chicas (libro y relaciones). */
const MAX_XML_CHICO = 1024 * 1024;
/** Celdas densas (incluidas las vacías que rellenan cada fila) y filas. */
const MAX_CELDAS = 2_000_000;
const MAX_FILAS = 500_000;
const MAX_COLUMNAS = 500;
/** Largo máximo del texto de una celda: un string compartido enorme referenciado por muchas celdas amplificaría la salida. */
const MAX_TEXTO_CELDA = 8192;
/** Largo máximo del nombre de una columna. */
const MAX_NOMBRE_COLUMNA = 256;
/** Largo máximo del grupo que se antepone a un nombre repetido (así el nombre sobrevive al recorte). */
const MAX_GRUPO_COLUMNA = 128;
const recortar = (t: string, max = MAX_TEXTO_CELDA): string => {
  if (t.length <= max) return t;
  // No partir un par sustituto: un sustituto alto suelto es UTF-16 inválido.
  const fin = /[\uD800-\uDBFF]/.test(t[max - 1]!) ? max - 1 : max;
  return t.slice(0, fin);
};

export class ErrorXlsx extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = "ErrorXlsx";
  }
}

interface EntradaZip {
  nombre: string;
  metodo: number;
  comprimido: number;
  descomprimido: number;
  offsetLocal: number;
}

function entradasZip(buf: Buffer): Map<string, EntradaZip> {
  // Fin del directorio central: firma 0x06054b50 en los últimos 64 KB + 22.
  let fin = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      fin = i;
      break;
    }
  }
  if (fin < 0) throw new ErrorXlsx("no es un archivo .xlsx (zip) reconocible");
  const total = buf.readUInt16LE(fin + 10);
  const offsetDir = buf.readUInt32LE(fin + 16);
  if (total > MAX_ENTRADAS) throw new ErrorXlsx("el .xlsx tiene demasiadas entradas");
  if (offsetDir === 0xffffffff) throw new ErrorXlsx("el .xlsx usa ZIP64, no soportado");
  const mapa = new Map<string, EntradaZip>();
  let p = offsetDir;
  for (let n = 0; n < total; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new ErrorXlsx("directorio del zip dañado");
    const banderas = buf.readUInt16LE(p + 8);
    if (banderas & 0x1) throw new ErrorXlsx("el .xlsx está cifrado");
    const largoNombre = buf.readUInt16LE(p + 28);
    const largoExtra = buf.readUInt16LE(p + 30);
    const largoComentario = buf.readUInt16LE(p + 32);
    const e: EntradaZip = {
      metodo: buf.readUInt16LE(p + 10),
      comprimido: buf.readUInt32LE(p + 20),
      descomprimido: buf.readUInt32LE(p + 24),
      offsetLocal: buf.readUInt32LE(p + 42),
      nombre: buf.toString("utf8", p + 46, p + 46 + largoNombre),
    };
    if (e.comprimido === 0xffffffff || e.descomprimido === 0xffffffff) throw new ErrorXlsx("el .xlsx usa ZIP64, no soportado");
    mapa.set(e.nombre, e);
    p += 46 + largoNombre + largoExtra + largoComentario;
  }
  return mapa;
}

function leerEntrada(buf: Buffer, e: EntradaZip, max = MAX_DESCOMPRIMIDO): string {
  const p = e.offsetLocal;
  if (p + 30 > buf.length || buf.readUInt32LE(p) !== 0x04034b50) throw new ErrorXlsx("entrada del zip dañada");
  const inicio = p + 30 + buf.readUInt16LE(p + 26) + buf.readUInt16LE(p + 28);
  const datos = buf.subarray(inicio, inicio + e.comprimido);
  if (e.descomprimido > max) throw new ErrorXlsx("el .xlsx es demasiado grande");
  let crudo: Buffer;
  if (e.metodo === 0) {
    if (datos.length > max) throw new ErrorXlsx("el .xlsx es demasiado grande");
    crudo = datos;
  }
  else if (e.metodo === 8) {
    try {
      crudo = inflateRawSync(datos, { maxOutputLength: max });
    } catch {
      throw new ErrorXlsx("no se pudo descomprimir el .xlsx (o es demasiado grande)");
    }
  } else throw new ErrorXlsx("método de compresión del .xlsx no soportado");
  return crudo.toString("utf8");
}

const ENTIDADES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function texto(xml: string): string {
  return xml.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos);/g, (_m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n <= 0x10ffff ? String.fromCodePoint(n) : "";
    }
    return ENTIDADES[e] ?? "";
  });
}

interface Elemento {
  /** Atributos crudos de la etiqueta de apertura. */
  atributos: string;
  /** Contenido entre la apertura y el cierre ("" si la etiqueta se cierra sola). */
  interior: string;
}

/**
 * Recorre los elementos `<nombre …>…</nombre>` (o `<nombre …/>`) de `xml` con un cursor que solo
 * avanza: cada apertura, `>` y cierre se busca una sola vez, así que el costo es lineal (H2 de la
 * revisión de 6dc3dd7: las regex con `[\s\S]*?` eran cuadráticas con etiquetas sin cierre). Una
 * etiqueta sin `>` o sin cierre es un error. No soporta el mismo elemento anidado en sí mismo (en
 * las partes del xlsx que se leen no ocurre).
 */
function* elementos(xml: string, nombre: string): Generator<Elemento> {
  const apertura = `<${nombre}`;
  const cierre = `</${nombre}>`;
  let pos = 0;
  for (;;) {
    const i = xml.indexOf(apertura, pos);
    if (i === -1) return;
    const sig = xml[i + apertura.length];
    if (sig !== ">" && sig !== "/" && sig !== " " && sig !== "\t" && sig !== "\n" && sig !== "\r") {
      pos = i + apertura.length; // otro elemento con el mismo prefijo (p. ej. <cols> al buscar <c>)
      continue;
    }
    const fin = xml.indexOf(">", i);
    if (fin === -1) throw new ErrorXlsx(`etiqueta <${nombre}> sin cerrar en el .xlsx`);
    if (xml[fin - 1] === "/") {
      yield { atributos: xml.slice(i + apertura.length, fin - 1), interior: "" };
      pos = fin + 1;
      continue;
    }
    const j = xml.indexOf(cierre, fin + 1);
    if (j === -1) throw new ErrorXlsx(`etiqueta <${nombre}> sin cierre en el .xlsx`);
    yield { atributos: xml.slice(i + apertura.length, fin), interior: xml.slice(fin + 1, j) };
    pos = j + cierre.length;
  }
}

/** Contenido del primer `<nombre>` de `xml`, o `undefined`. */
function primero(xml: string, nombre: string): string | undefined {
  for (const e of elementos(xml, nombre)) return e.interior;
  return undefined;
}

/** Texto de un `<si>` o `<is>`: todos sus `<t>`, en orden (incluye los de `<r>`, sin los de `<rPh>`). */
function textoRico(xml: string): string {
  let sinFonetica = "";
  let pos = 0;
  for (;;) {
    const i = xml.indexOf("<rPh", pos);
    if (i === -1) break;
    const j = xml.indexOf("</rPh>", i);
    if (j === -1) throw new ErrorXlsx("etiqueta <rPh> sin cierre en el .xlsx");
    sinFonetica += xml.slice(pos, i);
    pos = j + 6;
  }
  sinFonetica += xml.slice(pos);
  let t = "";
  for (const e of elementos(sinFonetica, "t")) t += texto(e.interior);
  return t;
}

function columna(ref: string): number {
  const letras = /^[A-Z]{1,3}/.exec(ref)?.[0] ?? "";
  let n = 0;
  for (const c of letras) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
}

const atributo = (atributos: string, nombre: string) => new RegExp(`(?:^|\\s)${nombre}="([^"]{0,200})"`).exec(atributos)?.[1];

/** Filas de la primera hoja del libro, densas (null en las celdas vacías). */
export function leerXlsx(buf: Buffer): Celda[][] {
  const zip = entradasZip(buf);
  const leer = (nombre: string, max = MAX_DESCOMPRIMIDO) => {
    const e = zip.get(nombre);
    if (e && e.descomprimido > max) throw new ErrorXlsx("el .xlsx es demasiado grande");
    return e ? leerEntrada(buf, e, max) : null;
  };
  // Primera hoja según el libro (y su relación), con respaldo a sheet1.xml.
  let rutaHoja = "xl/worksheets/sheet1.xml";
  const libro = leer("xl/workbook.xml", MAX_XML_CHICO);
  const rels = leer("xl/_rels/workbook.xml.rels", MAX_XML_CHICO);
  let rid: string | undefined;
  if (libro) for (const e of elementos(libro, "sheet")) {
    rid = atributo(e.atributos, "r:id");
    break;
  }
  if (rid && rels) {
    for (const e of elementos(rels, "Relationship")) {
      if (atributo(e.atributos, "Id") !== rid) continue;
      const destino = atributo(e.atributos, "Target");
      if (destino) {
        const limpio = destino.replace(/^\/?xl\//, "").replace(/^\//, "");
        if (!limpio.includes("..")) rutaHoja = `xl/${limpio}`;
      }
      break;
    }
  }
  const hoja = leer(rutaHoja);
  if (hoja === null) throw new ErrorXlsx("el .xlsx no tiene hojas");
  const compartidas: string[] = [];
  const ss = leer("xl/sharedStrings.xml");
  if (ss) for (const e of elementos(ss, "si")) compartidas.push(recortar(textoRico(e.interior)));

  const filas: Celda[][] = [];
  // Celdas DENSAS (lo que de verdad ocupa memoria: una celda en la columna 499 rellena 500), H1.
  let densas = 0;
  for (const ef of elementos(hoja, "row")) {
    const r = Number(atributo(ef.atributos, "r") ?? filas.length + 1) - 1;
    if (!Number.isInteger(r) || r < filas.length || r >= MAX_FILAS) throw new ErrorXlsx("fila fuera de rango en el .xlsx");
    const fila: Celda[] = [];
    let siguiente = 0;
    for (const ec of elementos(ef.interior, "c")) {
      const ref = atributo(ec.atributos, "r");
      const col = ref ? columna(ref) : siguiente;
      if (col < 0 || col >= MAX_COLUMNAS || col < fila.length) throw new ErrorXlsx("columna fuera de rango en el .xlsx");
      siguiente = col + 1;
      const tipo = atributo(ec.atributos, "t") ?? "n";
      const v = primero(ec.interior, "v");
      let valor: Celda = null;
      if (tipo === "s") valor = v === undefined ? null : (compartidas[Number(v)] ?? null);
      else if (tipo === "inlineStr") valor = recortar(textoRico(primero(ec.interior, "is") ?? ""));
      else if (tipo === "str") valor = v === undefined ? null : recortar(texto(v));
      else if (tipo === "b") valor = v === undefined ? null : v.trim() === "1";
      else if (tipo === "e") valor = null;
      else if (v !== undefined && v.trim() !== "") {
        const n = Number(v);
        valor = Number.isFinite(n) ? n : recortar(texto(v));
      }
      while (fila.length < col) fila.push(null);
      fila[col] = valor;
    }
    densas += fila.length + Math.max(0, r - filas.length);
    if (densas > MAX_CELDAS) throw new ErrorXlsx("el .xlsx tiene demasiadas celdas");
    while (filas.length < r) filas.push([]);
    filas[r] = fila;
  }
  return filas;
}

const vacia = (c: Celda) => c === null || (typeof c === "string" && c.trim() === "");

export interface Tabla {
  columnas: string[];
  filas: Array<Record<string, Celda>>;
}

/**
 * Tabla a partir de las filas de una hoja: la fila de encabezados es la primera, entre las 40
 * primeras, con la mayor cantidad de celdas de texto no vacías (mínimo 2) y sin números. Los
 * nombres repetidos se distinguen con el encabezado de grupo de la fila de arriba (celdas
 * combinadas: el texto más cercano a la izquierda) o con un sufijo `_2`, `_3`… Debajo, cada fila
 * no vacía es una fila de datos; las columnas sin encabezado se descartan.
 */
/** Índice de la fila de encabezados (la de más textos, sin números, en las primeras 40), o -1. */
export function indiceEncabezado(filas: Celda[][]): number {
  let iEnc = -1;
  let mejor = 1;
  for (let i = 0; i < Math.min(filas.length, 40); i++) {
    const f = filas[i] ?? [];
    if (f.some((c) => typeof c === "number")) continue;
    const n = f.filter((c) => typeof c === "string" && c.trim() !== "").length;
    if (n > mejor) {
      mejor = n;
      iEnc = i;
    }
  }
  return iEnc;
}

export function tablaDesdeFilas(filas: Celda[][]): Tabla {
  const iEnc = indiceEncabezado(filas);
  if (iEnc < 0) return { columnas: [], filas: [] };
  const enc = filas[iEnc] ?? [];
  const grupo = filas[iEnc - 1] ?? [];
  const brutos = enc.map((c) => (typeof c === "string" ? c.replace(/\s+/g, " ").trim() : ""));
  const nombres: string[] = [];
  const usados = new Map<string, number>();
  const emitidos = new Set<string>();
  brutos.forEach((nombre, i) => {
    if (!nombre) {
      nombres.push("");
      return;
    }
    const repetido = brutos.indexOf(nombre) !== i || brutos.lastIndexOf(nombre) !== i;
    let final = nombre;
    if (repetido) {
      let g = "";
      for (let j = i; j >= 0 && !g; j--) if (typeof grupo[j] === "string" && grupo[j]!.toString().trim()) g = grupo[j]!.toString().trim();
      if (g) final = `${recortar(g.replace(/\s+/g, " "), MAX_GRUPO_COLUMNA)} · ${nombre}`;
    }
    // Nombre de columna acotado ANTES de desambiguar: se repite en cada fila de la salida.
    final = recortar(final, MAX_NOMBRE_COLUMNA);
    // Desambiguar contra TODOS los nombres ya emitidos (también los generados `X_n`), para que dos
    // columnas nunca compartan clave y una no pise a la otra en la fila.
    let n = usados.get(final) ?? 0;
    let candidato: string;
    do {
      n++;
      candidato = n > 1 ? `${final}_${n}` : final;
    } while (emitidos.has(candidato));
    usados.set(final, n);
    emitidos.add(candidato);
    nombres.push(candidato);
  });
  const columnas = nombres.filter(Boolean);
  const datos: Array<Record<string, Celda>> = [];
  for (const f of filas.slice(iEnc + 1)) {
    if (!f || f.every(vacia)) continue;
    const o: Record<string, Celda> = {};
    nombres.forEach((n, i) => {
      if (n) Object.defineProperty(o, n, { value: f[i] ?? null, enumerable: true, writable: true, configurable: true });
    });
    if (Object.values(o).every(vacia)) continue;
    datos.push(o);
  }
  return { columnas, filas: datos };
}
