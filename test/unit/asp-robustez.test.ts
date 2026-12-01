import { EventEmitter } from "node:events";
import type { BrowserContext, Frame, Page } from "playwright";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { crearHelpersAsp } from "../../src/sesion/asp.js";
import type { Sesion } from "../../src/sesion/navegador.js";
import { Limitador } from "../../src/nucleo/limitador.js";
import { crearLogger } from "../../src/nucleo/redaccion.js";

/** Dobles de Playwright: ningún navegador, servidor ni reloj real. */
async function preparar(conPopup = false) {
  const popup = new EventEmitter();
  const contexto = new EventEmitter();
  const pagina = new EventEmitter();
  const click = vi.fn(async () => { if (conPopup) contexto.emit("page", popup); });
  const boton = { count: async () => 1, first: () => boton, click };
  const evaluar = vi.fn().mockResolvedValue({ formulario: true, faltan: [] });
  const marco = {
    isDetached: () => false,
    url: () => "http://127.0.0.1/sistema/balance.asp",
    evaluate: evaluar,
    locator: () => boton,
  } as unknown as Frame;
  const erp = Object.assign(pagina, {
    isClosed: () => false,
    frames: () => [marco],
    context: () => contexto as unknown as BrowserContext,
    waitForTimeout: vi.fn((ms: number) => new Promise<void>((r) => setTimeout(r, ms))),
  });
  Object.assign(contexto, { pages: () => [erp] });
  const sesion = {
    pagina: async () => erp as unknown as Page,
    ir: async () => ({ encontrado: true }),
  } as unknown as Sesion;
  const asp = crearHelpersAsp({
    sesion, limitador: new Limitador(), log: crearLogger({ nivel: "error" }), senal: new AbortController().signal,
  });
  const formulario = await asp.abrir("#/contabilidad/balance");
  evaluar.mockClear();
  return { formulario, evaluar, erp, contexto, popup, click };
}

describe("fallos ASP con reloj falso (C13)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it.each([false, true])("timeout sin descarga (popup abierto: %s) rechaza y retira listeners", async (conPopup) => {
    const { formulario, erp, contexto, popup, click } = await preparar(conPopup);
    let termino = false;
    const exportacion = formulario.exportar({ esperaMs: 300 });
    const comprobacion = expect(exportacion).rejects.toMatchObject({ subcodigo: "asp_sin_descarga" });
    void exportacion.then(() => { termino = true; }, () => { termino = true; });
    await vi.advanceTimersByTimeAsync(299);
    expect(click).toHaveBeenCalledTimes(1);
    expect(termino).toBe(false);
    if (conPopup) expect(popup.listenerCount("download")).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    await comprobacion;
    expect(termino).toBe(true);
    expect(erp.waitForTimeout).toHaveBeenCalledTimes(3);
    for (const evento of ["download", "dialog"]) {
      expect(erp.listenerCount(evento)).toBe(0);
      expect(popup.listenerCount(evento)).toBe(0);
    }
    expect(contexto.listenerCount("page")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("un marco desprendido entre abrir y fijar rechaza antes de escribir o exportar", async () => {
    const { formulario, evaluar, click } = await preparar();
    evaluar.mockRejectedValue(new Error("Frame was detached"));
    await expect(formulario.fijar({ anofiscal: "2026" })).rejects.toThrow("Frame was detached");
    // Solo la prevalidación: no se intenta la segunda evaluación que escribe los filtros.
    expect(evaluar).toHaveBeenCalledTimes(1);
    expect(click).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
