/**
 * ventas_listar_cotizaciones: cotizaciones por período, estado y cliente (etapa 2, entrega 2A).
 * Fuente: `getQuotesByCompany` (tabla DataTables de la pantalla nueva de Cotizaciones,
 * `docs/ficha-ventas.md`). La tabla no filtra por fecha en el servidor: se pide ordenada por fecha
 * de emisión, de la más nueva a la más vieja, y se deja de paginar al pasar `desde`, pero solo si el
 * servidor de verdad respetó ese orden (revisión de 2A, B1): si no, se recorre hasta el tope. Límite
 * conocido: un servidor en orden ascendente cuya primera página entera es anterior a `desde` no se
 * puede distinguir de uno correcto sin recorrer hasta el tope, y se corta.
 *
 * Cliente: en el listado real, `clientId` es el RUT pegado al nombre y el código del cliente viene en
 * `clientCode` (batería real del 2026-12-11). Se filtra y se informa por `clientCode`.
 * Líneas (`conLineas`): `getQuote`, una llamada por cotización devuelta, igual que los pedidos.
 */
import { z } from "zod";
import { definirAccion } from "../../nucleo/accion.js";
import { ErrorConCodigo } from "../../nucleo/ejecutor.js";
import { Fecha } from "../../nucleo/parseo.js";
import { type ApiCapturada } from "../../nucleo/accion.js";
import { NumeroApi, TextoApi, formaInesperada } from "../inventario/buscar-productos.js";
import {
  ClienteSalida,
  CONSULTA_COTIZACION,
  CONSULTA_COTIZACIONES,
  corto,
  diasEntre,
  esApiCotizaciones,
  fechaIso,
  HASH_COTIZACIONES,
  MontoCotizacion,
  hoyLocal,
  NOTA_MONTOS,
  PAGINA_TABLA,
  PANTALLA_COTIZACIONES,
  peticionCotizacion,
  RespuestaCotizacion,
  resolverCliente,
  restarDias,
  TextoCliente,
  totalesPorMoneda,
} from "./comun.js";

/** Tope de páginas de 100 (10.000 cotizaciones) por consulta. */
const MAX_PAGINAS = 100;
const MAX_DIAS = 366;
/** Tope de cotizaciones con detalle de líneas (una llamada a `getQuote` por cotización). */
export const MAX_COTIZACIONES_CON_LINEAS = 200;
/** Tope de líneas por cotización (respuesta hostil o enorme). */
export const MAX_LINEAS_POR_COTIZACION = 500;
/** Un `type` así en `getQuote` es un fallo aunque traiga `data` (igual que `getOrder`). */
const TIPOS_FALLO = new Set(["error", "fail", "failure", "warning"]);

const COLUMNAS: ReadonlyArray<[string, string]> = [
  ["IDNumCot", "number"],
  ["Pedido", "orderId"],
  ["FecCot", "emissionDate"],
  ["ClientId", "client"],
  ["IDVendedor", "seller"],
  ["ProbCierreCot", "closingProbability"],
  ["Estado", "state"],
  ["BrutoCot", "total"],
  ["actions", "actions"],
];

/** `input` de la tabla, tal como lo arma la pantalla (ficha): orden por fecha de emisión, descendente. */
export function peticionCotizaciones(start: number): Record<string, unknown> {
  return {
    draw: 1,
    start,
    length: PAGINA_TABLA,
    columns: COLUMNAS.map(([name, data]) => ({ name, data, searchable: "", orderable: data === "emissionDate", search: { value: "" } })),
    order: [{ column: 2, dir: "desc" }],
    hasUserListPrivacity: false,
  };
}

const RespuestaCotizaciones = z.object({
  getQuotesByCompany: z.object({
    recordsTotal: NumeroApi.nullish(),
    recordsFiltered: NumeroApi.nullish(),
    error: z.string().nullish(),
    data: z
      .array(
        z.object({
          number: TextoApi,
          emissionDate: z.string().nullish(),
          dueDate: z.string().nullish(),
          client: z.string().nullish(),
          clientId: TextoApi.nullish(),
          clientCode: TextoApi.nullish(),
          seller: z.string().nullish(),
          state: z.string().nullish(),
          orderId: TextoApi.nullish(),
          total: MontoCotizacion.nullish(),
          coinId: z.string().nullish(),
        }),
      )
      .nullish(),
  }),
});

