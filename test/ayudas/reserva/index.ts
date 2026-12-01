/**
 * Acciones en RESERVA: ventas, contabilidad y reportes (etapa 2) y la búsqueda de
 * productos escrita sobre una hipótesis de la API (`inventario_hipotesis_articulos`).
 *
 * No están en el registro de la v1.0, que publica solo inventario
 * (`coordinacion/DIRECTIVA-ETAPA1-INVENTARIO.md`). Se conservan acá porque
 * son las únicas que ejercitan partes del núcleo que siguen en el código
 * (pantallas ASP, exportes, menú con varias pantallas): los tests del núcleo
 * las montan explícitamente con `montarContraMock({ conReserva: true })` o
 * pasándolas en `acciones`. Corren solo contra el mock.
 */
import type { AccionCualquiera } from "../../../src/nucleo/accion.js";
import listarFacturas from "./ventas/listar-facturas.js";
import consultarSaldos from "./contabilidad/consultar-saldos.js";
import exportarReporte from "./reportes/exportar-reporte.js";
import hipotesisArticulos from "./inventario/hipotesis-articulos.js";

export { listarFacturas, consultarSaldos, exportarReporte, hipotesisArticulos };
export const accionesReserva: AccionCualquiera[] = [listarFacturas, consultarSaldos, exportarReporte, hipotesisArticulos];
