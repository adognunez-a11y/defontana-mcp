/**
 * `inventario_consultar_costos`: costo vigente y última compra de una lista de
 * artículos (`getCostosArticulos`, API inventario-cl). Solo lectura.
 * Consulta real en `docs/ficha-inventario.md`.
 */
import { z } from "zod";
import { definirAccion } from "../../nucleo/accion.js";
import { Fecha } from "../../nucleo/parseo.js";
import {
  HASH_INVENTARIO,
  MAX_ARTICULOS_POR_LLAMADA,
  NumeroApi,
  PANTALLA_INVENTARIO,
  TextoApi,
  esApiInventarioCl,
  fechaCorta,
  formaInesperada,
} from "./buscar-productos.js";
import { CodigoArticulo } from "./consultar-stock.js";

export const CONSULTA_COSTOS =
  "query Costos($input: GetCostosArticulosInput!) { getCostosArticulos(input: $input) { items { IDArticulo descripcion costoVigente precioUltimaCompra fechaUltimaCompra tipoDocCompra folioCompra tipoDocRef folioDocRef } } }";

const RespuestaCostos = z.object({
  getCostosArticulos: z.object({
    items: z.array(
      z.object({
        IDArticulo: TextoApi,
        descripcion: z.string().nullish(),
        costoVigente: NumeroApi.nullish(),
        precioUltimaCompra: NumeroApi.nullish(),
        fechaUltimaCompra: z.string().nullish(),
        tipoDocCompra: TextoApi.nullish(),
        folioCompra: TextoApi.nullish(),
        tipoDocRef: TextoApi.nullish(),
        folioDocRef: TextoApi.nullish(),
      }),
    ),
  }),
});

const Documento = z.object({ tipo: z.string().describe("Tipo de documento"), folio: z.string().describe("Folio") });

const Costo = z.object({
  codigo: z.string().describe("Código del artículo (IDArticulo)"),
  descripcion: z.string().optional().describe("Descripción del artículo"),
  costoVigente: z.number().optional().describe("Costo unitario vigente, en CLP"),
  ultimaCompra: z
    .object({
      precio: z.number().optional().describe("Precio unitario de la última compra, en CLP"),
      fecha: z.string().optional().describe("Fecha de la última compra (AAAA-MM-DD)"),
      documento: Documento.optional().describe("Documento de compra"),
      referencia: Documento.optional().describe("Documento de referencia (p. ej. la OC)"),
    })
    .optional()
    .describe("Última compra registrada; no viene si el artículo nunca se compró"),
});

const doc = (tipo: string | null | undefined, folio: string | null | undefined) =>
  tipo && folio ? { documento: { tipo, folio } } : {};

export default definirAccion({
  nombre: "inventario_consultar_costos",
  titulo: "Consultar costos",
  descripcion:
    "Costo unitario vigente y última compra (precio, fecha y documento) de hasta 200 artículos. " +
    "Úsala para \"¿cuánto me cuesta el perno?\" o para valorizar stock. Con `fecha`, el costo a esa fecha. Solo lectura. " +
    "Los artículos para los que el ERP no devuelve costo no aparecen en `costos` y van en `sinCosto`.",
  dominio: "inventario",
  modo: "lectura",
  generacion: "angular-graphql",
  pantalla: PANTALLA_INVENTARIO,
  entrada: z.object({
    codigos: z.array(CodigoArticulo).min(1).max(MAX_ARTICULOS_POR_LLAMADA).describe("Códigos de artículo (1 a 200)"),
    fecha: Fecha.optional().describe("Costo a esta fecha (AAAA-MM-DD). Por defecto, el vigente"),
  }),
  salida: z.object({
    costos: z.array(Costo).describe("Una fila por artículo encontrado"),
    sinCosto: z.array(z.string()).describe("Códigos pedidos sin costo en el ERP: puede que no existan o que existan sin costo registrado (pueden tener stock)"),
    truncado: z.boolean().describe("Siempre false: la entrada ya limita a 200 artículos"),
  }),
  ejemplos: [{ entrada: { codigos: ["ART-0001"] }, descripcion: "Costo y última compra de un artículo" }],
  // Código ficticio: en el ERP real lo esperable es 0 filas; verifica captura y forma del sobre.
  entradaVerificacion: { codigos: ["ART-0001"] },
  async ejecutar(ctx, { codigos, fecha }) {
    const api = await ctx.red.capturar(HASH_INVENTARIO, esApiInventarioCl);
    const pedidos = [...new Set(codigos)];
    const r = RespuestaCostos.safeParse(
      await api.graphql(CONSULTA_COSTOS, { input: { articulos: pedidos, ...(fecha ? { fecha } : {}) } }),
    );
    if (!r.success) throw formaInesperada("costos");
    const costos = r.data.getCostosArticulos.items.map((c) => {
      const ultima = {
        ...(c.precioUltimaCompra == null ? {} : { precio: c.precioUltimaCompra }),
        ...(c.fechaUltimaCompra ? { fecha: fechaCorta(c.fechaUltimaCompra) } : {}),
        ...doc(c.tipoDocCompra, c.folioCompra),
        ...(c.tipoDocRef && c.folioDocRef ? { referencia: { tipo: c.tipoDocRef, folio: c.folioDocRef } } : {}),
      };
      return {
        codigo: c.IDArticulo,
        ...(c.descripcion ? { descripcion: c.descripcion } : {}),
        ...(c.costoVigente == null ? {} : { costoVigente: c.costoVigente }),
        ...(Object.keys(ultima).length ? { ultimaCompra: ultima } : {}),
      };
    });
    const devueltos = new Set(costos.map((c) => c.codigo));
    return { costos, sinCosto: pedidos.filter((c) => !devueltos.has(c)), truncado: false };
  },
});