/** Sin puntos, guiones ni espacios, en mayúsculas: para comparar RUT escritos de distinta forma. */
const normalizarRut = (t: string) => t.replace(/[.\-\s]/g, "").toUpperCase();

/** RUT con el que empieza `clientId` (`12.345.678-9NOMBRE`, con o sin puntos; 7 dígitos o más). */
const RUT_AL_INICIO = /^\s*(\d{1,3}(?:\.?\d{3}){2,}-[\dkK])/;

/**
 * ¿La fila es del cliente? Por `clientCode` igual al código. Si no, se compara el RUT EXACTO con el
 * que empieza `clientCode` (o `clientId` si la fila no trae `clientCode`) con el RUT del cliente; no
 * un prefijo: `1234567-8` no es `12345678-9`. Sin RUT legible, no calza.
 */
export function esDelCliente(q: { clientCode?: string | null; clientId?: string | null }, codigo: string, rut?: string): boolean {
  if (q.clientCode === codigo) return true;
  // En algunos clientes `clientCode` también viene como RUT pegado al nombre (batería real, 2026-12-15).
  // Un `clientCode` de catálogo distinto no calza, aunque el RUT de `clientId` sea el mismo.
  const rutFila = q.clientCode ? rutDeCodigo(q.clientCode) : rutAlInicio(q.clientId);
  return !!rut && !!rutFila && normalizarRut(rutFila) === normalizarRut(rut);
}

function rutAlInicio(t: string | null | undefined): string | undefined {
  return t ? RUT_AL_INICIO.exec(t)?.[1] : undefined;
}

/**
 * RUT de un `clientCode` que es un RUT solo o un RUT pegado al nombre. Si lo que sigue al RUT empieza
 * con `-` o `.` (p. ej. un código de sucursal `12.345.678-9-1`), no se toma como RUT.
 */
function rutDeCodigo(c: string): string | undefined {
  const m = RUT_AL_INICIO.exec(c);
  return m && !/^[-.]/.test(c.slice(m[0].length)) ? m[1] : undefined;
}

/** Código a informar: `clientCode`, o solo su RUT si viene pegado al nombre. */
export function codigoDeFila(q: { clientCode?: string | null }): string | undefined {
  if (!q.clientCode) return undefined;
  return rutDeCodigo(q.clientCode) ?? q.clientCode;
}

/**
 * Líneas de una cotización. `null` si el ERP no la entrega (no la encuentra o responde con un `type`
 * de fallo): quien llama lo cuenta, nunca lo lee como "sin líneas".
 */
export async function leerLineasCotizacion(api: ApiCapturada, folio: number) {
  const crudo = await api.graphql(CONSULTA_COTIZACION, peticionCotizacion(folio));
  const r = RespuestaCotizacion.safeParse(crudo);
  if (!r.success) throw formaInesperada("detalle de cotización", r.error, crudo);
  const o = r.data.getQuote;
  const d = o?.data;
  if (!d || !d.details || TIPOS_FALLO.has((o?.type ?? "").trim().toLowerCase())) return null;
  return {
    lineasTruncadas: d.details.length > MAX_LINEAS_POR_COTIZACION,
    lineas: d.details.slice(0, MAX_LINEAS_POR_COTIZACION).map((l) => ({
      codigo: l.code ?? "",
      ...(l.name ? { descripcion: corto(l.name) } : {}),
      ...(l.unit ? { unidad: corto(l.unit) } : {}),
      cantidad: l.count ?? 0,
      ...(l.total != null ? { total: l.total } : {}),
      ...(l.isService ? { servicio: true } : {}),
    })),
  };
}

const LineaCotizacion = z.object({
  codigo: z.string().describe("Código del artículo (vacío si la línea no trae uno)"),
  descripcion: z.string().optional(),
  unidad: z.string().optional(),
  cantidad: z.number().describe("Cantidad cotizada"),
  total: z.number().optional().describe("Total de la línea, como lo da el detalle de la cotización (NETO, sin impuestos)"),
  servicio: z.boolean().optional().describe("true si la línea es un servicio"),
});

