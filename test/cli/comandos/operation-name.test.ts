import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { vistaDe } from "../../../src/cli/comandos/traza.js";
import { RegistroGrabacion } from "../../../src/cli/comandos/grabar.js";
import { guardarGrabacion } from "../../../src/cli/comandos/comando-grabar.js";

const request = (cuerpo: unknown) => ({ method: () => "POST", url: () => "http://localhost/graphql", postData: () => JSON.stringify(cuerpo) });

describe("operationName estructural", () => {
  it.each(["Ferreteria Ejemplo Ltda compra mensual", "9OperacionPrueba", "OperacionPrueba-invalida", "a".repeat(65), "", "OperacionPrueba\n"])("omite una operación inválida: %j", (operationName) => {
    expect(vistaDe(request({ operationName, query: "query OperacionAlternativaPrueba { ejemplo }" }))).toEqual({ metodo: "POST", url: "http://localhost/graphql" });
  });
  it("acepta solo operaciones conocidas tanto en el campo como en la query", () => {
    for (const nombre of ["ListarDocumentos", "BuscarArticulos", "StockArticulos"]) {
      expect(vistaDe(request({ operationName: nombre }))?.operationName).toBe(nombre);
      expect(vistaDe(request({ query: `query ${nombre} { ejemplo }` }))?.operationName).toBe(nombre);
    }
    expect(vistaDe(request({ query: `query ${"a".repeat(65)} { ejemplo }` }))).not.toHaveProperty("operationName");
  });
  it("un texto empresarial ficticio no aparece en el archivo guardado", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "defontana-fix-operacion-"));
    try {
      const textoFalso = "Ferreteria Ejemplo Ltda compra mensual";
      const r = new RegistroGrabacion(); r.request(request({ operationName: textoFalso }));
      const ruta = await guardarGrabacion(dir, r.documento());
      expect(await fs.readFile(ruta, "utf8")).not.toContain(textoFalso);
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  });
});

it("rechaza identificadores numéricos largos y nombres dentro de literales o comentarios", () => {
  for (const nombre of ["cliente" + "9".repeat(5), "cliente" + "9".repeat(8) + "k"]) {
    expect(vistaDe(request({ operationName: nombre }))).not.toHaveProperty("operationName");
    expect(vistaDe(request({ query: `query ${nombre} { ejemplo }` }))).not.toHaveProperty("operationName");
  }
  for (const query of ['{ ejemplo(texto: "query marcadorejemplo { dato }") }', '# query marcadorejemplo', '"query marcadorejemplo"', 'query operación { ejemplo }']) {
    expect(vistaDe(request({ query }))).not.toHaveProperty("operationName");
  }
  for (const tipo of ["query", "mutation", "subscription"]) {
    expect(vistaDe(request({ query: ` \n${tipo} ListarDocumentos { ejemplo }` }))?.operationName).toBe("ListarDocumentos");
  }
});

it("no expone marcadores arbitrarios en nombres ni métodos", () => {
  const marcador = "marcadorejemplo";
  for (const cuerpo of [{ operationName: marcador }, { query: `query ${marcador} { ejemplo }` }]) {
    expect(JSON.stringify(vistaDe(request(cuerpo)))).not.toContain(marcador);
    const r = new RegistroGrabacion(); r.request(request(cuerpo));
    expect(JSON.stringify(r.documento())).not.toContain(marcador);
  }
  expect(JSON.stringify(vistaDe({ ...request({}), method: () => marcador }))).not.toContain(marcador);
});
