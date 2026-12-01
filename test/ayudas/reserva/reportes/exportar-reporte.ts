/**
 * `reportes_exportar_reporte` (§6.4): exporta un informe del catálogo cerrado
 * a un archivo del usuario y devuelve solo la ruta y el número de filas (nunca
 * el contenido). Solo lectura del ERP.
 *
 * Catálogo de este ciclo: `libro_compras` y `libro_ventas` (pantalla ASP en
 * iframe, se exporta por formulario). Ciclo 12, P3: son DOS entradas de menú
 * distintas (Ventas y Compras) que abren el mismo formulario; el tipo lo pone el
 * link del menú, nunca un campo del formulario. El archivo se guarda tal como lo entrega
 * el ERP (`.xls` que en realidad es HTML), por defecto en la carpeta de
 * descargas de la config y nunca dentro de un repo git sin ignorar.
 */
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { z } from "zod";
import { definirAccion } from "../../../../src/nucleo/accion.js";
import { ErrorConCodigo } from "../../../../src/nucleo/ejecutor.js";
import { normalizarTexto } from "../../../../src/nucleo/parseo.js";
import { filasXlsHtml, montoXls, ubicarCabecera } from "../../../../src/nucleo/xls-html.js";
import { TIMEOUT_ACCION_ASP_MS } from "../../../../src/sesion/asp.js";

/** Catálogo cerrado: cada informe declara su pantalla, cómo se llena y cómo se cuentan sus filas. */
const CATALOGO = {
  libro_compras: { hash: "#/compras/libro-compras", archivo: "libro-compras" },
  libro_ventas: { hash: "#/ventas/libro-ventas", archivo: "libro-ventas" },
} as const;

const COLUMNAS_LIBRO = { folio: ["folio"], total: ["total"] } as const;

/** Carpeta o archivo destino → ruta absoluta del archivo. */
async function resolverDestino(destino: string | undefined, dirPorDefecto: string, nombre: string): Promise<string> {
  if (!destino) return path.join(dirPorDefecto, nombre);
  const expandido = destino === "~" || destino.startsWith("~/") ? path.join(os.homedir(), destino.slice(1)) : destino;
  if (!path.isAbsolute(expandido)) {
    throw new ErrorConCodigo("entrada_invalida", "`destino` debe ser una ruta absoluta (o empezar con ~/).");
  }
  const absoluto = path.resolve(expandido);
  // Nada de carpetas o archivos ocultos (~/.ssh, ~/.zshrc…): un prompt malicioso no debe poder pisarlos.
  // (La ruta resuelta, con symlinks, la revisa después `ctx.descargas.validar`.)
  if (absoluto.split(path.sep).some((c) => c.startsWith("."))) {
    throw new ErrorConCodigo("entrada_invalida", "`destino` no puede apuntar a carpetas o archivos ocultos (que empiezan con punto).");
  }
  const esCarpeta =
    /[/\\]$/.test(destino) || (await fs.stat(absoluto).then((s) => s.isDirectory(), () => false));
  if (esCarpeta) return path.join(absoluto, nombre);
  if (!/\.(xls|html?)$/i.test(absoluto)) {
    throw new ErrorConCodigo("entrada_invalida", "Si `destino` es un archivo, debe terminar en .xls o .html.");
  }
  return absoluto;
}

