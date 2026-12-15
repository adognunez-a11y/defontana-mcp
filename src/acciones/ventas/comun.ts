/**
 * Lo que comparten las acciones de Ventas (etapa 2, entrega 2A): pantallas, reconocimiento de la
 * request de cada API y las consultas REALES de `docs/ficha-ventas.md`.
 *
 * Cada módulo comercial (Cotizaciones, Pedidos) tiene su propia API AppSync y su propio token. La API
 * se reconoce por las operaciones que pide su pantalla al abrirse, no por su URL (el id de la API no se
 * fija), igual que la de órdenes de compra en `inventario/listar-pendientes-recepcion.ts`.
 */
import { z } from "zod";
import type { ApiCapturada, Contexto, RequestCapturada } from "../../nucleo/accion.js";
import { ErrorConCodigo } from "../../nucleo/ejecutor.js";
import { normalizarTexto, sinStringsNiComentarios } from "../../nucleo/parseo.js";
import { NumeroApi, TextoApi, capturarInventario, formaInesperada, hostYRuta } from "../inventario/buscar-productos.js";

export const HASH_PEDIDOS = "#/Ventas/Pedidos/ListadoDocumentosBeta";
export const PANTALLA_PEDIDOS = "Ventas › Pedidos › Listado de Documentos";
export const HASH_COTIZACIONES = "#/Ventas/Cotizaciones/ListadoDocumentosBeta";
export const PANTALLA_COTIZACIONES = "Ventas › Cotizaciones › Listado de Documentos";

/**
 * Si el cuerpo es una consulta GraphQL de solo lectura (todas las operaciones del lote) y alguna pide
 * una de `operaciones`. Se mira la consulta sin strings ni comentarios: un `# getOrdersByCompany` en un
 * comentario, o dentro de una mutation, no basta.
 */
export function pideOperacion(post: string | null | undefined, operaciones: RegExp): boolean {
  let cuerpo: unknown;
  try {
    cuerpo = JSON.parse(post ?? "");
  } catch {
    return false;
  }
  const lote = Array.isArray(cuerpo) ? cuerpo : [cuerpo];
  if (lote.length === 0) return false;
  const consultas: string[] = [];
  for (const op of lote) {
    const q = (op as { query?: unknown } | null)?.query;
    if (typeof q !== "string") return false;
    const limpia = sinStringsNiComentarios(q);
    if (/\b(mutation|subscription)\b/.test(limpia)) return false;
    consultas.push(limpia);
  }
  return consultas.some((q) => operaciones.test(q));
}

/**
 * Request de una pantalla comercial: pide una de sus operaciones de apertura, lleva `authorization` y
 * va a un host permitido: AppSync de AWS o Defontana por https; en el mock, solo loopback con la ruta
 * `/appsync/<moduloMock>`.
 */
function esApiComercial(r: RequestCapturada, operaciones: RegExp, moduloMock: string): boolean {
  const u = hostYRuta(r.url);
  if (!u || !r.headers["authorization"]) return false;
  if (!pideOperacion(r.post, operaciones)) return false;
  const https = r.url.startsWith("https://");
  if (https && /^[a-z0-9]+\.appsync-api\.[a-z0-9-]+\.amazonaws\.com$/.test(u.host)) return true;
  if (https && u.host.endsWith(".defontana.com")) return true;
  return (u.host === "127.0.0.1" || u.host === "localhost") && u.ruta === `/appsync/${moduloMock}`;
}

/** Operaciones que pide la pantalla nueva de Pedidos al abrirse (sonda de la central, 2026-12-09). */
const OPERACIONES_PEDIDOS = /\b(getOrdersByCompany|getOrderApprovals|getOrderBusinessCycleConfig|getOrderPipeline)\b/;
export const esApiPedidos = (r: RequestCapturada) => esApiComercial(r, OPERACIONES_PEDIDOS, "ov");

/** Operación que pide la pantalla nueva de Cotizaciones al abrirse. */
const OPERACIONES_COTIZACIONES = /\bgetQuotesByCompany\b/;
export const esApiCotizaciones = (r: RequestCapturada) => esApiComercial(r, OPERACIONES_COTIZACIONES, "cotizaciones");

// ------------------------------------------------------------------ consultas (copia exacta de la ficha)

export const CONSULTA_CLIENTES =
  "query Clientes($nextToken: String) { getClientes(nextToken: $nextToken) { totalRows nextToken items { IDCliente Nombre CodLegal } } }";

