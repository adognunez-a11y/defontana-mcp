/**
 * `inventario_buscar_productos`: busca artículos por código (completo o una parte) o parte de la
 * descripción y devuelve el stock total y por bodega. Solo lectura.
 *
 * Técnica red, con las consultas REALES de `docs/ficha-inventario.md`:
 * abre Inventario › Listado de Documentos con el menú y captura el token de sus dos
 * APIs (`inventario-cl`: catálogo; `inventario-bodegas`: stock). El catálogo
 * (`getArticulos`) no filtra por texto: se pagina con `nextToken` y se filtra acá.
 *
 * Este archivo también exporta lo que comparte con `consultar-stock.ts`.
 */
import { z } from "zod";
import { definirAccion, type ApiCapturada, type Contexto, type RequestCapturada } from "../../nucleo/accion.js";
import { ErrorConCodigo } from "../../nucleo/ejecutor.js";
import { normalizarTexto } from "../../nucleo/parseo.js";

/** Pantalla que pide las dos APIs de inventario al abrirse (hash real). */
export const HASH_INVENTARIO = "#/Inventario/Inventario/ListadoDocumentos";
export const PANTALLA_INVENTARIO = "Inventario › Listado de Documentos";

/** Host y ruta de una URL; `null` si no es http(s) válida. */
export function hostYRuta(url: string): { host: string; ruta: string } | null {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return { host: u.hostname.toLowerCase(), ruta: u.pathname };
  } catch {
    return null;
  }
}
const esLoopback = (host: string) => host === "127.0.0.1" || host === "localhost";

/**
 * ¿La request va a la API `servicio` de Defontana? En el ERP: host `sls-<servicio>-prod.defontana.com`,
 * por https. En el mock (solo loopback): ruta `/graphql/<servicio>`. Nunca por texto suelto en la
 * query o en otro host (hallazgo 3 de la revisión independiente).
 */
function esServicio(r: RequestCapturada, servicio: string): boolean {
  const u = hostYRuta(r.url);
  if (!u || !r.headers["authorization"]) return false;
  if (u.host === `sls-${servicio}-prod.defontana.com` && r.url.startsWith("https://")) return true;
  return esLoopback(u.host) && u.ruta === `/graphql/${servicio}`;
}

/** API de catálogo, costos y documentos (`sls-inventario-cl-prod`; en el mock, `/graphql/inventario-cl`). */
export const esApiInventarioCl = (r: RequestCapturada) => esServicio(r, "inventario-cl");
/** API de stock (`sls-inventario-bodegas-prod`; en el mock, `/graphql/inventario-bodegas`). */
export const esApiInventarioBodegas = (r: RequestCapturada) => esServicio(r, "inventario-bodegas");

/** Tope de artículos por llamada de stock o costos (el mismo del ERP probado). */
export const MAX_ARTICULOS_POR_LLAMADA = 200;
/** Tope de artículos del catálogo que se recorren en una llamada a la acción. */
export const MAX_CATALOGO = 20_000;
/** Tope de páginas del catálogo por llamada (aunque cada página traiga pocos artículos). */
export const MAX_PAGINAS_CATALOGO = 400;

export const CONSULTA_ARTICULOS =
  "query Articulos($nextToken: String) { getArticulos(nextToken: $nextToken) { totalRows nextToken items { IDArticulo Descripcion UniMed PrecioVenta } } }";

/** Bodegas de la empresa con su marca de venta (API inventario-bodegas, verificada con la sonda de 2026-11-30). */
export const CONSULTA_BODEGAS = "query { getBodegas { items { IDBodega Descripcion Activa DisponibleVta } } }";

export const CONSULTA_STOCK_BODEGAS =
  "query StockBodegas($input: GetStockBodegasArticulosInput!) { getStockBodegasArticulos(input: $input) { items { IDArticulo detailStock stowageWithStock { code name saleAvailable amount } } } }";

/** Número que el ERP puede mandar como texto. */
export const NumeroApi = z.union([z.number(), z.string().regex(/^-?\d+(\.\d+)?$/).transform(Number)]);
/** Texto que el ERP puede mandar como número (folios, series). */
export const TextoApi = z.union([z.string(), z.number().transform(String)]);

/** `AAAA-MM-DD` desde una fecha ISO (con o sin hora UTC); si no es ISO, se deja tal cual. */
export function fechaCorta(v: string | null | undefined): string | undefined {
  if (!v) return undefined;
  return /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : v;
}

