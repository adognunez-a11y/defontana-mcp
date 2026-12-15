/**
 * Cruce de `ventas_pedidos_en_riesgo`: reparte el stock y las OC en camino entre los pedidos con
 * despacho pendiente de UN artículo. Función pura (sin red), con tests de tabla en
 * `test/unit/cruce-riesgo.test.ts`. Reglas de `coordinacion/DIRECTIVA-ETAPA2-VENTAS.md`:
 *
 * 1. Prioridad: fecha comprometida más temprana; empate → fecha del pedido; empate → número de pedido.
 *    Los pedidos sin fecha comprometida van al final.
 * 2. El stock se asigna primero; después las OC, de la que llega antes a la que llega después.
 * 3. Solo el stock de las bodegas de venta (lo decide quien llama: es lo que da la API de stock).
 * 4. Recepciones parciales: de cada OC cuenta solo su saldo por recibir.
 * 5. Una OC cubre varios pedidos y un pedido usa varias OC: cada tramo va en `cubre`.
 * 6. Estados: cubierto, a_tiempo, en_riesgo, sin_cobertura, sin_fecha.
 * 7. Una OC sin fecha o con la fecha ya pasada (vencida) se asigna después de las que tienen fecha
 *    futura y cuenta como si llegara tarde.
 * 8. Corte: `alDia`.
 * 9. Fecha por defecto: si la fecha comprometida es el mismo día del pedido, se marca (el ERP la pone
 *    así cuando nadie cargó una).
 */
import { diasEntre } from "./comun.js";

export interface Compromiso {
  pedido: number;
  fechaPedido?: string;
  /** Fecha comprometida de entrega, `AAAA-MM-DD`; sin ella el pedido queda `sin_fecha`. */
  comprometido?: string;
  pendiente: number;
  cliente?: { rut?: string; nombre?: string };
}

export interface OcEnCamino {
  /** "OC 301" */
  oc: string;
  saldo: number;
  /** Fecha de recepción esperada, `AAAA-MM-DD`. */
  llega?: string;
}

export type EstadoRiesgo = "cubierto" | "a_tiempo" | "en_riesgo" | "sin_cobertura" | "sin_fecha";

export interface Tramo {
  origen: string;
  cantidad: number;
  llega?: string;
  ocVencida?: true;
  ocSinFecha?: true;
}

export interface ResultadoPedido {
  pedido: number;
  codigo: string;
  cliente?: { rut?: string; nombre?: string };
  fechaPedido?: string;
  comprometido?: string;
  fechaPorDefecto: boolean;
  /** La fecha comprometida ya pasó (es anterior a `alDia`) y el pedido sigue pendiente. */
  comprometidoVencido: boolean;
  pendiente: number;
  cubre: Tramo[];
  faltante: number;
  estado: EstadoRiesgo;
  /** Días entre la fecha comprometida y la llegada de la última OC que lo cubre (solo `en_riesgo` con OC de fecha conocida). */
  atrasoDias?: number;
  ocVencida: boolean;
  ocSinFecha: boolean;
}

const redondear = (n: number) => Math.round(n * 1e6) / 1e6;

/** Orden de prioridad de los pedidos (regla 1). */
export function ordenarCompromisos<T extends Compromiso>(compromisos: readonly T[]): T[] {
  const clave = (f: string | undefined) => f ?? "9999-12-31";
  return [...compromisos].sort(
    (a, b) =>
      clave(a.comprometido).localeCompare(clave(b.comprometido)) ||
      clave(a.fechaPedido).localeCompare(clave(b.fechaPedido)) ||
      a.pedido - b.pedido,
  );
}

/** Orden de uso de las OC (reglas 2 y 7): fecha futura primero, después vencidas y al final sin fecha. */
export function ordenarOcs(ocs: readonly OcEnCamino[], alDia: string): OcEnCamino[] {
  const grupo = (o: OcEnCamino) => (!o.llega ? 2 : o.llega < alDia ? 1 : 0);
  return ocs
    .filter((o) => o.saldo > 0)
    .sort((a, b) => grupo(a) - grupo(b) || (a.llega ?? "").localeCompare(b.llega ?? "") || a.oc.localeCompare(b.oc, "es", { numeric: true }));
}

