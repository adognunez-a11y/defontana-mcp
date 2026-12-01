/**
 * `scripts/secretos.mjs`: detección de patrones, enmascarado, excepciones y
 * la CLI sobre repos git temporales. Los valores falsos se arman por partes
 * (`j(...)`) para que este archivo no dispare el propio escáner.
 */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  MARCADOR_PERMITIDO,
  detectar,
  enmascarar,
  lineasMarcadas,
  rutaAdmiteMarcador,
  rutaProhibida,
} from "../../scripts/secretos.mjs";

const RAIZ = path.resolve(import.meta.dirname, "../..");
const SCRIPT = path.join(RAIZ, "scripts/secretos.mjs");
const j = (...partes: string[]) => partes.join("");

// Valores falsos, armados por partes.
const FALSOS = {
  "clave-privada": j("-----BEGIN ", "RSA PRIVATE", " KEY-----"),
  "aws-access-key": j("AKIA", "ABCDEFGHIJKLMNOP"),
  "github-token": j("ghp", "_", "a".repeat(36)),
  "npm-token": j("npm", "_", "B".repeat(36)),
  "api-key-sk": j("sk", "-", "c".repeat(24)),
  "slack-token": j("xox", "b-", "1234567890-abc"),
  jwt: j("ey", "JhbGciOiJub25lIn0", ".", "eyJzdWIiOiJmYWxzbyJ9", ".", "firma"),
  "password-literal": j("pass", "word", ': "', "noesreal99", '"'),
} as const;

