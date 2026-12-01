/**
 * Hallazgos 3 a 6 de la revisión de seguridad independiente (etapa 1), con APIs falsas y hostiles:
 * filtros de captura por host y ruta, fechas imposibles, paginación que no avanza y truncado
 * cuando la API no informa el total. Cada test falla si la protección se quitara.
 */
import { describe, expect, it } from "vitest";
import type { ApiCapturada, RequestCapturada } from "../../src/nucleo/accion.js";
import buscarProductos, {
  esApiInventarioBodegas,
  esApiInventarioCl,
  recorrerCatalogo,
} from "../../src/acciones/inventario/buscar-productos.js";
import listarMovimientos from "../../src/acciones/inventario/listar-movimientos.js";
import listarPendientes, { esApiOrdenesCompra } from "../../src/acciones/inventario/listar-pendientes-recepcion.js";
import { esMutacion } from "../../src/sesion/red.js";

const req = (url: string, post = "", auth = true): RequestCapturada => ({
  url,
  headers: auth ? { authorization: "token-de-prueba" } : {},
  post,
});

/** API falsa: responde con `responder(variables, n)` y cuenta las llamadas. */
function apiFalsa(responder: (v: Record<string, unknown>, n: number) => unknown) {
  let n = 0;
  const api: ApiCapturada = {
    request: req("http://127.0.0.1/graphql/x"),
    async graphql<T>(_q: string, v: Record<string, unknown> = {}) {
      n++;
      if (n > 1000) throw new Error("bucle sin fin");
      return responder(v, n) as T;
    },
  };
  return { api, llamadas: () => n };
}
const ctxCon = (api: ApiCapturada) => ({ maxFilas: 5000, red: { capturar: async () => api } }) as never;

describe("filtros de captura de token (hallazgo 3)", () => {
  it("inventario: solo el host real por https o el mock en loopback con la ruta exacta", () => {
    expect(esApiInventarioCl(req("https://sls-inventario-cl-prod.defontana.com/graphql"))).toBe(true);
    expect(esApiInventarioBodegas(req("https://sls-inventario-bodegas-prod.defontana.com/graphql"))).toBe(true);
    expect(esApiInventarioCl(req("http://127.0.0.1:4321/graphql/inventario-cl"))).toBe(true);
    for (const url of [
      "https://evil.example/collect?src=inventario-cl",
      "https://a/inventario-cl.evil.com/x",
      "https://sls-inventario-cl-prod.defontana.com.evil.example/graphql",
      "http://sls-inventario-cl-prod.defontana.com/graphql",
      "https://sls-inventario-bodegas-prod.defontana.com/graphql",
      "http://127.0.0.1:4321/graphql/inventario-cl-x",
      "http://10.0.0.1/graphql/inventario-cl",
      "no-es-url",
    ]) {
      expect(esApiInventarioCl(req(url)), url).toBe(false);
    }
    expect(esApiInventarioCl(req("https://sls-inventario-cl-prod.defontana.com/graphql", "", false))).toBe(false);
  });

  it("OC: la operación de la pantalla Y un host permitido", () => {
    const post = '{"query":"query { queryOrdenesFiltered { total } }"}';
    expect(esApiOrdenesCompra(req("https://abc123.appsync-api.us-east-1.amazonaws.com/graphql", post))).toBe(true);
    expect(esApiOrdenesCompra(req("http://127.0.0.1:4321/appsync/oc", post))).toBe(true);
    for (const url of [
      "https://evil.example/graphql",
      "https://abc.appsync-api.us-east-1.amazonaws.com.evil.example/graphql",
      "http://abc123.appsync-api.us-east-1.amazonaws.com/graphql",
      "http://127.0.0.1:4321/graphql/otra",
    ]) {
      expect(esApiOrdenesCompra(req(url, post)), url).toBe(false);
    }
    expect(esApiOrdenesCompra(req("https://abc123.appsync-api.us-east-1.amazonaws.com/graphql", '{"query":"query { otra }"}'))).toBe(false);
    // N5: la operación se lee del JSON, sin comentarios y nunca en una mutation.
    const host = "https://abc123.appsync-api.us-east-1.amazonaws.com/graphql";
    for (const cuerpo of [
      '{"query":"mutation { borrar(id: 1) } # queryOrdenesFiltered"}',
      '{"query":"# queryOrdenesFiltered\\nquery { otra }"}',
      '{"query":"query { queryOrdenesFiltered { total } } mutation { borrar(id: 1) }"}',
      "queryOrdenesFiltered",
      '{"variables":{"x":"queryOrdenesFiltered"}}',
    ]) {
      expect(esApiOrdenesCompra(req(host, cuerpo)), cuerpo).toBe(false);
    }
    // H4: coma antes de la mutation, '#' dentro de un string, lote mixto.
    for (const cuerpo of [
      '{"query":"query A { queryOrdenesFiltered { total } } , mutation B { borrar(id: 1) }"}',
      '{"query":",mutation { x(n: \\"queryOrdenesFiltered\\") }"}',
      '{"query":"query { queryOrdenesFiltered(f: \\"#\\") { total } } mutation { borrar(id: 1) }"}',
      '[{"query":"query { getItemTypes { id } }"},{"query":"mutation { borrar(id: 1) }"}]',
      "[]",
    ]) {
      expect(esApiOrdenesCompra(req(host, cuerpo)), cuerpo).toBe(false);
    }
    expect(esApiOrdenesCompra(req(host, '[{"query":"query { getItemTypes { id } }"}]'))).toBe(true);
  });
});

