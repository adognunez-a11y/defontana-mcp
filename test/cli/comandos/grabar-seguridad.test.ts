import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RegistroGrabacion, reducirPaso } from "../../../src/cli/comandos/grabar.js";
import { guardarGrabacion } from "../../../src/cli/comandos/comando-grabar.js";
import { vistaDe } from "../../../src/cli/comandos/traza.js";

const request = (ruta: string) => ({ url: () => `http://localhost${ruta}`, method: () => "GET", postData: () => null });

describe("correcciones de Seguridad: lista blanca de rutas", () => {
  it("omite nombres inventados en minúscula de pasos y archivo guardado", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "defontana-fix-rutas-"));
    try {
      expect(reducirPaso("#/proveedor/juanito-prueba/ventas", "", []).camino).toBe("/:id/:id/ventas");
      const registro = new RegistroGrabacion();
      registro.paso("#/clientes/ferreteria-ejemplo", "");
      registro.request(request("/api/proveedor/juanito-prueba"));
      const archivo = await guardarGrabacion(dir, registro.documento());
      const texto = await fs.readFile(archivo, "utf8");
      for (const nombre of ["ferreteria-ejemplo", "juanito-prueba", "clientes", "proveedor"]) expect(texto).not.toContain(nombre);
      expect(JSON.parse(texto).red[0].url).toBe("http://localhost/:id/:id/:id");
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  });
  it("vistaDe de debug usa la misma lista estricta, también para minúsculas", () => {
    const vistas = [vistaDe(request("/clientes/ferreteria-ejemplo")), vistaDe(request("/api/proveedor/juanito-prueba"))];
    expect(vistas).toEqual([
      { metodo: "GET", url: "http://localhost/:id/:id" },
      { metodo: "GET", url: "http://localhost/:id/:id/:id" },
    ]);
    expect(vistaDe(request("/graphql/ventas"))?.url).toBe("http://localhost/graphql/ventas");
    for (const nombre of ["ferreteria-ejemplo", "juanito-prueba"]) expect(JSON.stringify(vistas)).not.toContain(nombre);
  });
});