export const CONSULTA_COTIZACIONES =
  "query GetQuotesByCompany($input: QueryInput!) { getQuotesByCompany(input: $input) { draw recordsTotal recordsFiltered isSellerUser error data { number emissionDate dueDate client clientId clientCode seller sellerId local closingProbability documentTypeId state hasService hasWorkOrder workOrderId isWorkOrderInvoiced orderId total phoneClient coinId paymentId } } }";

/** Detalle de una cotización, una por llamada (ficha, "Detalle de una cotización"). */
export const CONSULTA_COTIZACION =
  "query GetQuote($input: PricingLoadInput!) { getQuote(input: $input) { type message data { folio gloss details { code name unit count isService comment total } } } }";

/** `input` de `getQuote`, tal como la ficha. */
export function peticionCotizacion(folio: number): Record<string, unknown> {
  return { input: { folio, action: 0, hasUserListPrivacity: false, useInventoryV2: false } };
}

export const CONSULTA_PEDIDOS =
  "query GetOrdersByCompany($draw: Int, $start: Int, $length: Int, $columns: [DataTableColumnInput], $order: [DataTableOrderInput], $search: DataTableSearchInput, $stateGroupFilter: OrderStateGroup, $hasUserListPrivacity: Boolean) { getOrdersByCompany(draw: $draw, start: $start, length: $length, columns: $columns, order: $order, search: $search, stateGroupFilter: $stateGroupFilter, hasUserListPrivacity: $hasUserListPrivacity) { draw recordsTotal recordsFiltered data { number date client userId documentTypeId seller sellerId pricing state oldState local localId billingType total isExpired clientId canEdit expirationDate coinId paymentId daysUntilExpiration daysSinceCreation progressPercent stateGroup stateLabel pending { number documentType documentTypeId total isOrderRS } invoiced { number documentType documentTypeId total isOrderRS } productionOrders { number state } } error } }";

export const CONSULTA_PEDIDO =
  "query GetOrder($orderNumber: Float!) { getOrder(orderNumber: $orderNumber) { type message data { number state reserveStock deliveryStatus creationDate { day month year } expirationDate { day month year } details { line code name unit count price total shippedAmount invoicedAmount stateDetail isService deliveryDate { day month year } } } } }";

export const CONSULTA_COMPROMISOS =
  "query Compromisos($articuloId: String!) { getCompromisosEntregaForInventory(articuloId: $articuloId) { fechaEntrega numeroPedido fechaIngreso rutCliente nombreCliente cantidadPedida cantidadDespachada cantidadPendiente } }";

/** El servidor no devuelve más de 100 filas por página en las tablas DataTables (cotizaciones, pedidos). */
export const PAGINA_TABLA = 100;
/**
 * Monto como lo muestran las tablas DataTables de Ventas (batería real del 2026-12-11): texto con
 * prefijo de moneda (`$`, `US$` o letras) y separadores de miles y decimales. Cada tabla tiene su
 * convención fija: cotizaciones `$ 1,234,567` (coma de miles, punto decimal), pedidos
 * `$ 1.234.567` y `US$ 1.234,5678` (punto de miles, coma decimal). Se lee con la de la tabla; un
 * grupo de miles que no tenga 3 dígitos o el separador ajeno no calza: mejor fallar que leer mal.
 */
export function leerMontoTabla(texto: string, miles: "," | "."): number | undefined {
  const sep = miles === "," ? "," : "\\.";
  const dec = miles === "," ? "\\." : ",";
  const m = new RegExp(`^(-)?\\s*(?:\\p{L}{1,4}\\s*)?\\$?\\s*(-)?(\\d{1,3}(?:${sep}\\d{3})+|\\d+)(?:${dec}(\\d+))?$`, "u").exec(texto.trim());
  if (!m || (m[1] && m[2])) return undefined;
  const n = Number(m[3]!.split(miles).join("") + (m[4] ? `.${m[4]}` : ""));
  return m[1] || m[2] ? -n : n;
}
function montoTabla(miles: "," | ".") {
  return z.union([
    z.number(),
    z.string().transform((t, ctx) => {
      const n = leerMontoTabla(t, miles);
      if (n === undefined) {
        ctx.addIssue({ code: "custom", message: "monto con formato desconocido" });
        return z.NEVER;
      }
      return n;
    }),
  ]);
}
/** `total` del listado de cotizaciones: coma de miles, punto decimal. */
export const MontoCotizacion = montoTabla(",");
/** `total` del listado de pedidos: punto de miles, coma decimal. */
export const MontoPedido = montoTabla(".");


