/**
 * `inventario_informe_inventario`: Informe de inventario (stock valorizado) (Inventario › Mis Informes). Solo lectura de datos.
 * Usa `generarInformeInventario` de la API de informes; flujo común en `mis-informes.ts`.
 * Esquema y verificación contra el ERP real en `docs/ficha-inventario.md`.
 */
import { z } from "zod";
import { definirAccion } from "../../nucleo/accion.js";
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
} from "./mis-informes.js";

export default definirAccion({
  nombre: "inventario_informe_inventario",
  titulo: "Informe de inventario (stock valorizado)",
  descripcion: "Informe Inventario: stock por artículo (y bodega o lote), valorizado si se pide. Úsala para \"¿cuánto inventario tengo y cuánto vale?\". Para un artículo puntual es más rápida inventario_consultar_stock." + NOTA_INFORME,
  dominio: "inventario",
  modo: "lectura",
  generaEnErp: true,
  generacion: "angular-graphql",
  pantalla: PANTALLA_MIS_INFORMES,
  entrada: z.object({
    modalidad: z.enum(["SALDO_INVENTARIO", "TOMA_INVENTARIO"]).default("SALDO_INVENTARIO").describe("Saldo de inventario o planilla de toma"),
    agrupamiento: z.enum(["BODEGA", "LOTES"]).default("BODEGA").describe("Agrupar por bodega o por lotes"),
    nivel: z.enum(["RESUMIDO", "DETALLADO"]).default("RESUMIDO").describe("RESUMIDO o DETALLADO"),
    mostrarStockCero: z.boolean().default(false).describe("Incluir artículos con stock cero"),
    mostrarValorizacion: z.boolean().default(true).describe("Incluir la valorización"),
    estadoArticulo: z.enum(["TODOS", "ACTIVOS", "INACTIVOS"]).default("TODOS").describe("Artículos activos, inactivos o todos"),
    ...filtrosBodega,
    ...filtrosArticulo,
    ...opcionesSalida,
  }),
  salida: SalidaInforme,
  ejemplos: [{ entrada: { mostrarValorizacion: true }, descripcion: "Inventario valorizado de todas las bodegas" }],
  // Código ficticio: en el ERP real lo esperable es 0 filas; verifica el flujo y la forma.
  entradaVerificacion: { articulos: ["ART-0001"], limite: 5 },
  timeoutMs: 12 * 60_000,
  async ejecutar(ctx, e) {
    return generarInforme(ctx, {
      campo: "generarInformeInventario",
      tipoInput: "InputInformeInventario",
      input: {
        modalidad: e.modalidad,
        filtroBodega: filtroBodega(e.bodegas),
        filtroArticulo: filtroArticulo(e),
        mostrarStockCero: e.mostrarStockCero,
        agrupamiento: e.agrupamiento,
        nivelPresentacion: e.nivel,
        estadoArticulo: e.estadoArticulo,
        mostrarValorizacion: e.mostrarValorizacion,
      },
      limite: e.limite,
      desdeFila: e.desdeFila,
      incluirSubtotales: e.incluirSubtotales,
    });
  },
});
