/**
 * ventas_pedidos_en_riesgo (EXPERIMENTAL): ¿qué pedidos no alcanzan a cubrirse a tiempo con el stock
 * y lo que viene en camino? (issue #1; etapa 2, entrega 2A).
 *
 * Fuentes (`docs/ficha-ventas.md` y `docs/ficha-inventario.md`), todas por artículo:
 * - `getCompromisosEntregaForInventory`: lo pendiente de despachar de cada pedido, con su fecha;
 * - `getStockBodegasArticulos`: stock de las bodegas de venta;
 * - `getOCsPendientesRecepcionForInventory`: OC en camino, con saldo y fecha esperada.
 * El cruce va en `cruce-riesgo.ts` (función pura). Sin `codigos`, los artículos salen de las líneas
 * con despacho pendiente de los pedidos en curso.
 *
 * Experimental: la forma está confirmada por el esquema, pero la lógica no se pudo comparar con un
 * pedido real con despacho pendiente (ficha, "Lo que NO se sabe").
 */
import { z } from "zod";
import { definirAccion } from "../../nucleo/accion.js";
import { ErrorConCodigo } from "../../nucleo/ejecutor.js";
import { Fecha } from "../../nucleo/parseo.js";
import { BodegasNoIncluidas, capturarInventario, fechaCorta, formaInesperada, leerBodegas, NOTA_BODEGAS, stockPorBodega } from "../inventario/buscar-productos.js";
import { CodigoArticulo } from "../inventario/consultar-stock.js";
import { CONSULTA_PENDIENTES, esApiOrdenesCompra, HASH_OC, PAGINA_OC, RespuestaPendientes } from "../inventario/listar-pendientes-recepcion.js";
import { calceCliente, CONSULTA_COMPROMISOS, corto, esApiPedidos, fechaIso, HASH_PEDIDOS, hoyLocal, PANTALLA_PEDIDOS, RespuestaCompromisos, restarDias, TextoCliente } from "./comun.js";
import { type Compromiso, cruzarArticulo, type OcEnCamino, REGLAS_CRUCE, type ResultadoPedido } from "./cruce-riesgo.js";
import { leerLineas, leerPedidos, MAX_LINEAS_POR_PEDIDO } from "./listar-pedidos.js";

export const MAX_ARTICULOS_RIESGO = 100;
/** Tope de pedidos en curso que se abren para descubrir los artículos (una llamada por pedido). */
const MAX_PEDIDOS_DESCUBRIR = 300;
const MAX_PAGINAS_OC = 50;

const Tramo = z.object({
  origen: z.string().describe("\"stock\" o la OC (\"OC 301\")"),
  cantidad: z.number(),
  llega: z.string().optional().describe("Fecha esperada de la OC (AAAA-MM-DD)"),
  ocVencida: z.literal(true).optional().describe("La OC tenía que llegar antes de alDia y sigue con saldo"),
  ocSinFecha: z.literal(true).optional().describe("La OC no tiene fecha esperada"),
});

const FilaRiesgo = z.object({
  pedido: z.number().describe("Número del pedido (OV)"),
  codigo: z.string().describe("Código del artículo"),
  cliente: z.object({ rut: z.string().optional(), nombre: z.string().optional() }).optional(),
  fechaPedido: z.string().optional().describe("Fecha del pedido (AAAA-MM-DD)"),
  comprometido: z.string().optional().describe("Fecha comprometida de entrega (AAAA-MM-DD)"),
  fechaPorDefecto: z.boolean().describe("La fecha comprometida es el mismo día del pedido: quizás nadie la cargó"),
  comprometidoVencido: z.boolean().describe("La fecha comprometida ya pasó y sigue pendiente"),
  pendiente: z.number().describe("Cantidad por despachar"),
  cubre: z.array(Tramo).describe("Con qué se cubre, en orden: stock primero, después OC"),
  faltante: z.number().describe("Lo que no cubre nada"),
  estado: z.enum(["cubierto", "a_tiempo", "en_riesgo", "sin_cobertura", "sin_fecha"]),
  atrasoDias: z.number().optional().describe("Días que llega tarde la última OC que lo cubre"),
  ocVencida: z.boolean(),
  ocSinFecha: z.boolean(),
});

const PROBLEMAS = new Set(["en_riesgo", "sin_cobertura"]);
/** `soloProblemas`: en_riesgo, sin_cobertura y los sin fecha a los que algo les falta (M2 de la revisión de 2A). */
export const esProblema = (f: ResultadoPedido) => PROBLEMAS.has(f.estado) || (f.estado === "sin_fecha" && f.faltante > 0);

