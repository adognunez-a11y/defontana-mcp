/**
 * APIs de Ventas del mock con la FORMA REAL de `docs/ficha-ventas.md` (etapa 2, entrega 2A).
 * Igual que `mock/inventario.ts`: responde por campo raíz, valida la firma de argumentos y rechaza
 * los campos que no existen en el tipo real.
 *
 * Módulos (URL `/appsync/<modulo>`):
 * - `ov`           → pedidos: listado DataTables, detalle y compromisos de entrega por artículo
 * - `cotizaciones` → listado DataTables de cotizaciones
 * Y `getClientes`, que en el ERP real vive en la API de inventario (`inventario-cl`).
 */
import { campos, ErrorConsultaMock, type ResolverCampo, type Variables } from "./consulta.js";
import { leerFixture } from "./fixtures.js";

// ------------------------------------------------------------------ fixtures

interface Cliente {
  IDCliente: string;
  Nombre: string;
  CodLegal: string | null;
}
interface LineaPedido {
  line: number;
  code: string;
  name: string;
  unit: string;
  count: number;
  price: number;
  shippedAmount: number;
  invoicedAmount: number;
  stateDetail: string;
  deliveryDate: string | null;
}
interface Pedido {
  number: number;
  clientId: string;
  date: string;
  seller: string;
  state: string;
  stateGroup: string;
  stateLabel: string;
  coinId: string;
  /** Documentos que facturaron el pedido; el listado da `total` como número sin formato en texto. */
  invoiced?: { number: string; documentType: string; documentTypeId: string; total: number }[];
  details: LineaPedido[];
}
interface Cotizacion {
  number: number;
  emissionDate: string;
  dueDate: string;
  clientId: string;
  seller: string;
  state: string;
  orderId: number | null;
  total: number;
  coinId: string;
  /** Líneas del detalle (`getQuote`); sin ellas, el mock responde `type: "error"`. */
  details?: Array<{ code: string; name: string; unit: string; count: number; price: number; isService?: boolean; comment?: string }>;
}
interface Comercial {
  tamanoPaginaClientes: number;
  clientes: Cliente[];
  cotizaciones: Cotizacion[];
  pedidos: Pedido[];
}
const comercial = () => leerFixture<Comercial>("ventas/comercial.json");
const cliente = (id: string) => comercial().clientes.find((c) => c.IDCliente === id);

const LOCAL = "Casa Matriz Ejemplo";
/** Como el ERP real: el listado no devuelve más de 100 filas por página. */
const MAX_FILAS_TABLA = 100;

// ------------------------------------------------------------------ firmas y campos reales

export const FIRMAS_VENTAS: Record<string, RegExp> = {
  getClientes: /getClientes\(\s*nextToken:\s*\$nextToken\s*\)/,
  getQuotesByCompany: /getQuotesByCompany\(\s*input:\s*\$input\s*\)/,
  getOrdersByCompany:
    /getOrdersByCompany\(\s*draw:\s*\$draw,\s*start:\s*\$start,\s*length:\s*\$length,\s*columns:\s*\$columns,\s*order:\s*\$order,\s*search:\s*\$search,\s*stateGroupFilter:\s*\$stateGroupFilter,\s*hasUserListPrivacity:\s*\$hasUserListPrivacity\s*\)/,
  getOrder: /getOrder\(\s*orderNumber:\s*\$orderNumber\s*\)/,
  getQuote: /getQuote\(\s*input:\s*\$input\s*\)/,
  getCompromisosEntregaForInventory: /getCompromisosEntregaForInventory\(\s*articuloId:\s*\$articuloId\s*(,\s*fechaHasta:\s*\$fechaHasta\s*)?\)/,
};

