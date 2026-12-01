/**
 * e2e de `inventario_hipotesis_articulos`: núcleo real + Playwright headless
 * contra el mock (puerto libre). Datos de `mock/fixtures/inventario/hipotesis-articulos/`.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import accion from "../../ayudas/reserva/inventario/hipotesis-articulos.js";
import { datos, montarContraMock } from "../../ayudas/mock.js";

type Salida = {
  articulos: Array<{ codigo: string; descripcion: string; unidad: string; stockTotal: number; porBodega: Array<{ bodega: string; stock: number }> }>;
  truncado: boolean;
};

let e2e: Awaited<ReturnType<typeof montarContraMock>>;

beforeAll(async () => {
  e2e = await montarContraMock({ conReserva: true });
});
afterAll(async () => {
  await e2e?.cerrar();
});

describe("inventario_hipotesis_articulos (e2e contra el mock)", { timeout: 60_000 }, () => {
  it("(a) resultado normal: 'perno' trae los 2 pernos con stock por bodega", async () => {
    const d = datos<Salida>(await e2e.ejecutar("inventario_hipotesis_articulos", { texto: "perno" }));
    expect(accion.salida.safeParse(d).success).toBe(true);
    expect(d.truncado).toBe(false);
    expect(d.articulos).toEqual([
      {
        codigo: "ART-0001",
        descripcion: "Perno Ejemplo hexagonal 10 mm",
        unidad: "UN",
        categoria: "A1",
        stockTotal: 120,
        porBodega: [
          { bodega: "Bodega Central", stock: 100 },
          { bodega: "Bodega Norte", stock: 20 },
        ],
        costoUnitario: 350,
      },
      {
        codigo: "ART-0004",
        descripcion: "Perno Ejemplo coche 8 mm",
        unidad: "UN",
        categoria: "A1",
        stockTotal: 45,
        porBodega: [
          { bodega: "Bodega Central", stock: 0 },
          { bodega: "Bodega Norte", stock: 45 },
        ],
        costoUnitario: 280,
      },
    ]);
    // Código exacto.
    const exacto = datos<Salida>(await e2e.ejecutar("inventario_hipotesis_articulos", { texto: "ART-0003" }));
    expect(exacto.articulos.map((a) => a.codigo)).toEqual(["ART-0003"]);
  });

  it("(b) filtros: bodega y conStockCero", async () => {
    const central = datos<Salida>(await e2e.ejecutar("inventario_hipotesis_articulos", { texto: "perno", bodega: "Bodega Central" }));
    // ART-0004 no tiene stock en Bodega Central: se omite.
    expect(central.articulos.map((a) => [a.codigo, a.stockTotal])).toEqual([["ART-0001", 100]]);
    expect(central.articulos[0]!.porBodega).toEqual([{ bodega: "Bodega Central", stock: 100 }]);

    const conCero = datos<Salida>(
      await e2e.ejecutar("inventario_hipotesis_articulos", { texto: "perno", bodega: "bodega central", conStockCero: true }),
    );
    expect(conCero.articulos.map((a) => [a.codigo, a.stockTotal])).toEqual([
      ["ART-0001", 100],
      ["ART-0004", 0],
    ]);

    const sinStock = datos<Salida>(await e2e.ejecutar("inventario_hipotesis_articulos", { texto: "tornillo" }));
    expect(sinStock.articulos).toEqual([]);
    const tornillo = datos<Salida>(await e2e.ejecutar("inventario_hipotesis_articulos", { texto: "tornillo", conStockCero: true }));
    expect(tornillo.articulos.map((a) => a.codigo)).toEqual(["ART-0005"]);
  });

  it("(c) resultado vacío: texto que no existe", async () => {
    const d = datos<Salida>(await e2e.ejecutar("inventario_hipotesis_articulos", { texto: "zzz-no-existe" }));
    expect(d).toEqual({ articulos: [], truncado: false });
  });

  it("(d) truncado a N filas con truncado: true", async () => {
    const d = datos<Salida>(await e2e.ejecutar("inventario_hipotesis_articulos", { texto: "Ejemplo", limite: 3 }));
    expect(d.articulos.map((a) => a.codigo)).toEqual(["ART-0001", "ART-0002", "ART-0003"]);
    expect(d.truncado).toBe(true);
    // Sin límite chico: los 8 artículos con stock, sin truncar.
    const todos = datos<Salida>(await e2e.ejecutar("inventario_hipotesis_articulos", { texto: "Ejemplo" }));
    expect(todos.articulos).toHaveLength(8);
    expect(todos.truncado).toBe(false);
  });

  it("(d') el tope del servidor (--max-filas) también trunca", async () => {
    const chico = await montarContraMock({ conReserva: true, maxFilas: 2 });
    try {
      const d = datos<Salida>(await chico.ejecutar("inventario_hipotesis_articulos", { texto: "Ejemplo", limite: 50 }));
      expect(d.articulos).toHaveLength(2);
      expect(d.truncado).toBe(true);
    } finally {
      await chico.cerrar();
    }
  });

  it("entrada inválida: texto de menos de 2 caracteres", async () => {
    const r = await e2e.ejecutar("inventario_hipotesis_articulos", { texto: "p" });
    expect(r).toMatchObject({ estado: "error", codigo: "entrada_invalida" });
  });
});
