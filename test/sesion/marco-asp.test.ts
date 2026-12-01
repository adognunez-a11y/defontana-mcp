import { afterEach, describe, expect, it, vi } from "vitest";
import { crearHelpersAsp } from "../../src/sesion/asp.js";
import { Limitador } from "../../src/nucleo/limitador.js";
import { crearLogger } from "../../src/nucleo/redaccion.js";
import { datos, montarContraMock } from "../ayudas/mock.js";

describe("identidad de pantalla ASP", { timeout: 60_000 }, () => {
  let e2e: Awaited<ReturnType<typeof montarContraMock>>;
  afterEach(async () => {
    vi.restoreAllMocks();
    await e2e?.cerrar();
  });

  async function preparar() {
    e2e = await montarContraMock({ conReserva: true, aspRutaOpaca: true, aspPantallaPrevia: true, aspSinCampos: ["libro"] });
    datos(await e2e.ejecutar("inventario_hipotesis_articulos", { texto: "perno" }));
    const sesion = e2e.montaje.sesion;
    const erp = await sesion.pagina();
    const navegar = sesion.ir.bind(sesion);
    vi.spyOn(sesion, "ir").mockImplementation(async (hash) => {
      const resultado = await navegar(hash);
      // La primera inspección siempre encuentra ventas cargada, sin competir con la red.
      await erp.frameLocator("main iframe").locator('[name="estado"]').waitFor();
      return resultado;
    });
    const asp = crearHelpersAsp({
      sesion,
      limitador: new Limitador(),
      log: crearLogger({ nivel: "error" }),
      senal: new AbortController().signal,
    });
    return { erp, asp };
  }

  it.each([
    ["#/contabilidad/balance", "anofiscal"],
    ["#/ventas/libro-ventas", "ano"],
    ["#/compras/libro-compras", "ano"],
  ])("%s descarta ventas y acepta el informe (Libros sin campo libro)", async (hash, campo) => {
    const { erp, asp } = await preparar();
    // Avance explícito tras el primer sondeo; no depende de una demora de carga.
    const avanzar = vi.spyOn(erp, "waitForTimeout").mockImplementation(async () => {
      await erp.evaluate(() => dispatchEvent(new Event("mock:mostrar-informe")));
      await erp.frameLocator("#marco-asp").locator(`[name="${campo}"]`).waitFor();
    });
    const f = await asp.abrir(hash, { esperaMs: 500 });
    expect(avanzar).toHaveBeenCalledTimes(1);
    expect(await f.frame.locator(`[name="${campo}"]`).count()).toBe(1);
    expect(await f.frame.locator('[name="estado"]').count()).toBe(0);
    // Ciclo 12, P3: `libro` nunca fue un campo real, en ninguna de las dos pantallas.
    expect(await f.frame.locator('[name="libro"]').count()).toBe(0);
  });

  it("rechaza una navegación que deja ventas sin exportar", async () => {
    const { erp, asp } = await preparar();
    vi.spyOn(erp, "waitForTimeout").mockResolvedValue(undefined);
    // Un único sondeo con la pantalla previa ya cargada, sin espera real.
    await expect(asp.abrir("#/contabilidad/balance", { esperaMs: 250 })).rejects.toMatchObject({
      subcodigo: "asp_campo_faltante",
    });
    expect(e2e.mock()!.estado.asp.some((r) => r.accion === "exportar")).toBe(false);
  });
});