export default definirAccion({
  nombre: "reportes_exportar_reporte",
  titulo: "Exportar un informe a archivo",
  descripcion:
    "Exporta un informe del ERP a un archivo en el computador del usuario y devuelve la ruta y el número de filas " +
    "(no devuelve el contenido). Catálogo cerrado: `libro_compras` y `libro_ventas` (libro de compras o ventas de un mes). " +
    "El archivo es el `.xls` original del ERP (HTML que Excel abre). Por defecto se guarda en la carpeta de descargas " +
    "de defontana-mcp; con `destino` se elige otra carpeta o archivo. Nunca escribe dentro de un repositorio git sin ignorar. " +
    "Solo lectura del ERP. Para leer filas en la conversación usa las otras acciones.",
  dominio: "reportes",
  modo: "lectura",
  generacion: "asp",
  pantalla: "Contabilidad › Libros de compra y venta",
  // La descarga del libro espera hasta 180 s: el timeout de la acción debe ser mayor (ver `TIMEOUT_ACCION_ASP_MS`).
  timeoutMs: TIMEOUT_ACCION_ASP_MS,
  entrada: z.object({
    tipo: z.enum(["libro_compras", "libro_ventas"]).describe("Informe a exportar: libro_compras o libro_ventas"),
    periodo: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "debe tener formato AAAA-MM")
      .describe("Mes del libro (AAAA-MM)"),
    destino: z
      .string()
      .min(1)
      .optional()
      .describe("Carpeta o archivo destino, ruta absoluta o con ~/ (por defecto la carpeta de descargas de defontana-mcp)"),
  }),
  salida: z.object({
    ruta: z.string().describe("Ruta absoluta del archivo guardado"),
    filas: z.number().int().describe("Documentos (filas de datos) que trae el informe"),
    truncado: z.boolean().describe("Siempre false: el archivo trae el informe completo"),
  }),
  ejemplos: [{ entrada: { tipo: "libro_ventas", periodo: "2026-09" }, descripcion: "Libro de ventas de septiembre de 2026" }],
  entradaVerificacion: { tipo: "libro_ventas", periodo: "2026-09" },
  async ejecutar(ctx, { tipo, periodo, destino }) {
    const informe = CATALOGO[tipo];
    const [ano, mes] = periodo.split("-") as [string, string];
    const nombre = `${informe.archivo}-${periodo}.xls`;
    // Antes de tocar el ERP: la ruta debe ser válida.
    const pedida = await resolverDestino(destino, ctx.descargas.dir, nombre);
    // Con `destino` explícito, también sobre la ruta resuelta (symlinks): nada oculto ni en un repo sin ignorar.
    const opcionesGuardar = { rechazarOcultos: destino !== undefined };
    await ctx.descargas.validar(pedida, opcionesGuardar);

    // Ciclo 12, P3: el menú de ventas y el de compras llevan cada uno a su propia pantalla (y su
    // parámetro `WCE`); la acción no elige el tipo en el formulario.
    const f = await ctx.asp.abrir(informe.hash);
    // Todos los campos, siempre: el formulario recuerda la última selección. Ciclo 11, P2: el mes va
    // SIN cero a la izquierda (a diferencia de Balance, que usa nombres) y `localT`/`documT` son casillas
    // "todos los locales" / "todos los documentos": se marcan siempre (la acción no filtra por local ni tipo).
    await f.fijar({ ano, mes: String(Number(mes)), localT: true, documT: true });
    const descarga = await f.exportar();

    // Se cuentan las filas y se verifica el total del propio informe (sin devolver datos).
    const filas = filasXlsHtml(descarga.texto);
    const cab = ubicarCabecera(filas, COLUMNAS_LIBRO);
    if (!cab) {
      throw new ErrorConCodigo("fallo", "El libro exportado cambió de forma (no se encontró la cabecera).", "respuesta_api_inesperada");
    }
    let n = 0;
    let filasDeDatos = 0;
    let suma = 0;
    let totalInforme: number | null = null;
    for (const fila of filas.slice(cab.fila + 1)) {
      if (normalizarTexto(fila[0] ?? "").startsWith("total")) {
        totalInforme = montoXls(fila[cab.indice.total] ?? "");
        continue;
      }
      if (fila.some((c) => c.trim() !== "")) filasDeDatos++;
      if (!/^\d+$/.test((fila[cab.indice.folio] ?? "").trim())) continue;
      n++;
      suma += montoXls(fila[cab.indice.total] ?? "");
    }
    // Filas de datos sin ningún folio válido: el formato cambió (no es un mes vacío).
    if (filasDeDatos > 0 && n === 0) {
      throw new ErrorConCodigo(
        "fallo",
        "El libro exportado trae filas pero ninguna con un folio reconocible (¿cambió el formato?).",
        "informe_formato_inesperado",
      );
    }
    if (totalInforme !== null && totalInforme !== suma) {
      throw new ErrorConCodigo("fallo", "El libro exportado no coincide con su propia fila de totales.", "informe_no_cuadra");
    }

    // Nunca sobrescribe: si el nombre está ocupado (o lo ocupan entretanto) usa -1, -2…
    const ruta = await ctx.descargas.guardar(pedida, descarga.contenido, opcionesGuardar);
    ctx.log.info("informe exportado", { informe: tipo, filas: n, bytes: descarga.contenido.length });
    return { ruta, filas: n, truncado: false };
  },
});
