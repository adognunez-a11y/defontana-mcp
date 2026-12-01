/**
 * `inventario_listar_movimientos`: documentos de inventario (entradas, salidas,
 * traspasos, producción, ajustes) entre dos fechas, uno por fila. Solo lectura.
 *
 * Usa `getDocInventarioEmpresa` (API inventario-cl), la misma consulta de la pantalla
 * Inventario › Listado de Documentos: una petición con forma de tabla DataTables donde el
 * rango va como `desde@hasta` en la columna `DateSearch`. Pagina de a 500.
 * Consulta real en `docs/ficha-inventario.md`.
 */
import { z } from "zod";
import { definirAccion } from "../../nucleo/accion.js";
import { ErrorConCodigo } from "../../nucleo/ejecutor.js";
import { Fecha, normalizarTexto } from "../../nucleo/parseo.js";
import {
  HASH_INVENTARIO,
  NumeroApi,
  PANTALLA_INVENTARIO,
  TextoApi,
  esApiInventarioCl,
  fechaCorta,
  formaInesperada,
} from "./buscar-productos.js";

export const CONSULTA_DOCS_INVENTARIO =
  "query DocsInv($request: QueryInventoryInput!) { getDocInventarioEmpresa(request: $request) { recordsTotal recordsFiltered error data { folio correlative date documentTypeId documentTypeName originStowageId destinationStowageId bodegaOrigin bodegaDestination total mainCoin tipoMov statusDoc fiscalYear referenceType referenceFolio afectaCosto origin } } }";

const PAGINA = 500;
/** Tope de páginas por llamada (10.000 documentos). */
const MAX_PAGINAS = 20;
/** Rango máximo (decisión de la directiva de la etapa 1). */
export const MAX_DIAS = 92;

/** Columnas de la tabla de la pantalla, en su orden; solo `DateSearch` busca (por rango). */
const COLUMNAS: Array<[string, string, boolean?]> = [
  ["DocumentTypeName", "documentTypeName"],
  ["Folio", "folio"],
  ["DateSearch", "date", true],
  ["OriginStowageId", "originStowageId"],
  ["DestinationStowageId", "destinationStowageId"],
  ["StatusDoc", "statusDoc"],
  ["TipoMov", "tipoMov"],
  ["Consistent", "consistent"],
  ["Total", "total"],
  ["OriginMov", "origin"],
];

export function peticionDocs(desde: string, hasta: string, start: number, length: number) {
  return {
    draw: 1,
    start,
    length,
    columns: COLUMNAS.map(([name, data, filtra]) => ({
      name,
      data,
      searchable: filtra ? "true" : "false",
      orderable: false,
      search: { value: filtra ? `${desde}@${hasta}` : "" },
    })),
    order: [{ column: 2, dir: "desc" }],
  };
}

const RespuestaDocs = z.object({
  getDocInventarioEmpresa: z.object({
    recordsTotal: NumeroApi.nullish(),
    recordsFiltered: NumeroApi.nullish(),
    error: z.string().nullish(),
    data: z
      .array(
        z.object({
          folio: TextoApi.nullish(),
          date: z.string().nullish(),
          documentTypeId: TextoApi.nullish(),
          documentTypeName: z.string().nullish(),
          originStowageId: TextoApi.nullish(),
          destinationStowageId: TextoApi.nullish(),
          bodegaOrigin: z.string().nullish(),
          bodegaDestination: z.string().nullish(),
          total: NumeroApi.nullish(),
          mainCoin: z.string().nullish(),
          tipoMov: z.string().nullish(),
          statusDoc: z.string().nullish(),
          referenceType: TextoApi.nullish(),
          referenceFolio: TextoApi.nullish(),
          afectaCosto: z.union([z.boolean(), z.number(), z.string()]).nullish(),
          origin: z.string().nullish(),
        }),
      )
      .nullish(),
  }),
});

const Bodega = z.object({ codigo: z.string().describe("Código de la bodega"), nombre: z.string().describe("Nombre de la bodega") });

const Movimiento = z.object({
  tipo: z.string().describe("Tipo de documento de inventario, p. ej. PARTE DE ENTRADA"),
  folio: z.string().describe("Folio del documento"),
  fecha: z.string().describe("Fecha del documento (AAAA-MM-DD)"),
  tipoMovimiento: z.string().optional().describe("Ingreso, egreso, traspaso…, como lo nombra el ERP"),
  estado: z.string().optional().describe("Estado del documento, p. ej. VIGENTE o ANULADO"),
  bodegaOrigen: Bodega.optional().describe("Bodega de origen (egresos y traspasos)"),
  bodegaDestino: Bodega.optional().describe("Bodega de destino (ingresos y traspasos)"),
  total: z.number().optional().describe("Total valorizado del documento"),
  moneda: z.string().optional().describe("Moneda del total"),
  origen: z.string().optional().describe("Módulo que generó el documento (compras, ventas, producción…)"),
  afectaCosto: z.boolean().optional().describe("Si el documento afecta el costo"),
  referencia: z.object({ tipo: z.string(), folio: z.string() }).optional().describe("Documento de referencia (p. ej. la OC)"),
});

function bodega(codigo: string | null | undefined, nombre: string | null | undefined) {
  return codigo || nombre ? { codigo: codigo ?? "", nombre: nombre ?? "" } : undefined;
}

function booleano(v: boolean | number | string | null | undefined): boolean | undefined {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  if (typeof v === "string" && /^(true|false|s|n|si|no|1|0)$/i.test(v)) return /^(true|s|si|1)$/i.test(v);
  return undefined;
}