export function cruzarArticulo(
  codigo: string,
  compromisos: readonly Compromiso[],
  stock: number,
  ocs: readonly OcEnCamino[],
  alDia: string,
): ResultadoPedido[] {
  let enStock = Math.max(0, stock);
  const fuentes = ordenarOcs(ocs, alDia).map((o) => ({ ...o, queda: o.saldo }));
  const salida: ResultadoPedido[] = [];

  for (const c of ordenarCompromisos(compromisos)) {
    let falta = c.pendiente;
    const cubre: Tramo[] = [];
    if (falta > 0 && enStock > 0) {
      const q = Math.min(falta, enStock);
      enStock = redondear(enStock - q);
      falta = redondear(falta - q);
      cubre.push({ origen: "stock", cantidad: q });
    }
    for (const o of fuentes) {
      if (falta <= 0) break;
      if (o.queda <= 0) continue;
      const q = Math.min(falta, o.queda);
      o.queda = redondear(o.queda - q);
      falta = redondear(falta - q);
      cubre.push({
        origen: o.oc,
        cantidad: q,
        ...(o.llega ? { llega: o.llega } : {}),
        ...(o.llega && o.llega < alDia ? { ocVencida: true as const } : {}),
        ...(!o.llega ? { ocSinFecha: true as const } : {}),
      });
    }

    const tramosOc = cubre.filter((t) => t.origen !== "stock");
    const ocVencida = tramosOc.some((t) => t.ocVencida);
    const ocSinFecha = tramosOc.some((t) => t.ocSinFecha);
    let estado: EstadoRiesgo;
    let atrasoDias: number | undefined;
    if (!c.comprometido) estado = "sin_fecha";
    else if (falta > 0) estado = "sin_cobertura";
    else if (tramosOc.length === 0) estado = "cubierto";
    else if (ocVencida || ocSinFecha) estado = "en_riesgo";
    else {
      const ultima = tramosOc.map((t) => t.llega!).sort().at(-1)!;
      estado = ultima <= c.comprometido ? "a_tiempo" : "en_riesgo";
      if (estado === "en_riesgo") atrasoDias = diasEntre(c.comprometido, ultima);
    }

    salida.push({
      pedido: c.pedido,
      codigo,
      ...(c.cliente ? { cliente: c.cliente } : {}),
      ...(c.fechaPedido ? { fechaPedido: c.fechaPedido } : {}),
      ...(c.comprometido ? { comprometido: c.comprometido } : {}),
      fechaPorDefecto: !!c.comprometido && c.comprometido === c.fechaPedido,
      comprometidoVencido: !!c.comprometido && c.comprometido < alDia,
      pendiente: c.pendiente,
      cubre,
      faltante: Math.max(0, falta),
      estado,
      ...(atrasoDias !== undefined ? { atrasoDias } : {}),
      ocVencida,
      ocSinFecha,
    });
  }
  return salida;
}

/** Resumen de las reglas, para que cada respuesta diga cómo se calculó. */
export const REGLAS_CRUCE =
  "Por artículo: prioridad por fecha comprometida (empate: fecha del pedido, luego número; sin fecha al final). " +
  "Primero el stock de las bodegas de venta, después las OC por fecha de llegada, usando solo su saldo por recibir. " +
  "Una OC vencida o sin fecha se usa al final y cuenta como si llegara tarde. " +
  "Estados: cubierto (alcanza el stock), a_tiempo (OC que llegan hasta la fecha comprometida), en_riesgo (alguna llega después, " +
  "está vencida o no tiene fecha), sin_cobertura (no alcanza), sin_fecha (sin fecha comprometida: se muestra la cobertura sin juzgar). " +
  "fechaPorDefecto: la fecha comprometida es el mismo día del pedido; quizás nadie la cargó.";
