/**
 * `inventario_informe_articulos`: Informe de artículos (Inventario › Mis Informes). Solo lectura de datos.
 * Usa `generarInformeArticulo` de la API de informes; flujo común en `mis-informes.ts`.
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
  nombre: "inventario_informe_articulos",
  titulo: "Informe de artículos",
  descripcion: "Informe Artículo: ficha de los artículos con su stock por bodega y, si se pide, sus costos. Úsala para un listado completo del maestro de artículos." + NOTA_INFORME,
  dominio: "inventario",
  modo: "lectura",
  generaEnErp: true,
  generacion: "angular-graphql",
  pantalla: PANTALLA_MIS_INFORMES,
  entrada: z.object({
    mostrarStockCero: z.boolean().default(false).describe("Incluir artículos con stock cero"),
    mostrarCostos: z.boolean().default(false).describe("Incluir costos"),
    ...filtrosBodega,
    ...filtrosArticulo,
    ...opcionesSalida,
  }),
  salida: SalidaInforme,
  ejemplos: [{ entrada: { mostrarCostos: true }, descripcion: "Todos los artículos con costos" }],
  // Código ficticio: en el ERP real lo esperable es 0 filas; verifica el flujo y la forma.
  entradaVerificacion: { articulos: ["ART-0001"], limite: 5 },
  timeoutMs: 12 * 60_000,
  async ejecutar(ctx, e) {
    return generarInforme(ctx, {
      campo: "generarInformeArticulo",
      tipoInput: "InputInformeArticulo",
      input: {
        filtroBodega: filtroBodega(e.bodegas),
        filtroArticulo: filtroArticulo(e),
        mostrarStockCero: e.mostrarStockCero,
        mostrarCostos: e.mostrarCostos,
      },
      limite: e.limite,
      desdeFila: e.desdeFila,
      incluirSubtotales: e.incluirSubtotales,
    });
  },
});
