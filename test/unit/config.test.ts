import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { resolverConfiguracion, rutasUsuario, URL_BASE_REAL } from "../../src/nucleo/config.js";

describe("configuración", () => {
  it("rutas de usuario fuera del repo (XDG, ~/.config, APPDATA, override)", () => {
    expect(rutasUsuario({}, "darwin").dir).toBe(path.join(os.homedir(), ".config", "defontana-mcp"));
    expect(rutasUsuario({ XDG_CONFIG_HOME: "/x/cfg" }, "linux").dir).toBe(path.join("/x/cfg", "defontana-mcp"));
    expect(rutasUsuario({ APPDATA: "C:/Users/demo/AppData/Roaming" }, "win32").dir).toContain("defontana-mcp");
    const r = rutasUsuario({ DEFONTANA_MCP_DIR: "/tmp/dmcp" });
    expect(r.sesion("real")).toBe(path.join("/tmp/dmcp", "sesion.json"));
    expect(r.sesion("mock")).toBe(path.join("/tmp/dmcp", "sesion-mock.json"));
  });

  it("URL base: real por defecto, flag o variable de entorno, mock perezoso", () => {
    expect(resolverConfiguracion({}, {}).urlBase).toBe(URL_BASE_REAL);
    expect(resolverConfiguracion({ entorno: "mock" }, {}).urlBase).toBeNull();
    expect(resolverConfiguracion({ entorno: "mock" }, { DEFONTANA_MCP_URL_BASE: "http://127.0.0.1:4567/x" }).urlBase).toBe(
      "http://127.0.0.1:4567",
    );
    expect(resolverConfiguracion({ entorno: "mock", urlBase: "http://127.0.0.1:9" }, {}).urlBase).toBe("http://127.0.0.1:9");
    expect(() => resolverConfiguracion({ entorno: "real", urlBase: "http://inseguro.ejemplo.cl" }, {})).toThrow(/https/);
  });

  it("en real la URL base solo puede ser el portal oficial (ahí se escribe la contraseña)", () => {
    for (const url of [
      "https://portal.ejemplo.cl",
      "https://portal.defontana.com.ejemplo.cl",
      "https://otro.defontana.com",
      "https://portal.defontana.com:8443",
      "https://usuario@ejemplo.cl",
    ]) {
      expect(() => resolverConfiguracion({ entorno: "real", urlBase: url }, {}), url).toThrow(/solo puede ser/);
      expect(() => resolverConfiguracion({}, { DEFONTANA_MCP_URL_BASE: url }), url).toThrow(/solo puede ser/);
    }
    expect(resolverConfiguracion({ entorno: "real", urlBase: "https://portal.defontana.com/login?x=1" }, {}).urlBase).toBe(URL_BASE_REAL);
    expect(resolverConfiguracion({}, { DEFONTANA_MCP_URL_BASE: "https://PORTAL.defontana.com" }).urlBase).toBe(URL_BASE_REAL);
  });

  it("una URL base vacía se rechaza (en real levantaría el mock con las credenciales del keychain)", () => {
    for (const vacia of ["", "  "]) {
      expect(() => resolverConfiguracion({ entorno: "real", urlBase: vacia }, {})).toThrow(/vacía/);
      expect(() => resolverConfiguracion({}, { DEFONTANA_MCP_URL_BASE: vacia })).toThrow(/vacía/);
      expect(() => resolverConfiguracion({ entorno: "mock", urlBase: vacia }, {})).toThrow(/vacía/);
    }
  });

  it("solo lectura por defecto; escritura requiere lista explícita", () => {
    expect(resolverConfiguracion({}, {}).permitirEscritura).toEqual([]);
    expect(() => resolverConfiguracion({ permitirEscritura: true }, {})).toThrow(/lista/);
    expect(resolverConfiguracion({ permitirEscritura: "a_b, c_d" }, {}).permitirEscritura).toEqual(["a_b", "c_d"]);
    expect(resolverConfiguracion({}, { DEFONTANA_PERMITIR_ESCRITURA: "a_b" }).permitirEscritura).toEqual(["a_b"]);
  });

  it("acciones de prueba solo en mock", () => {
    expect(() => resolverConfiguracion({ entorno: "real" }, { DEFONTANA_MCP_ACCIONES_PRUEBA: "1" })).toThrow(/mock/);
    expect(resolverConfiguracion({ entorno: "mock" }, { DEFONTANA_MCP_ACCIONES_PRUEBA: "1" }).accionesDePrueba).toBe(true);
  });
});
