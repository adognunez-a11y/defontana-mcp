/**
 * `instalar claude-desktop` con un archivo de configuración TEMPORAL.
 * Nunca se toca la configuración real de Claude Desktop.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  calcularConfig,
  comandoInstalarClaudeDesktop,
  enmascararSecretos,
  MAX_NOMBRES,
  rutaConfigClaudeDesktop,
  servidorDefontana,
  type OpcionesInstalar,
} from "../../src/cli/comandos/instalar.js";
import { Captura } from "../ayudas/keychain-falso.js";

let dir: string;
let config: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "defontana-mcp-instalar-"));
  config = path.join(dir, "Claude", "claude_desktop_config.json");
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(dir, { recursive: true, force: true });
});

const OTRO = { mcpServers: { otro: { command: "otro-servidor", args: ["--x"] } }, preferencias: { tema: "oscuro" } };

async function correr(respuesta: string | null, op: Partial<OpcionesInstalar> = {}) {
  const entrada = new PassThrough();
  entrada.end(respuesta === null ? "" : respuesta + "\n");
  const salida = new Captura();
  const errores = new Captura();
  const prompt = new Captura();
  const codigo = await comandoInstalarClaudeDesktop(
    { config, ...op },
    {
      terminal: { entrada, salida: prompt as never },
      salida: salida as never,
      errores: errores as never,
      ahora: () => new Date(2026, 9, 31, 15, 30, 5),
      rutaCli: "/opt/defontana-mcp/dist/cli/index.js",
      node: "/usr/local/bin/node",
    },
  );
  return { codigo, salida: salida.texto, errores: errores.texto, prompt: prompt.texto };
}

const leer = async () => JSON.parse(await fs.readFile(config, "utf8")) as Record<string, unknown>;
const respaldos = async () => (await fs.readdir(path.dirname(config))).filter((f) => f.includes(".bak-"));

async function escribirConfig(contenido: string) {
  await fs.mkdir(path.dirname(config), { recursive: true });
  await fs.writeFile(config, contenido);
}

describe("instalar claude-desktop", () => {
  it('con "SI" escribe, respalda y preserva los otros servidores y claves', async () => {
    await escribirConfig(JSON.stringify(OTRO));
    const r = await correr("SI");
    expect(r.codigo).toBe(0);
    expect(r.prompt).toContain("Escribe SI");
    expect(r.salida).toContain('+     "defontana": {');
    expect(r.salida).toContain('+       "command": "npx"');
    // Los otros servidores se nombran, pero su contenido no se muestra.
    expect(r.salida).not.toContain("otro-servidor");
    expect(r.salida).toMatch(/Sin cambios y sin mostrar: 1 servidor\(es\) más en mcpServers \("otro"\)/);
    const nueva = await leer();
    expect(nueva).toEqual({
      ...OTRO,
      mcpServers: { ...OTRO.mcpServers, defontana: { command: "npx", args: ["-y", "defontana-mcp", "mcp"] } },
    });
    const bak = "claude_desktop_config.json.bak-20261031-153005";
    expect(await respaldos()).toEqual([bak]);
    expect(JSON.parse(await fs.readFile(path.join(path.dirname(config), bak), "utf8"))).toEqual(OTRO);
  });

  it.each(["si", "no", "", "Si", "SI por favor"])('con "%s" no escribe nada', async (resp) => {
    const original = JSON.stringify(OTRO);
    await escribirConfig(original);
    const r = await correr(resp);
    expect(r.codigo).toBe(1);
    expect(r.salida).toContain("no se modificó nada");
    expect(await fs.readFile(config, "utf8")).toBe(original);
    expect(await respaldos()).toEqual([]);
  });

  it("sin respuesta (stdin cerrado) no crea el archivo", async () => {
    const r = await correr(null);
    expect(r.codigo).toBe(1);
    await expect(fs.access(config)).rejects.toThrow();
  });

  it("crea el archivo (y su carpeta) si no existe, sin respaldo", async () => {
    const r = await correr("SI", { entorno: "mock" });
    expect(r.codigo).toBe(0);
    expect(r.salida).toContain("no existe: se creará");
    expect(await leer()).toEqual({
      mcpServers: { defontana: { command: "npx", args: ["-y", "defontana-mcp", "mcp", "--entorno", "mock"] } },
    });
    expect(await respaldos()).toEqual([]);
  });

  it("JSON inválido: error y el archivo queda intacto", async () => {
    await escribirConfig("{ esto no es json");
    const r = await correr("SI");
    expect(r.codigo).toBe(1);
    expect(r.errores).toMatch(/no es un JSON válido/);
    expect(await fs.readFile(config, "utf8")).toBe("{ esto no es json");
    expect(await respaldos()).toEqual([]);
  });

  it("mcpServers que no es objeto: error sin tocar el archivo", async () => {
    await escribirConfig('{"mcpServers": []}');
    const r = await correr("SI");
    expect(r.codigo).toBe(1);
    expect(await fs.readFile(config, "utf8")).toBe('{"mcpServers": []}');
  });

  it("--si escribe sin preguntar; --comando-local usa node y la ruta absoluta del CLI", async () => {
    await escribirConfig(JSON.stringify(OTRO));
    const r = await correr(null, { si: true, comandoLocal: true, entorno: "mock" });
    expect(r.codigo).toBe(0);
    expect(r.prompt).toBe("");
    expect((await leer()).mcpServers).toMatchObject({
      otro: OTRO.mcpServers.otro,
      defontana: { command: "/usr/local/bin/node", args: ["/opt/defontana-mcp/dist/cli/index.js", "mcp", "--entorno", "mock"] },
    });
    expect(await respaldos()).toHaveLength(1);
  });

  it("si ya está igual, no pregunta ni escribe", async () => {
    const ya = calcularConfig(OTRO, servidorDefontana({}));
    await escribirConfig(JSON.stringify(ya, null, 2));
    const r = await correr(null);
    expect(r.codigo).toBe(0);
    expect(r.salida).toContain("No hay nada que cambiar");
    expect(await respaldos()).toEqual([]);
  });

  it("rutas por defecto por plataforma", () => {
    expect(rutaConfigClaudeDesktop("darwin", {}, "/Users/ejemplo")).toBe(
      "/Users/ejemplo/Library/Application Support/Claude/claude_desktop_config.json",
    );
    expect(rutaConfigClaudeDesktop("win32", { APPDATA: "C:\\Users\\ejemplo\\AppData\\Roaming" }, "C:\\Users\\ejemplo")).toBe(
      "C:\\Users\\ejemplo\\AppData\\Roaming\\Claude\\claude_desktop_config.json",
    );
    expect(rutaConfigClaudeDesktop("linux", {}, "/home/ejemplo")).toBe("/home/ejemplo/.config/Claude/claude_desktop_config.json");
  });
});

describe("instalar claude-desktop: endurecimiento (revisión de Seguridad)", () => {
  const CON_SECRETOS = {
    mcpServers: {
      github: {
        command: "gh-mcp",
        args: ["--token", "argumento-visible"],
        env: { GITHUB_PERSONAL_ACCESS_TOKEN: "ghp_valorSecretoFalso123", REGION: "valor-env-no-secreto-por-nombre" },
      },
      otro: { command: "otro", headers: { Authorization: "Bearer valorBearerFalso" }, apiKey: "sk-valorApiKeyFalso" },
    },
    password: "clave-falsa-top", // secretos:permitido (valor de prueba)
    preferencias: { tema: "oscuro", sessionToken: "tok-falso-pref" },
  };
  const SECRETOS = [
    "ghp_valorSecretoFalso123",
    "valor-env-no-secreto-por-nombre",
    "valorBearerFalso",
    "sk-valorApiKeyFalso",
    "clave-falsa-top",
    "tok-falso-pref",
  ];

  it("(M) el diff enmascara env y claves secretas; el archivo escrito conserva los valores reales", async () => {
    await escribirConfig(JSON.stringify(CON_SECRETOS));
    const r = await correr("SI");
    expect(r.codigo).toBe(0);
    for (const v of SECRETOS) {
      expect(r.salida).not.toContain(v);
      expect(r.prompt).not.toContain(v);
      expect(r.errores).not.toContain(v);
    }
    // Fuera de mcpServers.defontana no se muestra ningún valor, ni siquiera lo que no parece secreto.
    expect(r.salida).not.toContain("argumento-visible");
    expect(r.salida).not.toContain("oscuro");
    expect(r.salida).not.toContain("gh-mcp");
    expect(r.salida).toContain('2 servidor(es) más en mcpServers ("github", "otro") y 2 clave(s) más del archivo');
    expect(r.salida).toContain('+       "command": "npx"');
    // Lo escrito es el objeto real, sin máscaras.
    const nueva = await leer();
    expect(nueva).toEqual({ ...CON_SECRETOS, mcpServers: { ...CON_SECRETOS.mcpServers, defontana: servidorDefontana({}) } });
    expect(JSON.stringify(nueva)).not.toContain("***");
  });

  it("(M) estado interno de la app (claves sin nombre de secreto) no sale en el diff", async () => {
    const opaco = "~valorOpacoFalsoQueNoDebeSalir~";
    const app = { preferencias: { sesiones: [{ datos: opaco, url: "https://ejemplo.invalid/x" }] }, cuentas: { "id-falso": true } };
    await escribirConfig(JSON.stringify(app));
    const r = await correr("SI");
    expect(r.codigo).toBe(0);
    for (const v of [opaco, "ejemplo.invalid", "id-falso", "sesiones"]) expect(r.salida + r.prompt).not.toContain(v);
    expect(r.salida).toContain("0 servidor(es) más en mcpServers y 2 clave(s) más del archivo");
    expect(await leer()).toEqual({ ...app, mcpServers: { defontana: servidorDefontana({}) } });
  });

  it("(M) del defontana previo solo se ven command y args; env, url y headers van como ***", async () => {
    const previo = {
      command: "x",
      args: ["mcp"],
      env: { DEFONTANA_PASS: "clave-falsa-env" }, // secretos:permitido (valor de prueba)
      url: "https://u:fuga-url@ejemplo.invalid/?token=fuga-query",
      headers: { Cookie: "fuga-cookie" },
    };
    await escribirConfig(JSON.stringify({ mcpServers: { defontana: previo } }));
    const r = await correr("SI");
    expect(r.codigo).toBe(0);
    for (const v of ["clave-falsa-env", "fuga-url", "fuga-query", "fuga-cookie", "DEFONTANA_PASS", "Cookie"]) expect(r.salida).not.toContain(v);
    expect(r.salida).toMatch(/^- +"env": "\*\*\*",$/m);
    expect(r.salida).toMatch(/^- +"url": "\*\*\*",$/m);
    expect(r.salida).toMatch(/^- +"command": "x",$/m);
    // Un defontana que no es objeto tampoco se muestra.
    await escribirConfig(JSON.stringify({ mcpServers: { defontana: "texto-falso-previo" } }));
    const r2 = await correr("SI");
    expect(r2.salida).not.toContain("texto-falso-previo");
    expect(r2.salida).toContain('-     "defontana": "***"');
  });

  it("(M) nombres de otros servidores: escapados y con tope", async () => {
    const raros = { "a\nb": {}, "c\u009b31m": {}, "d\u202ee": {}, "f\u001bg": {} };
    const muchos = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`s${i}`, { command: "oculto" }]));
    await escribirConfig(JSON.stringify({ mcpServers: { ...raros, ...muchos } }));
    const r = await correr("NO");
    expect([...r.salida].some((c) => c === "\u001b" || c === "\u202e" || (c >= "\u0080" && c <= "\u009f"))).toBe(false);
    expect(r.salida).toContain('"a\\nb"');
    expect(r.salida).toContain('"c\\u009b31m"');
    expect(r.salida).toContain('"d\\u202ee"');
    expect(r.salida).toContain(`34 servidor(es) más en mcpServers (`);
    expect(r.salida).toContain(`y ${34 - MAX_NOMBRES} más)`);
    expect(r.salida).not.toContain("oculto");
  });

  it("(M) los errores de lectura no muestran contenido del archivo", async () => {
    for (const malo of ['{"x": "fuga-json-invalido",', '{"mcpServers": ["fuga-array"]}', '{"mcpServers": "fuga-texto"}', '["fuga-raiz"]']) {
      await escribirConfig(malo);
      const r = await correr("SI");
      expect(r.codigo).toBe(1);
      expect(r.salida + r.errores + r.prompt).not.toMatch(/fuga-/);
    }
  });

  it("(M) enmascararSecretos no muta el original", () => {
    const copia = structuredClone(CON_SECRETOS);
    const vista = enmascararSecretos(CON_SECRETOS) as typeof CON_SECRETOS;
    expect(CON_SECRETOS).toEqual(copia);
    expect(vista.mcpServers.github.env).toEqual({ GITHUB_PERSONAL_ACCESS_TOKEN: "***", REGION: "***" });
    expect(vista.mcpServers.github.args).toEqual(["--token", "argumento-visible"]);
    expect(vista.mcpServers.otro.headers).toEqual({ Authorization: "***" });
  });

  it("(B1) symlink: escribe sobre el destino real, conserva el enlace y los permisos", async () => {
    const real = path.join(dir, "dotfiles", "claude.json");
    await fs.mkdir(path.dirname(real), { recursive: true });
    await fs.writeFile(real, JSON.stringify(OTRO));
    await fs.chmod(real, 0o640);
    await fs.mkdir(path.dirname(config), { recursive: true });
    await fs.symlink(real, config);
    const r = await correr("SI");
    expect(r.codigo).toBe(0);
    expect(r.salida).toContain("enlace simbólico");
    expect((await fs.lstat(config)).isSymbolicLink()).toBe(true);
    expect(await fs.realpath(config)).toBe(await fs.realpath(real));
    expect(JSON.parse(await fs.readFile(real, "utf8")).mcpServers.defontana).toEqual(servidorDefontana({}));
    if (process.platform !== "win32") expect((await fs.stat(real)).mode & 0o777).toBe(0o640);
    // El respaldo queda junto al archivo real y sin temporales.
    const junto = await fs.readdir(path.dirname(real));
    expect(junto.filter((f) => f.includes(".bak-"))).toHaveLength(1);
    expect(junto.filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("(B1) archivo nuevo: 0600", async () => {
    const r = await correr("SI");
    expect(r.codigo).toBe(0);
    if (process.platform !== "win32") expect((await fs.stat(config)).mode & 0o777).toBe(0o600);
  });

  it("(B1) symlink roto: error sin tocar nada", async () => {
    await fs.mkdir(path.dirname(config), { recursive: true });
    await fs.symlink(path.join(dir, "no-existe.json"), config);
    const r = await correr("SI");
    expect(r.codigo).toBe(1);
    expect(r.errores).toMatch(/enlace simbólico roto/);
    await expect(fs.access(path.join(dir, "no-existe.json"))).rejects.toThrow();
  });

  it("(B2) temporal con nombre no predecible y flag wx", async () => {
    await escribirConfig(JSON.stringify(OTRO));
    const espia = vi.spyOn(fs, "writeFile");
    expect((await correr("SI")).codigo).toBe(0);
    const llamada = espia.mock.calls.find(([f]) => String(f).endsWith(".tmp"));
    expect(llamada).toBeDefined();
    expect(String(llamada![0])).toMatch(/\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/);
    expect(String(llamada![0])).not.toContain(`.${process.pid}.`);
    expect(llamada![2]).toMatchObject({ flag: "wx" });
  });

  it("(B3) dos corridas en el mismo segundo no pisan el respaldo", async () => {
    await escribirConfig(JSON.stringify(OTRO));
    expect((await correr("SI")).codigo).toBe(0);
    const tras1 = await fs.readFile(config, "utf8");
    const r2 = await correr("SI", { entorno: "mock" }); // mismo `ahora` → mismo timestamp
    expect(r2.codigo).toBe(0);
    const bak = "claude_desktop_config.json.bak-20261031-153005";
    expect((await respaldos()).sort()).toEqual([bak, `${bak}-1`]);
    expect(JSON.parse(await fs.readFile(path.join(path.dirname(config), bak), "utf8"))).toEqual(OTRO);
    expect(await fs.readFile(path.join(path.dirname(config), `${bak}-1`), "utf8")).toBe(tras1);
  });

  it("(B4) si falla el rename: borra el .tmp y avisa que el original quedó intacto", async () => {
    const original = JSON.stringify(OTRO);
    await escribirConfig(original);
    vi.spyOn(fs, "rename").mockRejectedValueOnce(Object.assign(new Error("falla simulada"), { code: "EXDEV" }));
    const r = await correr("SI");
    expect(r.codigo).toBe(1);
    expect(r.errores).toMatch(/EXDEV/);
    expect(r.errores).toMatch(/original quedó intacto/);
    expect(r.salida).not.toContain("Listo");
    expect(await fs.readFile(config, "utf8")).toBe(original);
    expect((await fs.readdir(path.dirname(config))).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("(B4) si falla el respaldo: no se escribe nada", async () => {
    const original = JSON.stringify(OTRO);
    await escribirConfig(original);
    vi.spyOn(fs, "copyFile").mockRejectedValueOnce(Object.assign(new Error("falla simulada"), { code: "EACCES" }));
    const r = await correr("SI");
    expect(r.codigo).toBe(1);
    expect(r.errores).toMatch(/EACCES.*original quedó intacto/);
    expect(await fs.readFile(config, "utf8")).toBe(original);
    expect((await fs.readdir(path.dirname(config))).filter((f) => f.endsWith(".tmp") || f.includes(".bak-"))).toEqual([]);
  });
});
