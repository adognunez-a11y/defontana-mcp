/** e2e de `inventario_listar_movimientos` contra el mock con forma real (mock/inventario.ts). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import accion, { peticionDocs } from "../../../src/acciones/inventario/listar-movimientos.js";
import { datos, montarContraMock } from "../../ayudas/mock.js";

type Salida = { movimientos: Array<Record<string, unknown>>; total: number; truncado: boolean };

let e2e: Awaited<ReturnType<typeof montarContraMock>>;

beforeAll(async () => {
  e2e = await montarContraMock();
});
afterAll(async () => {
  await e2e?.cerrar();
});

describe("inventario_listar_movimientos (e2e contra el mock con forma real)", { timeout: 90_000 }, () => {
  it("septiembre: de más nuevo a más antiguo, fechas normalizadas y bodegas", async () => {
    const d = datos<Salida>(await e2e.ejecutar("inventario_listar_movimientos", { desde: "2026-09-01", hasta: "2026-09-30" }));
    expect(accion.salida.safeParse(d).success).toBe(true);
    expect(d.total).toBe(3);
    expect(d.truncado).toBe(false);
    expect(d.movimientos.map((m) => [m.folio, m.fecha, m.tipoMovimiento])).toEqual([
      ["1203", "2026-09-18", "TRASPASO"],
      ["1202", "2026-09-05", "EGRESO"],
      ["1201", "2026-09-02", "INGRESO"],
    ]);
    expect(d.movimientos[0]).toMatchObject({
      bodegaOrigen: { codigo: "BOD-CEN", nombre: "Bodega Central Ejemplo" },
      bodegaDestino: { codigo: "BOD-NOR", nombre: "Bodega Norte Ejemplo" },
      afectaCosto: false,
    });
    expect(d.movimientos[2]).toMatchObject({ referencia: { tipo: "OC", folio: "301" }, total: 340000, moneda: "PESO" });
    expect(d.movimientos[2]).not.toHaveProperty("bodegaOrigen");
  });

  it("tipo filtra por parte del nombre; límite trunca", async () => {
    const t = datos<Salida>(await e2e.ejecutar("inventario_listar_movimientos", { desde: "2026-09-01", hasta: "2026-10-31", tipo: "entrada" }));
    expect(t.movimientos.map((m) => [m.folio, m.estado])).toEqual([["1204", "ANULADO"], ["1201", "VIGENTE"]]);
    const l = datos<Salida>(await e2e.ejecutar("inventario_listar_movimientos", { desde: "2026-09-01", hasta: "2026-10-31", limite: 2 }));
    expect(l.movimientos).toHaveLength(2);
    expect(l.truncado).toBe(true);
  });

  it("rango inválido: hasta antes de desde, o más de 92 días", async () => {
    expect(await e2e.ejecutar("inventario_listar_movimientos", { desde: "2026-09-30", hasta: "2026-09-01" })).toMatchObject({
      codigo: "entrada_invalida",
    });
    expect(await e2e.ejecutar("inventario_listar_movimientos", { desde: "2026-01-01", hasta: "2026-06-30" })).toMatchObject({
      codigo: "entrada_invalida",
    });
  });

  it("la petición lleva el rango solo en la columna DateSearch, como la pantalla", () => {
    const p = peticionDocs("2026-09-01", "2026-09-30", 0, 500);
    const conBusqueda = p.columns.filter((c) => c.searchable === "true");
    expect(conBusqueda).toEqual([
      { name: "DateSearch", data: "date", searchable: "true", orderable: false, search: { value: "2026-09-01@2026-09-30" } },
    ]);
    expect(p.order).toEqual([{ column: 2, dir: "desc" }]);
  });
});
