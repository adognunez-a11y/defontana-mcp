/** Flags de CLI derivados del esquema zod de cada acción. */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { acciones } from "../../src/acciones/index.js";
import { accionesReserva, listarFacturas } from "../ayudas/reserva/index.js";
import { definirAccion } from "../../src/nucleo/accion.js";
import { entradaDesdeFlags, flagsDeAccion, opcionCommander } from "../../src/cli/flags.js";

const base = {
  titulo: "t",
  descripcion: "d",
  dominio: "prueba" as const,
  modo: "lectura" as const,
  generacion: "asp" as const,
  pantalla: "x",
  salida: z.object({}),
  ejecutar: async () => ({}),
};

describe("flags de CLI desde el esquema", () => {
  it("todas las acciones registradas generan flags sin chocar con las opciones comunes", () => {
    for (const a of [...acciones, ...accionesReserva]) expect(() => flagsDeAccion(a)).not.toThrow();
  });

  it("ventas_listar_facturas: nombres, tipos y obligatorios", () => {
    const flags = flagsDeAccion(listarFacturas);
    expect(flags.map((f) => [f.clave, f.tipo, f.obligatorio])).toEqual([
      ["tipo", "enum", false],
      ["desde", "string", true],
      ["hasta", "string", true],
      ["rut", "string", false],
      ["soloPendientes", "boolean", false],
      ["limite", "number", false],
    ]);
    expect(opcionCommander(flags[4]!).flags).toBe("--soloPendientes [si|no]");
  });

  it("convierte valores y solo pasa los flags dados", () => {
    const flags = flagsDeAccion(listarFacturas);
    const lim = opcionCommander(flags.find((f) => f.clave === "limite")!);
    const sp = opcionCommander(flags.find((f) => f.clave === "soloPendientes")!);
    expect(lim.parseArg!("5", undefined)).toBe(5);
    expect(sp.parseArg!("no", undefined)).toBe(false);
    expect(sp.parseArg!("si", undefined)).toBe(true);
    expect(entradaDesdeFlags(flags, { desde: "2026-09-01", hasta: "2026-09-30", soloPendientes: true, ver: true })).toEqual({
      desde: "2026-09-01",
      hasta: "2026-09-30",
      soloPendientes: true,
    });
  });

  it("rechaza campos que chocan con opciones de la CLI", () => {
    const mala = definirAccion({ ...base, nombre: "prueba_mala", entrada: z.object({ ver: z.boolean() }) });
    expect(() => flagsDeAccion(mala)).toThrow(/choca/);
  });
});