const ESTADOS: Record<string, "pendiente" | "aceptada" | "rechazada"> = { P: "pendiente", A: "aceptada", R: "rechazada" };
const FILTRO_ESTADO = { pendientes: "pendiente", aceptadas: "aceptada", rechazadas: "rechazada" } as const;

const Fila = z.object({
  numero: z.string().describe("Número de la cotización"),
  fecha: z.string().optional().describe("Fecha de emisión (AAAA-MM-DD)"),
  vence: z.string().optional().describe("Fecha de vencimiento (AAAA-MM-DD)"),
  cliente: ClienteSalida.omit({ rut: true }).partial().describe("Cliente (código y nombre; el listado no trae RUT)"),
  vendedor: z.string().optional().describe("Vendedor"),
  estado: z.string().describe("pendiente, aceptada o rechazada (o el código del ERP si es otro)"),
  pedido: z.string().optional().describe("Número del pedido (OV) que salió de la cotización, si se convirtió"),
  monto: z.number().describe("Total BRUTO de la cotización, en su moneda"),
  moneda: z.string().describe("Moneda del monto (como la llama el ERP, p. ej. PESO o DOLAR)"),
  vencida: z.boolean().describe("true si está pendiente y su fecha de vencimiento ya pasó"),
  lineas: z.array(LineaCotizacion).optional().describe("Artículos cotizados (con `conLineas`)"),
  lineasTruncadas: z.literal(true).optional().describe(`La cotización tiene más de ${MAX_LINEAS_POR_COTIZACION} líneas: solo van las primeras`),
  lineasNoDisponibles: z
    .literal(true)
    .optional()
    .describe("El ERP no entregó el detalle de esta cotización: no se sabe qué artículos tenía (no es lo mismo que ninguno)"),
});

