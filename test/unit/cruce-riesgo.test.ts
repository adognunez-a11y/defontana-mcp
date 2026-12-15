/** Tests de tabla del cruce de `ventas_pedidos_en_riesgo` (una fila por regla de la directiva). */
import { describe, expect, it } from "vitest";
import { cruzarArticulo, ordenarCompromisos, ordenarOcs, type Compromiso, type OcEnCamino } from "../../src/acciones/ventas/cruce-riesgo.js";

const AL_DIA = "2026-10-01";
const c = (pedido: number, pendiente: number, comprometido?: string, fechaPedido = "2026-09-01"): Compromiso => ({
  pedido,
  pendiente,
  fechaPedido,
  ...(comprometido ? { comprometido } : {}),
});
const oc = (n: number, saldo: number, llega?: string): OcEnCamino => ({ oc: `OC ${n}`, saldo, ...(llega ? { llega } : {}) });

describe("cruce de pedidos en riesgo", () => {
  it.each([
    {
      regla: "cubierto: alcanza el stock",
      compromisos: [c(1, 10, "2026-10-10")],
      stock: 10,
      ocs: [],
      esperado: [{ estado: "cubierto", cubre: [{ origen: "stock", cantidad: 10 }], faltante: 0 }],
    },
    {
      regla: "a_tiempo: stock más OC que llega antes de lo comprometido",
      compromisos: [c(1, 30, "2026-10-20")],
      stock: 10,
      ocs: [oc(301, 50, "2026-10-15")],
      esperado: [{ estado: "a_tiempo", cubre: [{ origen: "stock", cantidad: 10 }, { origen: "OC 301", cantidad: 20, llega: "2026-10-15" }] }],
    },
    {
      regla: "a_tiempo: la OC llega el mismo día comprometido",
      compromisos: [c(1, 5, "2026-10-15")],
      stock: 0,
      ocs: [oc(301, 5, "2026-10-15")],
      esperado: [{ estado: "a_tiempo" }],
    },
    {
      regla: "en_riesgo: la OC llega después, con los días de atraso",
      compromisos: [c(1, 5, "2026-10-10")],
      stock: 0,
      ocs: [oc(301, 5, "2026-10-15")],
      esperado: [{ estado: "en_riesgo", atrasoDias: 5 }],
    },
    {
      regla: "sin_cobertura: no alcanza ni con stock ni con OC, con lo que sí cubre",
      compromisos: [c(1, 30, "2026-10-10")],
      stock: 10,
      ocs: [oc(301, 5, "2026-10-05")],
      esperado: [{ estado: "sin_cobertura", faltante: 15, cubre: [{ origen: "stock", cantidad: 10 }, { origen: "OC 301", cantidad: 5 }] }],
    },
    {
      regla: "sin_fecha: muestra la cobertura sin juzgar",
      compromisos: [c(1, 30)],
      stock: 10,
      ocs: [],
      esperado: [{ estado: "sin_fecha", faltante: 20, comprometidoVencido: false }],
    },
    {
      regla: "OC vencida: se usa al final y cuenta como tarde",
      compromisos: [c(1, 10, "2026-12-31")],
      stock: 0,
      ocs: [oc(300, 10, "2026-09-20"), oc(301, 4, "2026-10-15")],
      esperado: [
        {
          estado: "en_riesgo",
          ocVencida: true,
          cubre: [
            { origen: "OC 301", cantidad: 4, llega: "2026-10-15" },
            { origen: "OC 300", cantidad: 6, llega: "2026-09-20", ocVencida: true },
          ],
        },
      ],
    },
    {
      regla: "OC sin fecha: se usa después de las vencidas y cuenta como tarde",
      compromisos: [c(1, 10, "2026-12-31")],
      stock: 0,
      ocs: [oc(302, 10), oc(300, 5, "2026-09-20")],
      esperado: [
        {
          estado: "en_riesgo",
          ocSinFecha: true,
          ocVencida: true,
          cubre: [
            { origen: "OC 300", cantidad: 5, ocVencida: true },
            { origen: "OC 302", cantidad: 5, ocSinFecha: true },
          ],
        },
      ],
    },
    {
      regla: "prioridad: la fecha comprometida más temprana se lleva el stock",
      compromisos: [c(2, 10, "2026-10-20"), c(1, 10, "2026-10-10")],
      stock: 10,
      ocs: [],
      esperado: [
        { pedido: 1, estado: "cubierto" },
        { pedido: 2, estado: "sin_cobertura" },
      ],
    },
    {
      regla: "prioridad: empate de fecha comprometida → fecha del pedido → número",
      compromisos: [c(3, 5, "2026-10-10", "2026-09-05"), c(2, 5, "2026-10-10", "2026-09-01"), c(1, 5, "2026-10-10", "2026-09-05")],
      stock: 10,
      ocs: [],
      esperado: [
        { pedido: 2, estado: "cubierto" },
        { pedido: 1, estado: "cubierto" },
        { pedido: 3, estado: "sin_cobertura" },
      ],
    },
    {
      regla: "una OC cubre varios pedidos y un pedido usa varias OC (recepción parcial: solo el saldo)",
      compromisos: [c(1, 30, "2026-10-20"), c(2, 30, "2026-11-30")],
      stock: 0,
      ocs: [oc(301, 40, "2026-10-15"), oc(315, 50, "2026-11-05")],
      esperado: [
        { pedido: 1, estado: "a_tiempo", cubre: [{ origen: "OC 301", cantidad: 30 }] },
        { pedido: 2, estado: "a_tiempo", cubre: [{ origen: "OC 301", cantidad: 10 }, { origen: "OC 315", cantidad: 20 }] },
      ],
    },
    {
      regla: "fecha por defecto y comprometido vencido",
      compromisos: [c(1, 5, "2026-09-01", "2026-09-01")],
      stock: 5,
      ocs: [],
      esperado: [{ estado: "cubierto", fechaPorDefecto: true, comprometidoVencido: true }],
    },
    {
      regla: "stock negativo cuenta como cero; OC con saldo cero no se usa",
      compromisos: [c(1, 5, "2026-10-10")],
      stock: -3,
      ocs: [oc(301, 0, "2026-10-05")],
      esperado: [{ estado: "sin_cobertura", cubre: [], faltante: 5 }],
    },
  ])("$regla", ({ compromisos, stock, ocs, esperado }) => {
    expect(cruzarArticulo("ART-0001", compromisos, stock, ocs, AL_DIA)).toMatchObject(esperado);
  });

  it("los pedidos sin fecha van al final y las OC se ordenan por grupo", () => {
    expect(ordenarCompromisos([c(1, 1), c(2, 1, "2026-12-01")]).map((x) => x.pedido)).toEqual([2, 1]);
    expect(ordenarOcs([oc(3, 1), oc(2, 1, "2026-09-01"), oc(1, 1, "2026-11-01"), oc(4, 0, "2026-10-02")], AL_DIA).map((o) => o.oc)).toEqual([
      "OC 1",
      "OC 2",
      "OC 3",
    ]);
  });

  it("decimales: no deja restos por redondeo", () => {
    const r = cruzarArticulo("ART-0009", [c(1, 0.3, "2026-10-10"), c(2, 0.3, "2026-10-11")], 0.6, [], AL_DIA);
    expect(r.map((x) => x.estado)).toEqual(["cubierto", "cubierto"]);
  });
});
