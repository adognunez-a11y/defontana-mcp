/**
 * ventas_listar_pedidos: pedidos (OV) por período, estado y cliente, con lo pendiente de despachar y
 * de facturar por línea (etapa 2, entrega 2A).
 * Fuentes (`docs/ficha-ventas.md`): `getOrdersByCompany` da los encabezados, filtrados en el servidor
 * por grupo de estado y por rango de fechas; `getOrder` da las líneas, de a un pedido por llamada.
 */
import { z } from "zod";
import { definirAccion, type ApiCapturada } from "../../nucleo/accion.js";
import { ErrorConCodigo } from "../../nucleo/ejecutor.js";
import { Fecha } from "../../nucleo/parseo.js";
import { formaInesperada } from "../inventario/buscar-productos.js";
import {
  ClienteSalida,
  CONSULTA_PEDIDO,
  corto,
  CONSULTA_PEDIDOS,
  diaIso,
  diasEntre,
  esApiPedidos,
  fechaIso,
  type FilaPedido,
  GRUPOS_ESTADO,
  HASH_PEDIDOS,
  hoyLocal,
  NOTA_MONTOS,
  PAGINA_TABLA,
  PANTALLA_PEDIDOS,
  peticionPedidos,
  RespuestaPedido,
  RespuestaPedidos,
  resolverCliente,
  restarDias,
  TextoCliente,
  totalesPorMoneda,
} from "./comun.js";

const MAX_DIAS = 366;
/** Tope de páginas de 100 encabezados por grupo de estado. */
const MAX_PAGINAS = 100;
/** Tope de pedidos con detalle de líneas (una llamada a `getOrder` por pedido). */
export const MAX_PEDIDOS_CON_LINEAS = 200;
/** Tope de líneas por pedido (respuesta hostil o enorme). */
export const MAX_LINEAS_POR_PEDIDO = 500;
/** Un `type` así en `getOrder` es un fallo aunque traiga `data` (el de éxito, en el mock, es "success"). */
const TIPOS_FALLO = new Set(["error", "fail", "failure", "warning"]);

/** Encabezados de pedidos de un período, de uno o varios grupos de estado. */
export async function leerPedidos(
  api: ApiCapturada,
  desde: string,
  hasta: string,
  grupos: ReadonlyArray<string | undefined>,
): Promise<{ filas: FilaPedido[]; incompleto: boolean }> {
  const filas: FilaPedido[] = [];
  let incompleto = false;
  for (const grupo of grupos) {
    for (let p = 0; ; p++) {
      const crudo = await api.graphql(CONSULTA_PEDIDOS, peticionPedidos(desde, hasta, p * PAGINA_TABLA, grupo));
      const r = RespuestaPedidos.safeParse(crudo);
      if (!r.success) throw formaInesperada("pedidos", r.error, crudo);
      const { data, error, recordsFiltered, recordsTotal } = r.data.getOrdersByCompany;
      if (error) throw new ErrorConCodigo("fallo", "El ERP devolvió un error al listar pedidos.", "respuesta_api_inesperada");
      const items = data ?? [];
      filas.push(...items);
      const total = recordsFiltered ?? recordsTotal;
      if (items.length < PAGINA_TABLA || (total != null && (p + 1) * PAGINA_TABLA >= total)) break;
      if (p + 1 >= MAX_PAGINAS) {
        incompleto = true;
        break;
      }
    }
  }
  // Un pedido puede aparecer en dos páginas si cambió de estado entre llamadas: se deja una vez.
  const vistos = new Set<string>();
  return { filas: filas.filter((f) => !vistos.has(f.number) && vistos.add(f.number)), incompleto };
}

/**
 * Líneas de un pedido con lo que falta despachar y facturar. `null` si el ERP no lo entrega (no lo
 * encuentra o responde `type: "error"`): quien llama tiene que contarlo, nunca leerlo como "sin
 * pendientes" (revisión independiente de 2A, M1).
 */
