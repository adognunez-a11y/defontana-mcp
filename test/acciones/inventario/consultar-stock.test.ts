/** e2e de `inventario_consultar_stock` contra el mock con forma real (mock/inventario.ts). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import accion from "../../../src/acciones/inventario/consultar-stock.js";
import { datos, montarContraMock } from "../../ayudas/mock.js";

type Salida = {
  articulos: Array<{ codigo: string; descripcion?: string; unidad?: string; stockTotal: number; porBodega: unknown[] }>;
  totalStock: number;
  truncado: boolean;
};

let e2e: Awaited<ReturnType<typeof montarContraMock>>;

beforeAll(async () => {
  e2e = await montarContraMock();
});
afterAll(async () => {
  await e2e?.cerrar();
});

describe("inventario_consultar_stock (e2e contra el mock con forma real)", { timeout: 90_000 }, () => {
  it("con códigos: no recorre el catálogo ni trae descripción", async () => {
    const antes = e2e.mock()?.estado.consultas.length ?? 0;
    const d = datos<Salida>(
      await e2e.ejecutar("inventario_consultar_stock", { codigos: ["ART-0001", "ART-0005", "ART-0001"], conStockCero: true }),
    );
    expect(accion.salida.safeParse(d).success).toBe(true);
    expect(d.articulos.map((a) => [a.codigo, a.stockTotal, a.descripcion])).toEqual([
      ["ART-0001", 120, undefined],
      ["ART-0005", 0, undefined],
    ]);
    const nuevas = e2e.mock()!.estado.consultas.slice(antes);
    expect(nuevas.some((c) => c.modulo === "inventario-cl" && c.operacion === "Articulos")).toBe(false);
  });

  it("sin códigos: todo el catálogo, filtrado por bodega", async () => {
    const d = datos<Salida>(await e2e.ejecutar("inventario_consultar_stock", { bodega: "Bodega Norte Ejemplo" }));
    expect(d.articulos.map((a) => [a.codigo, a.stockTotal])).toEqual([
      ["ART-0001", 20],
      ["ART-0002", 40],
      ["ART-0003", 150],
      ["ART-0004", 45],
      ["ART-0007", 10],
      ["ART-0009", 200],
    ]);
    expect(d.articulos[0]).toMatchObject({ descripcion: "Perno Ejemplo hexagonal 10 mm", unidad: "UN" });
    expect(d.totalStock).toBe(465);
    expect(d.truncado).toBe(false);
  });

  it("límite: trunca y lo marca", async () => {
    const d = datos<Salida>(await e2e.ejecutar("inventario_consultar_stock", { limite: 2 }));
    expect(d.articulos).toHaveLength(2);
    expect(d.truncado).toBe(true);
  });

  it("entrada inválida: código con caracteres no permitidos o más de 200", async () => {
    expect(await e2e.ejecutar("inventario_consultar_stock", { codigos: ["ART<1>"] })).toMatchObject({ codigo: "entrada_invalida" });
    const muchos = Array.from({ length: 201 }, (_, i) => `ART-${i}`);
    expect(await e2e.ejecutar("inventario_consultar_stock", { codigos: muchos })).toMatchObject({ codigo: "entrada_invalida" });
  });

  it("pagina con despuesDe/siguiente: las páginas suman lo mismo que una sola llamada", async () => {
    type Pag = Salida & { totalFilas: number; limiteAplicado: number; siguiente: string | null };
    const todo = datos<Pag>(await e2e.ejecutar("inventario_consultar_stock", { conStockCero: true, limite: 5000 }));
    expect(todo.siguiente).toBeNull();
    expect(todo.totalFilas).toBe(todo.articulos.length);
    expect(todo.articulos.length).toBeGreaterThan(3);

    const vistos: string[] = [];
    let despuesDe: string | undefined;
    for (let i = 0; i < 20; i++) {
      const p = datos<Pag>(
        await e2e.ejecutar("inventario_consultar_stock", { conStockCero: true, limite: 3, ...(despuesDe ? { despuesDe } : {}) }),
      );
      expect(accion.salida.safeParse(p).success).toBe(true);
      expect(p).toMatchObject({ limiteAplicado: 3, totalFilas: todo.totalFilas });
      vistos.push(...p.articulos.map((a) => a.codigo));
      expect(p.truncado).toBe(p.siguiente !== null);
      if (!p.siguiente) break;
      expect(p.siguiente).toBe(p.articulos.at(-1)!.codigo);
      despuesDe = p.siguiente;
    }
    expect(vistos).toEqual(todo.articulos.map((a) => a.codigo));
  });

  it("despuesDe que no está en la consulta: error claro, no una página vacía", async () => {
    const r = await e2e.ejecutar("inventario_consultar_stock", { codigos: ["ART-0001", "ART-0002"], despuesDe: "ART-0009" });
    expect(JSON.stringify(r)).toContain("entrada_invalida");
  });

  it("sinStockDeVenta marca los códigos pedidos sin stock de venta (inexistentes o solo en producción)", async () => {
    const d = datos<Salida & { sinStockDeVenta: string[] }>(
      await e2e.ejecutar("inventario_consultar_stock", { codigos: ["ART-0001", "ART-0010", "NO-EXISTE"] }),
    );
    expect(d.articulos.map((a) => a.codigo)).toEqual(["ART-0001"]);
    expect(d.sinStockDeVenta).toEqual(["ART-0010", "NO-EXISTE"]);
    const todo = datos<{ sinStockDeVenta: string[] }>(await e2e.ejecutar("inventario_consultar_stock", { limite: 5 }));
    expect(todo.sinStockDeVenta).toEqual([]);
  });

  it("bodega por una parte del nombre, sin tildes; ambigua o inexistente da error", async () => {
    const d = datos<Salida>(await e2e.ejecutar("inventario_consultar_stock", { bodega: "norte", limite: 100 }));
    expect(d.articulos.length).toBeGreaterThan(0);
    expect(d.articulos.every((a) => (a.porBodega as Array<{ codigo: string }>).every((b) => b.codigo === "BOD-NOR"))).toBe(true);
    const ambigua = await e2e.ejecutar("inventario_consultar_stock", { bodega: "bodega" });
    expect(JSON.stringify(ambigua)).toContain("varias bodegas");
    const produccion = await e2e.ejecutar("inventario_consultar_stock", { bodega: "producción" });
    expect(JSON.stringify(produccion)).toContain("inventario_informe_inventario");
  });
});
