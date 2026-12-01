/**
 * e2e de `ventas_listar_facturas`: núcleo real + Playwright headless contra el
 * mock (puerto libre). Datos de `mock/fixtures/ventas/listar-facturas/`.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import accion from "../../ayudas/reserva/ventas/listar-facturas.js";
import { datos, montarContraMock } from "../../ayudas/mock.js";

type Salida = {
  documentos: Array<{ folio: number; tipoSii: number; rut: string; razonSocial: string; total: number; saldoPendiente?: number; fecha: string }>;
  total: { documentos: number; monto: number };
  truncado: boolean;
};

const SEPTIEMBRE = { desde: "2026-09-01", hasta: "2026-09-30" };
let e2e: Awaited<ReturnType<typeof montarContraMock>>;

beforeAll(async () => {
  e2e = await montarContraMock({ conReserva: true });
});
afterAll(async () => {
  await e2e?.cerrar();
});

describe("ventas_listar_facturas (e2e contra el mock)", { timeout: 60_000 }, () => {
  it("(a) resultado normal: todas las facturas de venta de septiembre, validadas contra la salida", async () => {
    const d = datos<Salida>(await e2e.ejecutar("ventas_listar_facturas", SEPTIEMBRE));
    expect(accion.salida.safeParse(d).success).toBe(true);
    expect(d.documentos.map((x) => x.folio)).toEqual([1001, 1002, 1003, 1004, 1005, 1006, 1007]);
    expect(d.truncado).toBe(false);
    expect(d.total.documentos).toBe(7);
    const f1002 = d.documentos.find((x) => x.folio === 1002)!;
    expect(f1002).toMatchObject({
      tipoSii: 33,
      fecha: "2026-09-05",
      rut: "22222222-2",
      razonSocial: "Ferretería Ejemplo Los Andes Ltda.",
      total: 595000,
      saldoPendiente: 595000,
      estadoSii: "ACEPTADO",
    });
    // La sesión del ERP se abrió una sola vez y nunca se mandó una mutation.
    expect(e2e.mock()!.estado.logins).toBe(1);
  });

  it("(b) filtros: soloPendientes y rut", async () => {
    const p = datos<Salida>(await e2e.ejecutar("ventas_listar_facturas", { ...SEPTIEMBRE, soloPendientes: true }));
    expect(p.documentos.map((x) => x.folio)).toEqual([1002, 1004, 1007]);
    expect(p.total).toEqual({ documentos: 3, monto: 2_023_000 });
    expect(p.documentos.every((x) => (x.saldoPendiente ?? 0) > 0)).toBe(true);

    const r = datos<Salida>(await e2e.ejecutar("ventas_listar_facturas", { ...SEPTIEMBRE, rut: "33.333.333-3" }));
    expect(r.documentos.map((x) => x.folio)).toEqual([1004, 1006]);
    expect(r.documentos.every((x) => x.rut === "33333333-3")).toBe(true);

    const c = datos<Salida>(await e2e.ejecutar("ventas_listar_facturas", { ...SEPTIEMBRE, tipo: "compra" }));
    expect(c.documentos.map((x) => x.folio)).toEqual([4522, 7344, 88, 4547, 212]);
    expect(c.documentos.every((x) => x.razonSocial.includes("Ejemplo"))).toBe(true);
  });

  it("(c) resultado vacío: un mes sin documentos", async () => {
    const d = datos<Salida>(await e2e.ejecutar("ventas_listar_facturas", { desde: "2026-01-01", hasta: "2026-01-31" }));
    expect(d).toEqual({ documentos: [], total: { documentos: 0, monto: 0 }, truncado: false });
  });

  it("(d) truncado a N filas con truncado: true", async () => {
    const d = datos<Salida>(
      await e2e.ejecutar("ventas_listar_facturas", { desde: "2026-08-01", hasta: "2026-10-31", limite: 2 }),
    );
    expect(d.documentos.map((x) => x.folio)).toEqual([990, 991]);
    expect(d.truncado).toBe(true);
    expect(d.total.documentos).toBe(2);
    // Con el límite exacto no se marca truncado.
    const exacto = datos<Salida>(await e2e.ejecutar("ventas_listar_facturas", { ...SEPTIEMBRE, limite: 7 }));
    expect(exacto.documentos).toHaveLength(7);
    expect(exacto.truncado).toBe(false);
  });

  it("reintenta ante un 429 de la API y termina bien", async () => {
    e2e.mock()!.fallar("429", 1);
    const d = datos<Salida>(await e2e.ejecutar("ventas_listar_facturas", { ...SEPTIEMBRE, soloPendientes: true }));
    expect(d.total.documentos).toBe(3);
    expect(e2e.mock()!.estado.consultas.some((c) => c.estado === 429)).toBe(true);
  });

  it("captura la API aunque la pantalla use un nombre de operación real distinto (listSaleDocuments)", async () => {
    // Ciclo 6, P2: la pantalla pide por /appsync/ventas (no /graphql/ventas, ver
    // coordinacion/ciclo6-navegacion.md §3) con operationName "listSaleDocuments" en vez de
    // "getDocumentos". Antes del ensanche de `esApiDocumentos`, ni la URL (no es /graphql/ventas)
    // ni el cuerpo (no dice "getDocumentos") matcheaban: la acción nunca capturaba la API.
    const variante = await montarContraMock({ conReserva: true, operacionVentas: "listSaleDocuments" });
    try {
      const d = datos<Salida>(await variante.ejecutar("ventas_listar_facturas", SEPTIEMBRE));
      expect(accion.salida.safeParse(d).success).toBe(true);
      expect(d.documentos.map((x) => x.folio)).toEqual([1001, 1002, 1003, 1004, 1005, 1006, 1007]);
      expect(d.truncado).toBe(false);
      // Compras no se tocó: sigue por /graphql/compras con "getDocumentos", sin variante.
      const c = datos<Salida>(await variante.ejecutar("ventas_listar_facturas", { ...SEPTIEMBRE, tipo: "compra" }));
      expect(c.documentos.map((x) => x.folio)).toEqual([4522, 7344, 88, 4547, 212]);
    } finally {
      await variante.cerrar();
    }
  });

  it("entrada inválida: desde posterior a hasta, sin tocar la API", async () => {
    const antes = e2e.mock()!.estado.consultas.length;
    const r = await e2e.ejecutar("ventas_listar_facturas", { desde: "2026-09-30", hasta: "2026-09-01" });
    expect(r).toMatchObject({ estado: "error", codigo: "entrada_invalida" });
    const r2 = await e2e.ejecutar("ventas_listar_facturas", { desde: "01-09-2026", hasta: "2026-09-30" });
    expect(r2).toMatchObject({ estado: "error", codigo: "entrada_invalida" });
    expect(e2e.mock()!.estado.consultas.length).toBe(antes);
    expect(e2e.logs()).not.toMatch(/mock-[0-9a-f]{32}/);
  });
});
