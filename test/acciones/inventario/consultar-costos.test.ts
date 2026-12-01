/** e2e de `inventario_consultar_costos` contra el mock con forma real (mock/inventario.ts). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import accion from "../../../src/acciones/inventario/consultar-costos.js";
import { datos, montarContraMock } from "../../ayudas/mock.js";

type Salida = { costos: Array<Record<string, unknown>>; sinCosto: string[]; truncado: boolean };

let e2e: Awaited<ReturnType<typeof montarContraMock>>;

beforeAll(async () => {
  e2e = await montarContraMock();
});
afterAll(async () => {
  await e2e?.cerrar();
});

describe("inventario_consultar_costos (e2e contra el mock con forma real)", { timeout: 90_000 }, () => {
  it("costo vigente y última compra; fechas UTC a AAAA-MM-DD; folios numéricos o de texto", async () => {
    const d = datos<Salida>(
      await e2e.ejecutar("inventario_consultar_costos", { codigos: ["ART-0001", "ART-0004", "ART-0009", "ART-9999"] }),
    );
    expect(accion.salida.safeParse(d).success).toBe(true);
    expect(d.costos).toEqual([
      {
        codigo: "ART-0001",
        descripcion: "Perno Ejemplo hexagonal 10 mm",
        costoVigente: 350,
        ultimaCompra: { precio: 340, fecha: "2026-09-12", documento: { tipo: "FACE", folio: "5101" }, referencia: { tipo: "OC", folio: "301" } },
      },
      { codigo: "ART-0004", descripcion: "Perno Ejemplo coche 8 mm", costoVigente: 280 },
      {
        codigo: "ART-0009",
        descripcion: "Cable Ejemplo eléctrico 2,5 mm²",
        costoVigente: 450,
        ultimaCompra: { precio: 455, fecha: "2026-09-03", documento: { tipo: "FACE", folio: "5072" }, referencia: { tipo: "OC", folio: "298" } },
      },
    ]);
    expect(d.sinCosto).toEqual(["ART-9999"]);
  });

  it("con fecha válida responde; con fecha mal escrita es entrada inválida", async () => {
    const d = datos<Salida>(await e2e.ejecutar("inventario_consultar_costos", { codigos: ["ART-0002"], fecha: "2026-09-30" }));
    expect(d.costos).toHaveLength(1);
    expect(await e2e.ejecutar("inventario_consultar_costos", { codigos: ["ART-0002"], fecha: "30-09-2026" })).toMatchObject({
      codigo: "entrada_invalida",
    });
  });
});
