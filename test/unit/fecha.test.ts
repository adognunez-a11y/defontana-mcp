/** Fecha de entrada: formato y que exista en el calendario. */
import { describe, expect, it } from "vitest";
import { Fecha } from "../../src/nucleo/parseo.js";

describe("Fecha", () => {
  it("acepta fechas reales, también el 29 de febrero bisiesto", () => {
    for (const f of ["2026-01-31", "2024-02-29", "2026-12-31"]) expect(Fecha.safeParse(f).success, f).toBe(true);
  });

  it("rechaza fechas que no existen o con mal formato", () => {
    for (const f of ["2026-02-30", "2026-02-29", "2026-04-31", "2026-13-01", "2026-1-01", "30-02-2026"]) {
      expect(Fecha.safeParse(f).success, f).toBe(false);
    }
  });

  it("los errores de validación salen en español", () => {
    expect(Fecha.safeParse(5).error!.issues[0]!.message).toMatch(/Entrada inválida|se esperaba/i);
  });
});