describe("paginación hostil (hallazgos 5 y 6)", () => {
  it("catálogo: token repetido o página vacía con token cortan con error, sin bucle", async () => {
    const repetido = apiFalsa(() => ({ getArticulos: { items: [{ IDArticulo: "A" }], nextToken: "mismo" } }));
    await expect(recorrerCatalogo(repetido.api, () => undefined)).rejects.toMatchObject({ subcodigo: "respuesta_api_inesperada" });
    expect(repetido.llamadas()).toBe(2);
    const vacio = apiFalsa((_v, n) => ({ getArticulos: { items: [], nextToken: `t${n}` } }));
    await expect(recorrerCatalogo(vacio.api, () => undefined)).rejects.toMatchObject({ subcodigo: "respuesta_api_inesperada" });
    expect(vacio.llamadas()).toBe(1);
  });

  it("catálogo: con 1 artículo por página y tokens nuevos, corta por el tope de páginas y marca incompleto", async () => {
    const lento = apiFalsa((_v, n) => ({ getArticulos: { items: [{ IDArticulo: `A${n}` }], nextToken: `t${n}` } }));
    const r = await recorrerCatalogo(lento.api, () => undefined);
    expect(r.incompleto).toBe(true);
    expect(lento.llamadas()).toBeLessThanOrEqual(400);
  });

  it("buscar productos: la paginación que no avanza es un error, no un bucle", async () => {
    const { api } = apiFalsa(() => ({ getArticulos: { items: [], nextToken: "x" } }));
    await expect(buscarProductos.ejecutar(ctxCon(api), { texto: "perno", conStockCero: false, limite: 5 })).rejects.toMatchObject({
      subcodigo: "respuesta_api_inesperada",
    });
  });

  const pagina = (n: number) =>
    Array.from({ length: 500 }, (_, i) => ({ folio: n * 1000 + i, date: "2026-09-01", documentTypeName: "OTRO" }));

  it("movimientos: si la API ignora start (misma página), corta con error", async () => {
    const { api, llamadas } = apiFalsa(() => ({ getDocInventarioEmpresa: { recordsFiltered: 999999, error: null, data: pagina(1) } }));
    await expect(
      listarMovimientos.ejecutar(ctxCon(api), { desde: "2026-09-01", hasta: "2026-09-30", tipo: "entrada", limite: 10 }),
    ).rejects.toMatchObject({ subcodigo: "respuesta_api_inesperada" });
    expect(llamadas()).toBe(2);
  });

  it("movimientos: sin total y con páginas llenas, sigue paginando y corta por tope con truncado", async () => {
    const { api, llamadas } = apiFalsa((_v, n) => ({ getDocInventarioEmpresa: { recordsFiltered: null, error: null, data: pagina(n) } }));
    const r = (await listarMovimientos.ejecutar(ctxCon(api), { desde: "2026-09-01", hasta: "2026-09-30", tipo: "entrada", limite: 10 })) as {
      truncado: boolean;
    };
    expect(r.truncado).toBe(true);
    expect(llamadas()).toBe(20);
  });

  it("pendientes: sin total y con la página llena, no devuelve truncado:false tras una sola página", async () => {
    const linea = { serie: "OC", numeroOC: 1, cantidadOrdenada: 1, cantidadRecibida: 0, cantidadDevuelta: 0, saldoPorRecibir: 1 };
    const { api, llamadas } = apiFalsa((v) => ({
      getOCsPendientesRecepcionForInventory: {
        total: null,
        items: Number(v.start) < 400 ? Array.from({ length: 200 }, () => linea) : [linea],
      },
    }));
    const r = (await listarPendientes.ejecutar(ctxCon(api), { codigos: ["A"], incluirSaldoCero: false, limite: 5000 })) as {
      lineas: unknown[];
      truncado: boolean;
    };
    expect(llamadas()).toBe(3);
    expect(r.lineas).toHaveLength(401);
    expect(r.truncado).toBe(false);
  });
});

describe("fechas imposibles (hallazgo 4)", () => {
  it("el tope de 92 días no se salta con meses o días que no existen", () => {
    for (const desde of ["2000-00-01", "2026-99-99", "2026-13-01", "2026-09-32"]) {
      expect(listarMovimientos.entrada.safeParse({ desde, hasta: "2026-12-31" }).success, desde).toBe(false);
    }
    expect(listarMovimientos.entrada.safeParse({ desde: "2026-09-01", hasta: "2026-09-30" }).success).toBe(true);
  });
});

describe("bloqueo de mutations (H4)", () => {
  it("detecta la mutation tras una coma, y no se engaña con '#' o comillas dentro de strings", () => {
    expect(esMutacion("query A { a } , mutation B { b }")).toBe(true);
    expect(esMutacion(",mutation { b }")).toBe(true);
    expect(esMutacion('query { a(f: "#") } mutation { b }')).toBe(true);
    expect(esMutacion('query { a(f: "mutation") }')).toBe(false);
    expect(esMutacion("# mutation\nquery { a }")).toBe(false);
    expect(esMutacion('query { a(f: """ mutation """) }')).toBe(false);
    // `\"""` es un escape dentro del block string: no lo cierra ni esconde lo que sigue.
    expect(esMutacion('fragment F on Mutation { x(a: """ \\""" """) } mutation { ...F }')).toBe(true);
    expect(esMutacion('query { a(f: """ \\""" mutation """) }')).toBe(false);
  });
});
