import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { iniciarMock } from "../../../mock/servidor.js";
import { CREDENCIALES_MOCK } from "../../../mock/credenciales.js";
import { montar } from "../../../src/cli/montaje.js";
import { RecolectorTraza, TOPE_CAMPOS_TRAZA } from "../../../src/cli/comandos/traza.js";
import { definirAccion } from "../../../src/nucleo/accion.js";
import { resolverConfiguracion } from "../../../src/nucleo/config.js";

/** DOM ficticio instalado antes de la foto; usa la sesión del núcleo. */
async function fotografiar(html: string) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "defontana-c13-campos-"));
  const traza = new RecolectorTraza();
  const prueba = definirAccion({
    nombre: "prueba_campos_traza", titulo: "Campos ficticios", descripcion: "Solo mock",
    dominio: "prueba", modo: "lectura", generacion: "asp", pantalla: "Contabilidad › Balance",
    entrada: z.object({}), salida: z.object({}),
    async ejecutar(ctx) { await ctx.asp.abrir("#/contabilidad/balance"); return {}; },
  });
  const accion = { ...prueba, ejecutar: async (ctx: Parameters<typeof prueba.ejecutar>[0]) => {
    const original = ctx.asp;
    return traza.envolver(prueba).ejecutar({ ...ctx, asp: {
      abrir: async (hash, opciones) => {
        const f = await original.abrir(hash, opciones);
        await f.frame.setContent(html);
        return f;
      },
    } }, {});
  } };
  const config = resolverConfiguracion({ entorno: "mock" }, { DEFONTANA_MCP_DIR: dir, DEFONTANA_MCP_EN_TEST: "1" });
  const m = montar(config, {
    acciones: [accion], arrancadorMock: () => iniciarMock(), credencialesMock: async () => CREDENCIALES_MOCK,
  });
  try {
    expect(await m.ejecutor.ejecutar(prueba.nombre, {})).toMatchObject({ estado: "ok" });
    const documento = Object.fromEntries(traza.porAccion);
    const fotos = documento[prueba.nombre]!.asp;
    expect(fotos).toHaveLength(1);
    return { foto: fotos[0]!, json: JSON.stringify(documento) };
  } finally {
    await m.cerrar();
    await fs.rm(dir, { recursive: true, force: true });
  }
}

describe("campos de la traza ASP (C13)", { timeout: 60_000 }, () => {
  it("descarta nombres e ids con seis o más dígitos consecutivos", async () => {
    const { foto } = await fotografiar('<form><input id="x98765432"><input name="12345678"><input name="mes"></form>');
    expect(foto.nombresCampo).toEqual(["mes"]);
  });

  it("61 campos válidos producen exactamente TOPE_CAMPOS_TRAZA (60)", async () => {
    const nombres = Array.from({ length: 61 }, (_, i) => `campo_${i}`);
    const { foto } = await fotografiar(`<form>${nombres.map((n) => `<input name="${n}">`).join("")}</form>`);
    expect(TOPE_CAMPOS_TRAZA).toBe(60);
    expect(foto.nombresCampo).toHaveLength(TOPE_CAMPOS_TRAZA);
    expect(foto.nombresCampo).toEqual(nombres.slice(0, TOPE_CAMPOS_TRAZA));
  });


  it("ningún value de input, select u option aparece en el JSON completo", async () => {
    const marcador = "ZZ_MARCADOR_VALUE_ZZ";
    const { foto, json } = await fotografiar(`<form>
      <input name="filtro" value="${marcador}">
      <select name="mes" value="${marcador}"><option value="${marcador}" selected>Opción ficticia</option></select>
    </form>`);
    expect(foto.nombresCampo).toEqual(["filtro", "mes"]);
    expect(json).not.toContain(marcador);
  });

});