const dias = (desde: string, hasta: string) => (Date.parse(hasta) - Date.parse(desde)) / 86_400_000;

export default definirAccion({
  nombre: "inventario_listar_movimientos",
  titulo: "Listar movimientos de inventario",
  descripcion:
    "Documentos de inventario (partes de entrada, guías, traspasos, consumos de producción, ajustes) entre dos fechas, " +
    `de más nuevo a más antiguo. Rango máximo: ${MAX_DIAS} días. Úsala para "¿qué entró a bodega en septiembre?". ` +
    "Con `tipo` filtra por el nombre del tipo de documento (parte del texto). Solo lectura. " +
    "Si hay más documentos que el límite, marca `truncado: true`.",
  dominio: "inventario",
  modo: "lectura",
  generacion: "angular-graphql",
  pantalla: PANTALLA_INVENTARIO,
  entrada: z.object({
    desde: Fecha.describe("Fecha inicial (AAAA-MM-DD), inclusive"),
    hasta: Fecha.describe(`Fecha final (AAAA-MM-DD), inclusive; máximo ${MAX_DIAS} días después de desde`),
    tipo: z.string().trim().min(2).max(60).optional().describe("Parte del nombre del tipo de documento, p. ej. 'entrada' o 'traspaso'"),
    limite: z.number().int().min(1).max(5000).default(500).describe("Máximo de documentos a devolver (1-5000)"),
  }),
  salida: z.object({
    movimientos: z.array(Movimiento).describe("Un documento por fila, de más nuevo a más antiguo"),
    total: z.number().describe("Documentos que informa el ERP para el rango (antes de filtrar por tipo)"),
    truncado: z.boolean().describe("true si había más documentos que el límite"),
  }),
  ejemplos: [{ entrada: { desde: "2026-09-01", hasta: "2026-09-30", tipo: "entrada" }, descripcion: "Partes de entrada de septiembre" }],
  entradaVerificacion: { desde: "2026-09-01", hasta: "2026-09-07", limite: 5 },
  timeoutMs: 180_000,
  async ejecutar(ctx, { desde, hasta, tipo, limite }) {
    if (hasta < desde) throw new ErrorConCodigo("entrada_invalida", "`hasta` es anterior a `desde`.");
    const rango = dias(desde, hasta);
    if (!Number.isFinite(rango) || rango > MAX_DIAS) {
      throw new ErrorConCodigo("entrada_invalida", `El rango máximo es de ${MAX_DIAS} días; divide la consulta.`);
    }
    const tope = Math.min(limite, ctx.maxFilas);
    const api = await ctx.red.capturar(HASH_INVENTARIO, esApiInventarioCl);
    const buscado = tipo ? normalizarTexto(tipo) : null;
    const movimientos: Array<z.input<typeof Movimiento>> = [];
    let total = 0;
    let truncado = false;
    let firmaAnterior = "";

    for (let start = 0; ; start += PAGINA) {
      const r = RespuestaDocs.safeParse(
        await api.graphql(CONSULTA_DOCS_INVENTARIO, { request: peticionDocs(desde, hasta, start, PAGINA) }),
      );
      if (!r.success) throw formaInesperada("documentos de inventario");
      const d = r.data.getDocInventarioEmpresa;
      if (d.error) throw new ErrorConCodigo("fallo", "La API de documentos de inventario informó un error.", "respuesta_api_inesperada");
      const pagina = d.data ?? [];
      total = d.recordsFiltered ?? total + pagina.length;
      for (const m of pagina) {
        if (buscado && !normalizarTexto(m.documentTypeName ?? "").includes(buscado)) continue;
        if (movimientos.length === tope) {
          truncado = true;
          break;
        }
        const origen = bodega(m.originStowageId, m.bodegaOrigin);
        const destino = bodega(m.destinationStowageId, m.bodegaDestination);
        const afecta = booleano(m.afectaCosto);
        movimientos.push({
          tipo: m.documentTypeName ?? m.documentTypeId ?? "",
          folio: m.folio ?? "",
          fecha: fechaCorta(m.date) ?? "",
          ...(m.tipoMov ? { tipoMovimiento: m.tipoMov } : {}),
          ...(m.statusDoc ? { estado: m.statusDoc } : {}),
          ...(origen ? { bodegaOrigen: origen } : {}),
          ...(destino ? { bodegaDestino: destino } : {}),
          ...(m.total == null ? {} : { total: m.total }),
          ...(m.mainCoin ? { moneda: m.mainCoin } : {}),
          ...(m.origin ? { origen: m.origin } : {}),
          ...(afecta === undefined ? {} : { afectaCosto: afecta }),
          ...(m.referenceType && m.referenceFolio ? { referencia: { tipo: m.referenceType, folio: m.referenceFolio } } : {}),
        });
      }
      if (truncado || pagina.length < PAGINA) break;
      if (d.recordsFiltered != null && start + pagina.length >= total) break;
      // La API no avanza (misma página que la anterior) o se alcanzó el tope: nunca sin fin (hallazgo 5).
      const firma = JSON.stringify(pagina.slice(0, 3)) + JSON.stringify(pagina.slice(-3));
      if (firma === firmaAnterior) throw formaInesperada("documentos de inventario (la paginación no avanza)");
      firmaAnterior = firma;
      if (start / PAGINA + 1 >= MAX_PAGINAS) {
        truncado = true;
        break;
      }
    }
    return { movimientos, total, truncado };
  },
});
