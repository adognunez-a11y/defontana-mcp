/**
 * e2e de los 8 informes de Inventario › Mis Informes contra el mock con forma real
 * (mock/informes.ts): generar → esperar COMPLETADO → pedir el Excel → URL firmada con la empresa
 * del token → leer el xlsx. Si una acción mandara un input que no calza con el esquema real
 * (campo faltante, enum inventado, tipo de input equivocado), el mock responde con `errors`.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { acciones } from "../../../src/acciones/index.js";
import { datos, montarContraMock } from "../../ayudas/mock.js";

type Salida = { filas: Array<Record<string, unknown>>; columnas: string[]; totales: Array<Record<string, unknown>>; totalFilas: number; truncado: boolean; informe: string };

let e2e: Awaited<ReturnType<typeof montarContraMock>>;
beforeAll(async () => {
  e2e = await montarContraMock();
});
afterAll(async () => {
  await e2e?.cerrar();
});

const salidaDe = (nombre: string) => acciones.find((a) => a.nombre === nombre)!.salida;

describe("Mis Informes (e2e contra el mock con forma real)", { timeout: 180_000 }, () => {
  it("Mayor Auxiliar: columnas repetidas se distinguen por su grupo (Cantidades/Valores)", async () => {
    const d = datos<Salida>(
      await e2e.ejecutar("inventario_informe_mayor_auxiliar", { desde: "2026-07-01", hasta: "2026-09-30", articulos: ["ART-0001", "ART-0002"] }),
    );
    expect(salidaDe("inventario_informe_mayor_auxiliar").safeParse(d).success).toBe(true);
    expect(d.informe).toBe("MAYOR AUXILIAR");
    expect(d.columnas).toEqual([
      "Código",
      "Descripción",
      "Cantidades · Saldo Anterior",
      "Cantidades · Entrada",
      "Cantidades · Salida",
      "Cantidades · Saldo",
      "Valores · Saldo Anterior",
      "Valores · Entrada",
      "Valores · Salida",
      "Valores · Saldo",
      "Costo Unitario",
    ]);
    expect(d.filas.map((f) => f["Código"])).toEqual(["ART-0001", "ART-0002"]);
    expect(d.filas[0]!["Valores · Saldo"]).toBe(42000);
    expect(d).toMatchObject({ totalFilas: 2, truncado: false });
    // La fila "Total" del final va aparte, no entre las filas.
    expect(d.totales).toHaveLength(1);
    expect(d.totales[0]!["Código"]).toBe("Total");
    expect(d.totales[0]!["Descripción"]).toBeNull();
  });

  it("un artículo que no existe: 0 filas, y el Total del ERP (en cero) queda en totales", async () => {
    for (const nombre of ["inventario_informe_mayor_auxiliar", "inventario_informe_stock_inmovil", "inventario_informe_reposicion"]) {
      const entrada: Record<string, unknown> = { articulos: ["NO-EXISTE"] };
      if (nombre !== "inventario_informe_reposicion") Object.assign(entrada, { desde: "2026-01-01", hasta: "2026-09-30" });
      else entrada["hasta"] = "2026-09-30";
      const d = datos<Salida>(await e2e.ejecutar(nombre, entrada));
      expect(d.filas, nombre).toEqual([]);
      expect(d.totalFilas, nombre).toBe(0);
      expect(d.totales, nombre).toHaveLength(1);
      expect(Object.values(d.totales[0]!).filter((v) => typeof v === "number").every((v) => v === 0), nombre).toBe(true);
    }
  });

  it("los 8 informes responden con su tabla y la forma de salida", async () => {
    const casos: Array<[string, Record<string, unknown>, string]> = [
      ["inventario_informe_documentos", { desde: "2026-09-01", hasta: "2026-09-30" }, "DOCUMENTOS"],
      ["inventario_informe_inventario", {}, "INVENTARIO"],
      ["inventario_informe_articulos", { mostrarCostos: true }, "ARTICULOS"],
      ["inventario_informe_stock_inmovil", { desde: "2026-01-01", hasta: "2026-09-30", criterio: "COMPRAS" }, "STOCK INMOVIL"],
      ["inventario_informe_sobre_stock", { meses: 6 }, "SOBRE STOCK"],
      ["inventario_informe_reposicion", { hasta: "2026-09-30" }, "REPOSICION"],
      ["inventario_informe_lotes", { articuloDesde: "ART-0001", articuloHasta: "ART-0009" }, "LOTES Y SERIES"],
    ];
    for (const [nombre, entrada, informe] of casos) {
      const d = datos<Salida>(await e2e.ejecutar(nombre, entrada));
      expect(salidaDe(nombre).safeParse(d).success, nombre).toBe(true);
      expect(d.informe, nombre).toBe(informe);
      expect(d.columnas[0], nombre).toBe("Código");
      expect(d.filas.length, nombre).toBeGreaterThan(0);
    }
  });

  it("Inventario: sale del catálogo y los costos, y respeta el filtro de bodega", async () => {
    const todo = datos<Salida>(await e2e.ejecutar("inventario_informe_inventario", {}));
    // 9 artículos con stock: 13 filas en las dos bodegas de venta y 2 en la de producción.
    expect(todo.totalFilas).toBe(15);
    // El informe SÍ ve la bodega de producción, que las APIs de stock no cuentan (como en el ERP real).
    const produccion = datos<Salida>(await e2e.ejecutar("inventario_informe_inventario", { bodegas: ["BOD-PRO"] }));
    expect(produccion.filas.map((f) => [f["Código"], f["Stock"]])).toEqual([["ART-0003", 60], ["ART-0010", 7]]);
    const central = datos<Salida>(await e2e.ejecutar("inventario_informe_inventario", { bodegas: ["BOD-CEN"] }));
    expect(central.filas.every((f) => f["Bodega"] === "Bodega Central Ejemplo")).toBe(true);
    expect(central.filas.map((f) => f["Código"])).toEqual(["ART-0001", "ART-0002", "ART-0003", "ART-0006", "ART-0007", "ART-0008", "ART-0009"]);
    // Mismo stock y costo que buscar productos y consultar costos: 100 × 350.
    expect(central.filas[0]).toMatchObject({ Stock: 100, "Costo Unitario": 350, Valorización: 35000 });
    expect(central.filas.every((f) => Number(f["Costo Unitario"]) > 0)).toBe(true);
  });

  it("Stock inmóvil: los días sin movimiento se cuentan hasta la fecha de corte", async () => {
    const d = datos<Salida>(await e2e.ejecutar("inventario_informe_stock_inmovil", { desde: "2026-01-01", hasta: "2026-11-16" }));
    expect(d.filas[0]).toMatchObject({ Código: "ART-0006", Stock: 500, "Último Movimiento": "2026-01-15", "Días sin Movimiento": 305 });
  });

  it("límite: trunca y lo dice; el total es el del informe completo", async () => {
    const d = datos<Salida>(await e2e.ejecutar("inventario_informe_documentos", { desde: "2026-09-01", hasta: "2026-09-30", limite: 1 }));
    expect(d).toMatchObject({ totalFilas: 3, truncado: true });
    expect(d.filas).toHaveLength(1);
  });

  it("entradas inválidas no llegan al ERP: rango al revés, más de un año, rango de artículos a medias", async () => {
    for (const [nombre, entrada] of [
      ["inventario_informe_mayor_auxiliar", { desde: "2026-09-30", hasta: "2026-09-01" }],
      ["inventario_informe_documentos", { desde: "2025-01-01", hasta: "2026-09-30" }],
      ["inventario_informe_inventario", { articuloDesde: "ART-0001" }],
      ["inventario_informe_inventario", { articulos: ["ART-0001"], articuloDesde: "ART-0001", articuloHasta: "ART-0002" }],
      ["inventario_informe_stock_inmovil", { desde: "2026-01-01", hasta: "2026-09-30", criterio: "OTRO" }],
    ] as const) {
      expect(await e2e.ejecutar(nombre, entrada), JSON.stringify(entrada)).toMatchObject({ codigo: "entrada_invalida" });
    }
  });

  it("la verificación (entradaVerificacion) de los 8 corre contra el mock", async () => {
    for (const a of acciones.filter((x) => x.nombre.startsWith("inventario_informe_"))) {
      const r = await e2e.ejecutar(a.nombre, a.entradaVerificacion ?? {});
      expect(r.estado, a.nombre).toBe("ok");
    }
  });

  it("pagina con desdeFila/siguienteFila sin generar el informe de nuevo", async () => {
    type Pag = Salida & { desdeFila: number; siguienteFila: number | null; limiteAplicado: number; subtotalesOmitidos: number };
    const generados = () => e2e.mock()!.estado.consultas.filter((c) => c.operacion === "Generar").length;
    const antes = generados();
    const p1 = datos<Pag>(await e2e.ejecutar("inventario_informe_inventario", { limite: 5 }));
    expect(salidaDe("inventario_informe_inventario").safeParse(p1).success).toBe(true);
    expect(p1).toMatchObject({ desdeFila: 0, siguienteFila: 5, limiteAplicado: 5, truncado: true });
    // Como el real, el informe trae una fila "Total Artículo …" por artículo (con la unidad): se quitan.
    expect(p1.subtotalesOmitidos).toBeGreaterThan(0);
    expect(p1.filas).toHaveLength(5);
    const vistas = [...p1.filas];
    let siguiente = p1.siguienteFila;
    while (siguiente !== null) {
      const p = datos<Pag>(await e2e.ejecutar("inventario_informe_inventario", { limite: 5, desdeFila: siguiente }));
      expect(p.desdeFila).toBe(siguiente);
      vistas.push(...p.filas);
      siguiente = p.siguienteFila;
    }
    expect(vistas).toHaveLength(p1.totalFilas);
    expect(vistas.some((f) => String(f["Descripción"]).startsWith("Total Artículo"))).toBe(false);
    expect(generados() - antes).toBe(1);
    // Con desdeFila 0 siempre se genera de nuevo (datos al día).
    await e2e.ejecutar("inventario_informe_inventario", { limite: 5 });
    expect(generados() - antes).toBe(2);
  });

  it("subtotales con la unidad: se quitan por omisión y vuelven con incluirSubtotales", async () => {
    type Pag = Salida & { subtotalesOmitidos: number };
    const sin = datos<Pag>(await e2e.ejecutar("inventario_informe_inventario", { articulos: ["ART-0003"] }));
    expect(sin.filas.map((f) => f["Bodega"])).toHaveLength(sin.totalFilas);
    expect(sin.subtotalesOmitidos).toBe(1);
    const con = datos<Pag>(await e2e.ejecutar("inventario_informe_inventario", { articulos: ["ART-0003"], incluirSubtotales: true }));
    expect(con.totalFilas).toBe(sin.totalFilas + 1);
    expect(con.filas.at(-1)).toMatchObject({ Código: null, Descripción: "Total Artículo ART-0003:", Bodega: null });
  });

  it("bodegas por nombre (también las que no son de venta); una que no existe da error", async () => {
    const d = datos<Salida>(await e2e.ejecutar("inventario_informe_inventario", { bodegas: ["producción"] }));
    expect(d.filas.map((f) => [f["Código"], f["Stock"]])).toEqual([["ART-0003", 60], ["ART-0010", 7]]);
    const r = await e2e.ejecutar("inventario_informe_inventario", { bodegas: ["Bodega Sur"] });
    expect(r.estado).not.toBe("ok");
    expect(JSON.stringify(r)).toContain("No hay una bodega");
  });

  it("stock inmóvil: el ERP ignora el filtro de artículo y el MCP lo aplica (con el total recalculado)", async () => {
    const d = datos<Salida>(
      await e2e.ejecutar("inventario_informe_stock_inmovil", { desde: "2026-01-01", hasta: "2026-09-30", articulos: ["ART-0008"] }),
    );
    expect(d.filas.map((f) => f["Código"])).toEqual(["ART-0008"]);
    expect(d.totales[0]!["Stock"]).toBe(d.filas.reduce((a, f) => a + Number(f["Stock"]), 0));
  });

  it("Reposición: la fila \"Total Reposición\" va a totales y no cambia totalFilas", async () => {
    type Pag = Salida & { subtotalesOmitidos: number };
    const a = datos<Pag>(await e2e.ejecutar("inventario_informe_reposicion", { hasta: "2026-09-30" }));
    const b = datos<Pag>(await e2e.ejecutar("inventario_informe_reposicion", { hasta: "2026-09-30", incluirSubtotales: true }));
    expect(a.totales[0]!["Código"]).toBe("Total Reposición");
    expect(b.totalFilas).toBe(a.totalFilas);
    expect(a.subtotalesOmitidos).toBe(0);
  });

  it("desdeFila más allá del final y fechas imposibles: error claro", async () => {
    await e2e.ejecutar("inventario_informe_inventario", { limite: 5 });
    const r = await e2e.ejecutar("inventario_informe_inventario", { limite: 5, desdeFila: 9999 });
    expect(JSON.stringify(r)).toContain("más allá del final");
    const f = await e2e.ejecutar("inventario_informe_stock_inmovil", { desde: "2026-02-30", hasta: "2026-03-31" });
    expect(f.estado).not.toBe("ok");
    expect(JSON.stringify(f)).toContain("no existe en el calendario");
  });
});
