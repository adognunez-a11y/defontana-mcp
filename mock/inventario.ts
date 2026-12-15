/**
 * APIs de inventario del mock con la FORMA REAL de las consultas (etapa 1).
 * Fuente: `docs/ficha-inventario.md` (plantillas probadas en el ERP real).
 *
 * A diferencia de `mock/graphql.ts`, acá se responde por el CAMPO RAÍZ de la consulta
 * (`getArticulos`, `getStockBodegasArticulos`…), no por `operationName`: en el ERP real
 * el nombre de la operación lo elige el cliente y da lo mismo. Y se valida la firma:
 * si una acción pide un campo raíz o unos argumentos que no son los reales, el mock
 * responde con `errors`, igual que AppSync cuando la consulta no calza con el esquema.
 * Así un test verde significa "usa la API tal como existe", no "usa la API que imaginamos".
 *
 * Módulos (URL `POST /graphql/<modulo>` o `/appsync/<modulo>`):
 * - `inventario-cl`       → catálogo, costos y documentos de inventario
 * - `inventario-bodegas`  → stock total y por bodega
 * - `oc`                  → órdenes de compra (pendientes de recepción)
 * - `ov`, `cotizaciones`  → pedidos y cotizaciones de Ventas (etapa 2, `mock/ventas.ts`)
 *
 * `getClientes` (Ventas) vive en `inventario-cl`, como en el ERP real.
 */
import { ErrorConsultaMock, type ResolverCampo, type Variables } from "./consulta.js";
import { leerFixture } from "./fixtures.js";
import { CAMPOS_VENTAS, FIRMAS_VENTAS, getClientes, resolversVentas } from "./ventas.js";

export { ErrorConsultaMock, type Variables };

// ------------------------------------------------------------------ fixtures

interface Catalogo {
  tamanoPagina: number;
  /** `disponibleVta: false` = bodega que las APIs de stock no ven (en el ERP real, p. ej. la de producción). */
  bodegas: Array<{ code: string; name: string; disponibleVta: boolean }>;
  articulos: Array<{ IDArticulo: string; Descripcion: string; UniMed: string; PrecioVenta: number; stock: Record<string, number> }>;
}
const catalogo = () => leerFixture<Catalogo>("inventario/buscar-productos/catalogo.json");
const costos = () => leerFixture<{ costos: Array<Record<string, unknown> & { IDArticulo: string }> }>("inventario/consultar-costos/costos.json").costos;
const documentos = () =>
  leerFixture<{ documentos: Array<Record<string, unknown> & { date: string; folio: number }> }>("inventario/listar-movimientos/documentos.json").documentos;
const lineasOc = () =>
  leerFixture<{ lineas: Array<Record<string, unknown> & { IDArticulo: string; saldoPorRecibir: number; fechaRecepcionEsperada: string | null }> }>(
    "inventario/listar-pendientes-recepcion/lineas.json",
  ).lineas;

// ------------------------------------------------------------------ validación

const MAX_ARTICULOS = 200;

function listaArticulos(v: Variables, max = MAX_ARTICULOS): string[] {
  const input = v.input as { articulos?: unknown } | undefined;
  if (!input || !Array.isArray(input.articulos)) throw new ErrorConsultaMock("Variable 'input' inválida: falta articulos");
  if (input.articulos.length < 1 || input.articulos.length > max) throw new ErrorConsultaMock(`articulos: de 1 a ${max}`);
  return input.articulos.map(String);
}

