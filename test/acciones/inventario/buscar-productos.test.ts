/**
 * e2e de `inventario_buscar_productos`: núcleo real + Playwright headless contra el mock,
 * que responde con la FORMA REAL de las APIs (mock/inventario.ts) y rechaza consultas que
 * no calcen con ella. Datos de `mock/fixtures/inventario/buscar-productos/catalogo.json`.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import accion from "../../../src/acciones/inventario/buscar-productos.js";
import { datos, montarContraMock } from "../../ayudas/mock.js";

type Salida = {
  articulos: Array<{
    codigo: string;
    descripcion: string;
    unidad: string;
    precioVenta?: number;
    stockTotal: number;
    porBodega: Array<{ codigo: string; bodega: string; stock: number }>;
  }>;
  truncado: boolean;
};

let e2e: Awaited<ReturnType<typeof montarContraMock>>;

beforeAll(async () => {
  e2e = await montarContraMock();
});
afterAll(async () => {
  await e2e?.cerrar();
});

describe("inventario_buscar_productos (e2e contra el mock con forma real)", { timeout: 90_000 }, () => {
  it("'perno' trae los 2 pernos con stock total y por bodega", async () => {
    const d = datos<Salida>(await e2e.ejecutar("inventario_buscar_productos", { texto: "perno" }));
    expect(accion.salida.safeParse(d).success).toBe(true);
    expect(d).toEqual({
      truncado: false,
      bodegasNoIncluidas: [{ codigo: "BOD-PRO", bodega: "Bodega Producción Ejemplo" }],
      articulos: [
        {
          codigo: "ART-0001",
          descripcion: "Perno Ejemplo hexagonal 10 mm",
          unidad: "UN",
          precioVenta: 590,
          stockTotal: 120,
          porBodega: [
            { codigo: "BOD-CEN", bodega: "Bodega Central Ejemplo", stock: 100 },
            { codigo: "BOD-NOR", bodega: "Bodega Norte Ejemplo", stock: 20 },
          ],
        },
        {
          codigo: "ART-0004",
          descripcion: "Perno Ejemplo coche 8 mm",
          unidad: "UN",
          precioVenta: 490,
          stockTotal: 45,
          porBodega: [{ codigo: "BOD-NOR", bodega: "Bodega Norte Ejemplo", stock: 45 }],
        },
      ],
    });
  });

  it("recorre todas las páginas del catálogo (nextToken) y encuentra por código exacto", async () => {
    const antes = e2e.mock()!.estado.consultas.length;
    const d = datos<Salida>(await e2e.ejecutar("inventario_buscar_productos", { texto: "ART-0009" }));
    expect(d.articulos.map((a) => [a.codigo, a.stockTotal])).toEqual([["ART-0009", 1000.5]]);
    const paginas = e2e.mock()!.estado.consultas.slice(antes).filter((c) => c.modulo === "inventario-cl" && c.operacion === "Articulos");
    expect(paginas).toHaveLength(3); // 10 artículos de a 4
  });

  it("bodega (por nombre o código, sin mayúsculas) y conStockCero", async () => {
    const central = datos<Salida>(await e2e.ejecutar("inventario_buscar_productos", { texto: "perno", bodega: "bodega central ejemplo" }));
    expect(central.articulos.map((a) => [a.codigo, a.stockTotal])).toEqual([["ART-0001", 100]]);
    const norte = datos<Salida>(await e2e.ejecutar("inventario_buscar_productos", { texto: "perno", bodega: "BOD-NOR" }));
    expect(norte.articulos.map((a) => [a.codigo, a.stockTotal])).toEqual([["ART-0001", 20], ["ART-0004", 45]]);
    const sinStock = datos<Salida>(await e2e.ejecutar("inventario_buscar_productos", { texto: "tornillo" }));
    expect(sinStock.articulos).toEqual([]);
    const conCero = datos<Salida>(await e2e.ejecutar("inventario_buscar_productos", { texto: "tornillo", conStockCero: true }));
    expect(conCero.articulos).toMatchObject([{ codigo: "ART-0005", stockTotal: 0, porBodega: [] }]);
  });

  it("límite: trunca y lo marca", async () => {
    const d = datos<Salida>(await e2e.ejecutar("inventario_buscar_productos", { texto: "Ejemplo", limite: 3 }));
    expect(d.articulos).toHaveLength(3);
    expect(d.truncado).toBe(true);
  });

  it("entrada inválida: texto de menos de 2 caracteres", async () => {
    expect(await e2e.ejecutar("inventario_buscar_productos", { texto: "p" })).toMatchObject({ estado: "error", codigo: "entrada_invalida" });
  });

  it("encuentra por una parte del código, con el de código exacto primero", async () => {
    type S = { articulos: Array<{ codigo: string }>; truncado: boolean };
    const parte = datos<S>(await e2e.ejecutar("inventario_buscar_productos", { texto: "0009", conStockCero: true }));
    expect(parte.articulos.map((a) => a.codigo)).toEqual(["ART-0009"]);
    const exacto = datos<S>(await e2e.ejecutar("inventario_buscar_productos", { texto: "art-0001", conStockCero: true, limite: 100 }));
    expect(exacto.articulos[0]!.codigo).toBe("ART-0001");
    const prefijo = datos<S>(await e2e.ejecutar("inventario_buscar_productos", { texto: "ART-000", conStockCero: true, limite: 100 }));
    expect(prefijo.articulos.length).toBeGreaterThan(5);
  });

  it("bodega que no es de venta: no suma, se lista en bodegasNoIncluidas y filtrarla da un error claro", async () => {
    type S = { articulos: Array<{ codigo: string; stockTotal: number }>; bodegasNoIncluidas: Array<{ codigo: string; bodega: string }> };
    const d = datos<S>(await e2e.ejecutar("inventario_buscar_productos", { texto: "golilla" }));
    expect(d.articulos).toMatchObject([{ codigo: "ART-0003", stockTotal: 450 }]);
    expect(d.bodegasNoIncluidas).toEqual([{ codigo: "BOD-PRO", bodega: "Bodega Producción Ejemplo" }]);
    const soloProduccion = datos<S>(await e2e.ejecutar("inventario_buscar_productos", { texto: "brocha" }));
    expect(soloProduccion.articulos).toEqual([]);
    for (const bodega of ["BOD-PRO", "bodega produccion ejemplo"]) {
      const r = await e2e.ejecutar("inventario_buscar_productos", { texto: "golilla", bodega });
      expect(r.estado).not.toBe("ok");
      expect(JSON.stringify(r)).toContain("inventario_informe_inventario");
    }
    const r = await e2e.ejecutar("inventario_buscar_productos", { texto: "golilla", bodega: "Bodega Sur" });
    expect(JSON.stringify(r)).toContain("No hay una bodega");
  });
});