export default definirAccion({
  nombre: "ventas_pedidos_en_riesgo",
  titulo: "Pedidos en riesgo de no cumplirse (experimental)",
  descripcion:
    "EXPERIMENTAL. Cruza los pedidos con despacho pendiente con el stock de las bodegas de venta y las OC en camino, artículo por " +
    "artículo, y dice de cada pedido si está cubierto por stock, cubierto a tiempo por OC, en riesgo (la OC llega después de la fecha " +
    "comprometida, está vencida o no tiene fecha) o sin cobertura. Úsala para \"¿qué pedidos dependen de una compra atrasada?\" o " +
    "\"¿qué no voy a poder entregar a tiempo?\". El reparto lo hace el código con reglas fijas (van en `reglas`): no lo rehagas. " +
    "Sin `codigos`, revisa los artículos de los pedidos en curso (hasta 100). Hace varias consultas por artículo: puede tardar. " +
    "Experimental: todavía no se comparó con un caso real; avisa al usuario y que verifique en Defontana los pedidos críticos." +
    NOTA_BODEGAS +
    " Solo lectura.",
  dominio: "ventas",
  modo: "lectura",
  generacion: "angular-graphql",
  pantalla: PANTALLA_PEDIDOS,
  entrada: z.object({
    codigos: z
      .array(CodigoArticulo)
      .min(1)
      .max(MAX_ARTICULOS_RIESGO)
      .optional()
      .describe("Artículos a revisar (1 a 100). Sin esto, los de los pedidos en curso"),
    cliente: TextoCliente.optional().describe(
      "Mostrar solo los pedidos de este cliente (RUT o parte del nombre; el código de cliente no sirve aquí). El reparto igual considera a todos los clientes",
    ),
    soloProblemas: z
      .boolean()
      .default(false)
      .describe("Solo pedidos en_riesgo o sin_cobertura, y los sin_fecha a los que les falta algo (faltante > 0)"),
    alDia: Fecha.optional().describe("Fecha de corte (AAAA-MM-DD) para juzgar OC vencidas y fechas pasadas. Por defecto, hoy"),
    limite: z.number().int().min(1).max(2000).default(300).describe("Máximo de filas a devolver (1-2000)"),
  }),
  salida: z.object({
    experimental: z.literal(true),
    alDia: z.string(),
    reglas: z.string().describe("Cómo se repartió el stock y las OC"),
    advertencias: z.array(z.string()).describe("Lo que el usuario tiene que saber antes de confiar en el resultado"),
    pedidos: z.array(FilaRiesgo).describe("Una fila por pedido y artículo, ordenadas por estado (lo más grave primero) y fecha comprometida"),
    resumen: z
      .object({
        cubierto: z.number(),
        a_tiempo: z.number(),
        en_riesgo: z.number(),
        sin_cobertura: z.number(),
        sin_fecha: z.number(),
      })
      .describe("Filas por estado, antes de `soloProblemas` y del límite"),
    articulosRevisados: z.number(),
    bodegasNoIncluidas: BodegasNoIncluidas,
    limiteAplicado: z.boolean().describe("true si quedaron artículos o pedidos sin revisar, o filas sin devolver"),
  }),
  ejemplos: [
    { entrada: {}, descripcion: "Todos los pedidos en curso, con su cobertura" },
    { entrada: { soloProblemas: true }, descripcion: "Solo lo que no se va a cumplir a tiempo" },
    { entrada: { codigos: ["ART-0001"], alDia: "2026-10-01" }, descripcion: "Un artículo, con un corte fijo para reproducir" },
  ],
  entradaVerificacion: { codigos: ["ART-0001"] },
  timeoutMs: 600_000,
  async ejecutar(ctx, entrada) {
    const alDia = entrada.alDia ?? hoyLocal();
    const tope = Math.min(entrada.limite, ctx.maxFilas);
    let limiteAplicado = false;
    const advertencias = [
      "Acción experimental: el reparto todavía no se comparó con un caso real. Verifica en Defontana los pedidos críticos.",
    ];

    const ov = await ctx.red.capturar(HASH_PEDIDOS, esApiPedidos);

    // 1) Artículos: los pedidos o los de las líneas pendientes de los pedidos en curso.
    let codigos = entrada.codigos ? [...new Set(entrada.codigos)] : [];
    let reservaStock = false;
    if (!entrada.codigos) {
      const { filas: leidas, incompleto } = await leerPedidos(ov, restarDias(alDia, 365), alDia, ["ready_for_action", "in_progress"]);
      if (incompleto) limiteAplicado = true;
      advertencias.push(
        "Sin `codigos`, los artículos salen de los pedidos en curso de los últimos 365 días: un pedido en curso más antiguo no se revisa (pide sus artículos con `codigos`).",
      );
      // Del más nuevo al más viejo, para que el tope deje fuera los más antiguos (B4).
      const filas = [...leidas].sort((a, b) => (fechaIso(b.date) ?? "").localeCompare(fechaIso(a.date) ?? "") || Number(b.number) - Number(a.number));
      const encontrados = new Set<string>();
      let revisados = 0;
      let sinDetalle = 0;
      let truncados = 0;
      for (const f of filas.slice(0, MAX_PEDIDOS_DESCUBRIR)) {
        revisados++;
        const det = Number.isFinite(Number(f.number)) ? await leerLineas(ov, Number(f.number)) : null;
        if (!det) {
          sinDetalle++;
          continue;
        }
        if (det.reservaStock) reservaStock = true;
        if (det.lineasTruncadas) truncados++;
        for (const l of det.lineas) if (l.porDespachar > 0) encontrados.add(l.codigo);
      }
      // Un detalle que no llegó nunca se lee como "sin pendientes" (M1 de la revisión de 2A).
      if (revisados > 0 && sinDetalle === revisados) {
        throw new ErrorConCodigo(
          "fallo",
          `El ERP no entregó el detalle de ninguno de los ${revisados} pedidos en curso: no se puede saber qué falta despachar.`,
          "respuesta_api_inesperada",
        );
      }
      if (sinDetalle > 0) {
        limiteAplicado = true;
        advertencias.push(
          `El ERP no entregó el detalle de ${sinDetalle} de ${revisados} pedidos en curso: sus artículos pueden faltar en el resultado. Revísalos con ventas_listar_pedidos.`,
        );
      }
      if (truncados > 0) {
        limiteAplicado = true;
        advertencias.push(
          `${truncados} pedidos tienen más de ${MAX_LINEAS_POR_PEDIDO} líneas: se leyeron solo las primeras y pueden faltar artículos. Pídelos con \`codigos\`.`,
        );
      }
      if (filas.length > MAX_PEDIDOS_DESCUBRIR) {
        limiteAplicado = true;
        advertencias.push(`Había más de ${MAX_PEDIDOS_DESCUBRIR} pedidos en curso: se revisaron los artículos de los ${MAX_PEDIDOS_DESCUBRIR} más nuevos.`);
      }
      codigos = [...encontrados].sort();
      if (codigos.length > MAX_ARTICULOS_RIESGO) {
        limiteAplicado = true;
        advertencias.push(`Había ${codigos.length} artículos con despacho pendiente: se revisaron los primeros ${MAX_ARTICULOS_RIESGO}. Pide el resto con \`codigos\`.`);
        codigos = codigos.slice(0, MAX_ARTICULOS_RIESGO);
      }
    }
    if (reservaStock) {
      advertencias.push(
        "Hay pedidos que reservan stock. No se confirmó si Defontana ya descuenta lo reservado del stock que entrega esta consulta: " +
          "si lo descuenta, los pedidos con reserva pueden aparecer peor cubiertos de lo que están.",
      );
    }

    // 2) Compromisos por artículo.
    const compromisos = new Map<string, Compromiso[]>();
    let fechasIlegibles = 0;
    for (const codigo of codigos) {
      const crudo = await ov.graphql(CONSULTA_COMPROMISOS, { articuloId: codigo });
      const r = RespuestaCompromisos.safeParse(crudo);
      if (!r.success) throw formaInesperada("compromisos de entrega", r.error, crudo);
      const lista = r.data.getCompromisosEntregaForInventory
        .filter((x) => (x.cantidadPendiente ?? 0) > 0)
        .map((x) => {
          const comprometido = fechaIso(x.fechaEntrega);
          if (x.fechaEntrega && !comprometido) fechasIlegibles++;
          const fechaPedido = fechaIso(x.fechaIngreso);
          const cliente = { ...(x.rutCliente ? { rut: x.rutCliente } : {}), ...(x.nombreCliente ? { nombre: corto(x.nombreCliente) } : {}) };
          return {
            pedido: x.numeroPedido,
            pendiente: x.cantidadPendiente ?? 0,
            ...(comprometido ? { comprometido } : {}),
            ...(fechaPedido ? { fechaPedido } : {}),
            ...(cliente.rut || cliente.nombre ? { cliente } : {}),
          };
        });
      if (lista.length) compromisos.set(codigo, lista);
    }
    const conPedidos = codigos.filter((c) => compromisos.has(c));

    // 3) Stock de las bodegas de venta y OC en camino, solo de los artículos con pedidos pendientes.
    let stock = new Map<string, { total: number }>();
    let noIncluidas: Array<{ codigo: string; bodega: string }> = [];
    const ocs = new Map<string, OcEnCamino[]>();
    if (conPedidos.length) {
      const { bodegas } = await capturarInventario(ctx, { bodegas: true });
      stock = await stockPorBodega(bodegas!, conPedidos);
      noIncluidas = (await leerBodegas(bodegas!)).noIncluidas;
      const oc = await ctx.red.capturar(HASH_OC, esApiOrdenesCompra);
      for (const codigo of conPedidos) {
        const lista: OcEnCamino[] = [];
        for (let start = 0, p = 0; ; start += PAGINA_OC, p++) {
          const crudo = await oc.graphql(CONSULTA_PENDIENTES, { articuloId: codigo, start, limit: PAGINA_OC, incluirSaldoCero: false });
          const r = RespuestaPendientes.safeParse(crudo);
          if (!r.success) throw formaInesperada("órdenes de compra", r.error, crudo);
          const { items, total } = r.data.getOCsPendientesRecepcionForInventory;
          for (const it of items) {
            const llega = fechaCorta(it.fechaRecepcionEsperada);
            lista.push({
              oc: `${it.serie ?? "OC"} ${it.numeroOC ?? "?"}`.trim(),
              saldo: it.saldoPorRecibir ?? 0,
              ...(llega && /^\d{4}-\d{2}-\d{2}$/.test(llega) ? { llega } : {}),
            });
          }
          if (items.length < PAGINA_OC || (total != null && start + items.length >= total)) break;
          if (p + 1 >= MAX_PAGINAS_OC) {
            limiteAplicado = true;
            advertencias.push(`El artículo ${codigo} tiene demasiadas líneas de OC: se usaron las primeras ${MAX_PAGINAS_OC * PAGINA_OC}.`);
            break;
          }
        }
        ocs.set(codigo, lista);
      }
    }

    // 4) Cruce por artículo (con TODOS los pedidos) y después los filtros.
    let filas: ResultadoPedido[] = conPedidos.flatMap((codigo) =>
      cruzarArticulo(codigo, compromisos.get(codigo)!, stock.get(codigo)?.total ?? 0, ocs.get(codigo) ?? [], alDia),
    );
    if (filas.some((f) => f.fechaPorDefecto)) {
      advertencias.push("Algunos pedidos tienen como fecha comprometida el mismo día en que se ingresaron (`fechaPorDefecto`): quizás nadie cargó la fecha real.");
    }
    const resumen = { cubierto: 0, a_tiempo: 0, en_riesgo: 0, sin_cobertura: 0, sin_fecha: 0 };
    if (entrada.cliente) {
      const texto = entrada.cliente;
      filas = filas.filter((f) => calceCliente({ codigo: "", nombre: f.cliente?.nombre ?? "", ...(f.cliente?.rut ? { rut: f.cliente.rut } : {}) }, texto) > 0);
      if (!filas.length) advertencias.push(`Ningún pedido pendiente de los artículos revisados es de un cliente que calce con "${texto}".`);
    }
    for (const f of filas) resumen[f.estado]++;
    if (fechasIlegibles > 0) {
      advertencias.push(
        `${fechasIlegibles} compromisos traen una fecha de entrega en un formato que no se pudo leer: quedan como sin_fecha. ` +
          "Avisa al usuario; el resultado de esos pedidos no está juzgado.",
      );
    }
    if (resumen.sin_fecha > 0) {
      advertencias.push(
        `${resumen.sin_fecha} filas no tienen fecha comprometida (sin_fecha): su cobertura se muestra, pero no se juzga si llega a tiempo. ` +
          "Las que tienen faltante entran en `soloProblemas`.",
      );
    }
    if (entrada.soloProblemas) filas = filas.filter(esProblema);

    const gravedad = { sin_cobertura: 0, en_riesgo: 1, sin_fecha: 2, a_tiempo: 3, cubierto: 4 } as const;
    filas.sort(
      (a, b) =>
        gravedad[a.estado] - gravedad[b.estado] ||
        (a.comprometido ?? "9999").localeCompare(b.comprometido ?? "9999") ||
        a.pedido - b.pedido ||
        a.codigo.localeCompare(b.codigo),
    );
    if (filas.length > tope) {
      limiteAplicado = true;
      filas = filas.slice(0, tope);
    }
    if (codigos.length === 0) advertencias.push("No hay pedidos en curso con despacho pendiente.");
    if (entrada.codigos && entrada.codigos.length && conPedidos.length === 0) {
      advertencias.push("Ninguno de los artículos pedidos tiene pedidos con despacho pendiente.");
    }

    return {
      experimental: true as const,
      alDia,
      reglas: REGLAS_CRUCE,
      advertencias,
      pedidos: filas,
      resumen,
      articulosRevisados: codigos.length,
      bodegasNoIncluidas: noIncluidas,
      limiteAplicado,
    };
  },
});