/** Firma real del campo raíz (argumentos), tal como la usa la ficha. */
const FIRMAS: Record<string, RegExp> = {
  getArticulos: /getArticulos\(\s*nextToken:\s*\$nextToken\s*\)/,
  getStockArticulos: /getStockArticulos\(\s*input:\s*\$input\s*\)/,
  getStockBodegasArticulos: /getStockBodegasArticulos\(\s*input:\s*\$input\s*\)/,
  getBodegas: /getBodegas\s*\{/,
  getCostosArticulos: /getCostosArticulos\(\s*input:\s*\$input\s*\)/,
  getDocInventarioEmpresa: /getDocInventarioEmpresa\(\s*request:\s*\$request\s*\)/,
  getOCsPendientesRecepcionForInventory:
    /getOCsPendientesRecepcionForInventory\(\s*articuloId:\s*\$articuloId,\s*fechaHasta:\s*\$fechaHasta,\s*start:\s*\$start,\s*limit:\s*\$limit,\s*incluirSaldoCero:\s*\$incluirSaldoCero\s*\)/,
  ...FIRMAS_VENTAS,
};

/** Campos que la consulta NO puede pedir (no existen en el tipo real). */
const CAMPOS_REALES: Record<string, readonly string[]> = {
  getArticulos: ["totalRows", "nextToken", "items", "IDArticulo", "Descripcion", "UniMed", "PrecioVenta"],
  getStockArticulos: ["items", "IDArticulo", "stock"],
  getStockBodegasArticulos: [
    "items", "IDArticulo", "detailStock", "stowageWithStock", "stowageWithoutStock", "code", "name", "saleAvailable", "amount",
  ],
  getBodegas: ["items", "IDBodega", "Descripcion", "Activa", "DisponibleVta"],
  getCostosArticulos: [
    "items", "IDArticulo", "descripcion", "costoVigente", "precioUltimaCompra", "fechaUltimaCompra",
    "tipoDocCompra", "folioCompra", "tipoDocRef", "folioDocRef",
  ],
  getDocInventarioEmpresa: [
    "recordsTotal", "recordsFiltered", "error", "data", "folio", "correlative", "date", "documentTypeId",
    "documentTypeName", "originStowageId", "destinationStowageId", "bodegaOrigin", "bodegaDestination", "total",
    "mainCoin", "tipoMov", "statusDoc", "fiscalYear", "referenceType", "referenceFolio", "afectaCosto", "origin",
  ],
  getOCsPendientesRecepcionForInventory: [
    "total", "items", "fechaRecepcionEsperada", "serie", "numeroOC", "rutProveedor", "nombreProveedor",
    "nombreArticulo", "unidadMedida", "cantidadOrdenada", "cantidadRecibida", "cantidadDevuelta", "saldoPorRecibir",
  ],
  ...CAMPOS_VENTAS,
};

/** Campo raíz de la consulta (`query X(...) { campo(...) { ... } }`). */
export function campoRaiz(query: string): string | null {
  return /\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*[({]/.exec(query)?.[1] ?? null;
}

function validarSeleccion(campo: string, query: string) {
  const firma = FIRMAS[campo];
  if (firma && !firma.test(query)) throw new ErrorConsultaMock(`Argumentos inválidos para ${campo}`);
  const reales = CAMPOS_REALES[campo];
  if (!reales) return;
  const cuerpo = query.slice(query.indexOf(campo) + campo.length);
  const seleccion = cuerpo.slice(cuerpo.indexOf("{"));
  for (const nombre of seleccion.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []) {
    if (!reales.includes(nombre)) throw new ErrorConsultaMock(`Campo '${nombre}' no existe en el tipo de ${campo}`);
  }
}

// ------------------------------------------------------------------ resolvers

function getArticulos(v: Variables) {
  const { articulos, tamanoPagina } = catalogo();
  const inicio = typeof v.nextToken === "string" && v.nextToken ? Number(v.nextToken) : 0;
  if (!Number.isInteger(inicio) || inicio < 0) throw new ErrorConsultaMock("nextToken inválido");
  const fin = inicio + tamanoPagina;
  return {
    getArticulos: {
      totalRows: articulos.length,
      nextToken: fin < articulos.length ? String(fin) : null,
      items: articulos.slice(inicio, fin).map(({ stock: _s, ...a }) => a),
    },
  };
}

/**
 * Como el ERP real (sonda de la central, 2026-11-30): `getStockArticulos` y `getStockBodegasArticulos`
 * solo cuentan las bodegas disponibles para la venta, y `saleAvailable` viene como texto.
 */
const DISPONIBLE_VTA = "Disponible para la Venta";
function stockDe(id: string) {
  const { articulos, bodegas } = catalogo();
  const a = articulos.find((x) => x.IDArticulo === id);
  const vendibles = bodegas.filter((b) => b.disponibleVta);
  const fila = (b: (typeof bodegas)[number]) => ({ code: b.code, name: b.name, saleAvailable: DISPONIBLE_VTA, amount: a?.stock[b.code] ?? 0 });
  const porBodega = vendibles.filter((b) => (a?.stock[b.code] ?? 0) !== 0).map(fila);
  const sinStock = vendibles.filter((b) => (a?.stock[b.code] ?? 0) === 0).map(fila);
  return { porBodega, sinStock, total: porBodega.reduce((s, b) => s + b.amount, 0) };
}

function getStockArticulos(v: Variables) {
  return { getStockArticulos: { items: listaArticulos(v).map((id) => ({ IDArticulo: id, stock: stockDe(id).total })) } };
}

function getStockBodegasArticulos(v: Variables) {
  return {
    getStockBodegasArticulos: {
      items: listaArticulos(v).map((id) => {
        const s = stockDe(id);
        return { IDArticulo: id, detailStock: s.total, stowageWithStock: s.porBodega, stowageWithoutStock: s.sinStock };
      }),
    },
  };
}

function getCostosArticulos(v: Variables) {
  const ids = new Set(listaArticulos(v));
  const fecha = (v.input as { fecha?: unknown }).fecha;
  if (fecha !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(String(fecha))) throw new ErrorConsultaMock("fecha inválida");
  return { getCostosArticulos: { items: costos().filter((c) => ids.has(c.IDArticulo)) } };
}

interface Columna {
  name?: unknown;
  data?: unknown;
  searchable?: unknown;
  search?: { value?: unknown };
}

function getDocInventarioEmpresa(v: Variables) {
  const r = v.request as { start?: unknown; length?: unknown; columns?: Columna[] } | undefined;
  if (!r || !Array.isArray(r.columns)) throw new ErrorConsultaMock("Variable 'request' inválida");
  const start = Number(r.start ?? 0);
  const length = Number(r.length ?? 10);
  const fecha = r.columns.find((c) => c.name === "DateSearch" && c.data === "date");
  if (!fecha || fecha.searchable !== "true") {
    return { getDocInventarioEmpresa: { recordsTotal: 0, recordsFiltered: 0, error: "Falta el filtro de fecha", data: [] } };
  }
  const [desde, hasta] = String(fecha.search?.value ?? "").split("@");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(desde ?? "") || !/^\d{4}-\d{2}-\d{2}$/.test(hasta ?? "")) {
    return { getDocInventarioEmpresa: { recordsTotal: 0, recordsFiltered: 0, error: "Rango de fechas inválido", data: [] } };
  }
  const todos = documentos();
  const filtrados = todos
    .filter((d) => d.date.slice(0, 10) >= desde! && d.date.slice(0, 10) <= hasta!)
    .sort((a, b) => b.date.localeCompare(a.date) || b.folio - a.folio);
  return {
    getDocInventarioEmpresa: {
      recordsTotal: todos.length,
      recordsFiltered: filtrados.length,
      error: null,
      data: filtrados.slice(start, start + length),
    },
  };
}

function getOCsPendientesRecepcionForInventory(v: Variables) {
  if (typeof v.articuloId !== "string" || !v.articuloId) throw new ErrorConsultaMock("articuloId es obligatorio");
  const start = Number(v.start ?? 0);
  const limit = Number(v.limit ?? 50);
  const hasta = typeof v.fechaHasta === "string" ? v.fechaHasta : null;
  const todas = lineasOc()
    .filter((l) => l.IDArticulo === v.articuloId)
    .filter((l) => v.incluirSaldoCero === true || l.saldoPorRecibir > 0)
    .filter((l) => !hasta || (l.fechaRecepcionEsperada ?? "9999").slice(0, 10) <= hasta)
    .map(({ IDArticulo: _id, ...resto }) => resto);
  return { getOCsPendientesRecepcionForInventory: { total: todas.length, items: todas.slice(start, start + limit) } };
}

/** Lo que piden las pantallas al abrirse (y sirve de request para capturar el token). */
const pantalla = (campo: string, valor: unknown): ResolverCampo => () => ({ [campo]: valor });

export const resolversPorCampo: Record<string, Record<string, ResolverCampo>> = {
  "inventario-cl": {
    getArticulos,
    getCostosArticulos,
    getDocInventarioEmpresa,
    getClientes,
    checkAccessToInventario: pantalla("checkAccessToInventario", true),
  },
  "inventario-bodegas": {
    getStockArticulos,
    getStockBodegasArticulos,
    getBodegas: () => ({
      getBodegas: {
        items: catalogo().bodegas.map((b) => ({ IDBodega: b.code, Descripcion: b.name, Activa: true, DisponibleVta: b.disponibleVta })),
      },
    }),
  },
  oc: {
    getOCsPendientesRecepcionForInventory,
    queryOrdenesFiltered: pantalla("queryOrdenesFiltered", { items: [], total: 0 }),
  },
  ...resolversVentas,
};

/** Resuelve por campo raíz; `null` si el módulo no es de esta familia. Lanza `ErrorConsultaMock` si no calza. */
export function resolverInventario(modulo: string, query: string, variables: Variables): unknown {
  const mod = resolversPorCampo[modulo];
  if (!mod) return null;
  const campo = campoRaiz(query);
  const r = campo ? mod[campo] : undefined;
  if (!campo || !r) throw new ErrorConsultaMock(`Campo raíz desconocido en ${modulo}: ${campo ?? "(ninguno)"}`);
  validarSeleccion(campo, query);
  return r(variables);
}
