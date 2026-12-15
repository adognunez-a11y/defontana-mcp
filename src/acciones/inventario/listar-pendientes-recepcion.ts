/**
 * `inventario_listar_pendientes_recepcion`: líneas de órdenes de compra que faltan
 * por recibir, por artículo. Solo lectura.
 *
 * Usa `getOCsPendientesRecepcionForInventory` de la API de órdenes de compra, con el token
 * de Compras › Orden de Compra › Mis Documentos. El ERP no lista todos los pendientes de
 * una vez: va una consulta por artículo (paginada de a 200), por eso el tope de 100 códigos.
 * La API se reconoce por las operaciones que pide la pantalla, no por su URL.
 * Consulta real en `docs/ficha-inventario.md`.
 */
import { z } from "zod";
import { definirAccion, type RequestCapturada } from "../../nucleo/accion.js";
import { Fecha, sinStringsNiComentarios } from "../../nucleo/parseo.js";
import { NumeroApi, TextoApi, fechaCorta, formaInesperada, hostYRuta } from "./buscar-productos.js";
import { CodigoArticulo } from "./consultar-stock.js";

export const HASH_OC = "#/Compras/OrdenCompra/ListadoDocumentosV2";
export const PAGINA_OC = 200;
const MAX_ARTICULOS = 100;
/** Tope de páginas por artículo (10.000 líneas). */
const MAX_PAGINAS_POR_ARTICULO = 50;

/**
 * Request de la pantalla de OC: la operación que pide la pantalla Y un host permitido: AppSync de
 * AWS (`*.appsync-api.<región>.amazonaws.com`) o Defontana, por https; en el mock, solo loopback con
 * ruta `/appsync/oc` (hallazgo 3 de la revisión independiente). El id de la API no se fija.
 */
const OPERACIONES_OC = /\b(queryOrdenesFiltered|getPurchaseConfig|getItemTypes)\b/;

/**
 * Si el cuerpo es una consulta GraphQL (no mutation) que pide una de las operaciones de la pantalla
 * de OC. Se lee el JSON y se miran las consultas sin comentarios (hallazgo N5 de la re-revisión): un
 * `# queryOrdenesFiltered` en un comentario, o dentro de una mutation, no basta.
 */
export function pideOperacionOc(post: string | null | undefined): boolean {
  let cuerpo: unknown;
  try {
    cuerpo = JSON.parse(post ?? "");
  } catch {
    return false;
  }
  const lote = Array.isArray(cuerpo) ? cuerpo : [cuerpo];
  if (lote.length === 0) return false;
  // TODAS las operaciones del lote tienen que ser de lectura, y alguna de la pantalla de OC.
  const consultas: string[] = [];
  for (const op of lote) {
    const q = (op as { query?: unknown } | null)?.query;
    if (typeof q !== "string") return false;
    const limpia = sinStringsNiComentarios(q);
    if (/\b(mutation|subscription)\b/.test(limpia)) return false;
    consultas.push(limpia);
  }
  return consultas.some((q) => OPERACIONES_OC.test(q));
}

export const esApiOrdenesCompra = (r: RequestCapturada) => {
  const u = hostYRuta(r.url);
  if (!u || !r.headers["authorization"]) return false;
  if (!pideOperacionOc(r.post)) return false;
  const https = r.url.startsWith("https://");
  if (https && /^[a-z0-9]+\.appsync-api\.[a-z0-9-]+\.amazonaws\.com$/.test(u.host)) return true;
  if (https && u.host.endsWith(".defontana.com")) return true;
  return (u.host === "127.0.0.1" || u.host === "localhost") && u.ruta === "/appsync/oc";
};

export const CONSULTA_PENDIENTES =
  "query Pendientes($articuloId: String!, $fechaHasta: String, $start: Int, $limit: Int, $incluirSaldoCero: Boolean) { getOCsPendientesRecepcionForInventory(articuloId: $articuloId, fechaHasta: $fechaHasta, start: $start, limit: $limit, incluirSaldoCero: $incluirSaldoCero) { total items { fechaRecepcionEsperada serie numeroOC rutProveedor nombreProveedor nombreArticulo unidadMedida cantidadOrdenada cantidadRecibida cantidadDevuelta saldoPorRecibir } } }";

export const RespuestaPendientes = z.object({
  getOCsPendientesRecepcionForInventory: z.object({
    total: NumeroApi.nullish(),
    items: z.array(
      z.object({
        fechaRecepcionEsperada: z.string().nullish(),
        serie: TextoApi.nullish(),
        numeroOC: TextoApi.nullish(),
        rutProveedor: z.string().nullish(),
        nombreProveedor: z.string().nullish(),
        nombreArticulo: z.string().nullish(),
        unidadMedida: z.string().nullish(),
        cantidadOrdenada: NumeroApi.nullish(),
        cantidadRecibida: NumeroApi.nullish(),
        cantidadDevuelta: NumeroApi.nullish(),
        saldoPorRecibir: NumeroApi.nullish(),
      }),
    ),
  }),
});

