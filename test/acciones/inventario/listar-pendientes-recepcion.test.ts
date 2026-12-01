/** e2e de `inventario_listar_pendientes_recepcion` contra el mock con forma real (mock/inventario.ts). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import accion from "../../../src/acciones/inventario/listar-pendientes-recepcion.js";
import { datos, montarContraMock } from "../../ayudas/mock.js";

type Salida = { lineas: Array<Record<string, unknown>>; totalPorRecibir: number; truncado: boolean };

let e2e: Awaited<ReturnType<typeof montarContraMock>>;

beforeAll(async () => {
  e2e = await montarContraMock();
});
afterAll(async () => {
  await e2e?.cerrar();
});

describe("inventario_listar_pendientes_recepcion (e2e contra el mock con forma real)", { timeout: 90_000 }, () => {
  it("una consulta por artículo; sin saldo cero por defecto", async () => {
    const antes = e2e.mock()?.estado.consultas.length ?? 0;
    const d = datos<Salida>(await e2e.ejecutar("inventario_listar_pendientes_recepcion", { codigos: ["ART-0001", "ART-0004"] }));
    expect(accion.salida.safeParse(d).success).toBe(true);
    expect(d.lineas).toEqual([
      {
        codigo: "ART-0001",
        descripcion: "Perno Ejemplo hexagonal 10 mm",
        unidad: "UN",
        oc: { serie: "OC", numero: "301" },
        proveedor: { rut: "66.666.666-6", nombre: "Importadora Ejemplo Austral Ltda." },
        fechaEsperada: "2026-10-15",
        ordenada: 200,
        recibida: 120,
        devuelta: 0,
        saldo: 80,
      },
      {
        codigo: "ART-0001",
        descripcion: "Perno Ejemplo hexagonal 10 mm",
        unidad: "UN",
        oc: { serie: "OC", numero: "315" },
        proveedor: { rut: "77.777.777-7", nombre: "Aceros Ejemplo del Norte SpA" },
        fechaEsperada: "2026-11-05",
        ordenada: 50,
        recibida: 0,
        devuelta: 0,
        saldo: 50,
      },
    ]);
    expect(d.totalPorRecibir).toBe(130);
    const llamadas = e2e.mock()!.estado.consultas.slice(antes).filter((c) => c.modulo === "oc" && c.operacion === "Pendientes");
    expect(llamadas).toHaveLength(2);
  });

  it("incluirSaldoCero y hasta", async () => {
    const todas = datos<Salida>(
      await e2e.ejecutar("inventario_listar_pendientes_recepcion", { codigos: ["ART-0004"], incluirSaldoCero: true }),
    );
    expect(todas.lineas).toMatchObject([{ codigo: "ART-0004", saldo: 0, recibida: 30 }]);
    const hasta = datos<Salida>(
      await e2e.ejecutar("inventario_listar_pendientes_recepcion", { codigos: ["ART-0001"], hasta: "2026-10-31" }),
    );
    expect(hasta.lineas.map((l) => (l.oc as { numero: string }).numero)).toEqual(["301"]);
  });

  it("límite: trunca y lo marca", async () => {
    const d = datos<Salida>(await e2e.ejecutar("inventario_listar_pendientes_recepcion", { codigos: ["ART-0001"], limite: 1 }));
    expect(d.lineas).toHaveLength(1);
    expect(d.truncado).toBe(true);
  });
});
