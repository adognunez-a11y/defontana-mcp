import { describe, expect, it } from "vitest";
import { RegistroGrabacion, TOPE_PASOS_GRABACION } from "../../../src/cli/comandos/grabar.js";

const request = (url = "https://empresa.ejemplo.cl/graphql/123?secreto=oculto", post: string | null = null) => ({
  url: () => url, method: () => "POST", postData: () => post,
  headers: () => { throw new Error("No se deben leer cabeceras"); },
});

describe("red de grabación", () => {
  it("registra únicamente método, origen/ruta reducidos y operationName", () => {
    const r = new RegistroGrabacion();
    r.request(request(undefined, JSON.stringify({ operationName: "ListarDocumentos", variables: { dato: "ZZ_MARCADOR_VALUE_ZZ" } })));
    expect(r.documento().red).toEqual([{ metodo: "POST", url: "https://<host>/graphql/:id", operationName: "ListarDocumentos", repeticiones: 1 }]);
    expect(JSON.stringify(r.documento())).not.toContain("ZZ_MARCADOR_VALUE_ZZ");
  });
  it("reutiliza la extracción del nombre de query y omite protocolos no HTTP", () => {
    const r = new RegistroGrabacion();
    r.request(request("data:text/plain,oculto"));
    r.request(request("http://localhost/graphql", '{"query":"query ListarDocumentos { ejemplo }"}'));
    r.request(request("http://localhost/graphql", "no es JSON"));
    expect(r.documento().red).toEqual([
      { metodo: "POST", url: "http://localhost/graphql", operationName: "ListarDocumentos", repeticiones: 1 },
      { metodo: "POST", url: "http://localhost/graphql", repeticiones: 1 },
    ]);
  });
  it("el tope de requests detiene también los pasos; el tope de pasos detiene la red", () => {
    const avisos: string[] = [];
    const r = new RegistroGrabacion((s) => avisos.push(s));
    for (let i = 0; i < 501; i++) r.request(request(undefined, JSON.stringify({ operationName: i % 2 ? "ListarDocumentos" : "BuscarArticulos" })));
    r.paso(null, "Ventas");
    expect(r.documento().red).toHaveLength(500);
    expect(r.documento().totalPasos).toBe(0);
    expect(avisos).toEqual(["Grabación truncada: se alcanzó TOPE_REQUESTS_GRABACION."]);
    const otro = new RegistroGrabacion();
    for (let i = 0; i < TOPE_PASOS_GRABACION; i++) otro.paso(null, "Ventas");
    otro.request(request());
    expect(otro.documento().red).toEqual([]);
  });
});