const Linea = z.object({
  codigo: z.string().describe("Código del artículo (IDArticulo)"),
  descripcion: z.string().optional().describe("Nombre del artículo en la OC"),
  unidad: z.string().optional().describe("Unidad de medida"),
  oc: z.object({ serie: z.string(), numero: z.string() }).describe("Serie y número de la orden de compra"),
  proveedor: z.object({ rut: z.string().optional(), nombre: z.string().optional() }).describe("Proveedor de la OC"),
  fechaEsperada: z.string().optional().describe("Fecha de recepción esperada (AAAA-MM-DD)"),
  ordenada: z.number().describe("Cantidad ordenada"),
  recibida: z.number().describe("Cantidad ya recibida"),
  devuelta: z.number().describe("Cantidad devuelta"),
  saldo: z.number().describe("Saldo por recibir"),
});

export default definirAccion({
  nombre: "inventario_listar_pendientes_recepcion",
  titulo: "Listar OC pendientes de recepción",
  descripcion:
    "Líneas de órdenes de compra que faltan por recibir, de hasta 100 artículos: OC, proveedor, fecha esperada y saldo. " +
    "Úsala para \"¿qué viene en camino de los pernos y cuándo llega?\". El ERP no permite pedir todos los pendientes " +
    "de una vez: hace una consulta por artículo (puede tardar con muchos códigos). Solo lectura. " +
    "Por defecto omite líneas con saldo cero.",
  dominio: "inventario",
  modo: "lectura",
  generacion: "angular-graphql",
  pantalla: "Compras › Orden de Compra › Mis Documentos",
  entrada: z.object({
    codigos: z.array(CodigoArticulo).min(1).max(MAX_ARTICULOS).describe("Códigos de artículo (1 a 100)"),
    hasta: Fecha.optional().describe("Solo líneas con recepción esperada hasta esta fecha (AAAA-MM-DD)"),
    incluirSaldoCero: z.boolean().default(false).describe("Incluir líneas ya recibidas por completo"),
    limite: z.number().int().min(1).max(5000).default(500).describe("Máximo de líneas a devolver (1-5000)"),
  }),
  salida: z.object({
    lineas: z.array(Linea).describe("Una fila por línea de OC pendiente, agrupadas por artículo en el orden pedido"),
    totalPorRecibir: z.number().describe("Suma del saldo por recibir de las líneas devueltas"),
    truncado: z.boolean().describe("true si había más líneas que el límite"),
  }),
  ejemplos: [{ entrada: { codigos: ["ART-0001", "ART-0004"] }, descripcion: "Qué viene en camino de dos artículos" }],
  // Código ficticio: en el ERP real lo esperable es 0 líneas; verifica captura y forma del sobre.
  entradaVerificacion: { codigos: ["ART-0001"], limite: 5 },
  timeoutMs: 300_000,
  async ejecutar(ctx, { codigos, hasta, incluirSaldoCero, limite }) {
    const tope = Math.min(limite, ctx.maxFilas);
    const api = await ctx.red.capturar(HASH_OC, esApiOrdenesCompra);
    const lineas: Array<z.input<typeof Linea>> = [];
    let truncado = false;

    articulos: for (const articuloId of [...new Set(codigos)]) {
      for (let start = 0; ; start += PAGINA_OC) {
        const r = RespuestaPendientes.safeParse(
          await api.graphql(CONSULTA_PENDIENTES, {
            articuloId,
            start,
            limit: PAGINA_OC,
            incluirSaldoCero,
            ...(hasta ? { fechaHasta: hasta } : {}),
          }),
        );
        if (!r.success) throw formaInesperada("órdenes de compra");
        const { items, total } = r.data.getOCsPendientesRecepcionForInventory;
        for (const it of items) {
          if (lineas.length === tope) {
            truncado = true;
            break articulos;
          }
          lineas.push({
            codigo: articuloId,
            ...(it.nombreArticulo ? { descripcion: it.nombreArticulo } : {}),
            ...(it.unidadMedida ? { unidad: it.unidadMedida } : {}),
            oc: { serie: it.serie ?? "", numero: it.numeroOC ?? "" },
            proveedor: {
              ...(it.rutProveedor ? { rut: it.rutProveedor } : {}),
              ...(it.nombreProveedor ? { nombre: it.nombreProveedor } : {}),
            },
            ...(it.fechaRecepcionEsperada ? { fechaEsperada: fechaCorta(it.fechaRecepcionEsperada) } : {}),
            ordenada: it.cantidadOrdenada ?? 0,
            recibida: it.cantidadRecibida ?? 0,
            devuelta: it.cantidadDevuelta ?? 0,
            saldo: it.saldoPorRecibir ?? 0,
          });
        }
        // Corta con página corta o total alcanzado. Sin total y con página llena, sigue (hallazgo 6),
        // con tope de páginas por artículo (hallazgo 5): si se alcanza, se marca truncado.
        if (items.length < PAGINA_OC || (total != null && start + items.length >= total)) break;
        if (start / PAGINA_OC + 1 >= MAX_PAGINAS_POR_ARTICULO) {
          truncado = true;
          break articulos;
        }
      }
    }
    return { lineas, totalPorRecibir: lineas.reduce((t, l) => t + l.saldo, 0), truncado };
  },
});
