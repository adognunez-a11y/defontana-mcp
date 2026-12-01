import { describe, expect, it } from "vitest";
import { RegistroGrabacion, reducirPaso, reducirMarcoAsp, TOPE_PASOS_GRABACION } from "../../../src/cli/comandos/grabar.js";
import { montarContraMock } from "../../ayudas/mock.js";

describe("núcleo de grabación pasiva", () => {
  it("reduce rutas, palabras normalizadas y ancestros a la lista cerrada", () => {
    expect(reducirPaso("#/ventas/123?dato=oculto", "ignorado", ["Ventas", "texto desconocido"]))
      .toEqual({ camino: "/ventas/:id", cadena: ["Ventas"] });
    expect(reducirPaso(null, "abrir menú", []).camino).toBe("Menú");
    expect(reducirPaso("javascript:void(0)", "texto desconocido", []).camino).toBe("enlace_sin_palabra_conocida");
  });
  it("detiene y avisa exactamente al alcanzar el tope", () => {
    const avisos: string[] = [];
    const r = new RegistroGrabacion((s) => avisos.push(s));
    for (let i = 0; i < TOPE_PASOS_GRABACION + 2; i++) r.paso(null, "Ventas");
    expect(r.documento().totalPasos).toBe(TOPE_PASOS_GRABACION);
    expect(avisos).toHaveLength(1);
  });
  it("reduce el formulario ASP del mock sin valores ni campos password", async () => {
    const e = await montarContraMock();
    try {
      await e.montaje.sesion.ir("#/contabilidad/balance");
      const p = await e.montaje.sesion.pagina();
      await expect.poll(() => p.frames().some((f) => new URL(f.url()).pathname.startsWith("/sistema/"))).toBe(true);
      const f = p.frames().find((f) => new URL(f.url()).pathname.startsWith("/sistema/"))!;
      await f.waitForSelector("form");
      await f.setContent('<form><input name="mes" id="periodo" value="ZZ_MARCADOR_VALUE_ZZ"><input type="password" name="oculto"><input name="ART001"><select name="nivel"><option>ZZ_MARCADOR_VALUE_ZZ</option></select></form>');
      const foto = await reducirMarcoAsp(f);
      expect(foto?.campos).toEqual(["mes", "periodo", "<campo>", "nivel"]);
      expect(JSON.stringify(foto)).not.toContain("ZZ_MARCADOR_VALUE_ZZ");
      expect(await reducirMarcoAsp(p.mainFrame())).toBeNull();
    } finally { await e.cerrar(); }
  });
});
