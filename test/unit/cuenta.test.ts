import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { comandoLogin, comandoLogout } from "../../src/cli/comandos/cuenta.js";
import { comandoDoctor } from "../../src/cli/comandos/doctor.js";
import { resolverConfiguracion } from "../../src/nucleo/config.js";
import { leerCredenciales } from "../../src/sesion/credenciales.js";
import { Captura, keychainFalso } from "../ayudas/keychain-falso.js";

const CORREO = "demo@ejemplo.cl";
const CLAVE = "Clave-Ficticia-123";

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "defontana-mcp-test-"));
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

function terminal(lineas: string) {
  const entrada = new PassThrough();
  entrada.end(lineas);
  return { entrada, salida: new Captura() as unknown as NodeJS.WritableStream & Captura };
}

function deps(k: ReturnType<typeof keychainFalso>, lineas = `${CLAVE}\n`) {
  const t = terminal(lineas);
  const salida = new Captura();
  return {
    t,
    salida,
    d: {
      keychain: k.fabrica,
      archivoFallback: path.join(dir, "config", "credenciales.env"),
      archivoSesion: path.join(dir, "config", "sesion.json"),
      terminal: { entrada: t.entrada, salida: t.salida as never },
      salida: salida as never,
    },
  };
}

describe("login / logout con keychain simulado", () => {
  it("login guarda en el keychain, no en disco, y no imprime la contraseña", async () => {
    const k = keychainFalso();
    const { d, salida, t } = deps(k);
    const codigo = await comandoLogin({ correo: CORREO, probar: false }, d);
    expect(codigo).toBe(0);
    expect(k.datos.get(`defontana-mcp\u0000${CORREO}`)).toBe(CLAVE);
    expect(k.datos.get(`defontana-mcp\u0000cuenta-activa`)).toBe(CORREO);
    await expect(fs.access(d.archivoFallback)).rejects.toThrow();
    expect(salida.texto + t.salida.texto).not.toContain(CLAVE);
    expect(salida.texto).toContain("keychain");
    const leidas = await leerCredenciales({ keychain: k.fabrica, archivoFallback: d.archivoFallback, env: {} });
    expect(leidas).toEqual({ credenciales: { correo: CORREO, contrasena: CLAVE }, origen: "keychain" });
  });

  it("pregunta el correo si no viene por flag (stdin)", async () => {
    const k = keychainFalso();
    const { d } = deps(k, `${CORREO}\n${CLAVE}\n`);
    expect(await comandoLogin({ probar: false }, d)).toBe(0);
    expect(k.datos.get(`defontana-mcp\u0000cuenta-activa`)).toBe(CORREO);
  });

  it("solo usa el archivo .env (0600) si el keychain falla", async () => {
    const k = keychainFalso({ falla: true });
    const { d, salida } = deps(k);
    expect(await comandoLogin({ correo: CORREO, probar: false }, d)).toBe(0);
    const st = await fs.stat(d.archivoFallback);
    if (process.platform !== "win32") {
      expect(st.mode & 0o777).toBe(0o600);
      expect((await fs.stat(path.dirname(d.archivoFallback))).mode & 0o777).toBe(0o700);
    }
    expect(salida.texto).not.toContain(CLAVE);
    const leidas = await leerCredenciales({ keychain: k.fabrica, archivoFallback: d.archivoFallback, env: {}, cwd: dir });
    expect(leidas).toEqual({ credenciales: { correo: CORREO, contrasena: CLAVE }, origen: "archivo-config" });
  });

  it("login prueba la entrada si se pide y reporta el fallo sin secretos", async () => {
    const k = keychainFalso();
    const { d, salida } = deps(k);
    const codigo = await comandoLogin(
      { correo: CORREO },
      { ...d, probar: async () => Promise.reject(new Error("no llegó al dashboard")) },
    );
    expect(codigo).toBe(2);
    expect(salida.texto).toContain("no llegó al dashboard");
    expect(salida.texto).not.toContain(CLAVE);
  });

  it("rechaza correos inválidos", async () => {
    const k = keychainFalso();
    const { d } = deps(k);
    expect(await comandoLogin({ correo: "no-es-correo", probar: false }, d)).toBe(1);
    expect(k.datos.size).toBe(0);
  });

  it("logout borra keychain, archivo y sesión", async () => {
    const k = keychainFalso();
    const { d } = deps(k);
    await comandoLogin({ correo: CORREO, probar: false }, d);
    await fs.mkdir(path.dirname(d.archivoSesion), { recursive: true });
    await fs.writeFile(d.archivoSesion, "{}");
    const salida = new Captura();
    expect(await comandoLogout({ ...d, salida: salida as never })).toBe(0);
    expect(k.datos.size).toBe(0);
    await expect(fs.access(d.archivoSesion)).rejects.toThrow();
    expect(salida.texto).toContain("credenciales borradas");
  });

  it("no lee un .env del directorio de trabajo que git no ignora", async () => {
    const k = keychainFalso();
    await fs.writeFile(path.join(dir, ".env"), `DEFONTANA_USER=${CORREO}\nDEFONTANA_PASS=${CLAVE}\n`);
    const base = { keychain: k.fabrica, archivoFallback: path.join(dir, "nada.env"), env: {}, cwd: dir };
    expect(await leerCredenciales({ ...base, gitIgnora: async () => false })).toBeNull();
    expect((await leerCredenciales({ ...base, gitIgnora: async () => true }))?.origen).toBe("env-cwd");
    expect((await leerCredenciales({ ...base, gitIgnora: async () => null }))?.origen).toBe("env-cwd");
    expect(
      (await leerCredenciales({ ...base, env: { DEFONTANA_USER: CORREO, DEFONTANA_PASS: CLAVE } }))?.origen,
    ).toBe("entorno");
  });
});

