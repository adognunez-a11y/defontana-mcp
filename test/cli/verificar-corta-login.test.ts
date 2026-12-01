/**
 * La verificación se detiene en el primer login fallido (primera corrida real: una clave mal
 * escrita produjo 5 logins fallidos en una sola verificación y la cuenta se bloqueó).
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { formatearTexto, verificarAcciones } from "../../src/cli/comandos/verificar-acciones.js";
import { definirAccion } from "../../src/nucleo/accion.js";

const accion = (nombre: string) =>
  definirAccion({
    nombre,
    titulo: nombre,
    descripcion: "prueba",
    dominio: "inventario",
    modo: "lectura",
    generacion: "angular-graphql",
    pantalla: "Prueba",
    entrada: z.object({}),
    salida: z.object({ items: z.array(z.object({ n: z.number() })) }),
    entradaVerificacion: {},
    ejecutar: async () => ({ items: [] }),
  });

describe("verificar-acciones: corta tras el primer login fallido", () => {
  for (const codigo of ["no_se_pudo_entrar", "sin_credenciales"] as const) {
    it(`${codigo}: una sola llamada, una sola fila y el aviso`, async () => {
      let llamadas = 0;
      const filas = await verificarAcciones({
        acciones: [accion("inventario_uno_a"), accion("inventario_dos_b"), accion("inventario_tres_c")],
        ejecutar: async (nombre: string) => {
          llamadas++;
          return { estado: "error", accion: nombre, codigo, mensaje: "" };
        },
      } as never);
      expect(llamadas).toBe(1);
      expect(filas).toHaveLength(1);
      expect(formatearTexto("real", filas, [])).toContain("Se detuvo en el primer login fallido");
    });
  }

  it("otros errores no cortan: se prueban todas", async () => {
    let llamadas = 0;
    const filas = await verificarAcciones({
      acciones: [accion("inventario_uno_a"), accion("inventario_dos_b")],
      ejecutar: async (nombre: string) => {
        llamadas++;
        return { estado: "error", accion: nombre, codigo: "fallo", mensaje: "" };
      },
    } as never);
    expect(llamadas).toBe(2);
    expect(filas).toHaveLength(2);
    expect(formatearTexto("real", filas, [])).not.toContain("Se detuvo");
  });
});
