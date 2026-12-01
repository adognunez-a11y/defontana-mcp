/**
 * Hallazgos H1 y H5 de la revisión independiente (etapa 1), con Playwright real contra el portal
 * mínimo: el login escribe solo en el formulario de ingreso visible y en el portal configurado,
 * nunca pulsa el "Confirmar" de otro formulario o de un banner, y la contraseña nunca aparece en
 * el mensaje de error ni en los logs aunque Playwright la incluya en el suyo.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { ErrorConCodigo } from "../../src/nucleo/ejecutor.js";
import { Limitador } from "../../src/nucleo/limitador.js";
import { crearLogger, redactarTexto } from "../../src/nucleo/redaccion.js";
import { ESPERAS_MOCK, Sesion, olvidarCredencialesRechazadas } from "../../src/sesion/navegador.js";
import { relojManual } from "../ayudas/nucleo.js";
import { iniciarPortalMinimo, USUARIO, type VarianteLogin } from "./portal-minimo.js";

const abiertos: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const f of abiertos.splice(0)) await f();
});

async function probar(variante?: VarianteLogin, credenciales = USUARIO) {
  const portal = await iniciarPortalMinimo(variante);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "defontana-mcp-login-"));
  let logs = "";
  const log = crearLogger({
    nivel: "debug",
    destino: new Writable({
      write(c, _e, cb) {
        logs += c.toString();
        cb();
      },
    }),
  });
  const s = new Sesion({
    entorno: "mock",
    obtenerUrlBase: async () => portal.url,
    obtenerCredenciales: async () => ({ ...credenciales }),
    archivoSesion: path.join(dir, "cfg", "sesion-mock.json"),
    limitador: new Limitador({ reloj: relojManual().reloj }),
    log,
    esperas: { ...ESPERAS_MOCK, trasEntrar: 0 },
  });
  abiertos.push(async () => {
    await s.cerrar();
    await portal.cerrar();
    await fs.rm(dir, { recursive: true, force: true });
  });
  let error: unknown = null;
  try {
    await s.pagina();
  } catch (e) {
    error = e;
  }
  return { portal, error, logs: () => logs, s };
}

describe("login: formulario correcto y sin fugas (H1, H5)", { timeout: 60_000 }, () => {
  it("con un formulario de recuperación visible antes, entra por el de login y no pide recuperación", async () => {
    const { portal, error } = await probar("recuperacion");
    // Hay dos formularios, pero solo uno con contraseña: ese es el que se usa.
    expect(error).toBeNull();
    expect(portal.estado.logins).toBe(1);
    expect(portal.estado.recuperaciones).toBe(0);
  });

  it("un banner de cookies con 'Confirmar' fuera del formulario nunca recibe el clic", async () => {
    const { portal, error } = await probar("cookies");
    expect(error).toBeNull();
    expect(portal.estado.logins).toBe(1);
    expect(portal.estado.cookies).toBe(0);
  });

  it("si el login redirige a otro origen, no escribe credenciales", async () => {
    const { portal, error } = await probar("redirige");
    expect(error).toBeInstanceOf(ErrorConCodigo);
    expect((error as ErrorConCodigo).codigo).toBe("no_se_pudo_entrar");
    expect(portal.estado.logins).toBe(0);
  });

  it("si fill() agota el tiempo (contraseña deshabilitada), la contraseña no aparece en el error ni en los logs", async () => {
    const { error, logs } = await probar("clave-deshabilitada");
    expect(error).toBeInstanceOf(ErrorConCodigo);
    const e = error as ErrorConCodigo;
    expect(e.codigo).toBe("no_se_pudo_entrar");
    expect(e.message).not.toContain(USUARIO.contrasena);
    expect(e.message).not.toContain(USUARIO.correo);
    expect(logs()).not.toContain(USUARIO.contrasena);
  });
});

describe("login: carreras y formularios cruzados (N1-N3 de la revisión de ca1c367)", { timeout: 60_000 }, () => {
  it("si la página se va a otro origen mientras se llena, nada llega a ese sitio", async () => {
    // El ajeno cuenta cualquier POST (un oninput del formulario o el envío): tiene que quedar en 0.
    for (let i = 0; i < 3; i++) {
      const { portal, error } = await probar("redirige-tarde");
      expect(error).toBeInstanceOf(ErrorConCodigo);
      expect(portal.estado.fugas).toBe(0);
      expect(portal.estado.logins).toBe(0);
    }
  });

  it("dos campos de correo visibles con la misma prioridad: error, sin escribir", async () => {
    const { portal, error } = await probar("dos-correos");
    expect((error as ErrorConCodigo).codigo).toBe("no_se_pudo_entrar");
    expect(portal.estado.logins).toBe(0);
  });

  it("un 'Confirmar' que envía otro formulario (atributo form) nunca recibe el clic", async () => {
    const { portal, error } = await probar("boton-ajeno");
    expect((error as ErrorConCodigo).codigo).toBe("no_se_pudo_entrar");
    expect(portal.estado.recuperaciones).toBe(0);
    expect(portal.estado.logins).toBe(0);
  });
});

describe("login: destino del envío (revisión de 9b966f5)", { timeout: 60_000 }, () => {
  for (const variante of ["action-ajeno", "formaction-ajeno"] as const) {
    it(`${variante}: no hace clic y nada llega al otro sitio`, async () => {
      const { portal, error } = await probar(variante);
      expect((error as ErrorConCodigo).codigo).toBe("no_se_pudo_entrar");
      expect(portal.estado.fugas).toBe(0);
      expect(portal.estado.logins).toBe(0);
    });
  }
});

describe("login: credenciales rechazadas no se reintentan (cuenta bloqueada en la primera corrida real)", { timeout: 90_000 }, () => {
  it("con la clave mala, el portal recibe UN intento aunque se pida la página varias veces", async () => {
    olvidarCredencialesRechazadas();
    const mala = { correo: USUARIO.correo, contrasena: "clave-equivocada" }; // secretos:permitido (valor de prueba)
    const { portal, error, s } = await probar(undefined, mala);
    expect((error as ErrorConCodigo).codigo).toBe("no_se_pudo_entrar");
    expect(portal.estado.intentos).toBe(1);
    for (let i = 0; i < 3; i++) {
      await expect(s.pagina()).rejects.toMatchObject({ codigo: "no_se_pudo_entrar", message: expect.stringContaining("no se reintenta") });
    }
    expect(portal.estado.intentos).toBe(1);
    olvidarCredencialesRechazadas();
  });

  it("con credenciales nuevas (otra huella) sí vuelve a intentar", async () => {
    olvidarCredencialesRechazadas();
    await probar(undefined, { correo: USUARIO.correo, contrasena: "otra-equivocada" }); // secretos:permitido (valor de prueba)
    const { portal, error } = await probar();
    expect(error).toBeNull();
    expect(portal.estado.intentos).toBe(1);
    olvidarCredencialesRechazadas();
  });
});

describe("login: revisión de 1e7c4d8 (clobbering, base target, criterio de rechazo)", { timeout: 90_000 }, () => {
  it("un <input name=\"action\"> no tapa el action ajeno del formulario", async () => {
    const { portal, error } = await probar("clobbering");
    expect((error as ErrorConCodigo).codigo).toBe("no_se_pudo_entrar");
    expect(portal.estado.fugas).toBe(0);
  });

  it("<base target=\"_blank\"> cuenta como envío a otra ventana", async () => {
    const { portal, error } = await probar("base-target");
    expect((error as ErrorConCodigo).codigo).toBe("no_se_pudo_entrar");
    expect(portal.estado.intentos).toBe(0);
  });

  it("si el portal manda a otra ruta (no /login), NO marca las credenciales: el siguiente intento sí va", async () => {
    olvidarCredencialesRechazadas();
    const { portal, error, s } = await probar("otra-ruta");
    expect((error as ErrorConCodigo).subcodigo).toBe("login_sin_confirmar");
    expect(portal.estado.intentos).toBe(1);
    await expect(s.pagina()).rejects.toMatchObject({ subcodigo: "login_sin_confirmar" });
    expect(portal.estado.intentos).toBe(2);
    olvidarCredencialesRechazadas();
  });

  it("clave mala: el portal se queda en /login con el formulario, y eso sí se marca", async () => {
    olvidarCredencialesRechazadas();
    const { error } = await probar(undefined, { correo: USUARIO.correo, contrasena: "mala-otra-vez" }); // secretos:permitido (valor de prueba)
    expect((error as ErrorConCodigo).subcodigo).toBe("credenciales_rechazadas");
    olvidarCredencialesRechazadas();
  });
});

describe("redacción de valores de Playwright (H1, defensa en profundidad)", () => {
  it("borra el valor de fill(), type() y similares, con cualquier comilla y escapes", () => {
    const secreto = "clave-de-prueba";
    for (const msg of [
      `locator.fill: Timeout 20000ms exceeded.\n  - fill("${secreto}")`,
      `- type('${secreto}')`,
      `- pressSequentially(\`${secreto}\`)`,
      `- fill("con \\"comillas\\" ${secreto}")`,
    ]) {
      expect(redactarTexto(msg), msg).not.toContain(secreto);
    }
  });
});
