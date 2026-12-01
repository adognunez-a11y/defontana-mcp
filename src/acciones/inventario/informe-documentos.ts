/**
 * `inventario_informe_documentos`: Informe de documentos de inventario (Inventario › Mis Informes). Solo lectura de datos.
 * Usa `generarInformeDocumentos` de la API de informes; flujo común en `mis-informes.ts`.
 * Esquema y verificación contra el ERP real en `docs/ficha-inventario.md`.
 */
import { z } from "zod";
import { definirAccion } from "../../nucleo/accion.js";
import { Fecha } from "../../nucleo/parseo.js";
import {
  NOTA_INFORME,
  PANTALLA_MIS_INFORMES,
  SalidaInforme,
  filtroArticulo,
  filtroBodega,
  filtrosArticulo,
  filtrosBodega,
  generarInforme,
  opcionesSalida,
  validarRango,
} from "./mis-informes.js";

export default definirAccion({
  nombre: "inventario_informe_documentos",
  titulo: "Informe de documentos de inventario",
  descripcion: "Informe Documentos de inventario: cada movimiento (entradas, salidas, traspasos, ajustes) con sus líneas por artículo, entre dos fechas. Úsala para \"¿a qué costo salió cada salida de este artículo?\". Rango máximo: 366 días." + NOTA_INFORME,
  dominio: "inventario",
  modo: "lectura",
  generaEnErp: true,
  generacion: "angular-graphql",
  pantalla: PANTALLA_MIS_INFORMES,
  entrada: z.object({
    desde: Fecha.describe("Fecha inicial (AAAA-MM-DD)"),
    hasta: Fecha.describe("Fecha final (AAAA-MM-DD), máximo 366 días después"),
    estado: z.enum(["TODOS", "PENDIENTES", "APROBADOS"]).default("TODOS").describe("Estado de los movimientos"),
    mostrarNulos: z.boolean().default(false).describe("Incluir documentos nulos"),
    excluirCostos: z.boolean().default(false).describe("Excluir los costos del informe"),
    orden: z.enum(["FECHA", "DOCUMENTO"]).default("FECHA").describe("Orden del informe"),
    ...filtrosBodega,
    ...filtrosArticulo,
    ...opcionesSalida,
  }),
  salida: SalidaInforme,
  ejemplos: [{ entrada: { desde: "2026-09-01", hasta: "2026-09-30", articulos: ["ART-0001"] }, descripcion: "Movimientos de un artículo en septiembre" }],
  // Código ficticio: en el ERP real lo esperable es 0 filas; verifica el flujo y la forma.
  entradaVerificacion: { desde: "2026-09-01", hasta: "2026-09-07", articulos: ["ART-0001"], limite: 5 },
  timeoutMs: 12 * 60_000,
  async ejecutar(ctx, e) {
    validarRango(e.desde, e.hasta);
    return generarInforme(ctx, {
      campo: "generarInformeDocumentos",
      tipoInput: "InputInformeDocumentos",
      input: {
        filtroBodega: filtroBodega(e.bodegas),
        filtroArticulo: filtroArticulo(e),
        fechaDesde: e.desde,
        fechaHasta: e.hasta,
        estadoMovimiento: e.estado,
        mostrarNulos: e.mostrarNulos,
        excluirCostos: e.excluirCostos,
        orden: e.orden,
      },
      limite: e.limite,
      desdeFila: e.desdeFila,
      incluirSubtotales: e.incluirSubtotales,
    });
  },
});
