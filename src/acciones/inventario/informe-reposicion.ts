/**
 * `inventario_informe_reposicion`: Informe de reposición (bajo stock) (Inventario › Mis Informes). Solo lectura de datos.
 * Usa `generarInformeReposicion` de la API de informes; flujo común en `mis-informes.ts`.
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
  filtrosArticulo,
  generarInforme,
  opcionesSalida,
  validarRango,
} from "./mis-informes.js";

export default definirAccion({
  nombre: "inventario_informe_reposicion",
  titulo: "Informe de reposición (bajo stock)",
  descripcion: "Informe Reposición por bajo stock, según el saldo actual: qué artículos hay que reponer. Úsala para \"¿qué tengo que comprar?\". Es la única variante verificada contra el ERP (bajo stock, saldo actual)." + NOTA_INFORME,
  dominio: "inventario",
  modo: "lectura",
  generaEnErp: true,
  generacion: "angular-graphql",
  pantalla: PANTALLA_MIS_INFORMES,
  entrada: z.object({
    hasta: Fecha.describe("Fecha de corte (AAAA-MM-DD)"),
    desde: Fecha.optional().describe("Fecha inicial (AAAA-MM-DD), opcional"),
    ...filtrosArticulo,
    ...opcionesSalida,
  }),
  salida: SalidaInforme,
  ejemplos: [{ entrada: { hasta: "2026-09-30" }, descripcion: "Qué reponer al cierre de septiembre" }],
  // Código ficticio: en el ERP real lo esperable es 0 filas; verifica el flujo y la forma.
  entradaVerificacion: { hasta: "2026-09-30", articulos: ["ART-0001"], limite: 5 },
  timeoutMs: 12 * 60_000,
  async ejecutar(ctx, e) {
    if (e.desde && e.hasta) validarRango(e.desde, e.hasta);
    return generarInforme(ctx, {
      campo: "generarInformeReposicion",
      tipoInput: "InputInformeReposicion",
      input: {
        filtroArticulo: filtroArticulo(e),
        // Únicos valores verificados contra el ERP real (captura de la pantalla, 2026-11).
        tipoReposicion: "BAJO_STOCK",
        criterioReposicion: "SALDO_ACTUAL",
        fechaDesde: e.desde ?? null,
        fechaHasta: e.hasta,
      },
      limite: e.limite,
      desdeFila: e.desdeFila,
      incluirSubtotales: e.incluirSubtotales,
    });
  },
});