export default definirAccion({
  nombre: "ventas_listar_cotizaciones",
  titulo: "Listar cotizaciones",
  descripcion:
    "Cotizaciones emitidas en un período (por defecto, los últimos 90 días), con estado (pendiente, aceptada, rechazada), cliente, " +
    "vendedor, vencimiento, monto y el pedido en que se convirtieron. Filtra por estado, cliente (código, RUT o nombre) y solo vencidas. " +
    `Con \`conLineas\` trae también los artículos cotizados en cada una (una consulta por cotización; hasta ${MAX_COTIZACIONES_CON_LINEAS}). ` +
    "Úsala para \"¿qué cotizaciones siguen abiertas?\", \"¿cuáles vencen esta semana?\", \"¿cuántas se convirtieron en pedido?\" o " +
    "\"¿qué artículos le he cotizado a tal cliente?\"." +
    NOTA_MONTOS +
    " Solo lectura.",
  dominio: "ventas",
  modo: "lectura",
  generacion: "angular-graphql",
  pantalla: PANTALLA_COTIZACIONES,
  entrada: z.object({
    desde: Fecha.optional().describe("Desde esta fecha de emisión (AAAA-MM-DD). Por defecto, 90 días antes de `hasta`"),
    hasta: Fecha.optional().describe("Hasta esta fecha de emisión (AAAA-MM-DD). Por defecto, hoy"),
    estado: z.enum(["todas", "pendientes", "aceptadas", "rechazadas"]).default("todas").describe("Filtra por estado"),
    cliente: TextoCliente.optional(),
    soloVencidas: z.boolean().default(false).describe("Solo cotizaciones pendientes cuyo vencimiento ya pasó"),
    conLineas: z
      .boolean()
      .default(false)
      .describe(`Traer los artículos de cada cotización devuelta (una consulta por cotización; hasta ${MAX_COTIZACIONES_CON_LINEAS})`),
    limite: z.number().int().min(1).max(2000).default(200).describe("Máximo de cotizaciones a devolver (1-2000)"),
  }),
  salida: z.object({
    desde: z.string().describe("Inicio del período consultado"),
    hasta: z.string().describe("Fin del período consultado"),
    cotizaciones: z.array(Fila).describe("De la más nueva a la más vieja"),
    resumen: z
      .object({
        pendientes: z.number(),
        aceptadas: z.number(),
        rechazadas: z.number(),
        otras: z.number(),
        convertidasEnPedido: z.number().describe("Cuántas tienen un pedido asociado"),
        vencidas: z.number().describe("Pendientes con el vencimiento ya pasado"),
      })
      .describe("Conteos sobre TODAS las cotizaciones del período que pasan los filtros (no solo las devueltas)"),
    totalesPorMoneda: z
      .array(z.object({ moneda: z.string(), total: z.number(), cantidad: z.number() }))
      .describe("Suma de montos BRUTOS por moneda (nunca se suman monedas distintas), sobre todas las que pasan los filtros"),
    totalFilas: z.number().describe("Cotizaciones que pasan los filtros"),
    limiteAplicado: z
      .boolean()
      .describe(`true si había más que el límite (o, con \`conLineas\`, más de ${MAX_COTIZACIONES_CON_LINEAS}) y se devolvieron solo las primeras`),
    periodoIncompleto: z.boolean().describe("true si se alcanzó el tope de páginas antes de llegar a `desde`: pueden faltar las más viejas"),
    filasSinFecha: z.number().describe("Cotizaciones sin fecha de emisión legible: no se pueden ubicar en el período y no se incluyen"),
    cotizacionesSinLineas: z
      .number()
      .optional()
      .describe("Con `conLineas`: cotizaciones cuyo detalle no entregó el ERP (`lineasNoDisponibles`)"),
    candidatosCliente: z
      .array(ClienteSalida)
      .optional()
      .describe("Si `cliente` calzó con varios clientes: los candidatos. No se listó nada; repite con el código"),
  }),
  ejemplos: [
    { entrada: { estado: "pendientes" }, descripcion: "Cotizaciones abiertas de los últimos 90 días" },
    { entrada: { desde: "2026-09-01", hasta: "2026-09-30", cliente: "los andes" }, descripcion: "Cotizaciones de septiembre a un cliente" },
    { entrada: { desde: "2026-01-01", cliente: "CLI-0001", conLineas: true }, descripcion: "Qué artículos se le cotizaron a un cliente este año" },
  ],
  entradaVerificacion: { limite: 5 },
  timeoutMs: 300_000,
  async ejecutar(ctx, entrada) {
    const hoy = hoyLocal();
    const hasta = entrada.hasta ?? hoy;
    const desde = entrada.desde ?? restarDias(hasta, 90);
    if (desde > hasta) throw new ErrorConCodigo("entrada_invalida", "`desde` es posterior a `hasta`.");
    if (diasEntre(desde, hasta) > MAX_DIAS) throw new ErrorConCodigo("entrada_invalida", `El período no puede pasar de ${MAX_DIAS} días.`);
    const tope = Math.min(entrada.limite, ctx.maxFilas);

    let codigoCliente: string | undefined;
    let rutCliente: string | undefined;
    if (entrada.cliente) {
      const r = await resolverCliente(ctx, entrada.cliente);
      if (!r.cliente) {
        return {
          desde, hasta, cotizaciones: [], resumen: { pendientes: 0, aceptadas: 0, rechazadas: 0, otras: 0, convertidasEnPedido: 0, vencidas: 0 },
          totalesPorMoneda: [], totalFilas: 0, limiteAplicado: false, periodoIncompleto: false, filasSinFecha: 0,
          candidatosCliente: r.candidatos.map((c) => ({ codigo: c.codigo, nombre: c.nombre, ...(c.rut ? { rut: c.rut } : {}) })),
        };
      }
      codigoCliente = r.cliente.codigo;
      rutCliente = r.cliente.rut;
    }

    const api = await ctx.red.capturar(HASH_COTIZACIONES, esApiCotizaciones);
    const filas: Array<z.input<typeof Fila>> = [];
    let periodoIncompleto = false;
    let sinFecha = 0;
    /** Fecha más vieja vista hasta ahora; si aparece una más nueva después, el orden no es confiable. */
    let masVieja: string | undefined;
    let ordenRoto = false;
    for (let p = 0; ; p++) {
      const crudo = await api.graphql(CONSULTA_COTIZACIONES, { input: peticionCotizaciones(p * PAGINA_TABLA) });
      const r = RespuestaCotizaciones.safeParse(crudo);
      if (!r.success) throw formaInesperada("cotizaciones", r.error, crudo);
      const { data, error, recordsTotal, recordsFiltered } = r.data.getQuotesByCompany;
      if (error) throw new ErrorConCodigo("fallo", "El ERP devolvió un error al listar cotizaciones.", "respuesta_api_inesperada");
      const items = data ?? [];
      // Se corta solo con una página que tenga fechas legibles y todas anteriores a `desde` (N1).
      let legibles = 0;
      let todasAntesDeDesde = true;
      for (const q of items) {
        const fecha = fechaIso(q.emissionDate);
        if (fecha) {
          legibles++;
          if (masVieja && fecha > masVieja) ordenRoto = true;
          if (!masVieja || fecha < masVieja) masVieja = fecha;
          if (fecha >= desde) todasAntesDeDesde = false;
        }
        if (codigoCliente && !esDelCliente(q, codigoCliente, rutCliente)) continue;
        const estado = ESTADOS[q.state ?? ""] ?? q.state ?? "";
        if (entrada.estado !== "todas" && estado !== FILTRO_ESTADO[entrada.estado]) continue;
        // Sin fecha legible no se puede ubicar en el período: se cuenta (solo si pasa los otros filtros, N4).
        if (!fecha) {
          sinFecha++;
          continue;
        }
        if (fecha < desde || fecha > hasta) continue;
        const vence = fechaIso(q.dueDate);
        const vencida = estado === "pendiente" && !!vence && vence < hoy;
        if (entrada.soloVencidas && !vencida) continue;
        filas.push({
          numero: q.number,
          ...(fecha ? { fecha } : {}),
          ...(vence ? { vence } : {}),
          cliente: { ...(codigoDeFila(q) ? { codigo: codigoDeFila(q) } : {}), ...(q.client ? { nombre: corto(q.client) } : {}) },
          ...(q.seller ? { vendedor: corto(q.seller) } : {}),
          estado,
          ...(q.orderId && q.orderId !== "0" ? { pedido: q.orderId } : {}),
          monto: q.total ?? 0,
          moneda: q.coinId ?? "",
          vencida,
        });
      }
      const total = recordsFiltered ?? recordsTotal;
      if (items.length < PAGINA_TABLA || (total != null && (p + 1) * PAGINA_TABLA >= total)) break;
      // Vienen de la más nueva a la más vieja: una página entera anterior a `desde` cierra la búsqueda.
      if (legibles > 0 && todasAntesDeDesde && !ordenRoto) break;
      if (p + 1 >= MAX_PAGINAS) {
        periodoIncompleto = true;
        break;
      }
    }

    const topeDevueltas = entrada.conLineas ? Math.min(tope, MAX_COTIZACIONES_CON_LINEAS) : tope;
    const devueltas = filas.slice(0, topeDevueltas);
    let sinLineas = 0;
    if (entrada.conLineas) {
      for (const f of devueltas) {
        const folio = Number(f.numero);
        const det = Number.isFinite(folio) ? await leerLineasCotizacion(api, folio) : null;
        if (det) {
          f.lineas = det.lineas;
          if (det.lineasTruncadas) f.lineasTruncadas = true;
        } else {
          f.lineasNoDisponibles = true;
          sinLineas++;
        }
      }
    }

    const cuenta = (e: string) => filas.filter((f) => f.estado === e).length;
    return {
      desde,
      hasta,
      cotizaciones: devueltas,
      resumen: {
        pendientes: cuenta("pendiente"),
        aceptadas: cuenta("aceptada"),
        rechazadas: cuenta("rechazada"),
        otras: filas.filter((f) => !["pendiente", "aceptada", "rechazada"].includes(f.estado)).length,
        convertidasEnPedido: filas.filter((f) => f.pedido).length,
        vencidas: filas.filter((f) => f.vencida).length,
      },
      totalesPorMoneda: totalesPorMoneda(filas),
      totalFilas: filas.length,
      limiteAplicado: filas.length > topeDevueltas,
      periodoIncompleto,
      filasSinFecha: sinFecha,
      ...(entrada.conLineas ? { cotizacionesSinLineas: sinLineas } : {}),
    };
  },
});
