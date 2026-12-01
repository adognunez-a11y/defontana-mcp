/**
 * RESERVA, solo mock: la primera versión de búsqueda de productos, escrita sobre una HIPÓTESIS
 * de la API (no coincide con el ERP real). Se conserva porque muchos tests de navegación del
 * núcleo la usan con la pantalla "Inventario › Artículos". La acción pública es
 * `src/acciones/inventario/buscar-productos.ts`.
 *
 * `inventario_hipotesis_articulos`: busca artículos por código o texto y
 * devuelve el stock por bodega. Solo lectura.
 *
 * Técnica red: abre Inventario › Artículos con el menú, captura la request
 * GraphQL del módulo y consulta (1) el maestro de artículos, por páginas, y
 * (2) el stock por bodega de cada página en una sola llamada.
 */
import { z } from "zod";
import { definirAccion, type RequestCapturada } from "../../../../src/nucleo/accion.js";
import { limpiarCodigo, normalizarTexto } from "../../../../src/nucleo/parseo.js";

const HASH = "#/inventario/articulos";
const TAMANO_PAGINA = 50;
/** Tope de páginas del maestro por llamada (rate limit: cada página son 2 llamadas). */
const MAX_PAGINAS = 10;

const esApiInventario = (r: RequestCapturada) =>
  /\/graphql\/inventario(\?|$)/.test(r.url) || /\bgetArticulos\b/.test(r.post ?? "");

export const CONSULTA_ARTICULOS = `query BuscarArticulos($filtro: String!, $pagina: Int, $tamano: Int) {
  getArticulos(filtro: $filtro, pagina: $pagina, tamano: $tamano) {
    items { codigo descripcion unidad categoria costoVigente }
    total
  }
}`;

export const CONSULTA_STOCK = `query StockArticulos($codigos: [String!]!) {
  getStockArticulos(codigos: $codigos) { codigo bodegas { idBodega nombreBodega stock } }
}`;

const RespuestaArticulos = z.object({
  getArticulos: z.object({
    items: z.array(
      z.object({
        codigo: z.string(),
        descripcion: z.string(),
        unidad: z.string().nullish(),
        categoria: z.string().nullish(),
        costoVigente: z.number().nullish(),
      }),
    ),
    total: z.number().int(),
  }),
});

const RespuestaStock = z.object({
  getStockArticulos: z.array(
    z.object({
      codigo: z.string(),
      bodegas: z.array(z.object({ idBodega: z.string().nullish(), nombreBodega: z.string(), stock: z.number() })),
    }),
  ),
});

const Articulo = z.object({
  codigo: z.string().describe("Código del artículo"),
  descripcion: z.string().describe("Descripción del artículo"),
  unidad: z.string().describe("Unidad de medida, p. ej. UN"),
  categoria: z.string().optional().describe("Categoría del artículo"),
  stockTotal: z.number().describe("Stock total (o de la bodega pedida)"),
  porBodega: z
    .array(z.object({ bodega: z.string().describe("Nombre de la bodega"), stock: z.number().describe("Stock en esa bodega") }))
    .describe("Stock por bodega"),
  costoUnitario: z.number().optional().describe("Costo unitario vigente en CLP"),
});

export default definirAccion({
  nombre: "inventario_hipotesis_articulos",
  titulo: "Buscar productos (hipótesis, solo mock)",
  descripcion:
    "Busca artículos por código exacto o parte de la descripción y devuelve el stock por bodega. " +
    "Úsala para preguntas como \"¿cuánto stock queda de pernos y en qué bodega?\". Solo lectura. " +
    "Por defecto omite artículos sin stock. Devuelve como máximo `limite` artículos; si hay más, marca `truncado: true`.",
  dominio: "inventario",
  modo: "lectura",
  generacion: "angular-graphql",
  pantalla: "Inventario › Artículos",
  entrada: z.object({
    texto: z.string().trim().min(2).max(100).describe("Código exacto o parte de la descripción (mínimo 2 caracteres)"),
    bodega: z.string().min(1).optional().describe("Nombre de una bodega para ver solo su stock, p. ej. Bodega Central"),
    conStockCero: z.boolean().default(false).describe("Incluir artículos sin stock"),
    limite: z.number().int().min(1).max(100).default(20).describe("Máximo de artículos a devolver (1-100)"),
  }),
  salida: z.object({
    articulos: z.array(Articulo).describe("Artículos encontrados, en el orden del maestro"),
    truncado: z.boolean().describe("true si había más artículos que el límite"),
  }),
  ejemplos: [{ entrada: { texto: "perno" }, descripcion: "Stock de pernos en todas las bodegas" }],
  entradaVerificacion: { texto: "de", limite: 5 },
  async ejecutar(ctx, { texto, bodega, conStockCero, limite }) {
    const tope = Math.min(limite, ctx.maxFilas);
    const api = await ctx.red.capturar(HASH, esApiInventario);
    const bodegaBuscada = bodega ? normalizarTexto(bodega) : null;
    const salida: Array<z.input<typeof Articulo>> = [];
    let hayMas = false;

    for (let pagina = 1; pagina <= MAX_PAGINAS && !hayMas; pagina++) {
      const ra = RespuestaArticulos.safeParse(
        await api.graphql(CONSULTA_ARTICULOS, { filtro: texto, pagina, tamano: TAMANO_PAGINA }),
      );
      if (!ra.success) throw new Error("La API de artículos cambió de forma (no coincide con lo esperado).");
      const { items, total } = ra.data.getArticulos;
      if (!items.length) break;

      const rs = RespuestaStock.safeParse(await api.graphql(CONSULTA_STOCK, { codigos: items.map((a) => a.codigo) }));
      if (!rs.success) throw new Error("La API de stock cambió de forma (no coincide con lo esperado).");
      const stock = new Map(rs.data.getStockArticulos.map((s) => [s.codigo, s.bodegas]));

      for (const a of items) {
        const bodegas = (stock.get(a.codigo) ?? []).filter(
          (b) => !bodegaBuscada || normalizarTexto(b.nombreBodega) === bodegaBuscada,
        );
        const stockTotal = bodegas.reduce((s, b) => s + b.stock, 0);
        if (!conStockCero && stockTotal <= 0) continue;
        if (salida.length === tope) {
          hayMas = true;
          break;
        }
        salida.push({
          codigo: limpiarCodigo(a.codigo),
          descripcion: a.descripcion,
          unidad: a.unidad ?? "",
          ...(a.categoria ? { categoria: a.categoria } : {}),
          stockTotal,
          porBodega: bodegas.map((b) => ({ bodega: b.nombreBodega, stock: b.stock })),
          ...(a.costoVigente == null ? {} : { costoUnitario: a.costoVigente }),
        });
      }
      if (pagina * TAMANO_PAGINA >= total) break;
      if (pagina === MAX_PAGINAS) hayMas = true;
    }
    return { articulos: salida, truncado: hayMas };
  },
});
