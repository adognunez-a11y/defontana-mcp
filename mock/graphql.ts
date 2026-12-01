/**
 * Resolvers GraphQL del mock, por módulo y por `operationName`.
 *
 * No es un motor GraphQL: cada operación conocida devuelve un objeto con la
 * misma forma que pide la acción (los campos de selección se ignoran). Una
 * operación desconocida responde con `errors`, igual que AppSync.
 *
 * Para conectar una acción nueva: agrega aquí `modulo → operationName → resolver`
 * que lea su fixture con `leerFixture()`. La URL del módulo es `POST /graphql/<modulo>`.
 */
import { leerFixture, normalizarRut, normalizarTexto } from "./fixtures.js";

export type Variables = Record<string, unknown>;
export type Resolver = (variables: Variables) => unknown;

// ---------------------------------------------------------------- documentos

interface DocumentoFixture {
  tipo: "venta" | "compra";
  tipoSii: number;
  folio: number;
  fechaEmision: string;
  rutFicha: string;
  nombreFicha: string;
  montoNeto: number;
  montoExento: number;
  montoIva: number;
  montoTotal: number;
  saldo: number;
  estadoSii: string;
}

function listarDocumentos(tipo: "venta" | "compra", v: Variables) {
  const { documentos } = leerFixture<{ documentos: DocumentoFixture[] }>("ventas/listar-facturas/documentos.json");
  const desde = typeof v.desde === "string" ? v.desde : "0000-00-00";
  const hasta = typeof v.hasta === "string" ? v.hasta : "9999-99-99";
  const rut = typeof v.rut === "string" && v.rut ? normalizarRut(v.rut) : null;
  const soloPendientes = v.soloPendientes === true;
  const limite = Math.min(Math.max(Number(v.limite ?? 50) || 50, 1), 1000);
  const filtrados = documentos
    .filter((d) => d.tipo === tipo)
    .filter((d) => d.fechaEmision >= desde && d.fechaEmision <= hasta)
    .filter((d) => !rut || normalizarRut(d.rutFicha) === rut)
    .filter((d) => !soloPendientes || d.saldo > 0)
    .sort((a, b) => a.fechaEmision.localeCompare(b.fechaEmision) || a.folio - b.folio);
  return { getDocumentos: { items: filtrados.slice(0, limite).map(({ tipo: _t, ...resto }) => resto), total: filtrados.length } };
}

// ----------------------------------------------------------------- artículos

interface ArticulosFixture {
  bodegas: Array<{ idBodega: string; nombreBodega: string }>;
  articulos: Array<{
    codigo: string;
    descripcion: string;
    unidad: string;
    categoria: string;
    costoVigente: number;
    stock: Record<string, number>;
  }>;
}

const articulos = () => leerFixture<ArticulosFixture>("inventario/hipotesis-articulos/articulos.json");

function buscarArticulos(v: Variables) {
  const filtro = normalizarTexto(typeof v.filtro === "string" ? v.filtro : "");
  const tamano = Math.min(Math.max(Number(v.tamano ?? 50) || 50, 1), 100);
  const pagina = Math.max(Number(v.pagina ?? 1) || 1, 1);
  const todos = articulos().articulos.filter(
    (a) => !filtro || normalizarTexto(a.codigo) === filtro || normalizarTexto(a.descripcion).includes(filtro),
  );
  const items = todos
    .slice((pagina - 1) * tamano, pagina * tamano)
    .map(({ stock: _s, ...resto }) => resto);
  return { getArticulos: { items, total: todos.length, pagina, tamano } };
}

function stockArticulos(v: Variables) {
  const codigos = Array.isArray(v.codigos) ? v.codigos.map(String) : [];
  const { bodegas, articulos: lista } = articulos();
  return {
    getStockArticulos: codigos.flatMap((codigo) => {
      const a = lista.find((x) => x.codigo === codigo);
      if (!a) return [];
      return [
        {
          codigo,
          bodegas: bodegas.map((b) => ({ idBodega: b.idBodega, nombreBodega: b.nombreBodega, stock: a.stock[b.idBodega] ?? 0 })),
        },
      ];
    }),
  };
}

// ------------------------------------------------------------------ registro

export const resolvers: Record<string, Record<string, Resolver>> = {
  ventas: {
    ListarDocumentos: (v) => listarDocumentos("venta", v),
    // Nombres reales hipotéticos documentados en coordinacion/ciclo6-navegacion.md (ciclo 6): el mock
    // también los sirve, para el e2e que prueba que `ventas_listar_facturas` los captura igual que
    // "getDocumentos" (ver `src/acciones/ventas/listar-facturas.ts`, `esApiDocumentos`).
    listSaleDocuments: (v) => ({ listSaleDocuments: listarDocumentos("venta", v).getDocumentos }),
    getSalesByCompany: (v) => ({ getSalesByCompany: listarDocumentos("venta", v).getDocumentos }),
  },
  compras: { ListarDocumentos: (v) => listarDocumentos("compra", v) },
  inventario: { BuscarArticulos: buscarArticulos, StockArticulos: stockArticulos },
};
