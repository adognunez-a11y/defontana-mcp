/**
 * Entrega 2A de Ventas, sin navegador: consultas copia exacta de la ficha y solo `query`, mock con
 * forma real que rechaza lo inventado, reconocimiento de la request de cada pantalla y paginación hostil.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ErrorConsultaMock, resolverInventario } from "../../mock/inventario.js";
import type { ApiCapturada, RequestCapturada } from "../../src/nucleo/accion.js";
import {
  calceCliente,
  CONSULTA_CLIENTES,
  CONSULTA_COMPROMISOS,
  CONSULTA_COTIZACION,
  CONSULTA_COTIZACIONES,
  CONSULTA_PEDIDO,
  CONSULTA_PEDIDOS,
  esApiCotizaciones,
  esApiPedidos,
  fechaIso,
  peticionPedidos,
  recorrerClientes,
} from "../../src/acciones/ventas/comun.js";
import listarCotizaciones, { peticionCotizaciones } from "../../src/acciones/ventas/listar-cotizaciones.js";
import listarPedidos, { leerLineas, MAX_LINEAS_POR_PEDIDO } from "../../src/acciones/ventas/listar-pedidos.js";
import pedidosEnRiesgo, { esProblema } from "../../src/acciones/ventas/pedidos-en-riesgo.js";
import { cruzarArticulo } from "../../src/acciones/ventas/cruce-riesgo.js";
import { esMutacion } from "../../src/sesion/red.js";

const FICHA = fs.readFileSync(path.resolve(import.meta.dirname, "../../docs/ficha-ventas.md"), "utf8");
const CONSULTAS = [CONSULTA_CLIENTES, CONSULTA_COTIZACIONES, CONSULTA_COTIZACION, CONSULTA_PEDIDOS, CONSULTA_PEDIDO, CONSULTA_COMPROMISOS];
/** Lista cerrada: ninguna plantilla de Ventas puede nombrar otra operación. */
const OPERACIONES_PERMITIDAS = ["getClientes", "getQuotesByCompany", "getQuote", "getOrdersByCompany", "getOrder", "getCompromisosEntregaForInventory"];

const req = (url: string, post: string, auth = true): RequestCapturada => ({ url, headers: auth ? { authorization: "token-de-prueba" } : {}, post });