describe("detectar", () => {
  it.each(Object.entries(FALSOS))("%s: lo encuentra con su línea y lo enmascara", (regla, valor) => {
    const texto = `primera línea\nconst x = { ${valor} };\n`;
    const h = detectar(texto);
    expect(h.map((x) => [x.linea, x.regla])).toContainEqual([2, regla]);
    for (const x of h) {
      expect(x.muestra).not.toContain(valor);
      expect(x.muestra.length).toBeLessThan(30);
    }
  });

  it("contraseña en español y con comillas simples también", () => {
    expect(detectar(j("contrase", "na: '", "otra-falsa", "'")).map((h) => h.regla)).toEqual(["password-literal"]);
  });

  it("no reporta valores cortos, menciones sin valor ni texto normal", () => {
    const texto = [
      j("gh", "p_corto"),
      j("sk", "-corto"),
      "password=",
      "la contraseña nunca pasa por el chat",
      `password: "${"x".repeat(3)}"`,
      "Bearer [REDACTADO]",
    ].join("\n");
    expect(detectar(texto)).toEqual([]);
  });

  it(`una línea con el marcador "${MARCADOR_PERMITIDO}" se acepta en test/ y en mock/; la misma sin marcador no`, () => {
    const linea = `const t = "${FALSOS.jwt}";`;
    expect(detectar(`${linea} // ${MARCADOR_PERMITIDO}`, { ruta: "test/unit/x.test.ts" })).toEqual([]);
    expect(detectar(`${linea} // ${MARCADOR_PERMITIDO} (valor de prueba)`, { ruta: "mock/servidor.ts" })).toEqual([]);
    expect(detectar(linea, { ruta: "test/unit/x.test.ts" })).toHaveLength(1);
  });

  it.each<[string | undefined, string]>([
    ["src/nucleo/config.ts", "ya no es una excepción (P3): se movió a mock/"],
    ["src/sesion/red.ts", "fuera de test/ y mock/"],
    ["README.md", "en la documentación"],
    ["scripts/algo.mjs", "en scripts/"],
    ["otro/test/x.ts", "test/ que no está en la raíz"],
    [undefined, "sin ruta"],
  ])("el marcador se ignora en %s (%s): el hallazgo se reporta", (ruta) => {
    const linea = `const t = "${FALSOS.jwt}"; // ${MARCADOR_PERMITIDO}`;
    expect(detectar(linea, { ruta })).toHaveLength(1);
  });

  it("el marcador se ignora si no está en un comentario final o si el valor va después", () => {
    const ruta = "test/unit/x.test.ts";
    const casos = [
      // Dentro de un string, no en un comentario.
      `const t = "${FALSOS.jwt} ${MARCADOR_PERMITIDO}";`,
      // Comentario que no está al final (sigue código después).
      `/* ${MARCADOR_PERMITIDO} */ const t = "${FALSOS.jwt}";`,
      // Marcador en medio del comentario, con texto antes.
      `const t = "${FALSOS.jwt}"; // ojo ${MARCADOR_PERMITIDO}`,
      // Marcador seguido de más texto que no es una nota entre paréntesis.
      `const t = "${FALSOS.jwt}"; // ${MARCADOR_PERMITIDO} y algo más`,
      // El valor está dentro de la nota del comentario, no antes.
      `// ${MARCADOR_PERMITIDO} (${FALSOS.jwt})`,
    ];
    for (const c of casos) expect(detectar(c, { ruta })).toHaveLength(1);
  });

  it("rutaAdmiteMarcador y lineasMarcadas (solo números de línea)", () => {
    expect(rutaAdmiteMarcador("test/a.ts")).toBe(true);
    expect(rutaAdmiteMarcador("./mock/b.ts")).toBe(true);
    expect(rutaAdmiteMarcador("src/nucleo/config.ts")).toBe(false);
    expect(rutaAdmiteMarcador("src/test/a.ts")).toBe(false);
    const texto = [`a // ${MARCADOR_PERMITIDO}`, "b", `c ${MARCADOR_PERMITIDO} d`].join("\n");
    expect(lineasMarcadas(texto, "test/a.ts")).toEqual({ aceptadas: [1], ignoradas: [3] });
    expect(lineasMarcadas(texto, "src/a.ts")).toEqual({ aceptadas: [], ignoradas: [1, 3] });
  });

  it("valores permitidos explícitos (lo que usa --historial) se aceptan solo si son exactos y la ruta admite el marcador", () => {
    const linea = `x = "${FALSOS["api-key-sk"]}"`;
    const permitidos = new Set([FALSOS["api-key-sk"]]);
    expect(detectar(linea, { permitidos, ruta: "test/x.ts" })).toEqual([]);
    expect(detectar(linea, { permitidos: new Set([FALSOS["api-key-sk"] + "X"]), ruta: "test/x.ts" })).toHaveLength(1);
    // El mismo valor permitido, pero en una ruta que no admite el marcador (P3, --historial): se reporta.
    expect(detectar(linea, { permitidos, ruta: "src/x.ts" })).toHaveLength(1);
  });

  it("enmascarar nunca devuelve el valor completo", () => {
    expect(enmascarar("abcdefghijklmnop")).toBe("abcd…[16 caracteres]");
    expect(enmascarar("abc")).toBe("…[3 caracteres]");
  });

  it("el propio script no se detecta a sí mismo", () => {
    expect(detectar(fs.readFileSync(SCRIPT, "utf8"))).toEqual([]);
  });
});

describe("rutaProhibida", () => {
  it.each([
    [".env", "archivo-env"],
    ["config/.env.local", "archivo-env"],
    [".env.production", "archivo-env"],
    ["auth.json", "auth-json"],
    ["algo/Auth.JSON", "auth-json"],
    ["playwright/storageState.json", "storage-state"],
    ["sesion-storage-state-real.json", "storage-state"],
    ["claves/id_rsa", "clave-privada-archivo"],
    ["cert.pem", "clave-privada-archivo"],
  ])("%s → %s", (ruta, regla) => {
    expect(rutaProhibida(ruta)).toBe(regla);
  });

  it.each([".env.example", ".env.sample", "docs/env.md", "src/sesion/credenciales.ts", "package.json", "mock/fixtures/x.json"])(
    "%s está permitido",
    (ruta) => {
      expect(rutaProhibida(ruta)).toBeNull();
    },
  );
});