function valorEn(valor: unknown, ruta: ReadonlyArray<PropertyKey>): unknown {
  let v: unknown = valor;
  for (const k of ruta) {
    if (v == null || typeof v !== "object") return undefined;
    v = (v as Record<PropertyKey, unknown>)[k];
  }
  return v;
}

/**
 * Patrón de un texto sin su contenido: cada grupo de dígitos es `9`, cada grupo de letras es `A`,
 * se dejan solo los signos `.,-+$% ` y el resto es `?`; el último grupo tras `.` o `,` muestra solo su largo
 * (`d` por dígito, hasta 4); tope de 20 caracteres. "$ 1.234,50" → "$ 9.9,dd".
 */
export function patronTexto(t: string): string {
  // El último grupo de dígitos tras un separador muestra su LARGO (miles o decimales), nunca sus dígitos.
  const fin = /[.,](\d+)\D*$/.exec(t);
  const base = fin ? t.slice(0, fin.index + 1) : t;
  const cola = fin ? "d".repeat(Math.min(fin[1]!.length, 4)) + t.slice(fin.index + 1 + fin[1]!.length) : "";
  return (base
    .replace(/\d+/g, "9")
    .replace(/\p{L}+/gu, "A")
    .replace(/[^9A.,\-+$% ]/g, "?") + cola.replace(/[^d.,\-+$% ]/g, "?"))
    .slice(0, 20);
}

/** Tipo (nunca el valor) de lo que hay en `ruta` dentro de `valor`. */
function tipoEn(valor: unknown, ruta: ReadonlyArray<PropertyKey>): string {
  let v: unknown = valor;
  for (const k of ruta) {
    if (v == null || typeof v !== "object") return "ausente";
    v = (v as Record<PropertyKey, unknown>)[k];
  }
  if (v === null) return "null";
  if (v === undefined) return "ausente";
  return Array.isArray(v) ? "array" : typeof v;
}

/**
 * Dónde no calzó la respuesta: ruta del campo según el esquema (los índices de lista se colapsan a
 * `[]`), lo que se esperaba y el TIPO que llegó. Nunca el valor: el mensaje de zod no se usa.
 */
export function detalleForma(error: z.ZodError, valor: unknown): string {
  const issue = error.issues[0];
  if (!issue) return "";
  const ruta = issue.path.map((k) => (typeof k === "number" ? "[]" : `.${String(k)}`)).join("").replace(/^\./, "") || "(raíz)";
  const esperado =
    "expected" in issue && typeof issue.expected === "string" ? issue.expected : issue.code === "invalid_union" ? "otra forma" : issue.code;
  const extra = error.issues.length > 1 ? `; ${error.issues.length - 1} problema(s) más` : "";
  const tipo = tipoEn(valor, issue.path);
  let patron = "";
  if (tipo === "string") {
    // Patrones distintos entre todos los problemas del mismo campo, con cuántas veces aparece cada uno.
    const clave = (p: ReadonlyArray<PropertyKey>) => p.map((k) => (typeof k === "number" ? "[]" : String(k))).join(".");
    const conteo = new Map<string, number>();
    for (const i of error.issues) {
      if (clave(i.path) !== clave(issue.path)) continue;
      const v = valorEn(valor, i.path);
      if (typeof v !== "string") continue;
      const pt = patronTexto(v);
      conteo.set(pt, (conteo.get(pt) ?? 0) + 1);
    }
    const lista = [...conteo].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([pt, n]) => `"${pt}"×${n}`);
    patron = `, patrones ${lista.join(" ")}`;
  }
  return ` Campo: ${ruta} (se esperaba ${esperado}, llegó ${tipo}${patron}${extra}).`;
}

export function formaInesperada(api: string, error?: z.ZodError, valor?: unknown): ErrorConCodigo {
  const detalle = error ? detalleForma(error, valor) : "";
  return new ErrorConCodigo("fallo", `La API de ${api} cambió de forma (no coincide con lo esperado).${detalle}`, "respuesta_api_inesperada");
}

const RespuestaArticulos = z.object({
  getArticulos: z.object({
    totalRows: NumeroApi.nullish(),
    nextToken: z.string().nullish(),
    items: z.array(
      z.object({
        IDArticulo: TextoApi,
        Descripcion: z.string().nullish(),
        UniMed: z.string().nullish(),
        PrecioVenta: NumeroApi.nullish(),
      }),
    ),
  }),
});
export type ArticuloCatalogo = z.output<typeof RespuestaArticulos>["getArticulos"]["items"][number];

