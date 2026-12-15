/**
 * `demo`: levanta el Defontana SIMULADO (mock en 127.0.0.1), corre las
 * acciones de inventario y de ventas por el núcleo real (Playwright contra el mock) y
 * muestra tablas. Nada de lo que imprime es real: todo sale de `mock/fixtures/`.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Writable } from "node:stream";
import { AVISO_NO_AFILIACION, resolverConfiguracion } from "../../nucleo/config.js";
import { formatoClp } from "../../nucleo/parseo.js";
import { crearLogger } from "../../nucleo/redaccion.js";
import type { Resultado } from "../../nucleo/ejecutor.js";
import { montar, type ArrancadorMock, type CargadorCredencialesMock } from "../montaje.js";
import { tabla } from "../formato.js";

export const BANNER_DEMO = "DATOS FICTICIOS — modo demo";
export const EMPRESA_DEMO = "Comercial Ejemplo SpA · 11.111.111-1";

/** Lo que pregunta el demo (mismos valores que el guion de la demo). */
export const CONSULTAS_DEMO = {
  productos: { texto: "perno" },
  movimientos: { desde: "2026-09-01", hasta: "2026-09-30" },
  pedidos: { desde: "2026-09-01", hasta: "2026-09-30", soloConPendiente: true },
} as const;

/** Ruta para mostrar en pantalla sin el usuario ni el temporal ("~/…", "$TMPDIR/…"). */
export function rutaParaMostrar(ruta: string): string {
  const prefijos: Array<[string, string]> = [
    [os.tmpdir(), "$TMPDIR"],
    [os.homedir(), "~"],
  ];
  for (const [p, alias] of prefijos) {
    for (const base of [p, path.resolve(p)]) {
      if (ruta === base || ruta.startsWith(base + path.sep)) return alias + ruta.slice(base.length);
    }
  }
  return ruta;
}

/** Tamaño del video de `--grabar` (solo el viewport, 16:9). */
export const VIDEO_DEMO = { ancho: 1200, alto: 675 } as const;

export interface OpcionesDemo {
  ver?: boolean;
  /** El demo es solo mock: cualquier otro valor se rechaza (y con `--grabar` también). */
  entorno?: string;
  /** Directorio donde guardar el video (.webm) del navegador. Solo en mock. */
  grabar?: string;
  /** Sin `--sin-cliente` además imprime cómo conectar un agente al mock. */
  sinCliente?: boolean;
}

export interface DepsDemo {
  salida: Writable;
  errores: Writable;
  arrancadorMock?: ArrancadorMock;
  credencialesMock?: CargadorCredencialesMock;
}

interface Articulo {
  codigo: string;
  descripcion: string;
  unidad: string;
  stockTotal: number;
  porBodega: Array<{ bodega: string; stock: number }>;
}
interface Costo {
  codigo: string;
  costoVigente?: number;
  ultimaCompra?: { precio?: number; fecha?: string; documento?: { tipo: string; folio: string } };
}
interface LineaOc {
  codigo: string;
  oc: { serie: string; numero: string };
  proveedor: { nombre?: string };
  fechaEsperada?: string;
  saldo: number;
}
interface Movimiento {
  tipo: string;
  folio: string;
  fecha: string;
  tipoMovimiento?: string;
  bodegaOrigen?: { nombre: string };
  bodegaDestino?: { nombre: string };
  total?: number;
}
interface PedidoVenta {
  numero: string;
  fecha?: string;
  cliente: { nombre?: string };
  estado: { texto: string };
  monto: number;
  moneda: string;
  porDespachar?: number;
  lineas?: Array<{ entrega?: string; porDespachar: number }>;
}

/** Monto de un pedido para la tabla: pesos sin decimales, otras monedas con su código. */
function montoPedido(monto: number, moneda: string): string {
  return moneda === "PESO" ? formatoClp(monto) : `${moneda} ${monto.toLocaleString("es-CL", { maximumFractionDigits: 2 })}`;
}