describe("CLI sobre un repo git temporal", { timeout: 60_000 }, () => {
  let repo: string;
  let binSinGitleaks: string;
  const correr = (args: string[], conPath = true) =>
    spawnSync(process.execPath, [SCRIPT, ...args], {
      cwd: repo,
      encoding: "utf8",
      env: { ...process.env, ...(conPath ? {} : { PATH: binSinGitleaks }) },
    });
  const g = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });

  beforeAll(() => {
    repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "defontana-mcp-secretos-")));
    g("init", "-q");
    g("config", "user.email", "prueba@ejemplo.cl");
    g("config", "user.name", "Prueba");
    g("config", "commit.gpgsign", "false");
    fs.writeFileSync(path.join(repo, "limpio.ts"), "export const x = 1;\n");
    g("add", ".");
    g("commit", "-q", "-m", "inicial");
    // PATH con solo git (sin gitleaks) para probar el aviso.
    binSinGitleaks = fs.mkdtempSync(path.join(os.tmpdir(), "defontana-mcp-bin-"));
    const gitReal = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    fs.symlinkSync(gitReal, path.join(binSinGitleaks, "git"));
  });
  afterAll(() => {
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(binSinGitleaks, { recursive: true, force: true });
  });

  it("repo limpio: sale 0; sin gitleaks en el PATH avisa en stderr", () => {
    const r = correr([], false);
    expect(r.stderr).toContain("gitleaks no está instalado; corriendo el grep de patrones");
    expect(r.stdout).toContain("0 hallazgos");
    expect(r.status).toBe(0);
  });

  it("--staged: detecta un secreto en el índice con archivo:línea y sin imprimir el valor", () => {
    fs.writeFileSync(path.join(repo, "config.ts"), `// nada\nexport const t = "${FALSOS["github-token"]}";\n`);
    g("add", "config.ts");
    const r = correr(["--staged", "--sin-gitleaks"]);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("config.ts:2  github-token");
    expect(r.stdout + r.stderr).not.toContain(FALSOS["github-token"]);
    // Versionados (ls-files) también lo ve, porque el archivo ya está en el índice.
    expect(correr(["--sin-gitleaks"]).status).toBe(1);
    g("rm", "-q", "--cached", "config.ts");
    fs.rmSync(path.join(repo, "config.ts"));
    expect(correr(["--staged", "--sin-gitleaks"]).status).toBe(0);
  });

  it("un .env o un auth.json versionados se reportan por nombre", () => {
    fs.writeFileSync(path.join(repo, ".env"), "X=1\n");
    fs.writeFileSync(path.join(repo, ".env.example"), "X=\n");
    g("add", ".env", ".env.example");
    const r = correr(["--staged", "--sin-gitleaks"]);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain(".env  archivo-env");
    expect(r.stdout).not.toContain(".env.example");
    g("rm", "-q", "--cached", ".env", ".env.example");
    fs.rmSync(path.join(repo, ".env"));
    fs.rmSync(path.join(repo, ".env.example"));
  });

  it("--historial: encuentra un secreto que se borró en un commit posterior", () => {
    fs.writeFileSync(path.join(repo, "viejo.ts"), `export const k = "${FALSOS["aws-access-key"]}";\n`);
    g("add", "viejo.ts");
    g("commit", "-q", "-m", "con secreto");
    fs.rmSync(path.join(repo, "viejo.ts"));
    g("add", "-A");
    g("commit", "-q", "-m", "lo borra");
    expect(correr(["--sin-gitleaks"]).status).toBe(0);
    const r = correr(["--historial", "--sin-gitleaks"]);
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/[0-9a-f]{12}:viejo\.ts:1 {2}aws-access-key/);
    expect(r.stdout).not.toContain(FALSOS["aws-access-key"]);
  });

  it("marcador: vale en test/ con comentario final, se ignora en src/; stderr lista archivo:línea sin valores", () => {
    fs.mkdirSync(path.join(repo, "test"), { recursive: true });
    fs.mkdirSync(path.join(repo, "src"), { recursive: true });
    fs.writeFileSync(path.join(repo, "test", "ok.ts"), `// x\nexport const t = "${FALSOS["npm-token"]}"; // ${MARCADOR_PERMITIDO}\n`);
    fs.writeFileSync(path.join(repo, "src", "mal.ts"), `export const t = "${FALSOS["slack-token"]}"; // ${MARCADOR_PERMITIDO}\n`);
    g("add", "test/ok.ts", "src/mal.ts");
    const r = correr(["--staged", "--sin-gitleaks"]);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("src/mal.ts:1  slack-token");
    expect(r.stdout).not.toContain("test/ok.ts");
    expect(r.stderr).toContain(`1 línea(s) con "${MARCADOR_PERMITIDO}" aceptada(s): test/ok.ts:2`);
    expect(r.stderr).toMatch(/1 línea\(s\) con el marcador ignorado .*: src\/mal\.ts:1/);
    expect(r.stdout + r.stderr).not.toContain(FALSOS["npm-token"]);
    expect(r.stdout + r.stderr).not.toContain(FALSOS["slack-token"]);
    g("rm", "-q", "--cached", "test/ok.ts", "src/mal.ts");
    fs.rmSync(path.join(repo, "test"), { recursive: true });
    fs.rmSync(path.join(repo, "src"), { recursive: true });
    // Sin marcadores: igual informa el conteo (0).
    expect(correr(["--sin-gitleaks"]).stderr).toContain(`0 línea(s) con "${MARCADOR_PERMITIDO}" aceptada(s)`);
  });

  it("en .md, una línea que solo cita el marcador en prosa no cuenta como ignorada", () => {
    fs.writeFileSync(path.join(repo, "NOTA.md"), `Usa el comentario \`// ${MARCADOR_PERMITIDO}\` en el código.\n`);
    g("add", "NOTA.md");
    const r = correr(["--staged", "--sin-gitleaks"]);
    // No hay ningún patrón de secreto en la línea: 0 hallazgos.
    expect(r.status).toBe(0);
    // Pero la línea sí menciona el marcador; no debe figurar en el conteo de ignoradas.
    expect(r.stderr).toContain(`0 línea(s) con "${MARCADOR_PERMITIDO}" aceptada(s)`);
    expect(r.stderr).not.toContain("NOTA.md");
    g("rm", "-q", "--cached", "NOTA.md");
    fs.rmSync(path.join(repo, "NOTA.md"));
  });

  it("--historial: un valor marcado en una ruta que no admite el marcador se reporta, aunque hoy el mismo valor esté marcado y permitido en test/", () => {
    // Commit 1: el valor aparece marcado bajo src/ (no admite el marcador).
    fs.mkdirSync(path.join(repo, "src"), { recursive: true });
    fs.writeFileSync(
      path.join(repo, "src", "historico.ts"),
      `export const t = "${FALSOS["api-key-sk"]}"; // ${MARCADOR_PERMITIDO}\n`,
    );
    g("add", "src/historico.ts");
    g("commit", "-q", "-m", "secreto marcado en src (inválido)");
    // Commit 2: se borra de src/ y el MISMO valor queda marcado, válido, en test/.
    fs.rmSync(path.join(repo, "src", "historico.ts"));
    fs.mkdirSync(path.join(repo, "test"), { recursive: true });
    fs.writeFileSync(
      path.join(repo, "test", "historico.ts"),
      `export const t = "${FALSOS["api-key-sk"]}"; // ${MARCADOR_PERMITIDO}\n`,
    );
    g("add", "-A");
    g("commit", "-q", "-m", "ahora válido en test");
    // Hoy (versionados) está limpio: el valor vive solo bajo test/, con marcador válido.
    expect(correr(["--sin-gitleaks"]).status).toBe(0);
    // Pero el historial sí debe reportar la aparición bajo src/: el permiso de hoy
    // (test/) no se traslada a una ruta distinta del pasado (src/).
    const r = correr(["--historial", "--sin-gitleaks"]);
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/[0-9a-f]{12}:src\/historico\.ts:1 {2}api-key-sk/);
    expect(r.stdout).not.toContain(FALSOS["api-key-sk"]);
    g("rm", "-q", "--cached", "test/historico.ts");
    fs.rmSync(path.join(repo, "test"), { recursive: true });
  });

  it("opción desconocida: sale 2", () => {
    expect(correr(["--nada"]).status).toBe(2);
  });
});