const RespuestaStockBodegas = z.object({
  getStockBodegasArticulos: z.object({
    items: z.array(
      z.object({
        IDArticulo: TextoApi,
        detailStock: NumeroApi.nullish(),
        stowageWithStock: z
          .array(
            z.object({
              code: TextoApi.nullish(),
              name: z.string().nullish(),
              saleAvailable: z.union([z.boolean(), z.number(), z.string()]).nullish(),
              amount: NumeroApi.nullish(),
            }),
          )
          .nullish(),
      }),
    ),
  }),
});

export interface StockArticulo {
  total: number;
  bodegas: Array<{ codigo: string; bodega: string; stock: number }>;
}

const RespuestaBodegas = z.object({
  getBodegas: z.object({
    items: z.array(
      z.object({
        IDBodega: TextoApi,
        Descripcion: z.string().nullish(),
        Activa: z.boolean().nullish(),
        DisponibleVta: z.boolean().nullish(),
      }),
    ),
  }),
});

export interface Bodegas {
  /** Bodegas activas que las APIs de stock SÍ cuentan (disponibles para la venta). */
  deVenta: Array<{ codigo: string; bodega: string }>;
  /** Bodegas activas que las APIs de stock NO cuentan (p. ej. producción): su stock no está en estas acciones. */
  noIncluidas: Array<{ codigo: string; bodega: string }>;
}

/**
 * Bodegas de la empresa. En el ERP real `getStockArticulos` y `getStockBodegasArticulos` solo
 * cuentan las bodegas con `DisponibleVta` (sonda de 2026-11-30): las demás quedan fuera del total.
 */
export async function leerBodegas(api: ApiCapturada): Promise<Bodegas> {
  const r = RespuestaBodegas.safeParse(await api.graphql(CONSULTA_BODEGAS));
  if (!r.success) throw formaInesperada("bodegas");
  const activas = r.data.getBodegas.items
    .filter((b) => b.Activa !== false)
    .map((b) => ({ codigo: b.IDBodega, bodega: b.Descripcion ?? "", deVenta: b.DisponibleVta !== false }));
  return {
    deVenta: activas.filter((b) => b.deVenta).map(({ codigo, bodega }) => ({ codigo, bodega })),
    noIncluidas: activas.filter((b) => !b.deVenta).map(({ codigo, bodega }) => ({ codigo, bodega })),
  };
}

type Bodega = { codigo: string; bodega: string };

/**
 * Busca una bodega por código o nombre, sin distinguir mayúsculas ni tildes. Si no calza exacto,
 * acepta una parte del nombre siempre que sea de una sola bodega ("central" → "Bodega Central").
 */
export function buscarBodega(texto: string, lista: readonly Bodega[]): Bodega {
  const n = normalizarTexto(texto);
  const exacta = lista.find((x) => normalizarTexto(x.codigo) === n || normalizarTexto(x.bodega) === n);
  if (exacta) return exacta;
  const parciales = n ? lista.filter((x) => normalizarTexto(x.bodega).includes(n) || normalizarTexto(x.codigo).includes(n)) : [];
  if (parciales.length === 1) return parciales[0]!;
  const nombres = (l: readonly Bodega[]) => l.map((x) => `${x.bodega} (${x.codigo})`).join(", ");
  if (parciales.length > 1) throw new ErrorConCodigo("entrada_invalida", `"${texto}" calza con varias bodegas: ${nombres(parciales)}. Usa el código.`);
  throw new ErrorConCodigo("entrada_invalida", `No hay una bodega "${texto}". Bodegas: ${nombres(lista)}.`);
}

/**
 * Valida el filtro de bodega contra las bodegas reales y devuelve su código. Error claro si no
 * existe, es ambigua o no es de venta.
 */
export function validarBodega(bodega: string | undefined, b: Bodegas): string | undefined {
  if (bodega === undefined) return undefined;
  const encontrada = buscarBodega(bodega, [...b.deVenta, ...b.noIncluidas]);
  if (b.noIncluidas.includes(encontrada)) {
    throw new ErrorConCodigo(
      "entrada_invalida",
      `La bodega "${encontrada.bodega || encontrada.codigo}" no es de venta y Defontana no la cuenta en esta consulta de stock. ` +
        `Usa inventario_informe_inventario con bodegas: ["${encontrada.codigo}"].`,
    );
  }
  return encontrada.codigo;
}

/**
 * Bodegas de un informe de Mis Informes, por código o nombre, traducidas a sus códigos. Los
 * informes sí ven todas las bodegas, también las que no son de venta.
 */
