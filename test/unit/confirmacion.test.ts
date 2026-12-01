import { beforeEach, describe, expect, it } from "vitest";
import { Confirmaciones, jsonCanonico, VIGENCIA_CONFIRMACION_MS } from "../../src/nucleo/confirmacion.js";
import { accionesDePrueba, estadoPrueba } from "../../src/acciones/prueba.js";
import { ejecutorDePrueba, relojManual } from "../ayudas/nucleo.js";

describe("tokens de confirmación (§5.5)", () => {
  it("JSON canónico no depende del orden de las claves", () => {
    expect(jsonCanonico({ b: 1, a: { d: 2, c: [3] } })).toBe(jsonCanonico({ a: { c: [3], d: 2 }, b: 1 }));
  });

  it("un token sirve una sola vez, para el mismo input, durante 5 min", () => {
    const { reloj, avanzar } = relojManual();
    const c = new Confirmaciones({ reloj });
    const { token, expiraEn } = c.emitir("accion_x", { a: 1 });
    expect(expiraEn).toBe("5 min");
    expect(c.consumir(token, "accion_x", { a: 2 })).toEqual({ ok: false, motivo: "no_coincide" });
    expect(c.consumir(token, "accion_y", { a: 1 })).toEqual({ ok: false, motivo: "no_coincide" });
    expect(c.consumir(token, "accion_x", { a: 1 })).toEqual({ ok: true });
    expect(c.consumir(token, "accion_x", { a: 1 })).toEqual({ ok: false, motivo: "desconocido" });

    const t2 = c.emitir("accion_x", { a: 1 }).token;
    avanzar(VIGENCIA_CONFIRMACION_MS + 1);
    expect(c.consumir(t2, "accion_x", { a: 1 })).toEqual({ ok: false, motivo: "expirado" });
  });

  it("rechaza tokens falsificados o de otro proceso", () => {
    const a = new Confirmaciones();
    const b = new Confirmaciones();
    const { token } = a.emitir("accion_x", {});
    expect(b.consumir(token, "accion_x", {}).ok).toBe(false);
    expect(a.consumir("cf_inventado.firma", "accion_x", {}).ok).toBe(false);
    expect(a.consumir("cualquier cosa", "accion_x", {}).motivo).toBe("formato");
    const [n] = token.slice(3).split(".");
    expect(a.consumir(`cf_${n}.AAAA`, "accion_x", {}).motivo).toBe("no_coincide");
  });
});

describe("ejecutor: escritura con confirmación", () => {
  beforeEach(() => {
    estadoPrueba.notas.length = 0;
  });

  it("sin permiso la acción de escritura no existe", async () => {
    const { ejecutor, registro } = ejecutorDePrueba(accionesDePrueba);
    expect(registro.visibles().map((a) => a.nombre)).toEqual(["prueba_eco"]);
    const r = await ejecutor.ejecutar("prueba_escribir_nota", { nota: "x" });
    expect(r).toMatchObject({ estado: "error", codigo: "no_existe" });
    expect(estadoPrueba.notas).toEqual([]);
  });

  it("con permiso pide confirmación, no ejecuta sin token y ejecuta una sola vez con el token", async () => {
    const { reloj, avanzar } = relojManual();
    const { ejecutor, logs } = ejecutorDePrueba(accionesDePrueba, ["prueba_escribir_nota"], reloj);
    const r1 = await ejecutor.ejecutar("prueba_escribir_nota", { nota: "hola" });
    expect(r1.estado).toBe("requiere_confirmacion");
    if (r1.estado !== "requiere_confirmacion") throw new Error();
    expect(r1.resumen.operacion).toContain("hola");
    expect(r1.token).toMatch(/^cf_/);
    expect(estadoPrueba.notas).toEqual([]);

    // token inventado
    expect(await ejecutor.ejecutar("prueba_escribir_nota", { nota: "hola", confirmacion: "cf_x.y" })).toMatchObject({
      codigo: "confirmacion_invalida",
    });
    // otro input con el mismo token
    expect(await ejecutor.ejecutar("prueba_escribir_nota", { nota: "chao", confirmacion: r1.token })).toMatchObject({
      codigo: "confirmacion_invalida",
    });
    expect(estadoPrueba.notas).toEqual([]);

    const r2 = await ejecutor.ejecutar("prueba_escribir_nota", { nota: "hola", confirmacion: r1.token });
    expect(r2).toMatchObject({ estado: "ok", datos: { guardada: true, total: 1 } });
    expect(estadoPrueba.notas).toEqual(["hola"]);

    // un solo uso
    const r3 = await ejecutor.ejecutar("prueba_escribir_nota", { nota: "hola", confirmacion: r1.token });
    expect(r3).toMatchObject({ estado: "error", codigo: "confirmacion_invalida" });
    expect(estadoPrueba.notas).toEqual(["hola"]);

    // expira a los 5 min
    const r4 = await ejecutor.ejecutar("prueba_escribir_nota", { nota: "tarde" });
    if (r4.estado !== "requiere_confirmacion") throw new Error();
    avanzar(5 * 60 * 1000 + 1);
    const r5 = await ejecutor.ejecutar("prueba_escribir_nota", { nota: "tarde", confirmacion: r4.token });
    expect(r5).toMatchObject({ estado: "error", codigo: "confirmacion_invalida" });
    expect(r5.estado === "error" && r5.mensaje).toContain("expiró");
    expect(estadoPrueba.notas).toEqual(["hola"]);

    // el token nunca aparece en los logs
    expect(logs()).not.toContain(r1.token);
  });

  it("valida la entrada sin devolver el valor recibido", async () => {
    const { ejecutor } = ejecutorDePrueba(accionesDePrueba);
    const r = await ejecutor.ejecutar("prueba_eco", { texto: "", veces: 99 });
    expect(r).toMatchObject({ estado: "error", codigo: "entrada_invalida" });
    expect(r.estado === "error" && r.mensaje).toMatch(/texto|veces/);
  });
});
