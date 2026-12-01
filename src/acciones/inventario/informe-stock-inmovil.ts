/**
 * `inventario_informe_stock_inmovil`: Informe de stock inmóvil (Inventario › Mis Informes). Solo lectura de datos.
 * Usa `generarInformeStockInmovil` de la API de informes; flujo común en `mis-informes.ts`.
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
  nombre: "inventario_informe_stock_inmovil",
  titulo: "Informe de stock inmóvil",
  descripcion: "Informe Stock Inmóvil: artículos que no tuvieron ventas (o compras) en un período, con su stock (el ERP también lista los que tienen stock 0). Úsala para \"¿qué tengo parado en bodega desde enero?\". Rango máximo: 366 días. " +
    "El ERP calcula este stock a su manera y en algunos artículos no coincide con el informe de inventario: para cuánto stock hay, usa inventario_informe_inventario." +
    NOTA_INFORME,
  dominio: "inventario",
  modo: "lectura",
  generaEnErp: true,
  generacion: "angular-graphql",
  pantalla: PANTALLA_MIS_INFORMES,
  entrada: z.object({
    desde: Fecha.describe("Fecha inicial (AAAA-MM-DD)"),
    hasta: Fecha.describe("Fecha final (AAAA-MM-DD), máximo 366 días después"),
    criterio: z.enum(["VENTAS", "COMPRAS"]).default("VENTAS").describe("Inmóvil por falta de ventas o de compras"),
    ...filtrosBodega,
    ...filtrosArticulo,
    ...opcionesSalida,
  }),
  salida: SalidaInforme,
  ejemplos: [{ entrada: { desde: "2026-01-01", hasta: "2026-09-30" }, descripcion: "Lo que no se vendió en lo que va del año" }],
  // Código ficticio: en el ERP real lo esperable es 0 filas; verifica el flujo y la forma.
  entradaVerificacion: { desde: "2026-09-01", hasta: "2026-09-30", articulos: ["ART-0001"], limite: 5 },
  timeoutMs: 12 * 60_000,
  async ejecutar(ctx, e) {
    validarRango(e.desde, e.hasta);
    return generarInforme(ctx, {
      campo: "generarInformeStockInmovil",
      tipoInput: "InputInformeStockInmovil",
      input: {
        filtroBodega: filtroBodega(e.bodegas),
        filtroArticulo: filtroArticulo(e),
        fechaDesde: e.desde,
        fechaHasta: e.hasta,
        criterioMovimiento: e.criterio,
      },
      limite: e.limite,
      desdeFila: e.desdeFila,
      incluirSubtotales: e.incluirSubtotales,
      // En la cuenta real el ERP ignora filtroArticulo en este informe: se filtra también aquí.
      filtrarArticulos: { articulos: e.articulos, articuloDesde: e.articuloDesde, articuloHasta: e.articuloHasta },
    });
  },
});
