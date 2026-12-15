/**
 * Índice explícito de acciones (criterio 3): un import estático por acción.
 * No hay autodescubrimiento por sistema de archivos; `test/unit/registro.test.ts`
 * falla si un archivo de `src/acciones/**` no está acá.
 *
 * Para agregar una acción:
 *   import consultarStock from "./inventario/consultar-stock.js";
 *   export const acciones = [consultarStock, ...];
 *
 * La v1.0 publicó inventario (`coordinacion/DIRECTIVA-ETAPA1-INVENTARIO.md`); la v1.1 suma la
 * entrega 2A de Ventas (`coordinacion/DIRECTIVA-ETAPA2-VENTAS.md`). Contabilidad, reportes y las
 * hipótesis viejas de ventas siguen en reserva en `test/ayudas/reserva/`.
 */
import type { AccionCualquiera } from "../nucleo/accion.js";

import buscarProductos from "./inventario/buscar-productos.js";
import consultarStock from "./inventario/consultar-stock.js";
import consultarCostos from "./inventario/consultar-costos.js";
import listarMovimientos from "./inventario/listar-movimientos.js";
import listarPendientesRecepcion from "./inventario/listar-pendientes-recepcion.js";
// Inventario › Mis Informes (flujo común en ./inventario/mis-informes.js).
import informeArticulos from "./inventario/informe-articulos.js";
import informeDocumentos from "./inventario/informe-documentos.js";
import informeInventario from "./inventario/informe-inventario.js";
import informeLotes from "./inventario/informe-lotes.js";
import informeMayorAuxiliar from "./inventario/informe-mayor-auxiliar.js";
import informeReposicion from "./inventario/informe-reposicion.js";
import informeSobreStock from "./inventario/informe-sobre-stock.js";
import informeStockInmovil from "./inventario/informe-stock-inmovil.js";
// Ventas, entrega 2A (código común en ./ventas/comun.js y el cruce en ./ventas/cruce-riesgo.js).
import buscarClientes from "./ventas/buscar-clientes.js";
import listarCotizaciones from "./ventas/listar-cotizaciones.js";
import listarPedidos from "./ventas/listar-pedidos.js";
import pedidosEnRiesgo from "./ventas/pedidos-en-riesgo.js";

export const acciones: AccionCualquiera[] = [
  buscarProductos,
  consultarStock,
  consultarCostos,
  listarMovimientos,
  listarPendientesRecepcion,
  informeDocumentos,
  informeMayorAuxiliar,
  informeInventario,
  informeReposicion,
  informeLotes,
  informeSobreStock,
  informeStockInmovil,
  informeArticulos,
  buscarClientes,
  listarCotizaciones,
  listarPedidos,
  pedidosEnRiesgo,
];

/** Acciones de prueba: solo con --entorno mock y DEFONTANA_MCP_ACCIONES_PRUEBA=1. */
export { accionesDePrueba } from "./prueba.js";
