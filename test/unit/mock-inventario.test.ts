/**
 * El mock de inventario responde con la forma REAL y rechaza lo que no calce: un test e2e
 * verde tiene que significar "la acción usa la API como existe", no "como la imaginamos".
 * Además, cada consulta de las acciones es copia exacta de la ficha técnica.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ErrorConsultaMock, resolverInventario } from "../../mock/inventario.js";
import { CONSULTA_ARTICULOS, CONSULTA_BODEGAS, CONSULTA_STOCK_BODEGAS } from "../../src/acciones/inventario/buscar-productos.js";
import { CONSULTA_COSTOS } from "../../src/acciones/inventario/consultar-costos.js";
import { CONSULTA_DOCS_INVENTARIO, peticionDocs } from "../../src/acciones/inventario/listar-movimientos.js";
import { CONSULTA_PENDIENTES } from "../../src/acciones/inventario/listar-pendientes-recepcion.js";
import { CONSULTA_ARTICULOS as CONSULTA_HIPOTESIS } from "../ayudas/reserva/inventario/hipotesis-articulos.js";

const FICHA = fs.readFileSync(path.resolve(import.meta.dirname, "../../docs/ficha-inventario.md"), "utf8");

describe("mock de inventario con forma real", () => {
  it("cada consulta de las acciones es copia exacta de la ficha", () => {
    for (const q of [CONSULTA_ARTICULOS, CONSULTA_BODEGAS, CONSULTA_STOCK_BODEGAS, CONSULTA_COSTOS, CONSULTA_DOCS_INVENTARIO, CONSULTA_PENDIENTES]) {
      expect(FICHA, q.slice(0, 40)).toContain(q);
    }
  });

  it("acepta las consultas reales", () => {
    expect(resolverInventario("inventario-cl", CONSULTA_ARTICULOS, { nextToken: null })).toMatchObject({ getArticulos: { totalRows: 10 } });
    expect(resolverInventario("inventario-bodegas", CONSULTA_STOCK_BODEGAS, { input: { articulos: ["ART-0001"] } })).toMatchObject({
      getStockBodegasArticulos: { items: [{ IDArticulo: "ART-0001", detailStock: 120 }] },
    });
    expect(resolverInventario("inventario-bodegas", CONSULTA_BODEGAS, {})).toMatchObject({
      getBodegas: { items: [{ IDBodega: "BOD-CEN", DisponibleVta: true }, { IDBodega: "BOD-NOR" }, { IDBodega: "BOD-PRO", DisponibleVta: false }] },
    });
    // Como en el ERP real: la bodega que no es de venta no suma ni aparece en el stock.
    expect(resolverInventario("inventario-bodegas", CONSULTA_STOCK_BODEGAS, { input: { articulos: ["ART-0010"] } })).toMatchObject({
      getStockBodegasArticulos: { items: [{ IDArticulo: "ART-0010", detailStock: 0, stowageWithStock: [] }] },
    });
    expect(resolverInventario("inventario-cl", CONSULTA_COSTOS, { input: { articulos: ["ART-0001"] } })).toMatchObject({
      getCostosArticulos: { items: [{ IDArticulo: "ART-0001" }] },
    });
    expect(
      resolverInventario("inventario-cl", CONSULTA_DOCS_INVENTARIO, { request: peticionDocs("2026-09-01", "2026-09-30", 0, 500) }),
    ).toMatchObject({ getDocInventarioEmpresa: { recordsFiltered: 3, error: null } });
    expect(resolverInventario("oc", CONSULTA_PENDIENTES, { articuloId: "ART-0001", start: 0, limit: 200 })).toMatchObject({
      getOCsPendientesRecepcionForInventory: { total: 2 },
    });
  });

  it("rechaza la consulta de la hipótesis vieja (argumentos y campos que no existen)", () => {
    expect(() => resolverInventario("inventario-cl", CONSULTA_HIPOTESIS, { filtro: "perno" })).toThrow(ErrorConsultaMock);
  });

  it("rechaza un campo inventado en la selección y un campo raíz que no está en el módulo", () => {
    const conCampoInventado = CONSULTA_STOCK_BODEGAS.replace("detailStock", "detailStock costoTotal");
    expect(() => resolverInventario("inventario-bodegas", conCampoInventado, { input: { articulos: ["ART-0001"] } })).toThrow(
      /costoTotal/,
    );
    expect(() => resolverInventario("inventario-bodegas", CONSULTA_COSTOS, { input: { articulos: ["ART-0001"] } })).toThrow(
      /Campo raíz desconocido/,
    );
  });

  it("valida las variables: más de 200 artículos y el rango de fechas que falta", () => {
    const muchos = Array.from({ length: 201 }, (_, i) => `A${i}`);
    expect(() => resolverInventario("inventario-bodegas", CONSULTA_STOCK_BODEGAS, { input: { articulos: muchos } })).toThrow(/200/);
    const sinRango = peticionDocs("2026-09-01", "2026-09-30", 0, 500);
    sinRango.columns = sinRango.columns.map((c) => ({ ...c, searchable: "false" }));
    expect(resolverInventario("inventario-cl", CONSULTA_DOCS_INVENTARIO, { request: sinRango })).toMatchObject({
      getDocInventarioEmpresa: { error: "Falta el filtro de fecha" },
    });
  });
});
