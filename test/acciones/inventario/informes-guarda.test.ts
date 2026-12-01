/**
 * Cableado de la guarda de mutations desde `montar()` (revisión de e8e50b1): una acción de lectura
 * que genera informes pero NO está marcada `generaEnErp` no puede enviar la mutation, aunque sea
 * de la lista de informes; la misma acción marcada sí.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { acciones } from "../../../src/acciones/index.js";
import type { AccionCualquiera } from "../../../src/nucleo/accion.js";
import { datos, montarContraMock } from "../../ayudas/mock.js";

const original = acciones.find((a) => a.nombre === "inventario_informe_inventario")!;
const sinMarca = { ...original, nombre: "inventario_informe_sin_marca", generaEnErp: undefined } as AccionCualquiera;

let e2e: Awaited<ReturnType<typeof montarContraMock>>;
beforeAll(async () => {
  e2e = await montarContraMock({ acciones: [original, sinMarca] });
});
afterAll(async () => {
  await e2e?.cerrar();
});

describe("guarda de mutations por acción (e2e contra el mock)", { timeout: 180_000 }, () => {
  it("la acción marcada generaEnErp genera el informe", async () => {
    const d = datos<{ informe: string }>(await e2e.ejecutar("inventario_informe_inventario", {}));
    expect(d.informe).toBe("INVENTARIO");
  });

  it("la misma acción sin la marca queda bloqueada antes de enviar la mutation", async () => {
    const r = await e2e.ejecutar("inventario_informe_sin_marca", {});
    expect(r.estado).toBe("error");
    expect(JSON.stringify(r)).toMatch(/mutation_bloqueada|Bloqueado: en modo lectura/);
  });
});