export async function leerLineas(api: ApiCapturada, numero: number) {
  const crudo = await api.graphql(CONSULTA_PEDIDO, { orderNumber: numero });
  const r = RespuestaPedido.safeParse(crudo);
  if (!r.success) throw formaInesperada("detalle de pedido", r.error, crudo);
  const o = r.data.getOrder;
  const d = o?.data;
  if (!d || TIPOS_FALLO.has((o?.type ?? "").trim().toLowerCase())) return null;
  // Un pedido que el ERP marca con despacho pendiente pero sin líneas no es "nada pendiente" (N3).
  if (d.details.length === 0 && /^(PENDING|PARTIAL)$/i.test(d.deliveryStatus ?? "")) return null;
  const creado = diaIso(d.creationDate);
  return {
    reservaStock: d.reserveStock ?? undefined,
    estadoDespacho: d.deliveryStatus ?? undefined,
    lineasTruncadas: d.details.length > MAX_LINEAS_POR_PEDIDO,
    lineas: d.details.slice(0, MAX_LINEAS_POR_PEDIDO).map((l) => {
      const cantidad = l.count ?? 0;
      const despachada = l.shippedAmount ?? 0;
      const facturada = l.invoicedAmount ?? 0;
      const entrega = diaIso(l.deliveryDate);
      return {
        ...(l.line != null ? { linea: l.line } : {}),
        codigo: l.code,
        ...(l.name ? { descripcion: corto(l.name) } : {}),
        ...(l.unit ? { unidad: corto(l.unit) } : {}),
        cantidad,
        despachada,
        facturada,
        porDespachar: l.isService ? 0 : Math.max(0, cantidad - despachada),
        porFacturar: Math.max(0, cantidad - facturada),
        ...(entrega ? { entrega } : {}),
        fechaPorDefecto: !!entrega && entrega === creado,
        ...(l.isService ? { servicio: true } : {}),
      };
    }),
  };
}

const Linea = z.object({
  linea: z.number().optional().describe("Número de línea"),
  codigo: z.string().describe("Código del artículo (IDArticulo)"),
  descripcion: z.string().optional(),
  unidad: z.string().optional(),
  cantidad: z.number().describe("Cantidad pedida"),
  despachada: z.number().describe("Cantidad ya despachada"),
  facturada: z.number().describe("Cantidad ya facturada"),
  porDespachar: z.number().describe("Pedida menos despachada (0 en servicios)"),
  porFacturar: z.number().describe("Pedida menos facturada"),
  entrega: z.string().optional().describe("Fecha de entrega comprometida de la línea (AAAA-MM-DD)"),
  fechaPorDefecto: z.boolean().describe("true si la fecha de entrega es el mismo día del pedido: quizás nadie la cargó"),
  servicio: z.boolean().optional().describe("true si la línea es un servicio (no se despacha)"),
});

const Pedido = z.object({
  numero: z.string().describe("Número del pedido (OV)"),
  fecha: z.string().optional().describe("Fecha del pedido (AAAA-MM-DD)"),
  vence: z.string().optional().describe("Vencimiento del pedido (AAAA-MM-DD)"),
  cliente: ClienteSalida.omit({ rut: true }).partial().describe("Cliente (código y nombre)"),
  vendedor: z.string().optional(),
  local: z.string().optional(),
  estado: z.object({ codigo: z.string(), texto: z.string().optional(), grupo: z.string().optional() }).describe("Estado del ERP y su grupo"),
  monto: z.number().describe("Total BRUTO del pedido, en su moneda"),
  moneda: z.string().describe("Moneda del monto (como la llama el ERP)"),
  reservaStock: z.boolean().optional().describe("Si el pedido reserva stock (solo con líneas)"),
  estadoDespacho: z.string().optional().describe("PENDING, PARTIAL o DELIVERED, como lo da el ERP (solo con líneas)"),
  porDespachar: z.number().optional().describe("Unidades por despachar del pedido, sumando sus líneas (solo con líneas)"),
  documentos: z
    .array(
      z.object({
        numero: z.string().describe("Folio del documento"),
        tipo: z.string().describe("Tipo como lo muestra el ERP (p. ej. F.VTA AFECTA ELECT. o Prestación)"),
        codigoTipo: z.string().optional().describe("Código del tipo (p. ej. XFVAELECT)"),
        total: z.number().optional().describe("Total del documento, como lo da el listado"),
      }),
    )
    .optional()
    .describe("Documentos que facturaron el pedido (facturas y prestaciones), según el listado de pedidos. Para saber si se pagaron, cruza el folio con las cuentas por cobrar"),
  lineas: z.array(Linea).optional().describe("Líneas del pedido (con `conLineas`)"),
  lineasTruncadas: z.literal(true).optional().describe(`El pedido tiene más de ${MAX_LINEAS_POR_PEDIDO} líneas: solo van las primeras`),
  lineasNoDisponibles: z
    .literal(true)
    .optional()
    .describe("El ERP no entregó las líneas de este pedido: no se sabe qué falta despachar (no es lo mismo que nada pendiente)"),
});