export async function resolverBodegasInforme(ctx: Contexto, bodegas: readonly string[]): Promise<string[]> {
  const { bodegas: api } = await capturarInventario(ctx, { bodegas: true });
  const b = await leerBodegas(api!);
  return [...new Set(bodegas.map((x) => buscarBodega(x, [...b.deVenta, ...b.noIncluidas]).codigo))];
}

/** Nota común: qué stock entregan estas acciones. */
export const NOTA_BODEGAS =
  " El stock es solo el de las bodegas disponibles para la venta: así lo entrega Defontana en esta consulta. " +
  "Las bodegas que no cuentan (p. ej. producción) van en `bodegasNoIncluidas`; para su stock usa inventario_informe_inventario.";

/** Abre la pantalla y captura las APIs pedidas (una navegación por API). */
export async function capturarInventario(ctx: Contexto, apis: { cl?: boolean; bodegas?: boolean }) {
  const cl = apis.cl ? await ctx.red.capturar(HASH_INVENTARIO, esApiInventarioCl) : null;
  const bodegas = apis.bodegas ? await ctx.red.capturar(HASH_INVENTARIO, esApiInventarioBodegas) : null;
  return { cl, bodegas };
}

/**
 * Recorre el catálogo por páginas (`nextToken`). `parar` decide cortar antes (p. ej. cuando ya
 * hay suficientes coincidencias). Devuelve si quedó catálogo sin recorrer.
 */
export async function recorrerCatalogo(
  api: ApiCapturada,
  alArticulo: (a: ArticuloCatalogo) => void,
  parar: () => boolean = () => false,
): Promise<{ incompleto: boolean; leidos: number }> {
  let nextToken: string | null = null;
  let leidos = 0;
  const vistos = new Set<string>();
  for (let pagina = 0; ; pagina++) {
    const r = RespuestaArticulos.safeParse(await api.graphql(CONSULTA_ARTICULOS, { nextToken }));
    if (!r.success) throw formaInesperada("artículos");
    const { items, nextToken: siguiente } = r.data.getArticulos;
    for (const a of items) alArticulo(a);
    leidos += items.length;
    nextToken = siguiente || null;
    if (!nextToken) return { incompleto: false, leidos };
    // La API no avanza (token repetido o página vacía con token): se corta, nunca se itera sin fin.
    if (vistos.has(nextToken) || items.length === 0) throw formaInesperada("artículos (la paginación no avanza)");
    vistos.add(nextToken);
    if (parar() || leidos >= MAX_CATALOGO || pagina + 1 >= MAX_PAGINAS_CATALOGO) return { incompleto: true, leidos };
  }
}

/** Stock total y por bodega, de a 200 artículos por llamada. */
export async function stockPorBodega(api: ApiCapturada, ids: readonly string[]): Promise<Map<string, StockArticulo>> {
  const salida = new Map<string, StockArticulo>();
  for (let i = 0; i < ids.length; i += MAX_ARTICULOS_POR_LLAMADA) {
    const lote = ids.slice(i, i + MAX_ARTICULOS_POR_LLAMADA);
    const r = RespuestaStockBodegas.safeParse(await api.graphql(CONSULTA_STOCK_BODEGAS, { input: { articulos: lote } }));
    if (!r.success) throw formaInesperada("stock");
    for (const it of r.data.getStockBodegasArticulos.items) {
      const bodegas = (it.stowageWithStock ?? []).map((b) => ({ codigo: b.code ?? "", bodega: b.name ?? "", stock: b.amount ?? 0 }));
      salida.set(it.IDArticulo, { total: it.detailStock ?? bodegas.reduce((s, b) => s + b.stock, 0), bodegas });
    }
  }
  return salida;
}

/** Deja solo la bodega pedida (por nombre o código, sin mayúsculas ni tildes). */
export function filtrarBodega(s: StockArticulo, bodega: string | undefined): StockArticulo {
  if (!bodega) return s;
  const b = normalizarTexto(bodega);
  const bodegas = s.bodegas.filter((x) => normalizarTexto(x.bodega) === b || normalizarTexto(x.codigo) === b);
  return { total: bodegas.reduce((t, x) => t + x.stock, 0), bodegas };
}

export const PorBodega = z
  .array(
    z.object({
      codigo: z.string().describe("Código de la bodega"),
      bodega: z.string().describe("Nombre de la bodega"),
      stock: z.number().describe("Stock en esa bodega"),
    }),
  )
  .describe("Stock por bodega (solo bodegas de venta con stock)");