/** Campos de cada tipo, tal como los muestran la ficha y la introspección (sonda del 2026-12-09). */
export const CAMPOS_VENTAS: Record<string, readonly string[]> = {
  getClientes: campos("totalRows nextToken items IDCliente Nombre CodLegal"),
  getQuotesByCompany: campos(
    "draw recordsTotal recordsFiltered isSellerUser error data number emissionDate dueDate client clientId clientCode seller sellerId local " +
      "closingProbability documentTypeId state hasService hasWorkOrder workOrderId isWorkOrderInvoiced orderId total phoneClient coinId paymentId " +
      "daysUntilExpiration daysSinceCreation rejectionReason",
  ),
  getOrdersByCompany: campos(
    "draw recordsTotal recordsFiltered data number date client userId documentTypeId seller sellerId pricing state oldState local localId " +
      "billingType total isExpired clientId canEdit expirationDate coinId paymentId daysUntilExpiration daysSinceCreation progressPercent " +
      "stateGroup stateLabel pending documentType isOrderRS invoiced productionOrders error",
  ),
  getOrder: campos(
    "type message data number state reserveStock warehouseId deliveryStatus creationDate expirationDate day month year client details " +
      "deliveryDate deliveryTime shippedAmount invoicedAmount stateDetail properties orderLine total attachedLine attachedFolio tax isService " +
      "code barCode barCodeP name unit count price comment serial lotes isExempt usesLotes usesSerial discount detailedDescription " +
      "productComment tipoDescripcion inverseCalculation orderNum tipoGratuidad line dispatchGuideNum lotId serialId",
  ),
  getQuote: campos("type message data folio gloss details code name unit count isService comment total"),
  getCompromisosEntregaForInventory: campos(
    "fechaEntrega numeroPedido fechaIngreso rutCliente nombreCliente local vendedor cantidadPedida cantidadDespachada cantidadPendiente",
  ),
};

// ------------------------------------------------------------------ utilidades

const masDias = (fecha: string, dias: number) => {
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
};
const partes = (fecha: string | null) => {
  if (!fecha) return null;
  const [year, month, day] = fecha.split("-").map(Number);
  return { day, month, year };
};
const neto = (p: Pedido) => p.details.reduce((s, l) => s + l.count * l.price, 0);
/** Total bruto (IVA 19 %), como el listado; con decimales solo en moneda extranjera. */
const bruto = (p: Pedido) => {
  const t = neto(p) * 1.19;
  return p.coinId === "PESO" ? Math.round(t) : Number(t.toFixed(2));
};

interface Columna {
  data?: unknown;
  name?: unknown;
  search?: { value?: unknown };
}

/** Exige las columnas en el orden de la ficha (la tabla del ERP depende de ellas) y devuelve sus búsquedas. */
function columnasTabla(v: unknown, nombres: readonly string[]): Map<string, string> {
  if (!Array.isArray(v) || v.length !== nombres.length) throw new ErrorConsultaMock(`columns: se esperaban ${nombres.length} columnas`);
  const busquedas = new Map<string, string>();
  (v as Columna[]).forEach((c, i) => {
    if (c?.data !== nombres[i] && c?.name !== nombres[i]) throw new ErrorConsultaMock(`columns[${i}]: se esperaba ${nombres[i]}`);
    busquedas.set(nombres[i]!, typeof c.search?.value === "string" ? c.search.value : "");
  });
  return busquedas;
}

function pagina(v: { start?: unknown; length?: unknown }) {
  const start = Number(v.start ?? 0);
  const length = Math.min(Number(v.length ?? 10), MAX_FILAS_TABLA);
  if (!Number.isInteger(start) || start < 0 || !Number.isInteger(length) || length < 1) throw new ErrorConsultaMock("start/length inválidos");
  return { start, length };
}

// ------------------------------------------------------------------ resolvers

export function getClientes(v: Variables) {
  const { clientes, tamanoPaginaClientes } = comercial();
  const inicio = typeof v.nextToken === "string" && v.nextToken ? Number(v.nextToken) : 0;
  if (!Number.isInteger(inicio) || inicio < 0) throw new ErrorConsultaMock("nextToken inválido");
  const fin = inicio + tamanoPaginaClientes;
  return {
    getClientes: {
      totalRows: clientes.length,
      nextToken: fin < clientes.length ? String(fin) : null,
      items: clientes.slice(inicio, fin),
    },
  };
}

/**
 * Montos como los muestran las tablas reales (batería del 2026-12-11): texto con prefijo de moneda.
 * Cotizaciones: coma de miles y punto decimal. Pedidos: punto de miles y coma decimal.
 */