export default definirAccion({
  nombre: "ventas_listar_pedidos",
  titulo: "Listar pedidos de venta",
  descripcion:
    "Pedidos de venta (notas de venta u OV) de un período (por defecto, los últimos 12 meses), con cliente, vendedor, estado, monto y " +
    "los documentos (facturas, prestaciones) que los facturaron; con `conLineas` (por defecto) trae cada línea con lo pedido, " +
    "despachado, facturado, lo que falta despachar y facturar, y la fecha de entrega. Por defecto solo los pedidos en curso (aprobados " +
    "o con despacho parcial); `estado` elige otros. Los anulados no se incluyen salvo que se pidan. Úsala para \"¿qué pedidos faltan " +
    "por despachar?\", \"¿qué le debo entregar a tal cliente?\" o \"¿con qué factura salió tal pedido?\". " +
    "Para saber si el stock y las compras alcanzan para cumplirlos, usa ventas_pedidos_en_riesgo." +
    NOTA_MONTOS +
    " Solo lectura.",
  dominio: "ventas",
  modo: "lectura",
  generacion: "angular-graphql",
  pantalla: PANTALLA_PEDIDOS,
  entrada: z.object({
    desde: Fecha.optional().describe("Desde esta fecha del pedido (AAAA-MM-DD). Por defecto, 12 meses antes de `hasta`"),
    hasta: Fecha.optional().describe("Hasta esta fecha del pedido (AAAA-MM-DD). Por defecto, hoy"),
    estado: z
      .enum(["en_curso", "por_aprobar", "completados", "anulados", "todos"])
      .default("en_curso")
      .describe("en_curso: aprobados o con despacho parcial; por_aprobar; completados; anulados; todos (sin anulados, salvo incluirAnulados)"),
    incluirAnulados: z.boolean().default(false).describe("Con estado \"todos\", incluir también los anulados"),
    cliente: TextoCliente.optional(),
    conLineas: z.boolean().default(true).describe(`Traer las líneas de cada pedido (una consulta por pedido; hasta ${MAX_PEDIDOS_CON_LINEAS})`),
    soloConPendiente: z.boolean().default(false).describe("Solo pedidos con algo por despachar (requiere conLineas)"),
    limite: z.number().int().min(1).max(2000).default(100).describe("Máximo de pedidos a devolver (1-2000)"),
  }),
  salida: z.object({
    desde: z.string(),
    hasta: z.string(),
    pedidos: z.array(Pedido).describe("Del más nuevo al más viejo"),
    totalesPorMoneda: z
      .array(z.object({ moneda: z.string(), total: z.number(), cantidad: z.number() }))
      .describe("Suma de montos BRUTOS por moneda de los pedidos devueltos (nunca se suman monedas distintas)"),
    totalFilas: z.number().describe("Pedidos que pasan los filtros"),
    limiteAplicado: z.boolean().describe("true si había más pedidos que el límite (o que el tope de pedidos con líneas)"),
    anuladosExcluidos: z.number().describe("Cuántos pedidos anulados del período se dejaron fuera"),
    periodoIncompleto: z.boolean().describe("true si se alcanzó el tope de páginas: pueden faltar pedidos"),
    pedidosSinLineas: z
      .number()
      .describe("Pedidos cuyo detalle no entregó el ERP (`lineasNoDisponibles`). Con `soloConPendiente` igual se devuelven, marcados"),
    candidatosCliente: z.array(ClienteSalida).optional().describe("Si `cliente` calzó con varios: los candidatos; no se listó nada"),
  }),
  ejemplos: [
    { entrada: {}, descripcion: "Pedidos en curso de los últimos 12 meses, con sus líneas" },
    { entrada: { cliente: "los andes", soloConPendiente: true }, descripcion: "Lo que falta entregarle a un cliente" },
    { entrada: { estado: "todos", desde: "2026-09-01", hasta: "2026-09-30", conLineas: false }, descripcion: "Pedidos de septiembre" },
  ],
  entradaVerificacion: { limite: 3, conLineas: true },
  timeoutMs: 300_000,
  async ejecutar(ctx, entrada) {
    const hasta = entrada.hasta ?? hoyLocal();
    const desde = entrada.desde ?? restarDias(hasta, 365);
    if (desde > hasta) throw new ErrorConCodigo("entrada_invalida", "`desde` es posterior a `hasta`.");
    if (diasEntre(desde, hasta) > MAX_DIAS) throw new ErrorConCodigo("entrada_invalida", `El período no puede pasar de ${MAX_DIAS} días.`);
    if (entrada.soloConPendiente && !entrada.conLineas) {
      throw new ErrorConCodigo("entrada_invalida", "`soloConPendiente` necesita `conLineas: true` (lo pendiente sale de las líneas).");
    }
    const tope = Math.min(entrada.limite, ctx.maxFilas);

    let codigoCliente: string | undefined;
    if (entrada.cliente) {
      const r = await resolverCliente(ctx, entrada.cliente);
      if (!r.cliente) {
        return {
          desde, hasta, pedidos: [], totalesPorMoneda: [], totalFilas: 0, limiteAplicado: false, anuladosExcluidos: 0, periodoIncompleto: false, pedidosSinLineas: 0,
          candidatosCliente: r.candidatos.map((c) => ({ codigo: c.codigo, nombre: c.nombre, ...(c.rut ? { rut: c.rut } : {}) })),
        };
      }
      codigoCliente = r.cliente.codigo;
    }

    const api = await ctx.red.capturar(HASH_PEDIDOS, esApiPedidos);
    const { filas, incompleto } = await leerPedidos(api, desde, hasta, GRUPOS_ESTADO[entrada.estado]);
    const anulados = (f: FilaPedido) => f.stateGroup === "cancelled";
    const excluirAnulados = entrada.estado === "todos" && !entrada.incluirAnulados;
    // El servidor ya filtra por `desde@hasta`; igual se descarta una fecha legible fuera del período.
    const enPeriodo = (f: FilaPedido) => {
      const d = fechaIso(f.date);
      return !d || (d >= desde && d <= hasta);
    };
    const delCliente = filas.filter((f) => enPeriodo(f) && (!codigoCliente || f.clientId === codigoCliente));
    const candidatos = delCliente
      .filter((f) => !(excluirAnulados && anulados(f)))
      .sort((a, b) => (fechaIso(b.date) ?? "").localeCompare(fechaIso(a.date) ?? "") || Number(b.number) - Number(a.number));

    const pedidos: Array<z.input<typeof Pedido>> = [];
    let limiteAplicado = false;
    let consultados = 0;
    let sinLineas = 0;
    for (const f of candidatos) {
      if (pedidos.length === tope) {
        limiteAplicado = true;
        break;
      }
      const fecha = fechaIso(f.date);
      const vence = fechaIso(f.expirationDate);
      const pedido: z.input<typeof Pedido> = {
        numero: f.number,
        ...(fecha ? { fecha } : {}),
        ...(vence ? { vence } : {}),
        cliente: { ...(f.clientId ? { codigo: f.clientId } : {}), ...(f.client ? { nombre: corto(f.client) } : {}) },
        ...(f.seller ? { vendedor: corto(f.seller) } : {}),
        ...(f.local ? { local: corto(f.local) } : {}),
        estado: { codigo: f.state ?? "", ...(f.stateLabel ? { texto: f.stateLabel } : {}), ...(f.stateGroup ? { grupo: f.stateGroup } : {}) },
        monto: f.total ?? 0,
        moneda: f.coinId ?? "",
      };
      const docs = (f.invoiced ?? []).filter((d) => d.number != null && String(d.number) !== "");
      if (docs.length) {
        pedido.documentos = docs.map((d) => ({
          numero: String(d.number),
          tipo: corto(d.documentType || d.documentTypeId || ""),
          ...(d.documentTypeId ? { codigoTipo: d.documentTypeId } : {}),
          ...(d.total != null ? { total: d.total } : {}),
        }));
      }
      if (entrada.conLineas) {
        if (consultados === MAX_PEDIDOS_CON_LINEAS) {
          limiteAplicado = true;
          break;
        }
        consultados++;
        const det = Number.isFinite(Number(f.number)) ? await leerLineas(api, Number(f.number)) : null;
        if (det) {
          pedido.lineas = det.lineas;
          pedido.porDespachar = det.lineas.reduce((s, l) => s + l.porDespachar, 0);
          if (det.lineasTruncadas) pedido.lineasTruncadas = true;
          if (det.reservaStock !== undefined) pedido.reservaStock = det.reservaStock;
          if (det.estadoDespacho) pedido.estadoDespacho = det.estadoDespacho;
        } else {
          // Sin detalle no se sabe si tiene pendiente: se devuelve marcado, nunca se descarta.
          pedido.lineasNoDisponibles = true;
          sinLineas++;
        }
        // Sin detalle o con las líneas truncadas no se sabe si queda algo: se devuelve, marcado.
        if (entrada.soloConPendiente && det && !det.lineasTruncadas && !(pedido.porDespachar && pedido.porDespachar > 0)) continue;
      }
      pedidos.push(pedido);
    }

    return {
      desde,
      hasta,
      pedidos,
      totalesPorMoneda: totalesPorMoneda(pedidos.map((p) => ({ monto: p.monto, moneda: p.moneda }))),
      totalFilas: entrada.soloConPendiente ? pedidos.length : candidatos.length,
      limiteAplicado,
      anuladosExcluidos: excluirAnulados ? delCliente.filter(anulados).length : 0,
      periodoIncompleto: incompleto,
      pedidosSinLineas: sinLineas,
    };
  },
});
