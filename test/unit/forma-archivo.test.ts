import { describe, expect, it } from "vitest";
import { formaArchivo, patronCeldas } from "../../src/cli/comandos/forma-respuestas.js";
import { xlsxDeFilas } from "../../mock/xlsx.js";

describe("forma de un Excel de informe (--debug)", () => {
  it("anota patrones y marcas, nunca valores", () => {
    const buf = xlsxDeFilas([
      ["Informe de ejemplo"],
      ["Empresa:", "Comercial Ejemplo SpA"],
      [],
      ["Código", "Descripción", "Cantidad", "Saldo"],
      ["ART-0001", "Tornillo secreto", 5, 0],
      ["Total general", null, 5, 0],
    ]);
    const f = formaArchivo(buf);
    expect(f).toMatchObject({ filasHoja: 6, filaEncabezado: 3, patronEncabezado: "TTTT", filasDatos: 2 });
    expect(f.patrones).toEqual([
      { fila: 0, celdas: "TTN0", marcas: [] },
      { fila: 1, celdas: "T-N0", marcas: ["texto-total"] },
    ]);
    const json = JSON.stringify(f);
    for (const v of ["ART-0001", "Tornillo", "Comercial", "Total general", "Código"]) expect(json).not.toContain(v);
  });

  it("con muchas filas, solo las 3 primeras y las 3 últimas; marca 'sin datos'", () => {
    const filas = [["A", "B"], ...Array.from({ length: 10 }, (_, i) => [`x${i}`, i + 1]), ["No hay movimientos", null]];
    const f = formaArchivo(xlsxDeFilas(filas));
    expect(f.filasDatos).toBe(11);
    expect(f.patrones.map((p) => p.fila)).toEqual([0, 1, 2, -3, -2, -1]);
    expect(f.patrones.at(-1)).toEqual({ fila: -1, celdas: "T", marcas: ["texto-sin-datos"] });
  });

  it("un archivo que no es xlsx no rompe la verificación", () => {
    expect(formaArchivo(Buffer.from("no es un zip"))).toMatchObject({ filasDatos: 0, error: "xlsx ilegible" });
    expect(patronCeldas([null, "", " ", true])).toBe("---B");
  });
});
