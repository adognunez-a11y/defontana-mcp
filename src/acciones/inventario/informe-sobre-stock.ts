/**
 * `inventario_informe_sobre_stock`: Informe de sobre stock (Inventario › Mis Informes). Solo lectura de datos.
 * Usa `generarInformeSobreStock` de la API de informes; flujo común en `mis-informes.ts`.
 * Esquema y verificación contra el ERP real en `docs/ficha-inventario.md`.
 */
import { z } from "zod";
import { definirAccion } from "../../nucleo/accion.js";
import {
  NOTA_INFORME,
  PANTALLA_MIS_INFORMES,
  SalidaInforme,
  filtroArticulo,
  filtrosArticulo,
  generarInforme,
  opcionesSalida,
} from "./mis-informes.js";

export default definirAccion({
  nombre: "inventario_informe_sobre_stock",
  titulo: "Informe de sobre stock",
  descripcion: "Informe Sobre Stock: artículos con más stock que su consumo de los últimos meses. Úsala para \"¿de qué tengo de más?\"." + NOTA_INFORME,
  dominio: "inventario",
  modo: "lectura",
  generaEnErp: true,
  generacion: "angular-graphql",
  pantalla: PANTALLA_MIS_INFORMES,
  entrada: z.object({
    meses: z.number().int().min(1).max(36).optional().describe("Meses de consumo a considerar (si no, el valor del ERP)"),
    ...filtrosArticulo,
    ...opcionesSalida,
  }),
  salida: SalidaInforme,
  ejemplos: [{ entrada: { meses: 6 }, descripcion: "Sobre stock contra el consumo de seis meses" }],
  // Código ficticio: en el ERP real lo esperable es 0 filas; verifica el flujo y la forma.
  entradaVerificacion: { articulos: ["ART-0001"], limite: 5 },
  timeoutMs: 12 * 60_000,
  async ejecutar(ctx, e) {
    return generarInforme(ctx, {
      campo: "generarInformeSobreStock",
      tipoInput: "InputInformeSobreStock",
      input: {
        filtroArticulo: filtroArticulo(e),
        ...(e.meses === undefined ? {} : { periodoMeses: e.meses }),
      },
      limite: e.limite,
      desdeFila: e.desdeFila,
      incluirSubtotales: e.incluirSubtotales,
    });
  },
});
