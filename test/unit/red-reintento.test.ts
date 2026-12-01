/** Captura de la API de una pantalla: un reintento si no llega a tiempo (batería real 2026-11-30). */
import { describe, expect, it } from "vitest";
import { crearHelpersRed } from "../../src/sesion/red.js";

type Oyente = (r: unknown) => void;

/** Sesión falsa: `ir()` dispara la request de la API solo desde la apertura número `llegaEn`. */
function sesionFalsa(llegaEn: number) {
  const oyentes = new Set<Oyente>();
  let aperturas = 0;
  const request = { url: () => "https://api.ejemplo.test/graphql", headers: () => ({ authorization: "Bearer x" }), postData: () => null };
  const ctx = { on: (_: string, f: Oyente) => oyentes.add(f), off: (_: string, f: Oyente) => oyentes.delete(f) };
  const sesion = {
    navegador: async () => ctx,
    pagina: async () => ({ waitForTimeout: async () => undefined }),
    ir: async () => {
      aperturas++;
      if (aperturas >= llegaEn) for (const f of oyentes) f(request);
      return { encontrado: true };
    },
  };
  return { sesion, aperturas: () => aperturas, oyentes };
}

const helpers = (sesion: unknown) =>
  crearHelpersRed({
    sesion: sesion as never,
    limitador: {} as never,
    log: { aviso: () => undefined } as never,
    senal: new AbortController().signal,
  });

describe("capturar con reintento", () => {
  it("si la API no llega en la primera apertura, abre la pantalla de nuevo y la captura", async () => {
    const f = sesionFalsa(2);
    const api = await helpers(f.sesion).capturar("#/Compras/OrdenCompra/ListadoDocumentosV2", () => true, { esperaMs: 250 });
    expect(api.request.headers["authorization"]).toBe("Bearer x");
    expect(f.aperturas()).toBe(2);
    expect(f.oyentes.size).toBe(0);
  });

  it("si tampoco llega en la segunda, da el error de siempre", async () => {
    const f = sesionFalsa(99);
    await expect(helpers(f.sesion).capturar("#/x/y", () => true, { esperaMs: 250 })).rejects.toThrow("no se capturó la API de la pantalla #/x/y");
    expect(f.aperturas()).toBe(2);
    expect(f.oyentes.size).toBe(0);
  });
});
