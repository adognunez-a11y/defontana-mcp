/**
 * e2e de la entrega 2A de Ventas contra el mock con forma real (mock/ventas.ts): clientes,
 * cotizaciones, pedidos y el cruce de pedidos en riesgo. Casos en mock/fixtures/ventas/comercial.json.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import buscarClientes from "../../../src/acciones/ventas/buscar-clientes.js";
import listarCotizaciones from "../../../src/acciones/ventas/listar-cotizaciones.js";
import listarPedidos from "../../../src/acciones/ventas/listar-pedidos.js";
import pedidosEnRiesgo from "../../../src/acciones/ventas/pedidos-en-riesgo.js";
import { datos, montarContraMock } from "../../ayudas/mock.js";

type Obj = Record<string, unknown>;
type Lista = Array<Obj>;

let e2e: Awaited<ReturnType<typeof montarContraMock>>;

beforeAll(async () => {
  e2e = await montarContraMock();
});
afterAll(async () => {
  await e2e?.cerrar();
});

const SEPTIEMBRE = { desde: "2026-09-01", hasta: "2026-09-30" };

describe("ventas_buscar_clientes (e2e)", { timeout: 90_000 }, () => {
  it("por nombre (varias páginas), por RUT con o sin puntos y por código", async () => {
    const sur = datos<{ clientes: Lista; totalCoincidencias: number }>(await e2e.ejecutar("ventas_buscar_clientes", { texto: "sur" }));
    expect(buscarClientes.salida.safeParse(sur).success).toBe(true);
    expect(sur.clientes).toEqual([
      { codigo: "CLI-0002", nombre: "Distribuidora Ejemplo Sur SpA", rut: "33.333.333-3" },
      { codigo: "CLI-0005", nombre: "Ferretería Ejemplo Sur Ltda." },
    ]);
    for (const texto of ["22.222.222-2", "22222222-2", "cli-0001"]) {
      const d = datos<{ clientes: Lista }>(await e2e.ejecutar("ventas_buscar_clientes", { texto }));
      expect(d.clientes.map((c) => c.codigo), texto).toEqual(["CLI-0001"]);
    }
    const tildes = datos<{ clientes: Lista }>(await e2e.ejecutar("ventas_buscar_clientes", { texto: "FERRETERIA" }));
    expect(tildes.clientes).toHaveLength(2);
  });

  it("límite", async () => {
    const d = datos<{ clientes: Lista; truncado: boolean; totalCoincidencias: number }>(
      await e2e.ejecutar("ventas_buscar_clientes", { texto: "ejemplo", limite: 2 }),
    );
    expect(d.clientes).toHaveLength(2);
    expect(d.totalCoincidencias).toBe(5);
    expect(d.truncado).toBe(true);
  });
});

describe("ventas_listar_cotizaciones (e2e)", { timeout: 90_000 }, () => {
  it("período, estados, convertidas, vencidas y totales por moneda", async () => {
    const d = datos<{ cotizaciones: Lista; resumen: Obj; totalesPorMoneda: Lista; totalFilas: number }>(
      await e2e.ejecutar("ventas_listar_cotizaciones", SEPTIEMBRE),
    );
    expect(listarCotizaciones.salida.safeParse(d).success).toBe(true);
    expect(d.cotizaciones.map((c) => c.numero)).toEqual(["1005", "1004", "1003", "1002", "1001"]);
    expect(d.cotizaciones[3]).toEqual({
      numero: "1002",
      fecha: "2026-09-05",
      vence: "2026-10-05",
      cliente: { codigo: "CLI-0002", nombre: "Distribuidora Ejemplo Sur SpA" },
      vendedor: "Vendedor Ejemplo Dos",
      estado: "aceptada",
      pedido: "502",
      monto: 42126,
      moneda: "PESO",
      vencida: false,
    });
    expect(d.resumen).toEqual({ pendientes: 3, aceptadas: 1, rechazadas: 1, otras: 0, convertidasEnPedido: 1, vencidas: 2 });
    expect(d.totalesPorMoneda).toEqual([
      { moneda: "PESO", total: 220626, cantidad: 4 },
      { moneda: "DOLAR", total: 1500.5, cantidad: 1 },
    ]);
  });

  it("filtros: pendientes vencidas y cliente", async () => {
    const venc = datos<{ cotizaciones: Lista }>(await e2e.ejecutar("ventas_listar_cotizaciones", { ...SEPTIEMBRE, soloVencidas: true }));
    expect(venc.cotizaciones.map((c) => c.numero)).toEqual(["1004", "1001"]);
    const cli = datos<{ cotizaciones: Lista }>(
      await e2e.ejecutar("ventas_listar_cotizaciones", { desde: "2026-08-01", hasta: "2026-09-30", cliente: "los andes" }),
    );
    expect(cli.cotizaciones.map((c) => c.numero)).toEqual(["1001", "1006"]);
  });

  it("conLineas: artículos de cada cotización (netos), por cliente; sin detalle queda marcado", async () => {
    const cli = datos<{ cotizaciones: Lista; cotizacionesSinLineas: number }>(
      await e2e.ejecutar("ventas_listar_cotizaciones", { desde: "2026-08-01", hasta: "2026-09-30", cliente: "CLI-0001", conLineas: true }),
    );
    expect(listarCotizaciones.salida.safeParse(cli).success).toBe(true);
    expect(cli.cotizaciones.map((c) => c.numero)).toEqual(["1001", "1006"]);
    expect(cli.cotizacionesSinLineas).toBe(0);
    expect(cli.cotizaciones[0]!.lineas).toEqual([
      { codigo: "ART-0001", descripcion: "Perno Ejemplo hexagonal 10 mm", unidad: "UN", cantidad: 100, total: 59000 },
      { codigo: "ART-0006", descripcion: "Tarugo Ejemplo nylon 8 mm", unidad: "UN", cantidad: 500, total: 35000 },
      { codigo: "SERV-01", descripcion: "Instalación Ejemplo", unidad: "UN", cantidad: 1.5, total: 6000, servicio: true },
    ]);
    // Las líneas son netas: por 1,19 dan el monto bruto del listado.
    const neto = (cli.cotizaciones[0]!.lineas as Lista).reduce((s, l) => s + (l.total as number), 0);
    expect(Math.round(neto * 1.19)).toBe(cli.cotizaciones[0]!.monto);
    expect(JSON.stringify(cli)).not.toContain("Comentario libre");

    const sep = datos<{ cotizaciones: Lista; cotizacionesSinLineas: number }>(
      await e2e.ejecutar("ventas_listar_cotizaciones", { ...SEPTIEMBRE, conLineas: true }),
    );
    const sinDetalle = sep.cotizaciones.find((c) => c.numero === "1003")!;
    expect(sinDetalle.lineasNoDisponibles).toBe(true);
    expect(sinDetalle.lineas).toBeUndefined();
    expect(sep.cotizacionesSinLineas).toBe(1);
    // Sin conLineas no se consulta el detalle.
    const sinOpcion = datos<{ cotizaciones: Lista }>(await e2e.ejecutar("ventas_listar_cotizaciones", SEPTIEMBRE));
    expect(sinOpcion.cotizaciones.every((c) => c.lineas === undefined && c.lineasNoDisponibles === undefined)).toBe(true);
    expect(sinOpcion).not.toHaveProperty("cotizacionesSinLineas");
  });

  it("cliente ambiguo: devuelve candidatos y no lista", async () => {
    const d = datos<{ cotizaciones: Lista; candidatosCliente: Lista }>(
      await e2e.ejecutar("ventas_listar_cotizaciones", { ...SEPTIEMBRE, cliente: "sur" }),
    );
    expect(d.cotizaciones).toEqual([]);
    expect(d.candidatosCliente.map((c) => c.codigo)).toEqual(["CLI-0002", "CLI-0005"]);
  });

  it("rechaza un período de más de un año", async () => {
    const r = await e2e.ejecutar("ventas_listar_cotizaciones", { desde: "2025-01-01", hasta: "2026-09-30" });
    expect(JSON.stringify(r)).toMatch(/366 días/);
  });
});

describe("ventas_listar_pedidos (e2e)", { timeout: 90_000 }, () => {
  it("en curso con líneas: pendiente por despachar, fecha por defecto y totales por moneda", async () => {
    const d = datos<{ pedidos: Lista; totalesPorMoneda: Lista; anuladosExcluidos: number }>(
      await e2e.ejecutar("ventas_listar_pedidos", SEPTIEMBRE),
    );
    expect(listarPedidos.salida.safeParse(d).success).toBe(true);
    expect(d.pedidos.map((p) => p.numero)).toEqual(["510", "507", "506", "505", "504", "503", "502", "501"]);
    const p503 = d.pedidos.find((p) => p.numero === "503")!;
    expect(p503).toMatchObject({
      fecha: "2026-09-18",
      cliente: { codigo: "CLI-0003", nombre: "Constructora Ejemplo Cordillera Ltda." },
      estado: { codigo: "PAR", texto: "Despacho parcial", grupo: "in_progress" },
      moneda: "PESO",
      reservaStock: false,
      estadoDespacho: "PARTIAL",
      porDespachar: 50,
      lineas: [{ codigo: "ART-0001", cantidad: 70, despachada: 20, facturada: 20, porDespachar: 50, porFacturar: 50, entrega: "2026-10-25", fechaPorDefecto: false }],
    });
    expect((d.pedidos.find((p) => p.numero === "505")!.lineas as Lista)[0]).toMatchObject({ entrega: "2026-09-25", fechaPorDefecto: true });
    expect((d.pedidos.find((p) => p.numero === "507")!.lineas as Lista)[0]).not.toHaveProperty("entrega");
    expect(d.totalesPorMoneda.find((t) => t.moneda === "DOLAR")).toEqual({ moneda: "DOLAR", total: 127.33, cantidad: 1 });
    expect(d.anuladosExcluidos).toBe(0);
  });

  it("todos: excluye anulados y lo dice; incluirAnulados los trae", async () => {
    const todos = datos<{ pedidos: Lista; anuladosExcluidos: number }>(
      await e2e.ejecutar("ventas_listar_pedidos", { ...SEPTIEMBRE, estado: "todos", conLineas: false }),
    );
    expect(todos.pedidos).toHaveLength(9);
    expect(todos.anuladosExcluidos).toBe(1);
    expect(todos.pedidos[0]).not.toHaveProperty("lineas");
    expect(todos.pedidos.find((p) => p.numero === "508")!.documentos).toEqual([
      { numero: "9002", tipo: "F.VTA AFECTA ELECT.", codigoTipo: "XFVAELECT", total: 2499 },
      { numero: "9003", tipo: "Prestación", codigoTipo: "P", total: 0 },
    ]);
    expect(todos.pedidos.find((p) => p.numero === "501")!.documentos).toEqual([
      { numero: "9001", tipo: "F.VTA AFECTA ELECT.", codigoTipo: "XFVAELECT", total: 4165 },
    ]);
    expect(todos.pedidos.find((p) => p.numero === "502")).not.toHaveProperty("documentos");
    const con = datos<{ pedidos: Lista }>(
      await e2e.ejecutar("ventas_listar_pedidos", { ...SEPTIEMBRE, estado: "todos", incluirAnulados: true, conLineas: false }),
    );
    expect(con.pedidos.map((p) => p.numero)).toContain("509");
    const anul = datos<{ pedidos: Lista }>(await e2e.ejecutar("ventas_listar_pedidos", { ...SEPTIEMBRE, estado: "anulados", conLineas: false }));
    expect(anul.pedidos.map((p) => p.numero)).toEqual(["509"]);
  });

  it("cliente y soloConPendiente; límite", async () => {
    const d = datos<{ pedidos: Lista }>(
      await e2e.ejecutar("ventas_listar_pedidos", { ...SEPTIEMBRE, cliente: "22.222.222-2", soloConPendiente: true }),
    );
    expect(d.pedidos.map((p) => [p.numero, p.porDespachar])).toEqual([
      ["505", 60],
      ["501", 100],
    ]);
    const lim = datos<{ pedidos: Lista; limiteAplicado: boolean }>(
      await e2e.ejecutar("ventas_listar_pedidos", { ...SEPTIEMBRE, conLineas: false, limite: 3 }),
    );
    expect(lim.pedidos).toHaveLength(3);
    expect(lim.limiteAplicado).toBe(true);
  });
});

describe("ventas_pedidos_en_riesgo (e2e, experimental)", { timeout: 180_000 }, () => {
  const AL_DIA = "2026-10-01";

  it("sin códigos: descubre los artículos de los pedidos en curso y reparte stock y OC", async () => {
    const d = datos<{ pedidos: Lista; resumen: Obj; articulosRevisados: number; bodegasNoIncluidas: Lista; experimental: boolean; advertencias: string[] }>(
      await e2e.ejecutar("ventas_pedidos_en_riesgo", { alDia: AL_DIA }),
    );
    expect(pedidosEnRiesgo.salida.safeParse(d).success).toBe(true);
    expect(d.experimental).toBe(true);
    expect(d.articulosRevisados).toBe(6);
    expect(d.resumen).toEqual({ cubierto: 1, a_tiempo: 1, en_riesgo: 3, sin_cobertura: 3, sin_fecha: 1 });
    expect(d.bodegasNoIncluidas).toEqual([{ codigo: "BOD-PRO", bodega: "Bodega Producción Ejemplo" }]);
    const fila = (pedido: number, codigo: string) => d.pedidos.find((p) => p.pedido === pedido && p.codigo === codigo);

    expect(fila(501, "ART-0001")).toMatchObject({ estado: "cubierto", cubre: [{ origen: "stock", cantidad: 100 }] });
    expect(fila(502, "ART-0001")).toMatchObject({
      estado: "a_tiempo",
      cubre: [{ origen: "stock", cantidad: 20 }, { origen: "OC 301", cantidad: 40, llega: "2026-10-15" }],
    });
    // Despacho parcial: solo lo pendiente (70 − 20). Una OC para varios pedidos y un pedido con dos OC.
    expect(fila(503, "ART-0001")).toMatchObject({
      estado: "en_riesgo",
      pendiente: 50,
      atrasoDias: 11,
      cubre: [{ origen: "OC 301", cantidad: 40 }, { origen: "OC 315", cantidad: 10, llega: "2026-11-05" }],
      cliente: { rut: "44.444.444-4", nombre: "Constructora Ejemplo Cordillera Ltda." },
    });
    expect(fila(504, "ART-0001")).toMatchObject({ estado: "sin_cobertura", faltante: 40, cubre: [{ origen: "OC 315", cantidad: 40 }] });
    // La bodega de producción no cuenta: 450 de 500.
    expect(fila(504, "ART-0003")).toMatchObject({ estado: "sin_cobertura", faltante: 50, cubre: [{ origen: "stock", cantidad: 450 }] });
    expect(fila(505, "ART-0004")).toMatchObject({ estado: "sin_cobertura", faltante: 15, fechaPorDefecto: true, comprometidoVencido: true });
    expect(fila(506, "ART-0007")).toMatchObject({ estado: "en_riesgo", ocVencida: true, cubre: [{ origen: "stock", cantidad: 35 }, { origen: "OC 322", cantidad: 15, ocVencida: true }] });
    expect(fila(507, "ART-0002")).toMatchObject({ estado: "sin_fecha", cubre: [{ origen: "stock", cantidad: 30 }] });
    expect(fila(510, "ART-0008")).toMatchObject({ estado: "en_riesgo", ocSinFecha: true, faltante: 0 });
    // Ni el anulado ni el completo son compromisos.
    expect(d.pedidos.some((p) => p.pedido === 509 || p.pedido === 508)).toBe(false);
    // Lo más grave primero.
    expect(d.pedidos[0]!.estado).toBe("sin_cobertura");
    expect(d.advertencias.join(" ")).toMatch(/experimental/i);
    expect(d.advertencias.join(" ")).toMatch(/fechaPorDefecto/);
  });

  it("códigos, soloProblemas y cliente (el reparto igual considera a todos)", async () => {
    const d = datos<{ pedidos: Lista; articulosRevisados: number }>(
      await e2e.ejecutar("ventas_pedidos_en_riesgo", { codigos: ["ART-0001"], alDia: AL_DIA, soloProblemas: true }),
    );
    expect(d.articulosRevisados).toBe(1);
    expect(d.pedidos.map((p) => [p.pedido, p.estado])).toEqual([
      [504, "sin_cobertura"],
      [503, "en_riesgo"],
    ]);
    const cli = datos<{ pedidos: Lista }>(
      await e2e.ejecutar("ventas_pedidos_en_riesgo", { codigos: ["ART-0001"], alDia: AL_DIA, cliente: "cordillera" }),
    );
    expect(cli.pedidos).toMatchObject([{ pedido: 503, estado: "en_riesgo", cubre: [{ origen: "OC 301", cantidad: 40 }, { origen: "OC 315", cantidad: 10 }] }]);
  });

  it("artículo sin pedidos pendientes: vacío y lo dice", async () => {
    const d = datos<{ pedidos: Lista; advertencias: string[] }>(
      await e2e.ejecutar("ventas_pedidos_en_riesgo", { codigos: ["ART-0006"], alDia: AL_DIA }),
    );
    expect(d.pedidos).toEqual([]);
    expect(d.advertencias.join(" ")).toMatch(/Ninguno de los artículos/);
  });
});
