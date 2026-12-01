import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { detectar, PATRONES } from "../../scripts/secretos.mjs";

describe("el escáner no funciona sin patrones", () => {
  it.each([
    { tipo: "arreglo vacío", contenido: [] }, { tipo: "null", contenido: null },
    { tipo: "objeto", contenido: {} }, { tipo: "texto", contenido: "texto-prueba" },
  ])("rechaza un JSON que no es un arreglo no vacío: $tipo", async ({ contenido }) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "defontana-secretos-config-"));
    try {
      const script = path.join(dir, "scripts", "secretos.mjs");
      const json = path.join(dir, "src", "cli", "comandos", "patrones-secretos.json");
      await fs.mkdir(path.dirname(script), { recursive: true });
      await fs.mkdir(path.dirname(json), { recursive: true });
      await fs.copyFile(new URL("../../scripts/secretos.mjs", import.meta.url), script);
      await fs.writeFile(json, JSON.stringify(contenido));
      // Solo importa el módulo copiado; no ejecuta el escaneo ni accede a archivos del usuario.
      const r = spawnSync(process.execPath, ["--input-type=module", "-e", "await import(process.argv[1])", pathToFileURL(script).href], { cwd: dir, encoding: "utf8" });
      expect(r.status).not.toBe(0);
      expect(r.stderr).toContain("PATRONES requiere un arreglo no vacío");
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  });
  it("rechaza que PATRONES quede vacío incluso después de cargar el módulo", () => {
    // Simula código JavaScript que rompe el contrato readonly y restaura siempre el estado.
    const mutables = PATRONES as unknown as Array<{ regla: string; re: RegExp }>;
    const anteriores = mutables.splice(0);
    try { expect(() => detectar("texto ficticio de prueba")).toThrow("PATRONES requiere un arreglo no vacío"); }
    finally { mutables.push(...anteriores); }
  });
});
