/**
 * `demo --grabar <dir>`: la grabación del navegador solo existe contra el
 * Defontana simulado. Con `--entorno real` se niega sin crear nada.
 */
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CREDENCIALES_MOCK } from "../../mock/credenciales.js";
import { iniciarMock } from "../../mock/servidor.js";
import { comandoDemo, type DepsDemo } from "../../src/cli/comandos/demo.js";
import { montar } from "../../src/cli/montaje.js";
import { resolverConfiguracion } from "../../src/nucleo/config.js";
import { Captura } from "../ayudas/keychain-falso.js";

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "defontana-mcp-grabar-"));
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

const deps = (salida: Captura, errores: Captura, extra: Partial<DepsDemo> = {}): DepsDemo => ({
  salida: salida as unknown as DepsDemo["salida"],
  errores: errores as unknown as DepsDemo["errores"],
  ...extra,
});

const existe = (p: string) =>
  fs.access(p).then(
    () => true,
    () => false,
  );

describe("demo --grabar", () => {
  it("con --entorno real se niega, sale ≠ 0 y no crea el directorio", async () => {
    const destino = path.join(dir, "videos");
    const salida = new Captura();
    const errores = new Captura();
    const codigo = await comandoDemo({ entorno: "real", grabar: destino }, deps(salida, errores));
    expect(codigo).not.toBe(0);
    expect(errores.texto).toMatch(/--grabar solo se permite con el Defontana simulado \(--entorno mock\)/);
    expect(salida.texto).toBe("");
    expect(await existe(destino)).toBe(false);
  });

  it("el demo sin --grabar también rechaza --entorno real", async () => {
    const errores = new Captura();
    const codigo = await comandoDemo({ entorno: "real" }, deps(new Captura(), errores));
    expect(codigo).toBe(1);
    expect(errores.texto).toMatch(/solo corre contra el Defontana simulado/);
  });

  it("montar() rechaza grabar video fuera del mock (segunda barrera)", () => {
    const config = resolverConfiguracion({ entorno: "real" }, { DEFONTANA_MCP_DIR: dir });
    expect(() => montar(config, { video: { dir, ancho: 1200, alto: 675 } })).toThrow(/solo se permite con --entorno mock/);
  });

  it("por la CLI: `demo --grabar <dir> --entorno real` sale con código 1 y no crea el directorio", async () => {
    const cli = path.resolve("dist/cli/index.js");
    if (!(await existe(cli))) return; // sin build: lo cubren los casos de arriba
    const destino = path.join(dir, "cli-videos");
    const r = await promisify(execFile)(process.execPath, [cli, "demo", "--grabar", destino, "--entorno", "real"], {
      env: { ...process.env, DEFONTANA_MCP_DIR: dir },
    }).then(
      () => ({ code: 0, stderr: "" }),
      (e: { code?: number; stderr?: string }) => ({ code: e.code ?? -1, stderr: e.stderr ?? "" }),
    );
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/--grabar solo se permite/);
    expect(await existe(destino)).toBe(false);
  });

  it("en mock graba un .webm del navegador en el directorio", async () => {
    const destino = path.join(dir, "videos");
    const salida = new Captura();
    const errores = new Captura();
    const codigo = await comandoDemo(
      { grabar: destino, sinCliente: true },
      deps(salida, errores, { arrancadorMock: () => iniciarMock(), credencialesMock: async () => CREDENCIALES_MOCK }),
    );
    expect(errores.texto).toBe("");
    expect(codigo).toBe(0);
    const videos = (await fs.readdir(destino)).filter((n) => n.endsWith(".webm"));
    expect(videos.length).toBeGreaterThan(0);
    const { size } = await fs.stat(path.join(destino, videos[0]!));
    expect(size).toBeGreaterThan(0);
    expect(salida.texto).toMatch(/\.webm en /);
    // El demo también muestra Ventas: pedidos de septiembre con algo por despachar.
    expect(salida.texto).toMatch(/> ventas_listar_pedidos /);
    expect(salida.texto).toMatch(/con algo por despachar \(8\)/);
  }, 90_000);
});