describe("consultas de Ventas", () => {
  it("son copia exacta de la ficha, solo `query` y solo operaciones de la lista cerrada", () => {
    for (const q of CONSULTAS) {
      expect(FICHA, q.slice(0, 40)).toContain(q);
      expect(esMutacion(q), q.slice(0, 40)).toBe(false);
      expect(q.trimStart().startsWith("query "), q.slice(0, 40)).toBe(true);
      const raiz = /\{\s*([A-Za-z_]\w*)\s*\(/.exec(q)?.[1];
      expect(OPERACIONES_PERMITIDAS, q.slice(0, 40)).toContain(raiz);
    }
  });

  it("ninguna plantilla nombra una operación con efecto", () => {
    const codigo = fs
      .readdirSync(path.resolve(import.meta.dirname, "../../src/acciones/ventas"))
      .map((f) => fs.readFileSync(path.resolve(import.meta.dirname, "../../src/acciones/ventas", f), "utf8"))
      .join("\n");
    for (const op of ["duplicateOrder", "validateOrderFinancially", "getSalePdfUrl", "generatePresignedUrl", "saveOrder", "annulOrder", "convertQuoteToOrder"]) {
      expect(codigo).not.toContain(op);
    }
  });
});

describe("mock de Ventas con forma real", () => {
  it("acepta las consultas reales", () => {
    expect(resolverInventario("inventario-cl", CONSULTA_CLIENTES, { nextToken: null })).toMatchObject({ getClientes: { totalRows: 5, nextToken: "2" } });
    expect(resolverInventario("cotizaciones", CONSULTA_COTIZACIONES, { input: peticionCotizaciones(0) })).toMatchObject({
      getQuotesByCompany: { recordsTotal: 6, error: null },
    });
    expect(resolverInventario("ov", CONSULTA_PEDIDOS, peticionPedidos("2026-09-01", "2026-09-30", 0, "in_progress"))).toMatchObject({
      getOrdersByCompany: { recordsFiltered: 2, data: [{ number: "503", total: "$ 49.147" }, { number: "501" }] },
    });
    expect(resolverInventario("ov", CONSULTA_PEDIDO, { orderNumber: 503 })).toMatchObject({ getOrder: { data: { deliveryStatus: "PARTIAL" } } });
    expect(resolverInventario("ov", CONSULTA_COMPROMISOS, { articuloId: "ART-0001" })).toMatchObject({
      getCompromisosEntregaForInventory: [{ numeroPedido: 501 }, { numeroPedido: 502 }, { numeroPedido: 503, cantidadPendiente: 50 }, { numeroPedido: 504 }],
    });
  });

  it("rechaza campos inventados, argumentos que no son los reales, columnas cambiadas y operaciones fuera del módulo", () => {
    expect(() => resolverInventario("ov", CONSULTA_PEDIDO.replace("shippedAmount", "shippedAmount margen"), { orderNumber: 501 })).toThrow(/margen/);
    expect(() => resolverInventario("ov", CONSULTA_PEDIDO.replace("orderNumber: $orderNumber", "folio: $orderNumber"), { orderNumber: 501 })).toThrow(
      ErrorConsultaMock,
    );
    const sinColumna = peticionPedidos("2026-09-01", "2026-09-30", 0);
    (sinColumna.columns as unknown[]).pop();
    expect(() => resolverInventario("ov", CONSULTA_PEDIDOS, sinColumna)).toThrow(/columnas/);
    expect(() => resolverInventario("ov", "query D($n: Float!) { duplicateOrder(orderNumber: $n) { type } }", { n: 1 })).toThrow(/Campo raíz desconocido/);
    expect(() => resolverInventario("cotizaciones", CONSULTA_PEDIDOS, peticionPedidos("2026-09-01", "2026-09-30", 0))).toThrow(/Campo raíz desconocido/);
    expect(() => resolverInventario("ov", CONSULTA_PEDIDOS, { ...peticionPedidos("2026-09-01", "2026-09-30", 0), stateGroupFilter: "todo" })).toThrow(
      /OrderStateGroup/,
    );
  });

  it("como el ERP: la tabla no da más de 100 filas por página", () => {
    const r = resolverInventario("cotizaciones", CONSULTA_COTIZACIONES, { input: { ...peticionCotizaciones(0), length: 1000 } }) as {
      getQuotesByCompany: { data: unknown[] };
    };
    expect(r.getQuotesByCompany.data.length).toBeLessThanOrEqual(100);
  });
});

describe("reconocimiento de la request de cada pantalla de Ventas", () => {
  const pedidos = '{"query":"query { getOrdersByCompany(start: 0) { recordsTotal } }"}';
  const cotizaciones = '{"query":"query { getQuotesByCompany(input: {}) { recordsTotal } }"}';
  const APPSYNC = "https://abc123.appsync-api.us-east-1.amazonaws.com/graphql";

  it("acepta AppSync o Defontana por https, y el mock solo en loopback con su ruta", () => {
    expect(esApiPedidos(req(APPSYNC, pedidos))).toBe(true);
    expect(esApiPedidos(req("https://ventas.defontana.com/graphql", pedidos))).toBe(true);
    expect(esApiPedidos(req("http://127.0.0.1:4321/appsync/ov", pedidos))).toBe(true);
    expect(esApiCotizaciones(req(APPSYNC, cotizaciones))).toBe(true);
    expect(esApiCotizaciones(req("http://127.0.0.1:4321/appsync/cotizaciones", cotizaciones))).toBe(true);
  });

  it("rechaza otros hosts, http, sin token, otra ruta del mock y la operación de la otra pantalla", () => {
    for (const url of [
      "https://evil.example/graphql",
      "https://abc.appsync-api.us-east-1.amazonaws.com.evil.example/graphql",
      "http://abc123.appsync-api.us-east-1.amazonaws.com/graphql",
      "http://127.0.0.1:4321/appsync/cotizaciones",
      "http://10.0.0.1/appsync/ov",
    ]) {
      expect(esApiPedidos(req(url, pedidos)), url).toBe(false);
    }
    expect(esApiPedidos(req(APPSYNC, pedidos, false))).toBe(false);
    expect(esApiPedidos(req(APPSYNC, cotizaciones))).toBe(false);
    expect(esApiCotizaciones(req(APPSYNC, pedidos))).toBe(false);
  });

  it("la operación se lee sin comentarios ni strings, y nunca en un lote con mutation", () => {
    for (const post of [
      '{"query":"mutation { annulOrder(n: 1) } # getOrdersByCompany"}',
      '{"query":"query { getOrdersByCompany { total } } mutation { annulOrder(n: 1) }"}',
      '{"query":"query { otra(f: \\"getOrdersByCompany\\") { x } }"}',
      '[{"query":"query { getOrdersByCompany { total } }"},{"query":"mutation { saveOrder { x } }"}]',
      "no-es-json",
      "[]",
    ]) {
      expect(esApiPedidos(req(APPSYNC, post)), post).toBe(false);
    }
  });
});

describe("robustez", () => {
  it("clientes: token repetido corta con error, sin bucle", async () => {
    let n = 0;
    const api: ApiCapturada = {
      request: req("http://127.0.0.1/x", ""),
      async graphql<T>() {
        if (++n > 50) throw new Error("bucle sin fin");
        return { getClientes: { items: [{ IDCliente: "C" }], nextToken: "mismo" } } as T;
      },
    };
    await expect(recorrerClientes(api, () => undefined)).rejects.toMatchObject({ subcodigo: "respuesta_api_inesperada" });
    expect(n).toBe(2);
  });

  it("cotizaciones: si la API ignora start (misma página llena), corta por el tope y lo marca", async () => {
    let n = 0;
    const pagina = Array.from({ length: 100 }, (_, i) => ({ number: i, emissionDate: "2026-09-10", state: "P", total: 1, coinId: "PESO" }));
    const api: ApiCapturada = {
      request: req("http://127.0.0.1/x", ""),
      async graphql<T>() {
        if (++n > 1000) throw new Error("bucle sin fin");
        return { getQuotesByCompany: { recordsTotal: 999999, error: null, data: pagina } } as T;
      },
    };
    const ctx = { maxFilas: 5000, red: { capturar: async () => api } } as never;
    const r = (await listarCotizaciones.ejecutar(ctx, {
      desde: "2026-09-01",
      hasta: "2026-09-30",
      estado: "todas",
      soloVencidas: false,
      conLineas: false,
      limite: 10,
    })) as { periodoIncompleto: boolean; limiteAplicado: boolean };
    expect(r.periodoIncompleto).toBe(true);
    expect(r.limiteAplicado).toBe(true);
    expect(n).toBe(100);
  });

  it.each([
    ["2026-09-10", "2026-09-10"],
    ["2026-09-10T03:00:00.000Z", "2026-09-10"],
    ["10-09-2026", "2026-09-10"],
    ["10/09/2026", "2026-09-10"],
    ["", undefined],
    ["septiembre", undefined],
  ])("fechaIso(%s)", (entrada, esperado) => {
    expect(fechaIso(entrada)).toBe(esperado);
  });

  it("calce de clientes: código y RUT exactos; nombre por palabras sin tildes", () => {
    const c = { codigo: "CLI-0001", nombre: "Ferretería Ejemplo Los Andes Ltda.", rut: "22.222.222-2" };
    expect(calceCliente(c, "cli-0001")).toBe(2);
    expect(calceCliente(c, "22222222-2")).toBe(2);
    expect(calceCliente(c, "222222222")).toBe(2);
    expect(calceCliente(c, "andes ferreteria")).toBe(1);
    expect(calceCliente(c, "andes sur")).toBe(0);
  });
});

describe("revisión independiente de 2A: sin «nada pendiente» falso", () => {
  /** API falsa de pedidos: 2 pedidos en curso y `getOrder` siempre con `type: "error"` (como el mock si no lo encuentra). */
  const apiPedidosSinDetalle = (): ApiCapturada => ({
    request: req("http://127.0.0.1/x", ""),
    async graphql<T>(q: string) {
      if (q.includes("getOrdersByCompany")) {
        return {
          getOrdersByCompany: {
            recordsTotal: 2,
            recordsFiltered: 2,
            error: null,
            data: [
              { number: "101", date: "2026-09-10", stateGroup: "in_progress", state: "A", total: 1, coinId: "PESO", clientId: "CLI-0001" },
              { number: "102", date: "2026-09-11", stateGroup: "in_progress", state: "A", total: 1, coinId: "PESO", clientId: "CLI-0001" },
            ],
          },
        } as T;
      }
      if (q.includes("getOrder(")) return { getOrder: { type: "error", message: "No se encontró el pedido", data: null } } as T;
      throw new Error(`consulta inesperada: ${q.slice(0, 40)}`);
    },
  });

  it("M1: pedidos_en_riesgo da error si el ERP no entrega el detalle de ningún pedido", async () => {
    const api = apiPedidosSinDetalle();
    const ctx = { maxFilas: 5000, red: { capturar: async () => api } } as never;
    await expect(
      pedidosEnRiesgo.ejecutar(ctx, { soloProblemas: false, limite: 300, alDia: "2026-09-30" } as never),
    ).rejects.toMatchObject({ subcodigo: "respuesta_api_inesperada" });
  });

  it("M1: listar_pedidos marca los pedidos sin detalle y no los descarta con soloConPendiente", async () => {
    const api = apiPedidosSinDetalle();
    const ctx = { maxFilas: 5000, red: { capturar: async () => api } } as never;
    const r = (await listarPedidos.ejecutar(ctx, {
      desde: "2026-09-01",
      hasta: "2026-09-30",
      estado: "en_curso",
      incluirAnulados: false,
      conLineas: true,
      soloConPendiente: true,
      limite: 100,
    })) as { pedidos: Array<{ numero: string; lineasNoDisponibles?: true }>; pedidosSinLineas: number };
    expect(r.pedidosSinLineas).toBe(2);
    expect(r.pedidos.map((p) => [p.numero, p.lineasNoDisponibles])).toEqual([
      ["102", true],
      ["101", true],
    ]);
  });

  it("M2: un pedido sin fecha comprometida al que le falta algo entra en soloProblemas", () => {
    // Sin fecha, el empate va por número: el 1 se lleva la única unidad de stock y al 2 le falta todo.
    const filas = cruzarArticulo("ART-0001", [{ pedido: 1, pendiente: 1 }, { pedido: 2, pendiente: 10 }], 1, [], "2026-09-30");
    const cubierto = filas.find((f) => f.pedido === 1)!;
    const conFaltante = filas.find((f) => f.pedido === 2)!;
    expect([cubierto.estado, cubierto.faltante]).toEqual(["sin_fecha", 0]);
    expect([conFaltante.estado, conFaltante.faltante]).toEqual(["sin_fecha", 10]);
    expect(esProblema(cubierto)).toBe(false);
    expect(esProblema(conFaltante)).toBe(true);
  });

  it("B1: cotizaciones no corta antes de tiempo si el servidor no respeta el orden, y no incluye fechas ilegibles", async () => {
    const data = [
      { number: 1, emissionDate: "2026-08-01", state: "P", total: 1, coinId: "PESO" },
      { number: 2, emissionDate: "2026-09-10", state: "P", total: 1, coinId: "PESO" },
      { number: 3, emissionDate: "2026-09-12", state: "P", total: 1, coinId: "PESO" },
      { number: 4, emissionDate: "2019/01/01", state: "P", total: 1, coinId: "PESO" },
    ];
    const api: ApiCapturada = {
      request: req("http://127.0.0.1/x", ""),
      async graphql<T>() {
        return { getQuotesByCompany: { recordsTotal: data.length, error: null, data } } as T;
      },
    };
    const ctx = { maxFilas: 5000, red: { capturar: async () => api } } as never;
    const r = (await listarCotizaciones.ejecutar(ctx, {
      desde: "2026-09-01",
      hasta: "2026-09-30",
      estado: "todas",
      soloVencidas: false,
      conLineas: false,
      limite: 10,
    })) as { cotizaciones: Array<{ numero: string | number }>; filasSinFecha: number };
    expect(r.cotizaciones.map((c) => String(c.numero)).sort()).toEqual(["2", "3"]);
    expect(r.filasSinFecha).toBe(1);
  });
});

describe("segunda revisión independiente de 2A", () => {
  const cot = (number: number, emissionDate: string) => ({ number, emissionDate, state: "P", total: 1, coinId: "PESO" });
  /** Cotizaciones paginadas de a 100 según `start`, contando llamadas. */
  const apiCotizaciones = (paginas: Array<Array<ReturnType<typeof cot>>>) => {
    const llamadas = { n: 0 };
    const api: ApiCapturada = {
      request: req("http://127.0.0.1/x", ""),
      async graphql<T>(_q: string, v?: Record<string, unknown>) {
        llamadas.n++;
        const start = (v as { input: { start: number } }).input.start;
        return { getQuotesByCompany: { recordsTotal: null, error: null, data: paginas[start / 100] ?? [] } } as T;
      },
    };
    return { api, llamadas };
  };
  const pagina = (fecha: string, base: number) => Array.from({ length: 100 }, (_, i) => cot(base + i, fecha));
  const correr = async (api: ApiCapturada) =>
    (await listarCotizaciones.ejecutar({ maxFilas: 5000, red: { capturar: async () => api } } as never, {
      desde: "2026-09-01",
      hasta: "2026-09-30",
      estado: "todas",
      soloVencidas: false,
      conLineas: false,
      limite: 2000,
    })) as { cotizaciones: unknown[]; filasSinFecha: number; periodoIncompleto: boolean };

  it("B1: en orden desc corta en la primera página entera anterior a `desde`, sin recorrer hasta el tope", async () => {
    const { api, llamadas } = apiCotizaciones([pagina("2026-09-20", 0), pagina("2026-09-05", 100), pagina("2026-08-20", 200), pagina("2026-08-01", 300)]);
    const r = await correr(api);
    expect(r.cotizaciones).toHaveLength(200);
    expect(llamadas.n).toBe(3);
  });

  it("B1: si ya se vio el orden roto (una fecha más nueva después de una más vieja), no corta antes de tiempo", async () => {
    // Límite conocido: si el servidor viene en orden ascendente y su PRIMERA página entera es anterior
    // a `desde`, no hay cómo notarlo sin recorrer hasta el tope; se corta igual.
    const mezclada = [...pagina("2026-09-20", 0).slice(0, 50), ...pagina("2026-08-01", 50).slice(0, 49), cot(99, "2026-09-25")];
    const { api, llamadas } = apiCotizaciones([mezclada, pagina("2026-08-02", 100), pagina("2026-09-10", 200), [cot(999, "2026-09-11")]]);
    const r = await correr(api);
    expect(r.cotizaciones).toHaveLength(51 + 100 + 1);
    expect(llamadas.n).toBe(4);
  });

  it("N1: una página entera con fechas ilegibles no corta la búsqueda", async () => {
    const { api } = apiCotizaciones([pagina("2026-09-20", 0), pagina("2019/01/01", 100), pagina("2026-09-10", 200), []]);
    const r = await correr(api);
    expect(r.cotizaciones).toHaveLength(200);
    expect(r.filasSinFecha).toBe(100);
  });

  const apiPedido = (getOrder: unknown): ApiCapturada => ({
    request: req("http://127.0.0.1/x", ""),
    async graphql<T>() {
      return { getOrder } as T;
    },
  });
  const datos = (details: unknown[], deliveryStatus = "PENDING") => ({ number: 1, deliveryStatus, creationDate: null, expirationDate: null, details });
  const linea = (code: string, count: number, shippedAmount = 0) => ({ code, count, shippedAmount, invoicedAmount: 0 });

  it.each(["error", "ERROR", "Error", "fail", "warning"])("M1/N3: `type: %s` con data presente es sin detalle", async (type) => {
    expect(await leerLineas(apiPedido({ type, data: datos([linea("ART-0001", 5)]) }), 1)).toBeNull();
  });

  it("N3: un pedido PENDING o PARTIAL sin líneas es sin detalle; DELIVERED sin líneas no", async () => {
    expect(await leerLineas(apiPedido({ type: "success", data: datos([], "PENDING") }), 1)).toBeNull();
    expect(await leerLineas(apiPedido({ type: "success", data: datos([], "partial") }), 1)).toBeNull();
    expect(await leerLineas(apiPedido({ type: "success", data: datos([], "DELIVERED") }), 1)).toMatchObject({ lineas: [] });
  });

  it("N2: un pedido con más líneas que el tope se marca y no se descarta con soloConPendiente", async () => {
    const muchas = Array.from({ length: MAX_LINEAS_POR_PEDIDO + 1 }, (_, i) => linea(`ART-${i}`, 1, 1));
    muchas[MAX_LINEAS_POR_PEDIDO] = linea("ART-ULTIMA", 3, 0);
    const api: ApiCapturada = {
      request: req("http://127.0.0.1/x", ""),
      async graphql<T>(q: string) {
        if (q.includes("getOrdersByCompany")) {
          return {
            getOrdersByCompany: { recordsTotal: 1, recordsFiltered: 1, error: null, data: [{ number: "7", date: "2026-09-10", stateGroup: "in_progress", state: "A", total: 1, coinId: "PESO" }] },
          } as T;
        }
        return { getOrder: { type: "success", data: datos(muchas, "PARTIAL") } } as T;
      },
    };
    const r = (await listarPedidos.ejecutar({ maxFilas: 5000, red: { capturar: async () => api } } as never, {
      desde: "2026-09-01",
      hasta: "2026-09-30",
      estado: "en_curso",
      incluirAnulados: false,
      conLineas: true,
      soloConPendiente: true,
      limite: 100,
    })) as { pedidos: Array<{ numero: string; lineasTruncadas?: true; lineas?: unknown[] }> };
    expect(r.pedidos).toHaveLength(1);
    expect(r.pedidos[0]!.lineasTruncadas).toBe(true);
    expect(r.pedidos[0]!.lineas).toHaveLength(MAX_LINEAS_POR_PEDIDO);
  });
});

describe("forma inesperada: dice el campo y el tipo, nunca el valor", () => {
  it("ruta con índices colapsados, tipo esperado y tipo recibido", async () => {
    const { z } = await import("zod");
    const { formaInesperada } = await import("../../src/acciones/inventario/buscar-productos.js");
    const S = z.object({ a: z.object({ data: z.array(z.object({ n: z.union([z.string(), z.number()]), e: z.string().nullish() })) }) });
    const v = { a: { data: [{ n: "X1", e: "ok" }, { n: "VALOR-SECRETO", e: { f: "OTRO-SECRETO" } }] } };
    const r = S.safeParse(v);
    expect(r.success).toBe(false);
    const m = formaInesperada("prueba", r.error, v).message;
    expect(m).toContain("Campo: a.data[].e (se esperaba string, llegó object)");
    expect(m).not.toMatch(/SECRETO|X1/);
    const v2 = { a: { data: [{ n: true }] } };
    const m2 = formaInesperada("prueba", S.safeParse(v2).error, v2).message;
    expect(m2).toContain("a.data[].n");
    expect(m2).toContain("llegó boolean");
    const S3 = z.object({ t: z.union([z.number(), z.string().regex(/^-?\d+$/)]) });
    const v3 = { t: "$ 1.234.567,80" };
    const m3 = formaInesperada("prueba", S3.safeParse(v3).error, v3).message;
    expect(m3).toContain('llegó string, patrones "$ 9.9.9,dd"×1');
    expect(/patrones "([^"]*)"/.exec(m3)?.[1]).not.toMatch(/[0-8]/);
    expect(formaInesperada("prueba").message).toBe("La API de prueba cambió de forma (no coincide con lo esperado).");
  });
});

describe("monto de tabla de Ventas (formato real: prefijo de moneda, separador de miles por tabla)", () => {
  it("cotizaciones con coma de miles, pedidos con punto de miles y coma decimal; rechaza el separador ajeno", async () => {
    const { leerMontoTabla, MontoCotizacion, MontoPedido } = await import("../../src/acciones/ventas/comun.js");
    expect(leerMontoTabla("$ 150,000", ",")).toBe(150000);
    expect(leerMontoTabla("$ 1,234,567", ",")).toBe(1234567);
    expect(leerMontoTabla("US 5,250", ",")).toBe(5250);
    expect(leerMontoTabla("UF 12", ",")).toBe(12);
    expect(leerMontoTabla("-$ 1,000", ",")).toBe(-1000);
    expect(leerMontoTabla("$ 1.234.567", ".")).toBe(1234567);
    expect(leerMontoTabla("$ 980", ".")).toBe(980);
    expect(leerMontoTabla("US 1,234.50", ",")).toBe(1234.5);
    expect(leerMontoTabla("US$ 1.234,5678", ".")).toBe(1234.5678);
    expect(leerMontoTabla("US$ 12,25", ".")).toBe(12.25);
    for (const malo of ["$ 12,5", "$ 1.234,50", "$ 1,23,456", "", "abc", "- $ -5"]) expect(leerMontoTabla(malo, ",")).toBeUndefined();
    for (const malo of ["$ 1,234.50", "$ 12.5", "$ 1.23.456"]) expect(leerMontoTabla(malo, ".")).toBeUndefined();
    expect(MontoCotizacion.parse(42)).toBe(42);
    expect(MontoCotizacion.parse("$ 2,000")).toBe(2000);
    expect(MontoPedido.parse("$ 2.000")).toBe(2000);
    expect(MontoPedido.parse("$ 2,000")).toBe(2);
    expect(MontoPedido.safeParse("$ 2,000.5").success).toBe(false);
  });
});

describe("cotizaciones: cliente por clientCode y detalle con getQuote", () => {
  it("el cliente se reconoce por clientCode; sin él, por el RUT al inicio de clientId", async () => {
    const { esDelCliente } = await import("../../src/acciones/ventas/listar-cotizaciones.js");
    // Forma real: clientId = RUT pegado al nombre; clientCode = código del catálogo.
    expect(esDelCliente({ clientCode: "CLI-0001", clientId: "22.222.222-2Ferretería Ejemplo" }, "CLI-0001")).toBe(true);
    expect(esDelCliente({ clientCode: "CLI-0002", clientId: "22.222.222-2Ferretería Ejemplo" }, "CLI-0001", "22.222.222-2")).toBe(false);
    expect(esDelCliente({ clientCode: null, clientId: "22.222.222-2Ferretería Ejemplo" }, "CLI-0001", "22222222-2")).toBe(true);
    expect(esDelCliente({ clientCode: null, clientId: "33.333.333-3Otra Ejemplo" }, "CLI-0001", "22.222.222-2")).toBe(false);
    expect(esDelCliente({ clientCode: null, clientId: "22.222.222-2Ferretería Ejemplo" }, "CLI-0001")).toBe(false);
    // RUT exacto, no prefijo: 1.234.567-8 no es 12.345.678-9.
    expect(esDelCliente({ clientCode: null, clientId: "12.345.678-9Otra Ejemplo" }, "CLI-0001", "1.234.567-8")).toBe(false);
    expect(esDelCliente({ clientCode: null, clientId: "1.234.567-83M Ejemplo" }, "CLI-0001", "1234567-8")).toBe(true);
    expect(esDelCliente({ clientCode: null, clientId: "11.111.111-KEjemplo K" }, "CLI-0001", "11111111-k")).toBe(true);
    expect(esDelCliente({ clientCode: null, clientId: "Sin RUT Ejemplo" }, "CLI-0001", "1.234.567-8")).toBe(false);
    // En algunos clientes clientCode también es RUT pegado al nombre: se compara su RUT exacto.
    expect(esDelCliente({ clientCode: "22.222.222-2Ferretería Ejemplo", clientId: "22.222.222-2Ferretería Ejemplo" }, "22.222.222-2", "22.222.222-2")).toBe(true);
    expect(esDelCliente({ clientCode: "22.222.222-2Ferretería Ejemplo", clientId: "x" }, "CLI-0001", "22222222-2")).toBe(true);
    expect(esDelCliente({ clientCode: "2.222.222-2Otra Ejemplo", clientId: "x" }, "CLI-0001", "22.222.222-2")).toBe(false);
    expect(esDelCliente({ clientCode: "22.222.222-2Ferretería Ejemplo", clientId: "x" }, "CLI-0001")).toBe(false);
    // Un código con forma de sucursal no se toma como RUT: no mezcla sucursales.
    expect(esDelCliente({ clientCode: "22.222.222-2-1", clientId: "22.222.222-2Ferretería Ejemplo" }, "22.222.222-2", "22.222.222-2")).toBe(false);
  });

  it("codigoDeFila: el código, o solo el RUT si viene pegado al nombre", async () => {
    const { codigoDeFila } = await import("../../src/acciones/ventas/listar-cotizaciones.js");
    expect(codigoDeFila({ clientCode: "CLI-0001" })).toBe("CLI-0001");
    expect(codigoDeFila({ clientCode: "22.222.222-2" })).toBe("22.222.222-2");
    expect(codigoDeFila({ clientCode: "22.222.222-2Ferretería Ejemplo" })).toBe("22.222.222-2");
    expect(codigoDeFila({ clientCode: "11.111.111-KEjemplo K" })).toBe("11.111.111-K");
    expect(codigoDeFila({ clientCode: "22.222.222-23M Ejemplo" })).toBe("22.222.222-2");
    expect(codigoDeFila({ clientCode: "22.222.222-2-1" })).toBe("22.222.222-2-1");
    expect(codigoDeFila({ clientCode: "100-1A" })).toBe("100-1A");
    expect(codigoDeFila({ clientCode: null })).toBeUndefined();
  });

  it("un total ilegible en invoiced no tumba el listado de pedidos", async () => {
    const { RespuestaPedidos } = await import("../../src/acciones/ventas/comun.js");
    const fila = (total: unknown) => ({ getOrdersByCompany: { data: [{ number: "1", invoiced: [{ number: "9001", documentType: "", documentTypeId: "P", total }] }] } });
    for (const t of ["", "1e5", "1,5", " 5"]) {
      const r = RespuestaPedidos.safeParse(fila(t));
      expect(r.success).toBe(true);
      expect(r.data!.getOrdersByCompany.data![0]!.invoiced![0]!.total).toBeUndefined();
    }
    expect(RespuestaPedidos.safeParse(fila("1234.5")).data!.getOrdersByCompany.data![0]!.invoiced![0]!.total).toBe(1234.5);
  });

  const apiCotizacion = (getQuote: unknown): ApiCapturada => ({
    request: req("http://127.0.0.1/x", ""),
    async graphql<T>(q: string) {
      expect(q).toBe(CONSULTA_COTIZACION);
      return { getQuote } as T;
    },
  });

  it("un detalle con type de fallo, sin data o sin details es null (no 'sin líneas')", async () => {
    const { leerLineasCotizacion } = await import("../../src/acciones/ventas/listar-cotizaciones.js");
    const linea = { code: "ART-0001", name: "Perno Ejemplo", unit: "UN", count: 2, total: 100, isService: false };
    for (const tipo of ["error", "Fail", "FAILURE", " warning "]) {
      expect(await leerLineasCotizacion(apiCotizacion({ type: tipo, data: { details: [linea] } }), 1)).toBeNull();
    }
    expect(await leerLineasCotizacion(apiCotizacion({ type: "success", data: null }), 1)).toBeNull();
    expect(await leerLineasCotizacion(apiCotizacion({ type: "success", data: { details: null } }), 1)).toBeNull();
    expect(await leerLineasCotizacion(apiCotizacion(null), 1)).toBeNull();
    const ok = await leerLineasCotizacion(apiCotizacion({ type: "success", data: { details: [linea] } }), 1);
    expect(ok).toEqual({ lineasTruncadas: false, lineas: [{ codigo: "ART-0001", descripcion: "Perno Ejemplo", unidad: "UN", cantidad: 2, total: 100 }] });
  });

  it("trunca a MAX_LINEAS_POR_COTIZACION, corta los textos y no devuelve comentarios", async () => {
    const { leerLineasCotizacion, MAX_LINEAS_POR_COTIZACION } = await import("../../src/acciones/ventas/listar-cotizaciones.js");
    const muchas = Array.from({ length: MAX_LINEAS_POR_COTIZACION + 3 }, (_, i) => ({ code: `ART-${i}`, name: "x".repeat(500), count: 1, comment: "texto libre" }));
    const r = await leerLineasCotizacion(apiCotizacion({ type: "success", data: { details: muchas } }), 1);
    expect(r?.lineasTruncadas).toBe(true);
    expect(r?.lineas).toHaveLength(MAX_LINEAS_POR_COTIZACION);
    expect(r!.lineas[0]!.descripcion!.length).toBeLessThanOrEqual(201);
    expect(JSON.stringify(r)).not.toContain("texto libre");
  });

  it("una forma inesperada del detalle da error con el campo, no un monto inventado", async () => {
    const { leerLineasCotizacion } = await import("../../src/acciones/ventas/listar-cotizaciones.js");
    await expect(leerLineasCotizacion(apiCotizacion({ type: "success", data: { details: [{ code: "A", count: "$ 1,5" }] } }), 1)).rejects.toThrow(
      /detalle de cotización.*details\[\]\.count/,
    );
  });

  it("el mock rechaza un getQuote sin folio o con otra acción", () => {
    expect(() => resolverInventario("cotizaciones", CONSULTA_COTIZACION, { input: { action: 0 } })).toThrow(ErrorConsultaMock);
    expect(() => resolverInventario("cotizaciones", CONSULTA_COTIZACION, { input: { folio: 1001, action: 1 } })).toThrow(ErrorConsultaMock);
    expect(resolverInventario("cotizaciones", CONSULTA_COTIZACION, { input: { folio: 1003, action: 0 } })).toMatchObject({ getQuote: { type: "error" } });
  });
});