// ------------------------------------------------------------------ pedidos: tabla DataTables

/** Columnas de la tabla de pedidos, en el orden de la ficha; el rango de fechas va en `FecIngreso`. */
export function peticionPedidos(desde: string, hasta: string, start: number, grupo?: string): Record<string, unknown> {
  const columnas = ["Details", "Numero", "FacturaAnticipada", "FecIngreso", "IDClienteEmp", "IDVendedor", "Cotizacion", "Estado", "IDLocal", "TotalPed", "OrdenProduccion"];
  return {
    draw: 1,
    start,
    length: PAGINA_TABLA,
    columns: columnas.map((c) => ({
      data: c,
      name: c,
      searchable: true,
      orderable: false,
      search: { value: c === "FecIngreso" ? `${desde}@${hasta}` : "", regex: false },
    })),
    order: [],
    search: { value: "", regex: false },
    hasUserListPrivacity: false,
    ...(grupo ? { stateGroupFilter: grupo } : {}),
  };
}

/** Grupos de estado de un pedido (`OrderStateGroup`) que acepta la entrada `estado`. */
export const GRUPOS_ESTADO = {
  en_curso: ["ready_for_action", "in_progress"],
  por_aprobar: ["pending_approval"],
  completados: ["completed"],
  anulados: ["cancelled"],
  todos: [undefined],
} as const;

/**
 * Documento que facturó un pedido (`invoiced` del listado). En la cuenta probada (2026-12-15) son
 * facturas (`XFVAELECT`, "F.VTA AFECTA ELECT.") y prestaciones (`P`); `number` y `total` vienen como
 * texto numérico sin formato (`total` con punto decimal, p. ej. `1234.5`).
 */
const DocumentoDePedido = z.object({
  number: TextoApi.nullish(),
  documentType: z.string().nullish(),
  documentTypeId: z.string().nullish(),
  // Número sin formato (dígitos y punto decimal), no el texto de la tabla. Un total ilegible se omite:
  // este campo es un agregado y no debe tumbar el listado de pedidos.
  total: NumeroApi.nullish().catch(undefined),
});

export const RespuestaPedidos = z.object({
  getOrdersByCompany: z.object({
    recordsTotal: NumeroApi.nullish(),
    recordsFiltered: NumeroApi.nullish(),
    error: z.string().nullish(),
    data: z
      .array(
        z.object({
          number: TextoApi,
          date: z.string().nullish(),
          client: z.string().nullish(),
          clientId: TextoApi.nullish(),
          seller: z.string().nullish(),
          local: z.string().nullish(),
          state: z.string().nullish(),
          stateGroup: z.string().nullish(),
          stateLabel: z.string().nullish(),
          total: MontoPedido.nullish(),
          coinId: z.string().nullish(),
          expirationDate: z.string().nullish(),
          isExpired: z.boolean().nullish(),
          daysUntilExpiration: NumeroApi.nullish(),
          invoiced: z.array(DocumentoDePedido).nullish(),
        }),
      )
      .nullish(),
  }),
});
export type FilaPedido = NonNullable<z.output<typeof RespuestaPedidos>["getOrdersByCompany"]["data"]>[number];

const Dia = z.object({ day: NumeroApi, month: NumeroApi, year: NumeroApi }).nullish();

export const RespuestaCotizacion = z.object({
  getQuote: z
    .object({
      type: z.string().nullish(),
      message: z.string().nullish(),
      data: z
        .object({
          folio: TextoApi.nullish(),
          details: z
            .array(
              z.object({
                code: TextoApi.nullish(),
                name: z.string().nullish(),
                unit: z.string().nullish(),
                count: NumeroApi.nullish(),
                isService: z.boolean().nullish(),
                total: NumeroApi.nullish(),
              }),
            )
            .nullish(),
        })
        .nullish(),
    })
    .nullish(),
});