function montoTabla(n: number, moneda: string, miles: "," | "."): string {
  const [entero, decimales] = Math.abs(n).toString().split(".");
  const conMiles = entero!.replace(/\B(?=(\d{3})+(?!\d))/g, miles);
  const dec = decimales ? (miles === "," ? "." : ",") + decimales : "";
  const prefijo = moneda === "PESO" ? "$" : miles === "," ? "US" : "US$";
  return `${n < 0 ? "-" : ""}${prefijo} ${conMiles}${dec}`;
}

const COLUMNAS_COTIZACIONES = ["number", "orderId", "emissionDate", "client", "seller", "closingProbability", "state", "total", "actions"];

function getQuotesByCompany(v: Variables) {
  const input = v.input as { columns?: unknown; order?: Array<{ dir?: unknown }>; start?: unknown; length?: unknown } | undefined;
  if (!input) throw new ErrorConsultaMock("Variable 'input' es obligatoria");
  columnasTabla(input.columns, COLUMNAS_COTIZACIONES);
  const { start, length } = pagina(input);
  const asc = input.order?.[0]?.dir === "asc";
  const filas = [...comercial().cotizaciones]
    .sort((a, b) => (asc ? 1 : -1) * (a.emissionDate.localeCompare(b.emissionDate) || a.number - b.number))
    .map((q) => {
      const c = cliente(q.clientId);
      return {
        number: q.number,
        emissionDate: q.emissionDate,
        dueDate: q.dueDate,
        client: c?.Nombre ?? null,
        // Como el ERP real (batería del 2026-12-11): `clientId` es el RUT pegado al nombre y el código va en `clientCode`.
        clientId: c ? `${c.CodLegal}${c.Nombre}` : null,
        clientCode: q.clientId,
        seller: q.seller,
        sellerId: null,
        local: LOCAL,
        closingProbability: 50,
        documentTypeId: "COT",
        state: q.state,
        hasService: false,
        hasWorkOrder: false,
        workOrderId: null,
        isWorkOrderInvoiced: false,
        orderId: q.orderId,
        total: montoTabla(q.total, q.coinId, ","),
        phoneClient: null,
        coinId: q.coinId,
        paymentId: null,
      };
    });
  return {
    getQuotesByCompany: { draw: 1, recordsTotal: filas.length, recordsFiltered: filas.length, isSellerUser: false, error: null, data: filas.slice(start, start + length) },
  };
}

const COLUMNAS_PEDIDOS = ["Details", "Numero", "FacturaAnticipada", "FecIngreso", "IDClienteEmp", "IDVendedor", "Cotizacion", "Estado", "IDLocal", "TotalPed", "OrdenProduccion"];
const GRUPOS = new Set(["pending_approval", "ready_for_action", "in_progress", "completed", "cancelled"]);

function getOrdersByCompany(v: Variables) {
  const busquedas = columnasTabla(v.columns, COLUMNAS_PEDIDOS);
  const { start, length } = pagina(v);
  const grupo = v.stateGroupFilter;
  if (grupo !== undefined && grupo !== null && !GRUPOS.has(String(grupo))) throw new ErrorConsultaMock("stateGroupFilter: valor fuera de OrderStateGroup");
  const [desde, hasta] = (busquedas.get("FecIngreso") ?? "").split("@");
  const filas = comercial()
    .pedidos.filter((p) => !grupo || p.stateGroup === grupo)
    .filter((p) => (!desde || p.date >= desde) && (!hasta || p.date <= hasta))
    .sort((a, b) => b.date.localeCompare(a.date) || b.number - a.number)
    .map((p) => ({
      number: String(p.number),
      date: p.date,
      client: cliente(p.clientId)?.Nombre ?? null,
      clientId: p.clientId,
      seller: p.seller,
      local: LOCAL,
      state: p.state,
      stateGroup: p.stateGroup,
      stateLabel: p.stateLabel,
      total: montoTabla(bruto(p), p.coinId, "."),
      coinId: p.coinId,
      expirationDate: masDias(p.date, 30),
      isExpired: false,
      daysUntilExpiration: 30,
      pending: [],
      invoiced: (p.invoiced ?? []).map((d) => ({ ...d, total: String(d.total), isOrderRS: false })),
      productionOrders: [],
    }));
  return { getOrdersByCompany: { draw: 1, recordsTotal: filas.length, recordsFiltered: filas.length, error: null, data: filas.slice(start, start + length) } };
}

