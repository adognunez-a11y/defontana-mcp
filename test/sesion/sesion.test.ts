/**
 * Capa de sesión con Playwright real (Chromium headless) contra un portal
 * mínimo local: login, storageState 0600 fuera del repo, reutilización de la
 * sesión, captura del token de módulo y bloqueo de mutations.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Limitador } from "../../src/nucleo/limitador.js";
import { crearLogger } from "../../src/nucleo/redaccion.js";
import { ESPERAS_MOCK, Sesion } from "../../src/sesion/navegador.js";
import { crearHelpersRed, esMutacion } from "../../src/sesion/red.js";
import { relojManual } from "../ayudas/nucleo.js";
import { iniciarPortalMinimo, USUARIO } from "./portal-minimo.js";

let portal: Awaited<ReturnType<typeof iniciarPortalMinimo>>;
let dir: string;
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

function nuevaSesion(limitador: Limitador) {
  return new Sesion({
    entorno: "mock",
    obtenerUrlBase: async () => portal.url,
    obtenerCredenciales: async () => ({ ...USUARIO }),
    archivoSesion: path.join(dir, "cfg", "sesion-mock.json"),
    limitador,
    log,
    esperas: { ...ESPERAS_MOCK, trasEntrar: 0 },
  });
}

beforeAll(async () => {
  portal = await iniciarPortalMinimo();
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "defontana-mcp-sesion-"));
});
afterAll(async () => {
  await portal.cerrar();
  await fs.rm(dir, { recursive: true, force: true });
});

describe("sesión Playwright", () => {
  it("hace login, guarda storageState 0600 y captura el token del módulo", async () => {
    const { reloj } = relojManual();
    const limitador = new Limitador({ reloj });
    const s = nuevaSesion(limitador);
    try {
      const erp = await s.pagina();
      expect(new URL(erp.url()).pathname).toBe("/erp");
      expect(portal.estado.logins).toBe(1);

      const archivo = path.join(dir, "cfg", "sesion-mock.json");
      if (process.platform !== "win32") {
        expect((await fs.stat(archivo)).mode & 0o777).toBe(0o600);
        expect((await fs.stat(path.dirname(archivo))).mode & 0o777).toBe(0o700);
      }
      expect(JSON.parse(await fs.readFile(archivo, "utf8")).cookies.length).toBeGreaterThan(0);

      const control = new AbortController();
      const red = crearHelpersRed({ sesion: s, limitador, log, senal: control.signal });
      const api = await red.capturar("#/ventas", (r) => r.url.includes("/graphql/ventas"), { esperaMs: 5000 });
      expect(api.request.headers.authorization).toBe(portal.TOKEN_MODULO);
      const datos = await api.graphql<{ documentos: Array<{ folio: number }> }>("query Docs { documentos { folio } }");
      expect(datos.documentos[0]!.folio).toBe(1001);
      await expect(api.graphql("mutation Borrar { borrar }")).rejects.toThrow(/mutation/);
      expect(portal.estado.graphql.some((g) => g.cuerpo.includes("Borrar"))).toBe(false);
    } finally {
      await s.cerrar();
    }
    expect(logs).not.toContain(portal.TOKEN_MODULO);
    expect(logs).not.toContain(USUARIO.contrasena);
  });

  it("la segunda vez reutiliza la sesión guardada sin login", async () => {
    const s = nuevaSesion(new Limitador({ reloj: relojManual().reloj }));
    try {
      await s.pagina();
      expect(portal.estado.logins).toBe(1);
      expect(logs).toContain("sesión guardada reutilizada");
    } finally {
      await s.cerrar();
    }
  });

  it("si la sesión guardada venció, hace login de nuevo una vez", async () => {
    const archivo = path.join(dir, "cfg", "sesion-mock.json");
    await fs.writeFile(archivo, JSON.stringify({ cookies: [], origins: [] }), { mode: 0o644 });
    await fs.chmod(archivo, 0o644);
    const s = nuevaSesion(new Limitador({ reloj: relojManual().reloj }));
    try {
      await s.pagina();
      expect(portal.estado.logins).toBe(2);
      if (process.platform !== "win32") expect((await fs.stat(archivo)).mode & 0o777).toBe(0o600);
    } finally {
      await s.cerrar();
    }
  });

  it("detecta mutations ignorando comentarios y strings", () => {
    expect(esMutacion("mutation { x }")).toBe(true);
    expect(esMutacion("  mutation Crear($a: Int) { x }")).toBe(true);
    expect(esMutacion("query Q { x(f: \"mutation\") } # mutation")).toBe(false);
    expect(esMutacion("query Q { mutationLog }")).toBe(false);
  });
});
