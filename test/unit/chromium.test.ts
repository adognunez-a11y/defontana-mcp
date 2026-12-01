/**
 * El comando sugerido para bajar Chromium debe fijar la misma versión de
 * Playwright que usa el paquete: con `@latest` baja otro build y `doctor`
 * sigue diciendo que falta.
 */
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { COMANDO_INSTALAR_CHROMIUM } from "../../src/sesion/navegador.js";

describe("COMANDO_INSTALAR_CHROMIUM", () => {
  it("fija la versión de playwright de package.json", () => {
    const pkg = JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
      dependencies: Record<string, string>;
    };
    expect(COMANDO_INSTALAR_CHROMIUM).toBe(`npx -y playwright@${pkg.dependencies.playwright} install chromium`);
  });
});
