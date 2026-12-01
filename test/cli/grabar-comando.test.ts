import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { correrGrabacion, guardarGrabacion } from "../../src/cli/comandos/comando-grabar.js";
import { RegistroGrabacion } from "../../src/cli/comandos/grabar.js";
import { resolverConfiguracion } from "../../src/nucleo/config.js";
import { montarContraMock } from "../ayudas/mock.js";

const capturar = () => {
  let texto = "";
  return { stream: new Writable({ write(c, _e, cb) { texto += c.toString(); cb(); } }), texto: () => texto };
};

describe("doctor --grabar", () => {
  it("el CLI expone grabación sin aceptar una carpeta arbitraria", () => {
    const ayuda = execFileSync(process.execPath, ["dist/cli/index.js", "doctor", "--help"], { encoding: "utf8" });
    expect(ayuda).toContain("--grabar");
    expect(ayuda).not.toContain("--grabar <");
  });
  it("observa el mock, fuerza visible en producción y guarda campos/resumen con permisos privados", async () => {
    const e = await montarContraMock();
    const salida = capturar();
    const errores = capturar();
    let preguntas = 0;
    try {
      const codigo = await correrGrabacion(e.montaje.config, {
        salida: salida.stream, errores: errores.stream,
        crearMontaje: (config) => { expect(config.ver).toBe(true); return e.montaje; },
        pregunta: async (texto) => {
          expect(texto).toContain("¿esta es la pantalla? (sí/no/grabar)");
          if (preguntas++ === 0) {
            const p = await e.montaje.sesion.pagina();
            await p.locator('a[href="#/contabilidad/balance"]').click();
            await expect.poll(() => p.frames().some((f) => f.url().includes("/sistema/"))).toBe(true);
            const f = p.frames().find((f) => f.url().includes("/sistema/"))!;
            await f.waitForSelector("form");
            return "sí";
          }
          return "grabar";
        },
      });
      expect(codigo, errores.texto()).toBe(0);
      const dir = path.join(e.montaje.config.rutas.dir, "grabaciones");
      const archivos = await fs.readdir(dir);
      expect(archivos).toHaveLength(1);
      const archivo = path.join(dir, archivos[0]!);
      const doc = JSON.parse(await fs.readFile(archivo, "utf8"));
      expect(doc.pasos).toContainEqual({ camino: "/contabilidad/:id", cadena: expect.any(Array) });
      expect(doc.marcos.some((m: { campos: string[] }) => m.campos.includes("MesIni"))).toBe(true);
      if (process.platform !== "win32") {
        expect((await fs.stat(dir)).mode & 0o777).toBe(0o700);
        expect((await fs.stat(archivo)).mode & 0o777).toBe(0o600);
      }
      expect(salida.texto()).toContain("Camino:");
      expect(salida.texto()).toContain("MesIni");
      expect(salida.texto()).toContain("revisa el archivo antes de pegarlo");
    } finally { await e.cerrar(); }
  }, 60_000);
  it("cancelación previa no abre navegador ni escribe", async () => {
    const c = new AbortController(); c.abort();
    const config = resolverConfiguracion({ entorno: "mock" }, { DEFONTANA_MCP_DIR: path.join(os.tmpdir(), "defontana-no-crear"), DEFONTANA_MCP_EN_TEST: "1" });
    const out = capturar();
    expect(await correrGrabacion(config, { salida: out.stream, errores: out.stream, senal: c.signal,
      crearMontaje: () => { throw new Error("No debe abrir"); },
    })).toBe(130);
  });
  it("cancelar mientras se espera la terminal cierra la sesión y no crea grabaciones", async () => {
    const e = await montarContraMock();
    const c = new AbortController();
    const out = capturar();
    try {
      const codigo = await correrGrabacion(e.montaje.config, {
        salida: out.stream, errores: out.stream, senal: c.signal, crearMontaje: () => e.montaje,
        pregunta: async () => { c.abort(); return new Promise<string>(() => undefined); },
      });
      expect(codigo).toBe(130);
      await expect(fs.stat(path.join(e.montaje.config.rutas.dir, "grabaciones"))).rejects.toThrow();
      expect(out.texto()).toContain("no se guardó");
    } finally { await e.cerrar(); }
  }, 60_000);
  it("rechaza un destino dentro del repo antes de crear carpetas", async () => {
    const destino = path.join(process.cwd(), "grabacion-no-crear");
    await expect(guardarGrabacion(destino, new RegistroGrabacion().documento())).rejects.toThrow("repositorio");
    await expect(fs.stat(destino)).rejects.toThrow();
  });
  it("bloquea patrones de redacción y de secretos antes de escribir, sin revelar valores", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "defontana-grabar-validar-"));
    try {
      for (const valor of ["persona@ejemplo.cl", ["ghp", "_", "a".repeat(36)].join(""), "token"]) {
        const r = new RegistroGrabacion();
        r.request({ method: () => "POST", url: () => "http://localhost/graphql", postData: () => JSON.stringify({ operationName: "OperacionPrueba" }) });
        // Ejercita el segundo control directamente, aun si el productor ya omite el nombre inválido.
        const documento = r.documento();
        documento.red[0]!.operationName = valor;
        await expect(guardarGrabacion(dir, documento)).rejects.toThrow(/patrón.*red\[0\]/);
        expect(await fs.readdir(dir)).toEqual([]);
      }
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  });
});