describe("doctor", () => {
  const config = () =>
    resolverConfiguracion({ entorno: "real" }, { DEFONTANA_MCP_DIR: path.join(dir, "config") } as NodeJS.ProcessEnv);

  it("informa estado sin imprimir secretos", async () => {
    const k = keychainFalso();
    const { d } = deps(k);
    const cfg = config();
    await comandoLogin({ correo: CORREO, probar: false }, { ...d, archivoFallback: cfg.rutas.envFallback });
    await fs.mkdir(cfg.rutas.dir, { recursive: true, mode: 0o700 });
    await fs.writeFile(cfg.rutas.sesion("real"), JSON.stringify({ cookies: [{ name: "s", value: "cookie-secreta-xyz" }] }), {
      mode: 0o600,
    });
    await fs.writeFile(path.join(dir, ".env"), `DEFONTANA_PASS=${CLAVE}\n`);
    const salida = new Captura();
    const codigo = await comandoDoctor({
      config: cfg,
      keychain: k.fabrica,
      salida: salida as never,
      cwd: dir,
      env: {},
      versionNode: "22.1.0",
      verificarNavegador: async () => ({ ok: true, detalle: "Chromium de Playwright instalado" }),
      gitIgnora: async () => true,
      dentroDeRepo: async () => false,
      accionesVisibles: 2,
    });
    const t = salida.texto;
    expect(codigo).toBe(0);
    expect(t).toMatch(/Node 22\.1\.0/);
    expect(t).toMatch(/Navegador: Chromium/);
    expect(t).toMatch(/Credenciales: sí \(keychain\)/);
    expect(t).toMatch(/Sesión guardada: sí \(permisos 600\)/);
    expect(t).toMatch(/\.env .*ignorado por git/);
    expect(t).toMatch(/Modo: solo lectura/);
    for (const secreto of [CLAVE, CORREO, "cookie-secreta-xyz"]) expect(t).not.toContain(secreto);
  });

  it("marca problemas: sin credenciales, .env sin ignorar, permisos abiertos, Node viejo", async () => {
    const k = keychainFalso();
    const cfg = config();
    await fs.mkdir(cfg.rutas.dir, { recursive: true });
    await fs.writeFile(cfg.rutas.sesion("real"), "{}", { mode: 0o644 });
    await fs.chmod(cfg.rutas.sesion("real"), 0o644);
    await fs.writeFile(path.join(dir, ".env"), "X=1\n");
    const salida = new Captura();
    const codigo = await comandoDoctor({
      config: cfg,
      keychain: k.fabrica,
      salida: salida as never,
      cwd: dir,
      env: {},
      versionNode: "18.19.0",
      verificarNavegador: async () => ({ ok: false, detalle: "falta Chromium" }),
      gitIgnora: async () => false,
      dentroDeRepo: async () => false,
    });
    expect(codigo).toBe(1);
    expect(salida.texto).toMatch(/\[!!\] Node 18/);
    expect(salida.texto).toMatch(/Credenciales: no/);
    expect(salida.texto).toMatch(/NO está ignorado/);
    if (process.platform !== "win32") expect(salida.texto).toMatch(/\[!!\] Sesión guardada: sí \(permisos 644/);
  });
});