export async function comandoDemo(op: OpcionesDemo, deps: DepsDemo): Promise<number> {
  const out = (t = "") => deps.salida.write(t + "\n");
  const inicio = Date.now();
  // Antes de imprimir o crear nada: el demo (y su grabación) solo existen contra el simulado.
  if (op.entorno !== undefined && op.entorno !== "mock") {
    deps.errores.write(
      op.grabar !== undefined
        ? `Error: demo --grabar solo se permite con el Defontana simulado (--entorno mock); recibido --entorno ${op.entorno}. No se grabó nada.\n`
        : `Error: el demo solo corre contra el Defontana simulado (--entorno mock); recibido --entorno ${op.entorno}.\n`,
    );
    return 1;
  }
  if (op.grabar !== undefined && !op.grabar.trim()) {
    deps.errores.write("Error: --grabar necesita un directorio de destino.\n");
    return 1;
  }
  out(`=== ${BANNER_DEMO} · ${EMPRESA_DEMO} ===`);
  out(AVISO_NO_AFILIACION);
  out("Todo lo que sigue es inventado y sale de un Defontana simulado en 127.0.0.1.");
  out();

  // Sesión del mock en un directorio temporal: el demo no toca tu configuración.
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "defontana-mcp-demo-"));
  const env: NodeJS.ProcessEnv = { ...process.env, DEFONTANA_MCP_DIR: dir };
  delete env.DEFONTANA_MCP_URL_BASE;
  delete env.DEFONTANA_MCP_ACCIONES_PRUEBA;
  delete env.DEFONTANA_PERMITIR_ESCRITURA;
  const config = resolverConfiguracion({ entorno: "mock", ver: op.ver }, env);
  // Segunda barrera: aunque algo cambiara arriba, nunca se graba fuera del mock.
  if (op.grabar !== undefined && config.entorno !== "mock") {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    deps.errores.write("Error: demo --grabar solo se permite con el Defontana simulado (--entorno mock).\n");
    return 1;
  }
  const dirVideo = op.grabar !== undefined ? path.resolve(op.grabar) : undefined;
  if (dirVideo) await fs.mkdir(dirVideo, { recursive: true });
  const m = montar(config, {
    log: crearLogger({ nivel: "aviso", destino: deps.errores }),
    arrancadorMock: deps.arrancadorMock,
    credencialesMock: deps.credencialesMock,
    video: dirVideo ? { dir: dirVideo, ...VIDEO_DEMO } : undefined,
  });

  const fallo = (r: Resultado) => {
    if (r.estado === "error") deps.errores.write(`Error en ${r.accion}: ${r.codigo}: ${r.mensaje}\n`);
    else deps.errores.write(`Respuesta inesperada de ${r.accion}: ${r.estado}\n`);
    return 1;
  };

  let grabado = false;
  try {
    const p = CONSULTAS_DEMO.productos;
    out(`> inventario_buscar_productos ${JSON.stringify(p)}`);
    const r2 = await m.ejecutor.ejecutar("inventario_buscar_productos", p);
    if (r2.estado !== "ok") return fallo(r2);
    const d2 = r2.datos as { articulos: Articulo[]; truncado: boolean };
    out(`Stock de "${p.texto}" por bodega (${d2.articulos.length} artículos):`);
    out(
      tabla(
        d2.articulos.map((a) => ({
          Código: a.codigo,
          Descripción: a.descripcion,
          Stock: `${a.stockTotal} ${a.unidad}`,
          "Por bodega": a.porBodega.map((b) => `${b.bodega} ${b.stock}`).join(" · "),
        })),
      ),
    );
    if (d2.truncado) out("(resultado truncado)");
    out();

    const codigos = d2.articulos.map((a) => a.codigo);
    if (codigos.length) {
      const c = { codigos };
      out(`> inventario_consultar_costos ${JSON.stringify(c)}`);
      const r3 = await m.ejecutor.ejecutar("inventario_consultar_costos", c);
      if (r3.estado !== "ok") return fallo(r3);
      const d3 = r3.datos as { costos: Costo[] };
      out("Costo vigente y última compra:");
      const clp = (n?: number) => (n == null ? "" : formatoClp(n)).padStart(9);
      out(
        tabla(
          d3.costos.map((x) => ({
            Código: x.codigo,
            "Costo vigente": clp(x.costoVigente),
            "Última compra": clp(x.ultimaCompra?.precio),
            Fecha: x.ultimaCompra?.fecha ?? "",
            Documento: x.ultimaCompra?.documento ? `${x.ultimaCompra.documento.tipo} ${x.ultimaCompra.documento.folio}` : "",
          })),
        ),
      );
      out();

      out(`> inventario_listar_pendientes_recepcion ${JSON.stringify(c)}`);
      const r4 = await m.ejecutor.ejecutar("inventario_listar_pendientes_recepcion", c);
      if (r4.estado !== "ok") return fallo(r4);
      const d4 = r4.datos as { lineas: LineaOc[]; totalPorRecibir: number };
      out(`En camino (OC pendientes de recepción, ${d4.lineas.length} líneas):`);
      out(
        tabla(
          d4.lineas.map((l) => ({
            Código: l.codigo,
            OC: `${l.oc.serie} ${l.oc.numero}`,
            Proveedor: l.proveedor.nombre ?? "",
            Llega: l.fechaEsperada ?? "",
            "Por recibir": String(l.saldo).padStart(5),
          })),
        ),
      );
      out(`Total por recibir: ${d4.totalPorRecibir}`);
      out();
    }

    const mv = CONSULTAS_DEMO.movimientos;
    out(`> inventario_listar_movimientos ${JSON.stringify(mv)}`);
    const r5 = await m.ejecutor.ejecutar("inventario_listar_movimientos", mv);
    if (r5.estado !== "ok") return fallo(r5);
    const d5 = r5.datos as { movimientos: Movimiento[]; truncado: boolean };
    out(`Movimientos de inventario de septiembre 2026 (${d5.movimientos.length} documentos):`);
    out(
      tabla(
        d5.movimientos.map((x) => ({
          Fecha: x.fecha,
          Documento: `${x.tipo} ${x.folio}`,
          Movimiento: x.tipoMovimiento ?? "",
          Bodegas: [x.bodegaOrigen?.nombre, x.bodegaDestino?.nombre].filter(Boolean).join(" → "),
          Total: (x.total == null ? "" : formatoClp(x.total)).padStart(9),
        })),
      ),
    );
    if (d5.truncado) out("(resultado truncado)");
    out();

    const pv = CONSULTAS_DEMO.pedidos;
    out(`> ventas_listar_pedidos ${JSON.stringify(pv)}`);
    const r6 = await m.ejecutor.ejecutar("ventas_listar_pedidos", pv);
    if (r6.estado !== "ok") return fallo(r6);
    const d6 = r6.datos as { pedidos: PedidoVenta[] };
    out(`Pedidos de venta de septiembre 2026 con algo por despachar (${d6.pedidos.length}):`);
    out(
      tabla(
        d6.pedidos.map((x) => {
          const entregas = (x.lineas ?? []).filter((l) => l.porDespachar > 0 && l.entrega).map((l) => l.entrega!).sort();
          return {
            Pedido: x.numero,
            Fecha: x.fecha ?? "",
            Cliente: x.cliente.nombre ?? "",
            Estado: x.estado.texto,
            Monto: montoPedido(x.monto, x.moneda).padStart(11),
            "Por despachar": String(x.porDespachar ?? "").padStart(5),
            Entrega: entregas[0] ?? "",
          };
        }),
      ),
    );
    out();

    if (!op.sinCliente) {
      out("Conecta tu agente al mismo Defontana simulado:");
      out("  claude mcp add defontana-demo -- npx -y defontana-mcp mcp --entorno mock");
      out();
    }
    out(`Listo en ${((Date.now() - inicio) / 1000).toFixed(1)} s · ${BANNER_DEMO}`);
    grabado = true;
    return 0;
  } catch (e) {
    deps.errores.write(`Error en el demo: ${e instanceof Error ? e.message : String(e)}\n`);
    return 1;
  } finally {
    await m.cerrar();
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    if (dirVideo && grabado) {
      const videos = (await fs.readdir(dirVideo).catch(() => [] as string[])).filter((n) => n.endsWith(".webm"));
      out(`Video del navegador (${VIDEO_DEMO.ancho}×${VIDEO_DEMO.alto}, solo el viewport): ${videos.length} archivo(s) .webm en ${rutaParaMostrar(dirVideo)}`);
    }
  }
}
