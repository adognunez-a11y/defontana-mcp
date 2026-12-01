/** Paginación y subtotales de Mis Informes (función pura, sin ERP ni mock). */
import { describe, expect, it } from "vitest";
import { filtrarPorArticulo, paginar, quitarSubtotales, separarTotales } from "../../src/acciones/inventario/mis-informes.js";

const columnas = ["Código", "Descripción", "Stock"];
const fila = (c: string, d: string | null, s: number) => ({ Código: c, Descripción: d, Stock: s });

describe("quitarSubtotales", () => {
  it("quita las filas 'Total …' intercaladas y deja las de datos", () => {
    const filas = [fila("ART-1", "Uno", 2), fila("Total Artículo ART-1", null, 2), fila("ART-2", "Dos", 3), fila("Totales Bodega X", null, 3)];
    const r = quitarSubtotales(filas, columnas);
    expect(r.datos.map((f) => f["Código"])).toEqual(["ART-1", "ART-2"]);
    expect(r.omitidos).toBe(2);
  });

  it("no confunde un artículo cuya descripción empieza con 'Total'", () => {
    const filas = [fila("ART-1", "Total Protect guantes", 2), fila("TOTALIZADOR", "Contador", 1)];
    expect(quitarSubtotales(filas, columnas).omitidos).toBe(0);
  });
});

describe("forma real del subtotal (batería 2026-11-30)", () => {
  const cols = ["Código Artículo", "Descripción", "Categoría", "Bodega", "Unidad", "Saldo", "Valorización"];
  const dato = { "Código Artículo": "A-1", Descripción: "Uno", Categoría: "C", Bodega: "Central", Unidad: "UN", Saldo: 4, Valorización: 40 };
  const sub = { "Código Artículo": null, Descripción: "Total Artículo A-1:", Categoría: null, Bodega: null, Unidad: "UN", Saldo: 4, Valorización: 40 };

  it("quita la fila con la unidad en texto", () => {
    expect(quitarSubtotales([dato, sub], cols)).toMatchObject({ datos: [dato], omitidos: 1 });
  });

  it("no quita una fila con más de un texto o con un texto largo", () => {
    expect(quitarSubtotales([{ ...sub, Bodega: "Central" }], cols).omitidos).toBe(0);
    expect(quitarSubtotales([{ ...sub, Unidad: "UNIDADES SUELTAS" }], cols).omitidos).toBe(0);
  });

  it("\"Total Reposición\" al final es total solo en el informe Reposición", () => {
    const f = [{ Código: "A", Descripción: "x", Stock: 1 }, { Código: "Total Reposición", Descripción: null, Stock: 1 }];
    const c = ["Código", "Descripción", "Stock"];
    expect(separarTotales(f, c, "REPOSICION").totales).toHaveLength(1);
    expect(separarTotales(f, c, "INVENTARIO").totales).toHaveLength(0);
  });
});

describe("filtrarPorArticulo", () => {
  const columnas = ["Código", "Descripción", "Stock"];
  const informe = { columnas, tipo: "STOCK INMOVIL", filas: [fila("A1", "a", 1), fila("'A2", "b", 2), fila("A3", "c", 3), { Código: "Total", Descripción: null, Stock: 6 }] };

  it("deja los pedidos (también con apóstrofo) y recalcula el total", () => {
    const r = filtrarPorArticulo(informe, { articulos: ["A2", "A3"] });
    expect(r.filas).toEqual([fila("'A2", "b", 2), fila("A3", "c", 3), { Código: "Total", Descripción: null, Stock: 5 }]);
  });

  it("rango y sin filtro", () => {
    expect(filtrarPorArticulo(informe, { articuloDesde: "A1", articuloHasta: "A1" }).filas.map((f) => f["Código"])).toEqual(["A1", "Total"]);
    expect(filtrarPorArticulo(informe, {})).toBe(informe);
  });
});

describe("paginar", () => {
  const informe = {
    columnas,
    tipo: "INVENTARIO",
    filas: [
      fila("A1", "a", 1),
      fila("Total Artículo A1", null, 1),
      fila("A2", "b", 2),
      fila("A3", "c", 3),
      fila("A4", "d", 4),
      { Código: "Total", Descripción: null, Stock: 10 },
    ],
  };

  it("respeta el tope del servidor y lo informa", () => {
    const p = paginar(informe, { limite: 5000, desdeFila: 0 }, 2);
    expect(p).toMatchObject({ limiteAplicado: 2, desdeFila: 0, siguienteFila: 2, totalFilas: 4, subtotalesOmitidos: 1, truncado: true });
    expect(p.filas.map((f) => f["Código"])).toEqual(["A1", "A2"]);
    expect(p.totales).toHaveLength(1);
  });

  it("la última página no tiene siguienteFila", () => {
    const p = paginar(informe, { limite: 2, desdeFila: 2 }, 500);
    expect(p.filas.map((f) => f["Código"])).toEqual(["A3", "A4"]);
    expect(p).toMatchObject({ siguienteFila: null, truncado: false });
  });

  it("desdeFila más allá del final: error claro", () => {
    expect(() => paginar(informe, { limite: 2, desdeFila: 99 }, 500)).toThrow(/más allá del final/);
  });

  it("con incluirSubtotales, los subtotales cuentan como filas", () => {
    expect(paginar(informe, { limite: 10, incluirSubtotales: true }, 500)).toMatchObject({ totalFilas: 5, subtotalesOmitidos: 0 });
  });
});