function estadoDespacho(p: Pedido) {
  const pedido = p.details.reduce((s, l) => s + l.count, 0);
  const despachado = p.details.reduce((s, l) => s + l.shippedAmount, 0);
  return despachado === 0 ? "PENDING" : despachado >= pedido ? "DELIVERED" : "PARTIAL";
}

function getOrder(v: Variables) {
  if (typeof v.orderNumber !== "number") throw new ErrorConsultaMock("orderNumber: Float! es obligatorio");
  const p = comercial().pedidos.find((x) => x.number === v.orderNumber);
  if (!p) return { getOrder: { type: "error", message: "No se encontró el pedido", data: null } };
  return {
    getOrder: {
      type: "success",
      message: null,
      data: {
        number: p.number,
        state: p.state,
        reserveStock: false,
        deliveryStatus: estadoDespacho(p),
        creationDate: partes(p.date),
        expirationDate: partes(masDias(p.date, 30)),
        details: p.details.map((l) => ({
          line: l.line,
          code: l.code,
          name: l.name,
          unit: l.unit,
          count: l.count,
          price: l.price,
          total: Math.round(l.count * l.price * 100) / 100,
          shippedAmount: l.shippedAmount,
          invoicedAmount: l.invoicedAmount,
          stateDetail: l.stateDetail,
          isService: false,
          deliveryDate: partes(l.deliveryDate),
        })),
      },
    },
  };
}

function getQuote(v: Variables) {
  const input = v.input as { folio?: unknown; action?: unknown; hasUserListPrivacity?: unknown; useInventoryV2?: unknown } | undefined;
  if (!input || typeof input.folio !== "number") throw new ErrorConsultaMock("input.folio es obligatorio");
  if (input.action !== 0) throw new ErrorConsultaMock("input.action: la ficha solo usa 0 (cargar)");
  const q = comercial().cotizaciones.find((x) => x.number === input.folio);
  if (!q?.details) return { getQuote: { type: "error", message: "No se encontró la cotización", data: null } };
  return {
    getQuote: {
      type: "success",
      message: null,
      data: {
        folio: q.number,
        gloss: null,
        details: q.details.map((l) => ({
          code: l.code,
          name: l.name,
          unit: l.unit,
          count: l.count,
          isService: l.isService ?? false,
          comment: l.comment ?? null,
          // Neto, como el real: la suma de las líneas por 1,19 es el total bruto del listado.
          total: Math.round(l.count * l.price * 100) / 100,
        })),
      },
    },
  };
}

/** Lo pendiente de despachar de un artículo en los pedidos vigentes (ni completos ni anulados). */
function getCompromisosEntregaForInventory(v: Variables) {
  if (typeof v.articuloId !== "string" || !v.articuloId) throw new ErrorConsultaMock("articuloId es obligatorio");
  const salida = [];
  for (const p of comercial().pedidos) {
    if (p.stateGroup === "completed" || p.stateGroup === "cancelled") continue;
    const c = cliente(p.clientId);
    for (const l of p.details) {
      if (l.code !== v.articuloId || l.count - l.shippedAmount <= 0) continue;
      salida.push({
        // El tipo real es String!: un pedido sin fecha llega con texto vacío.
        fechaEntrega: l.deliveryDate ?? "",
        numeroPedido: p.number,
        fechaIngreso: p.date,
        rutCliente: c?.CodLegal ?? null,
        nombreCliente: c?.Nombre ?? null,
        local: LOCAL,
        vendedor: p.seller,
        cantidadPedida: l.count,
        cantidadDespachada: l.shippedAmount,
        cantidadPendiente: l.count - l.shippedAmount,
      });
    }
  }
  return { getCompromisosEntregaForInventory: salida };
}

/** Lo que piden las pantallas al abrirse (y sirve de request para capturar el token). */
const pantalla = (campo: string, valor: unknown): ResolverCampo => () => ({ [campo]: valor });

export const resolversVentas: Record<string, Record<string, ResolverCampo>> = {
  ov: {
    getOrdersByCompany,
    getOrder,
    getCompromisosEntregaForInventory,
    getOrderPipeline: pantalla("getOrderPipeline", { total: 0 }),
  },
  cotizaciones: {
    getQuotesByCompany,
    getQuote,
  },
};
