/**
 * `inventario_consultar_stock`: foto del stock, total y por bodega, de una lista de
 * códigos o de TODO el catálogo. Solo lectura.
 *
 * Con `codigos` no recorre el catálogo (una llamada de stock cada 200 códigos) y no trae
 * descripción. Sin `codigos` recorre el catálogo completo (`getArticulos`) y pide el stock
 * de a 200. Consultas reales en `docs/ficha-inventario.md`.
 */
import { z } from "zod";
import { definirAccion } from "../../nucleo/accion.js";
import { ErrorConCodigo } from "../../nucleo/ejecutor.js";
import {
  MAX_ARTICULOS_POR_LLAMADA,
  PANTALLA_INVENTARIO,
  BodegasNoIncluidas,
  NOTA_BODEGAS,
  PorBodega,
  capturarInventario,
  leerBodegas,
  validarBodega,
  filtrarBodega,
  recorrerCatalogo,
  stockPorBodega,
  type ArticuloCatalogo,
} from "./buscar-productos.js";

export const CodigoArticulo = z
  .string()
  .trim()
  .regex(/^[\w.\-/' ]{1,40}$/, "código con caracteres no permitidos (máximo 40)")
  .describe("Código del artículo (IDArticulo)");

const Fila = z.object({
  codigo: z.string().describe("Código del artículo (IDArticulo)"),
  descripcion: z.string().optional().describe("Descripción (solo cuando se recorre el catálogo, sin `codigos`)"),
  unidad: z.string().optional().describe("Unidad de medida (solo sin `codigos`)"),
  stockTotal: z.number().describe("Stock en las bodegas de venta (o en la bodega pedida)"),
  porBodega: PorBodega,
});

export default definirAccion({
  nombre: "inventario_consultar_stock",
  titulo: "Consultar stock",
  descripcion:
    "Foto del stock total y por bodega. Con `codigos` (hasta 200) consulta solo esos artículos; " +
    "sin `codigos` recorre TODO el catálogo (lento en catálogos grandes; usa `limite`). " +
    "Úsala para \"¿qué tengo en la Bodega Norte?\" o para cruzar stock con ventas o compras. Solo lectura. " +
    "Por defecto omite artículos sin stock. Devuelve como máximo `limiteAplicado` filas por llamada; si hay más, " +
    "marca `truncado: true` y trae `siguiente`: pásalo como `despuesDe` para la página siguiente. `totalFilas` dice cuántas hay en total." +
    NOTA_BODEGAS,
  dominio: "inventario",
  modo: "lectura",
  generacion: "angular-graphql",
  pantalla: PANTALLA_INVENTARIO,
  entrada: z.object({
    codigos: z
      .array(CodigoArticulo)
      .min(1)
      .max(MAX_ARTICULOS_POR_LLAMADA)
      .optional()
      .describe("Códigos de artículo (1 a 200). Sin esto, todo el catálogo"),
    bodega: z.string().min(1).max(100).optional().describe("Nombre o código de una bodega para ver solo su stock"),
    conStockCero: z.boolean().default(false).describe("Incluir artículos sin stock"),
    limite: z
      .number()
      .int()
      .min(1)
      .max(5000)
      .default(500)
      .describe("Máximo de filas a devolver (1-5000). El servidor puede tener un tope menor (`--max-filas`, 500 por omisión): mira `limiteAplicado`"),
    despuesDe: CodigoArticulo.optional().describe("Para paginar: el `siguiente` de la respuesta anterior. Devuelve las filas que vienen después de ese artículo"),
  }),
  salida: z.object({
    articulos: z.array(Fila).describe("Una fila por artículo"),
    totalStock: z.number().describe("Suma del stock de las filas de ESTA página (no del total si hay `siguiente`)"),
    totalFilas: z.number().describe("Filas que cumplen los filtros en todo lo recorrido (no solo en esta página)"),
    limiteAplicado: z.number().describe("Filas por página que se aplicaron: el menor entre `limite` y el tope del servidor"),
    siguiente: z.string().nullable().describe("Pásalo como `despuesDe` para la página siguiente; null si no quedan filas"),
    truncado: z.boolean().describe("true si quedan filas (ver `siguiente`) o no se recorrió todo el catálogo"),
    bodegasNoIncluidas: BodegasNoIncluidas,
    sinStockDeVenta: z
      .array(z.string())
      .describe(
        "Solo con `codigos`: los pedidos sin stock en las bodegas de venta. Pueden no existir en el ERP o tener stock solo en `bodegasNoIncluidas`: " +
          "no digas que no hay stock sin revisarlos con inventario_informe_inventario",
      ),
  }),
  ejemplos: [
    { entrada: { bodega: "Bodega Norte" }, descripcion: "Todo lo que hay en la Bodega Norte" },
    { entrada: { codigos: ["ART-0001", "ART-0002"], conStockCero: true }, descripcion: "Stock de dos artículos" },
  ],
  entradaVerificacion: { limite: 5, conStockCero: true },
  timeoutMs: 300_000,
  async ejecutar(ctx, { codigos, bodega, conStockCero, limite, despuesDe }) {
    const tope = Math.min(limite, ctx.maxFilas);
    const { cl, bodegas: apiBodegas } = await capturarInventario(ctx, { cl: !codigos, bodegas: true });
    const bodegasEmpresa = await leerBodegas(apiBodegas!);
    const codigoBodega = validarBodega(bodega, bodegasEmpresa);

    let catalogo: ArticuloCatalogo[] = [];
    let incompleto = false;
    if (codigos) {
      catalogo = [...new Set(codigos)].map((c) => ({ IDArticulo: c }));
    } else {
      ({ incompleto } = await recorrerCatalogo(cl!, (a) => catalogo.push(a)));
    }
    const stock = await stockPorBodega(apiBodegas!, catalogo.map((a) => a.IDArticulo));

    let inicio = 0;
    if (despuesDe !== undefined) {
      const i = catalogo.findIndex((a) => a.IDArticulo === despuesDe);
      if (i < 0) throw new ErrorConCodigo("entrada_invalida", "`despuesDe` no es un artículo de esta consulta: usa el `siguiente` de la respuesta anterior, con los mismos filtros.");
      inicio = i + 1;
    }

    const articulos: Array<z.input<typeof Fila>> = [];
    let totalFilas = 0;
    let siguiente: string | null = null;
    for (const [i, a] of catalogo.entries()) {
      const s = filtrarBodega(stock.get(a.IDArticulo) ?? { total: 0, bodegas: [] }, codigoBodega);
      if (!conStockCero && s.total <= 0) continue;
      totalFilas++;
      if (i < inicio) continue;
      if (articulos.length === tope) {
        siguiente ??= articulos[articulos.length - 1]!.codigo;
        continue;
      }
      articulos.push({
        codigo: a.IDArticulo,
        ...(codigos ? {} : { descripcion: a.Descripcion ?? "", unidad: a.UniMed ?? "" }),
        stockTotal: s.total,
        porBodega: s.bodegas,
      });
    }
    return {
      articulos,
      totalStock: articulos.reduce((t, a) => t + a.stockTotal, 0),
      totalFilas,
      limiteAplicado: tope,
      siguiente,
      truncado: siguiente !== null || incompleto,
      bodegasNoIncluidas: bodegasEmpresa.noIncluidas,
      sinStockDeVenta: codigos ? catalogo.filter((a) => (stock.get(a.IDArticulo)?.total ?? 0) <= 0).map((a) => a.IDArticulo) : [],
    };
  },
});
