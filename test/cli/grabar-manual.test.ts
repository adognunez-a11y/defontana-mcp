import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { createInterface } from "node:readline/promises";
import { describe, expect, it, vi } from "vitest";
import { correrGrabacion } from "../../src/cli/comandos/comando-grabar.js";
import { resolverConfiguracion } from "../../src/nucleo/config.js";
import { abrirContextoManual, type ContextoManual } from "../../src/sesion/manual.js";

const salida = () => { let texto = ""; return { stream: new Writable({ write(c, _e, cb) { texto += c.toString(); cb(); } }), leer: () => texto }; };

describe("grabación asistida desde contexto vacío", { timeout: 60_000 }, () => {
  it("instala el observador antes de navegar y no conserva valores de formulario o red", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "grabacion-manual-"));
    const config = resolverConfiguracion({ entorno: "mock" }, { DEFONTANA_MCP_DIR: dir });
    const out = salida(); let manual: ContextoManual | undefined; let ejecuciones = 0; let llamadas: Array<ReturnType<typeof vi.spyOn>> = [];
    try {
      const codigo = await correrGrabacion(config, {
        salida: out.stream, errores: out.stream, manual: true,
        crearMontaje: () => { throw new Error("No debe preparar sesión ni credenciales"); },
        crearManual: async () => {
          manual = await abrirContextoManual({ headless: true });
          const nueva = manual.contexto.newPage.bind(manual.contexto);
          manual.contexto.newPage = async () => {
            const pagina = await nueva();
            llamadas = [vi.spyOn(pagina, "goto"), vi.spyOn(pagina, "click"), vi.spyOn(pagina, "fill")];
            return pagina;
          };
          return manual;
        },
        pregunta: async () => {
          const ctx = manual!.contexto;
          expect(ctx.pages()).toHaveLength(1);
          expect(ctx.pages()[0]!.url()).toBe("about:blank");
          for (const llamada of llamadas) expect(llamada).not.toHaveBeenCalled();
          const p = ctx.pages()[0]!;
          await ctx.exposeBinding("avisoPrueba", () => { ejecuciones++; });
          await p.route("https://remoto.ejemplo.cl/**", (ruta) => ruta.fulfill({ contentType: "text/html", body: '<nav><a href="/clientes/marcadorejemplo">Ventas</a></nav><input value="marcadorejemplo">' }));
          // La navegación de la prueba representa una acción humana, no del comando.
          await p.goto("https://remoto.ejemplo.cl/");
          await p.locator("a").click();
          await p.evaluate(async () => {
            const w = window as unknown as Record<string, unknown>;
            const binding = Object.keys(w).find((k) => k.startsWith("__grabacion_"));
            if (!binding) throw new Error("falta binding");
            await (w[binding] as (x: unknown) => Promise<void>)({ href: "marcadorejemplo", palabra: "marcadorejemplo", cadena: [] });
            const limpiar = Object.keys(w).find((k) => k.startsWith("__limpiar_"));
            if (!limpiar) throw new Error("falta limpiador");
            w[limpiar] = () => (w.avisoPrueba as () => void)();
          });
          return "grabar";
        },
      });
      expect(codigo, out.leer()).toBe(0);
      expect(ejecuciones).toBe(0);
      const archivos = await fs.readdir(path.join(dir, "grabaciones"));
      expect(archivos).toHaveLength(1);
      const ruta = path.join(dir, "grabaciones", archivos[0]!);
      const doc = await fs.readFile(ruta, "utf8");
      expect(doc).not.toContain("marcadorejemplo");
      expect(JSON.parse(doc).totalPasos).toBe(1);
      if (process.platform !== "win32") expect((await fs.stat(ruta)).mode & 0o777).toBe(0o600);
      expect(out.leer()).toContain("No se carga ni guarda la sesión");
    } finally { await manual?.cerrar(); await fs.rm(dir, { recursive: true, force: true }); }
  });

  it("cancelar cierra el contexto y no guarda", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "grabacion-manual-"));
    const config = resolverConfiguracion({ entorno: "mock" }, { DEFONTANA_MCP_DIR: dir });
    const out = salida(); const cancelacion = new AbortController(); let manual: ContextoManual | undefined;
    try {
      const codigo = await correrGrabacion(config, { salida: out.stream, errores: out.stream, manual: true, senal: cancelacion.signal,
        crearManual: async () => { manual = await abrirContextoManual({ headless: true }); return manual; },
        pregunta: async () => { cancelacion.abort(); return new Promise<string>(() => undefined); },
      });
      expect(codigo).toBe(130);
      expect(manual!.contexto.pages()).toHaveLength(0);
      await expect(fs.stat(path.join(dir, "grabaciones"))).rejects.toThrow();
    } finally { await manual?.cerrar(); await fs.rm(dir, { recursive: true, force: true }); }
  });
  it("cerrar la última pestaña cancela sin guardar", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "grabacion-manual-"));
    const config = resolverConfiguracion({ entorno: "mock" }, { DEFONTANA_MCP_DIR: dir });
    const out = salida(); let manual: ContextoManual | undefined;
    try {
      const codigo = await correrGrabacion(config, { salida: out.stream, errores: out.stream, manual: true,
        crearManual: async () => { manual = await abrirContextoManual({ headless: true }); return manual; },
        pregunta: async () => { await manual!.contexto.pages()[0]!.close(); return new Promise<string>(() => undefined); },
      });
      expect(codigo).toBe(130);
      await expect(fs.stat(path.join(dir, "grabaciones"))).rejects.toThrow();
    } finally { await manual?.cerrar(); await fs.rm(dir, { recursive: true, force: true }); }
  });

  it("rechaza entrada no interactiva antes de abrir navegador", () => {
    const r = spawnSync(process.execPath, ["dist/cli/index.js", "doctor", "--grabar-manual"], { input: "", encoding: "utf8" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("terminal interactiva");
  });

  it("si falla la instalación del observador cierra sin guardar", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "grabacion-manual-"));
    const config = resolverConfiguracion({ entorno: "mock" }, { DEFONTANA_MCP_DIR: dir });
    const out = salida(); let manual: ContextoManual | undefined;
    try {
      const codigo = await correrGrabacion(config, { salida: out.stream, errores: out.stream, manual: true,
        crearManual: async () => {
          manual = await abrirContextoManual({ headless: true });
          manual.contexto.exposeBinding = async () => { throw new Error("fallo ficticio"); };
          return manual;
        },
        pregunta: async () => { throw new Error("no debe preguntar"); },
      });
      expect(codigo).toBe(1);
      expect(manual!.contexto.pages()).toHaveLength(0);
      await expect(fs.stat(path.join(dir, "grabaciones"))).rejects.toThrow();
    } finally { await manual?.cerrar(); await fs.rm(dir, { recursive: true, force: true }); }
  });

  it("EOF de terminal interactiva cancela y cierra sin guardar", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "grabacion-manual-"));
    const config = resolverConfiguracion({ entorno: "mock" }, { DEFONTANA_MCP_DIR: dir });
    const out = salida(); let manual: ContextoManual | undefined;
    const descriptor = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
    Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });
    try {
      const terminal = new EventEmitter() as EventEmitter & { question: () => Promise<string>; close: () => void };
      terminal.question = async () => { setImmediate(() => terminal.emit("close")); return new Promise<string>(() => undefined); };
      terminal.close = () => undefined;
      const codigo = await correrGrabacion(config, { salida: out.stream, errores: out.stream, manual: true,
        crearManual: async () => { manual = await abrirContextoManual({ headless: true }); return manual; },
        crearTerminal: (() => terminal) as unknown as typeof createInterface,
      });
      expect(codigo).toBe(130);
      expect(manual!.contexto.pages()).toHaveLength(0);
      await expect(fs.stat(path.join(dir, "grabaciones"))).rejects.toThrow();
    } finally {
      if (descriptor) Object.defineProperty(process.stdin, "isTTY", descriptor); else delete (process.stdin as { isTTY?: boolean }).isTTY;
      await manual?.cerrar(); await fs.rm(dir, { recursive: true, force: true });
    }
  });

});
