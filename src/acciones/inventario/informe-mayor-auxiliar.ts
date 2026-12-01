/**
 * `inventario_informe_mayor_auxiliar`: Informe Mayor Auxiliar de inventario (Inventario › Mis Informes). Solo lectura de datos.
 * Usa `generarInformeMayorAuxiliar` de la API de informes; flujo común en `mis-informes.ts`.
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
  nombre: "inventario_informe_mayor_auxiliar",
  titulo: "Informe Mayor Auxiliar de inventario",
  descripcion: "Mayor Auxiliar de inventario: por artículo, saldo anterior, entradas, salidas y saldo del período, en cantidad y en valor, con el costo unitario (PMP). Úsala para \"¿cuánto salió de cada artículo en el trimestre y a qué costo?\". Rango máximo: 366 días." + NOTA_INFORME,
  dominio: "inventario",
  modo: "lectura",
  generaEnErp: true,
  generacion: "angular-graphql",
  pantalla: PANTALLA_MIS_INFORMES,
  entrada: z.object({
    desde: Fecha.describe("Fecha inicial (AAAA-MM-DD)"),
    hasta: Fecha.describe("Fecha final (AAAA-MM-DD), máximo 366 días después"),
    nivel: z.enum(["RESUMIDO", "DETALLADO"]).default("RESUMIDO").describe("RESUMIDO (un total por artículo) o DETALLADO"),
    omitirSinMovimiento: z.boolean().default(false).describe("Omitir artículos sin movimiento en el período"),
    ...filtrosBodega,
    ...filtrosArticulo,
    ...opcionesSalida,
  }),
  salida: SalidaInforme,
  ejemplos: [{ entrada: { desde: "2026-07-01", hasta: "2026-09-30" }, descripcion: "Mayor Auxiliar del tercer trimestre" }],
  // Código ficticio: en el ERP real lo esperable es 0 filas; verifica el flujo y la forma.
  entradaVerificacion: { desde: "2026-09-01", hasta: "2026-09-30", articulos: ["ART-0001"], limite: 5 },
  timeoutMs: 12 * 60_000,
  async ejecutar(ctx, e) {
    validarRango(e.desde, e.hasta);
    return generarInforme(ctx, {
      campo: "generarInformeMayorAuxiliar",
      tipoInput: "InputInformeMayorAuxiliar",
      input: {
        filtroBodega: filtroBodega(e.bodegas),
        filtroArticulo: filtroArticulo(e),
        fechaDesde: e.desde,
        fechaHasta: e.hasta,
        nivelPresentacion: e.nivel,
        omitirSinMovimiento: e.omitirSinMovimiento,
      },
      limite: e.limite,
      desdeFila: e.desdeFila,
      incluirSubtotales: e.incluirSubtotales,
    });
  },
});