export const BodegasNoIncluidas = z
  .array(z.object({ codigo: z.string().describe("Código de la bodega"), bodega: z.string().describe("Nombre de la bodega") }))
  .describe("Bodegas activas que NO están en estos totales (no son de venta, p. ej. producción). Para su stock: inventario_informe_inventario");

const Articulo = z.object({
  codigo: z.string().describe("Código del artículo (IDArticulo)"),
  descripcion: z.string().describe("Descripción del artículo"),
  unidad: z.string().describe("Unidad de medida, p. ej. UN"),
  precioVenta: z.number().optional().describe("Precio de venta del maestro, en CLP"),
  stockTotal: z.number().describe("Stock en las bodegas de venta (o en la bodega pedida)"),
  porBodega: PorBodega,
});

/** Tope de coincidencias que se guardan mientras se recorre el catálogo. */
const MAX_COINCIDENCIAS = 500;

export default definirAccion({
  nombre: "inventario_buscar_productos",
  titulo: "Buscar productos y stock",
  descripcion:
    "Busca artículos por código (completo o una parte) o por parte de la descripción y devuelve el stock total y por bodega. " +
    "Úsala para preguntas como \"¿cuánto stock queda de pernos y en qué bodega?\". Solo lectura. " +
    "Recorre el catálogo completo del ERP (puede tardar en catálogos grandes). Por defecto omite artículos sin stock. " +
    "Devuelve como máximo `limite` artículos; si hay más, marca `truncado: true`. " +
    "Para el costo usa inventario_consultar_costos." +
    NOTA_BODEGAS,
  dominio: "inventario",
  modo: "lectura",
  generacion: "angular-graphql",
  pantalla: PANTALLA_INVENTARIO,
  entrada: z.object({
    texto: z.string().trim().min(2).max(100).describe("Código (completo o una parte) o parte de la descripción (mínimo 2 caracteres)"),
    bodega: z.string().min(1).max(100).optional().describe("Nombre o código de una bodega para ver solo su stock"),
    conStockCero: z.boolean().default(false).describe("Incluir artículos sin stock"),
    limite: z.number().int().min(1).max(100).default(20).describe("Máximo de artículos a devolver (1-100)"),
  }),
  salida: z.object({
    articulos: z.array(Articulo).describe("Artículos encontrados: primero el de código exacto (si hay), luego el resto en el orden del catálogo"),
    truncado: z.boolean().describe("true si había más artículos que el límite o no se recorrió todo el catálogo"),
    bodegasNoIncluidas: BodegasNoIncluidas,
  }),
  ejemplos: [{ entrada: { texto: "perno" }, descripcion: "Stock de pernos en todas las bodegas" }],
  entradaVerificacion: { texto: "de", limite: 5, conStockCero: true },
  async ejecutar(ctx, { texto, bodega, conStockCero, limite }) {
    const tope = Math.min(limite, ctx.maxFilas);
    const { cl, bodegas: apiBodegas } = await capturarInventario(ctx, { cl: true, bodegas: true });
    const bodegasEmpresa = await leerBodegas(apiBodegas!);
    const codigoBodega = validarBodega(bodega, bodegasEmpresa);
    const buscado = normalizarTexto(texto);
    const coincidencias: ArticuloCatalogo[] = [];
    const { incompleto } = await recorrerCatalogo(
      cl!,
      (a) => {
        const codigo = normalizarTexto(a.IDArticulo);
        if (codigo === buscado) coincidencias.unshift(a);
        else if (codigo.includes(buscado) || normalizarTexto(a.Descripcion ?? "").includes(buscado)) coincidencias.push(a);
      },
      () => coincidencias.length >= MAX_COINCIDENCIAS,
    );
    const stock = coincidencias.length ? await stockPorBodega(apiBodegas!, coincidencias.map((a) => a.IDArticulo)) : new Map();

    const articulos: Array<z.input<typeof Articulo>> = [];
    let truncado = incompleto;
    for (const a of coincidencias) {
      const s = filtrarBodega(stock.get(a.IDArticulo) ?? { total: 0, bodegas: [] }, codigoBodega);
      if (!conStockCero && s.total <= 0) continue;
      if (articulos.length === tope) {
        truncado = true;
        break;
      }
      articulos.push({
        codigo: a.IDArticulo,
        descripcion: a.Descripcion ?? "",
        unidad: a.UniMed ?? "",
        ...(a.PrecioVenta == null ? {} : { precioVenta: a.PrecioVenta }),
        stockTotal: s.total,
        porBodega: s.bodegas,
      });
    }
    return { articulos, truncado, bodegasNoIncluidas: bodegasEmpresa.noIncluidas };
  },
});
