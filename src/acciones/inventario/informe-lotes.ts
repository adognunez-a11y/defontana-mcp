/**
 * `inventario_informe_lotes`: Informe de lotes (Inventario › Mis Informes). Solo lectura de datos.
 * Usa `generarInformeLotesSeries` de la API de informes; flujo común en `mis-informes.ts`.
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
  nombre: "inventario_informe_lotes",
  titulo: "Informe de lotes",
  descripcion: "Informe Lotes y series, en su variante de lotes: stock y movimientos por lote. Úsala para \"¿qué lotes tengo de este artículo?\". La variante de series todavía no está verificada contra el ERP." + NOTA_INFORME,
  dominio: "inventario",
  modo: "lectura",
  generaEnErp: true,
  generacion: "angular-graphql",
  pantalla: PANTALLA_MIS_INFORMES,
  entrada: z.object({
    desde: Fecha.optional().describe("Fecha inicial (AAAA-MM-DD), opcional"),
    hasta: Fecha.optional().describe("Fecha final (AAAA-MM-DD), opcional"),
    ...filtrosBodega,
    ...filtrosArticulo,
    ...opcionesSalida,
  }),
  salida: SalidaInforme,
  ejemplos: [{ entrada: { articulos: ["ART-0001"] }, descripcion: "Lotes de un artículo" }],
  // Código ficticio: en el ERP real lo esperable es 0 filas; verifica el flujo y la forma.
  entradaVerificacion: { articulos: ["ART-0001"], limite: 5 },
  timeoutMs: 12 * 60_000,
  async ejecutar(ctx, e) {
    if (e.desde && e.hasta) validarRango(e.desde, e.hasta);
    return generarInforme(ctx, {
      campo: "generarInformeLotesSeries",
      tipoInput: "InputInformeLotesSeries",
      input: {
        filtroBodega: filtroBodega(e.bodegas),
        filtroArticulo: filtroArticulo(e),
        // Único valor verificado contra el ERP real (captura de la pantalla, 2026-11).
        tipoLoteSerie: "LOTES",
        lotes: null,
        fechaDesde: e.desde ?? null,
        fechaHasta: e.hasta ?? null,
        modo: null,
      },
      limite: e.limite,
      desdeFila: e.desdeFila,
      incluirSubtotales: e.incluirSubtotales,
    });
  },
});
