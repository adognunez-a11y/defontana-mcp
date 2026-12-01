/**
 * Etapas nombradas de una acción ASP (ciclo 12, P2): `derivarEtapasAsp` es pura, así que se prueba
 * sola con pasos fabricados (sin Playwright), un caso por cada punto de falla.
 */
import { describe, expect, it } from "vitest";
import { derivarEtapasAsp, type PasoTraza } from "../../../src/cli/comandos/traza.js";

const paso = (nombre: PasoTraza["paso"], ok: boolean, motivo?: PasoTraza["motivo"]): PasoTraza => ({
  paso: nombre,
  ok,
  ms: 5,
  ...(motivo ? { motivo } : {}),
});
const exitoso = (): PasoTraza[] => [paso("abrir_pantalla", true), paso("esperar_iframe", true), paso("exportar", true)];
const nombres = (etapas: { etapa: string }[]) => etapas.map((e) => e.etapa);

describe("derivarEtapasAsp (ciclo 12, P2)", () => {
  it("sin `esperar_iframe` la acción nunca intentó un marco ASP: no hay etapas", () => {
    expect(derivarEtapasAsp([paso("esperar_api", true)], null)).toEqual([]);
  });

  it("éxito completo: 7 etapas, todas ok, en orden", () => {
    const etapas = derivarEtapasAsp(exitoso(), null);
    expect(nombres(etapas)).toEqual([
      "pantalla_abierta",
      "formulario_encontrado",
      "campos_llenados",
      "consulta_enviada",
      "resultado_visible",
      "tabla_leida",
      "esquema_valido",
    ]);
    expect(etapas.every((e) => e.ok)).toBe(true);
  });

  it("menú no encontrado: se corta en `pantalla_abierta` con su motivo", () => {
    const pasos = [paso("abrir_pantalla", false, "menu_no_encontrado"), paso("esperar_iframe", false)];
    expect(derivarEtapasAsp(pasos, "menu_no_encontrado")).toEqual([
      { etapa: "pantalla_abierta", ok: false, ms: 5, motivo: "menu_no_encontrado" },
    ]);
  });

  it("marco sin formulario: se corta en `formulario_encontrado`", () => {
    const etapas = derivarEtapasAsp([paso("abrir_pantalla", true), paso("esperar_iframe", false)], "asp_sin_formulario");
    expect(etapas.map((e) => [e.etapa, e.ok, e.motivo])).toEqual([
      ["pantalla_abierta", true, undefined],
      ["formulario_encontrado", false, "asp_sin_formulario"],
    ]);
  });

  it("campo faltante: `exportar` nunca corre, así que se corta en `campos_llenados`", () => {
    const pasos = [paso("abrir_pantalla", true), paso("esperar_iframe", true)];
    const etapas = derivarEtapasAsp(pasos, "asp_campo_faltante");
    expect(etapas.at(-1)).toEqual({ etapa: "campos_llenados", ok: false, motivo: "asp_campo_faltante" });
    expect(nombres(etapas)).not.toContain("consulta_enviada");
  });

  it("descarga que no llega: la consulta se envió, falla `resultado_visible`", () => {
    const pasos = [paso("abrir_pantalla", true), paso("esperar_iframe", true), paso("exportar", false)];
    const etapas = derivarEtapasAsp(pasos, "asp_sin_descarga");
    expect(etapas.slice(-2)).toEqual([
      { etapa: "consulta_enviada", ok: true, ms: 5 },
      { etapa: "resultado_visible", ok: false, ms: 5, motivo: "asp_sin_descarga" },
    ]);
  });

  it("alerta del formulario: falla `consulta_enviada` con el motivo", () => {
    const pasos = [paso("abrir_pantalla", true), paso("esperar_iframe", true), paso("exportar", false)];
    const etapas = derivarEtapasAsp(pasos, "asp_alerta");
    expect(etapas.at(-1)).toEqual({ etapa: "consulta_enviada", ok: false, ms: 5, motivo: "asp_alerta" });
  });

  it("tabla con formato inesperado: falla `tabla_leida`", () => {
    const etapas = derivarEtapasAsp(exitoso(), "informe_no_cuadra");
    expect(etapas.at(-1)).toEqual({ etapa: "tabla_leida", ok: false, motivo: "informe_no_cuadra" });
  });

  it("tabla leída pero esquema inválido: falla solo `esquema_valido`", () => {
    const etapas = derivarEtapasAsp(exitoso(), "salida_invalida");
    expect(etapas.slice(-2)).toEqual([
      { etapa: "tabla_leida", ok: true },
      { etapa: "esquema_valido", ok: false, motivo: "salida_invalida" },
    ]);
  });
});