export const RespuestaPedido = z.object({
  getOrder: z
    .object({
      type: z.string().nullish(),
      message: z.string().nullish(),
      data: z
        .object({
          number: NumeroApi,
          state: z.string().nullish(),
          deliveryStatus: z.string().nullish(),
          reserveStock: z.boolean().nullish(),
          creationDate: Dia,
          expirationDate: Dia,
          details: z.array(
            z.object({
              line: NumeroApi.nullish(),
              code: TextoApi,
              name: z.string().nullish(),
              unit: z.string().nullish(),
              count: NumeroApi.nullish(),
              price: NumeroApi.nullish(),
              total: NumeroApi.nullish(),
              shippedAmount: NumeroApi.nullish(),
              invoicedAmount: NumeroApi.nullish(),
              stateDetail: z.string().nullish(),
              isService: z.boolean().nullish(),
              deliveryDate: Dia,
            }),
          ),
        })
        .nullish(),
    })
    .nullish(),
});
export type DetallePedido = NonNullable<NonNullable<z.output<typeof RespuestaPedido>["getOrder"]>["data"]>;

/** `{ day, month, year }` → `AAAA-MM-DD` (o `undefined` si viene vacío o incompleto). */
export function diaIso(d: { day: number; month: number; year: number } | null | undefined): string | undefined {
  if (!d || !d.year || !d.month || !d.day) return undefined;
  return `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;
}

export const RespuestaCompromisos = z.object({
  getCompromisosEntregaForInventory: z.array(
    z.object({
      fechaEntrega: z.string().nullish(),
      numeroPedido: NumeroApi,
      fechaIngreso: z.string().nullish(),
      rutCliente: z.string().nullish(),
      nombreCliente: z.string().nullish(),
      cantidadPedida: NumeroApi.nullish(),
      cantidadDespachada: NumeroApi.nullish(),
      cantidadPendiente: NumeroApi.nullish(),
    }),
  ),
});

/** Hoy en la zona local, `AAAA-MM-DD`. */
export function hoyLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** `fecha` menos `dias` días, `AAAA-MM-DD`. */
export function restarDias(fecha: string, dias: number): string {
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - dias);
  return d.toISOString().slice(0, 10);
}

/** Días entre dos fechas `AAAA-MM-DD` (b − a). */
export function diasEntre(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
}

/** Nota común sobre montos: brutos y en su moneda, sin sumar monedas distintas. */
export const NOTA_MONTOS =
  " Los montos son BRUTOS (con impuestos), tal como los muestra el listado del ERP, y van en su moneda (`moneda`): " +
  "los totales se separan por moneda, nunca se suman monedas distintas.";

/** Totales por moneda de una lista de filas con `monto` y `moneda`. */
export function totalesPorMoneda(filas: ReadonlyArray<{ monto: number; moneda: string }>): Array<{ moneda: string; total: number; cantidad: number }> {
  const t = new Map<string, { total: number; cantidad: number }>();
  for (const f of filas) {
    const x = t.get(f.moneda) ?? { total: 0, cantidad: 0 };
    x.total += f.monto;
    x.cantidad += 1;
    t.set(f.moneda, x);
  }
  return [...t].map(([moneda, x]) => ({ moneda, total: Math.round(x.total * 100) / 100, cantidad: x.cantidad }));
}

// ------------------------------------------------------------------ fechas del ERP

/**
 * `AAAA-MM-DD` desde una fecha del ERP: ISO (con o sin hora) o `DD-MM-AAAA` / `DD/MM/AAAA`. La forma
 * exacta de algunas fechas de Ventas todavía no se vio con datos (ficha, "Lo que NO se sabe"), así
 * que se aceptan las dos. Cualquier otra cosa: `undefined` (nunca se inventa una fecha).
 */
/** Largo máximo de un texto libre del ERP en la salida (nombre, vendedor…): una respuesta hostil no la infla. */
export const MAX_TEXTO = 200;
export const corto = (t: string) => (t.length > MAX_TEXTO ? `${t.slice(0, MAX_TEXTO - 1)}…` : t);

export function fechaIso(v: string | null | undefined): string | undefined {
  if (!v) return undefined;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dma = /^(\d{2})[-/](\d{2})[-/](\d{4})/.exec(v);
  if (dma) return `${dma[3]}-${dma[2]}-${dma[1]}`;
  return undefined;
}

// ------------------------------------------------------------------ clientes

const RespuestaClientes = z.object({
  getClientes: z.object({
    totalRows: NumeroApi.nullish(),
    nextToken: z.string().nullish(),
    items: z.array(z.object({ IDCliente: TextoApi, Nombre: z.string().nullish(), CodLegal: z.string().nullish() })),
  }),
});

export interface ClienteErp {
  codigo: string;
  nombre: string;
  rut?: string;
}

export const ClienteSalida = z.object({
  codigo: z.string().describe("Código del cliente en el ERP (IDCliente)"),
  nombre: z.string().describe("Razón social o nombre"),
  rut: z.string().optional().describe("RUT (CodLegal); puede faltar en clientes extranjeros"),
});

/** Tope de clientes leídos (como el catálogo de artículos). */
export const MAX_CLIENTES = 20_000;
const MAX_PAGINAS_CLIENTES = 400;

/** Recorre la cartera de clientes por páginas (`nextToken`); `getClientes` no filtra por texto. */
export async function recorrerClientes(api: ApiCapturada, alCliente: (c: ClienteErp) => void): Promise<{ incompleto: boolean; leidos: number }> {
  let nextToken: string | null = null;
  let leidos = 0;
  const vistos = new Set<string>();
  for (let pagina = 0; ; pagina++) {
    const crudo = await api.graphql(CONSULTA_CLIENTES, { nextToken });
    const r = RespuestaClientes.safeParse(crudo);
    if (!r.success) throw formaInesperada("clientes", r.error, crudo);
    const { items, nextToken: siguiente } = r.data.getClientes;
    for (const c of items) alCliente({ codigo: c.IDCliente, nombre: c.Nombre ?? "", ...(c.CodLegal ? { rut: c.CodLegal } : {}) });
    leidos += items.length;
    nextToken = siguiente || null;
    if (!nextToken) return { incompleto: false, leidos };
    if (vistos.has(nextToken) || items.length === 0) throw formaInesperada("clientes (la paginación no avanza)");
    vistos.add(nextToken);
    if (leidos >= MAX_CLIENTES || pagina + 1 >= MAX_PAGINAS_CLIENTES) return { incompleto: true, leidos };
  }
}

/** RUT sin puntos ni espacios, en mayúsculas, con guion antes del dígito verificador. */
export function normalizarRut(rut: string): string {
  const limpio = rut.replace(/[.\s]/g, "").toUpperCase();
  return limpio.includes("-") ? limpio : `${limpio.slice(0, -1)}-${limpio.slice(-1)}`;
}

const pareceRut = (t: string) => /^\d{1,2}\.?\d{3}\.?\d{3}-?[\dkK]$/.test(t.trim());

/**
 * Qué tan bien calza un cliente con el texto: 2 = código o RUT exacto, 1 = todas las palabras del
 * texto están en el nombre (sin tildes ni mayúsculas), 0 = no calza.
 */
export function calceCliente(c: ClienteErp, texto: string): 0 | 1 | 2 {
  const t = texto.trim();
  if (normalizarTexto(c.codigo) === normalizarTexto(t)) return 2;
  if (c.rut && pareceRut(t) && normalizarRut(c.rut) === normalizarRut(t)) return 2;
  const palabras = normalizarTexto(t).split(/\s+/).filter(Boolean);
  const nombre = normalizarTexto(c.nombre);
  return palabras.length > 0 && palabras.every((p) => nombre.includes(p)) ? 1 : 0;
}

/** Coincidencias de `texto` en la cartera: las exactas, si hay; si no, las por nombre. */
export function filtrarClientes(todos: readonly ClienteErp[], texto: string): ClienteErp[] {
  const exactos = todos.filter((c) => calceCliente(c, texto) === 2);
  return exactos.length > 0 ? exactos : todos.filter((c) => calceCliente(c, texto) === 1);
}

/**
 * Un cliente a partir de su código, RUT o parte del nombre. Si calza con más de uno, devuelve los
 * candidatos y no elige (directiva, "Reglas comunes"); si no calza con ninguno, error claro.
 */
export async function resolverCliente(ctx: Contexto, texto: string): Promise<{ cliente?: ClienteErp; candidatos: ClienteErp[] }> {
  const { cl } = await capturarInventario(ctx, { cl: true });
  const todos: ClienteErp[] = [];
  await recorrerClientes(cl!, (c) => todos.push(c));
  const calzan = filtrarClientes(todos, texto);
  if (calzan.length === 0) throw new ErrorConCodigo("entrada_invalida", `No hay ningún cliente que calce con "${texto}". Prueba con ventas_buscar_clientes.`);
  if (calzan.length === 1) return { cliente: calzan[0]!, candidatos: [] };
  return { candidatos: calzan.slice(0, 20) };
}

/** Texto de entrada para buscar un cliente. */
export const TextoCliente = z
  .string()
  .trim()
  .min(2)
  .max(100)
  .describe("Código, RUT o parte del nombre del cliente (sin importar tildes ni mayúsculas)");
