/**
 * API de Inventario › Mis Informes del mock, con la FORMA REAL (esquema de
 * `sls-inventario-informes-prod`, verificado en `docs/ficha-inventario.md`):
 * - `generarInforme<X>(input: Input<X>!)` valida el input (campos obligatorios y enums) y crea una
 *   operación PENDIENTE que queda COMPLETADO en la siguiente consulta;
 * - `getOperacionesInformes` lista las operaciones (sin `url` ni `s3Key`, como el real);
 * - `generarArchivoParteAsync(idOperacion, parte: "part1", formato: "excel", tipoInforme)` devuelve
 *   el id y deja el Excel en `<empresa>/<carpeta>/<id>/excel_completo.xlsx` (la carpeta sale del
 *   tipo, salvo LOTES Y SERIES → lotes-series y ARTICULOS → articulo, como el real);
 * - `getPresignedUrl(s3Key)` firma solo esa clave (con la empresa del token) y el GET `/s3/...`
 *   entrega el xlsx ficticio.
 * Datos ficticios en `mock/fixtures/inventario/mis-informes/`.
 */
import crypto from "node:crypto";
import { leerFixture } from "./fixtures.js";
import { ErrorConsultaMock, type Variables } from "./inventario.js";
import { xlsxDeFilas } from "./xlsx.js";

/** Empresa ficticia del token del mock (claim `company`). */
export const EMPRESA_MOCK = "123456789";

/** Token JWT ficticio (sin firma válida) con la empresa, como el de la pantalla real. */
export function tokenInformesMock(): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "none", typ: "JWT" })}.${b64({ company: EMPRESA_MOCK, sesion: crypto.randomBytes(8).toString("hex") })}.firma-mock`;
}

type Celda = string | number | boolean | null;

interface CatalogoMock {
  /** El informe Inventario ve TODAS las bodegas, también las que no son de venta. */
  bodegas: Array<{ code: string; name: string }>;
  articulos: Array<{ IDArticulo: string; Descripcion: string; UniMed: string; stock: Record<string, number> }>;
}

/** Filas del informe de Inventario: Código, Descripción, Bodega, Unidad, Stock, Costo Unitario, Valorización. */
function filasInventario(cat: CatalogoMock): Celda[][] {
  const costos = leerFixture<{ costos: Array<{ IDArticulo: string; costoVigente: number | null }> }>("inventario/consultar-costos/costos.json").costos;
  const costoDe = new Map(costos.map((c) => [c.IDArticulo, Number(c.costoVigente) || 0]));
  return cat.articulos.flatMap((a) =>
    cat.bodegas
      .filter((b) => (a.stock[b.code] ?? 0) > 0)
      .map((b) => {
        const stock = a.stock[b.code]!;
        const costo = costoDe.get(a.IDArticulo) ?? 0;
        return [a.IDArticulo, a.Descripcion, b.name, a.UniMed, stock, costo, Math.round(stock * costo)];
      }),
  );
}

/** Agrega tras las filas de cada artículo su fila "Total Artículo …" (columnas del informe Inventario). */
function conSubtotales(filas: Celda[][]): Celda[][] {
  const salida: Celda[][] = [];
  for (const [i, f] of filas.entries()) {
    salida.push(f);
    if (filas[i + 1]?.[0] === f[0]) continue;
    const delArticulo = filas.filter((x) => x[0] === f[0]);
    const suma = (c: number) => delArticulo.reduce((a, x) => a + (Number(x[c]) || 0), 0);
    salida.push([null, `Total Artículo ${String(f[0])}:`, null, f[3]!, suma(4), null, suma(6)]);
  }
  return salida;
}

/** Por informe: tipo GraphQL del input, `tipoInforme` del mock, campos obligatorios y fixture. */
const INFORMES: Record<string, { tipo: string; nombre: string; requeridos: string[]; fixture: string; total?: string; ignoraFiltroArticulo?: true }> = {
  generarInformeMayorAuxiliar: { tipo: "InputInformeMayorAuxiliar", nombre: "MAYOR AUXILIAR", requeridos: ["filtroBodega", "filtroArticulo", "fechaDesde", "fechaHasta", "nivelPresentacion"], fixture: "mayor-auxiliar", total: "Total" },
  generarInformeDocumentos: { tipo: "InputInformeDocumentos", nombre: "DOCUMENTOS", requeridos: ["filtroBodega", "filtroArticulo", "fechaDesde", "fechaHasta"], fixture: "documentos" },
  generarInformeInventario: { tipo: "InputInformeInventario", nombre: "INVENTARIO", requeridos: ["modalidad", "filtroBodega", "filtroArticulo", "agrupamiento", "nivelPresentacion"], fixture: "inventario" },
  generarInformeArticulo: { tipo: "InputInformeArticulo", nombre: "ARTICULOS", requeridos: ["filtroBodega", "filtroArticulo"], fixture: "articulo" },
  generarInformeStockInmovil: { tipo: "InputInformeStockInmovil", nombre: "STOCK INMOVIL", requeridos: ["filtroBodega", "filtroArticulo", "fechaDesde", "fechaHasta", "criterioMovimiento"], fixture: "stock-inmovil", total: "Total", ignoraFiltroArticulo: true },
  generarInformeSobreStock: { tipo: "InputInformeSobreStock", nombre: "SOBRE STOCK", requeridos: ["filtroArticulo"], fixture: "sobre-stock" },
  generarInformeReposicion: { tipo: "InputInformeReposicion", nombre: "REPOSICION", requeridos: ["filtroArticulo", "tipoReposicion", "fechaHasta"], fixture: "reposicion", total: "Total Reposición" },
  generarInformeLotesSeries: { tipo: "InputInformeLotesSeries", nombre: "LOTES Y SERIES", requeridos: ["filtroBodega", "filtroArticulo", "tipoLoteSerie"], fixture: "lotes" },
};

/** Valores de los enums del esquema real y de los textos verificados (Reposición, Lotes). */
const ENUMS: Record<string, readonly string[]> = {
  nivelPresentacion: ["RESUMIDO", "DETALLADO"],
  estadoMovimiento: ["TODOS", "PENDIENTES", "APROBADOS"],
  orden: ["FECHA", "DOCUMENTO"],
  modalidad: ["SALDO_INVENTARIO", "TOMA_INVENTARIO"],
  agrupamiento: ["BODEGA", "LOTES"],
  estadoArticulo: ["TODOS", "ACTIVOS", "INACTIVOS"],
  criterioMovimiento: ["VENTAS", "COMPRAS"],
  tipoReposicion: ["BAJO_STOCK"],
  criterioReposicion: ["SALDO_ACTUAL"],
  tipoLoteSerie: ["LOTES"],
};
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

function validarInput(campo: string, input: Record<string, unknown>) {
  const def = INFORMES[campo]!;
  for (const r of def.requeridos) if (input[r] === undefined || input[r] === null) throw new ErrorConsultaMock(`Falta ${r} en ${def.tipo}`);
  for (const [k, v] of Object.entries(input)) {
    if (ENUMS[k] && v !== null && !ENUMS[k]!.includes(String(v))) throw new ErrorConsultaMock(`Valor inválido para ${k}`);
    if (/^fecha/.test(k) && v !== null && !FECHA.test(String(v))) throw new ErrorConsultaMock(`AWSDate inválido en ${k}`);
  }
  const fb = input["filtroBodega"] as { tipo?: string; codigos?: unknown } | undefined;
  if (fb && !["TODAS", "SELECCION"].includes(String(fb.tipo))) throw new ErrorConsultaMock("TipoBodega inválido");
  const fa = input["filtroArticulo"] as { tipo?: string } | undefined;
  if (fa && !["TODOS", "RANGO", "SELECCION", "CATEGORIA"].includes(String(fa.tipo))) throw new ErrorConsultaMock("TipoArticulo inválido");
}

interface Operacion {
  idOperacion: string;
  tipoInforme: string;
  estado: "PENDIENTE" | "COMPLETADO";
  consultas: number;
  campo: string;
  input: Record<string, unknown>;
  archivo: boolean;
}

/** Estado de la API de informes de una instancia del mock. */
export function crearApiInformes() {
  const ops = new Map<string, Operacion>();
  const firmas = new Map<string, string>(); // firma → s3Key

  /** Como el ERP real: dos informes no guardan en la carpeta que sale de su tipoInforme. */
  const CARPETAS: Record<string, string> = { "LOTES Y SERIES": "lotes-series", ARTICULOS: "articulo" };
  const claveReal = (o: Operacion) =>
    `${EMPRESA_MOCK}/${CARPETAS[o.tipoInforme] ?? o.tipoInforme.toLowerCase().replace(/\s+/g, "-")}/${o.idOperacion}/excel_completo.xlsx`;

  function filasDe(op: Operacion): Celda[][] {
    const f = leerFixture<{ titulo: string; grupos?: Celda[]; columnas: Celda[]; datos: Celda[][] }>(
      `inventario/mis-informes/${INFORMES[op.campo]!.fixture}.json`,
    );
    const fa = op.input["filtroArticulo"] as { tipo?: string; codigos?: string[]; desde?: string; hasta?: string } | undefined;
    const fb = op.input["filtroBodega"] as { tipo?: string; codigos?: string[] } | undefined;
    const cat = leerFixture<CatalogoMock>("inventario/buscar-productos/catalogo.json");
    // El informe de Inventario sale del mismo catálogo y costos que las demás consultas: una fila por
    // artículo y bodega con stock, valorizada al costo vigente (0 si el artículo no tiene costo).
    const base = op.campo === "generarInformeInventario" ? filasInventario(cat) : f.datos;
    // SELECCION: solo los códigos (primera columna) de la lista. RANGO: entre desde y hasta, inclusive.
    // Como el real (batería 2026-11-30), Stock inmóvil ignora filtroArticulo.
    const porArticulo = (fila: Celda[]) =>
      INFORMES[op.campo]!.ignoraFiltroArticulo
        ? true
        : fa?.tipo === "SELECCION"
        ? (fa.codigos ?? []).includes(String(fila[0]))
        : fa?.tipo === "RANGO"
          ? String(fila[0]) >= String(fa.desde ?? "") && String(fila[0]) <= String(fa.hasta ?? "\uffff")
          : true;
    // Bodegas: si el informe trae la columna "Bodega", solo las elegidas (por código).
    const iBodega = f.columnas.indexOf("Bodega");
    const nombres = new Set(cat.bodegas.filter((x) => (fb?.codigos ?? []).includes(x.code)).map((x) => x.name));
    const porBodega = (fila: Celda[]) => fb?.tipo !== "SELECCION" || iBodega < 0 || nombres.has(String(fila[iBodega]));
    // "Días sin Movimiento" se cuenta hasta la fecha de corte pedida, no viene fijo.
    const iUltimo = f.columnas.indexOf("Último Movimiento");
    const iDias = f.columnas.indexOf("Días sin Movimiento");
    const corte = Date.parse(String(op.input["fechaHasta"] ?? ""));
    const conDias = (fila: Celda[]) => {
      const ultimo = Date.parse(String(fila[iUltimo]));
      if (iUltimo < 0 || iDias < 0 || Number.isNaN(corte) || Number.isNaN(ultimo)) return fila;
      return fila.map((c, i) => (i === iDias ? Math.max(0, Math.round((corte - ultimo) / 86_400_000)) : c));
    };
    const filtradas = base.filter((fila) => porArticulo(fila) && porBodega(fila)).map(conDias);
    // Como el real, el informe Inventario cierra cada artículo con un subtotal: Código y Bodega
    // vacías, "Total Artículo <código>:" en Descripción, la unidad en Unidad y sumas en los números.
    const datos = op.campo === "generarInformeInventario" ? conSubtotales(filtradas) : filtradas;
    // Como el real, Mayor Auxiliar, Stock inmóvil y Reposición cierran con una fila "Total": texto en la
    // primera celda, vacías las de texto y la suma en las numéricas (0 si no hay datos).
    const total: Celda[][] = INFORMES[op.campo]!.total
      ? [f.columnas.map((_, i) => (i === 0 ? INFORMES[op.campo]!.total! : base.some((d) => typeof d[i] === "number") ? filtradas.reduce((a, d) => a + (Number(d[i]) || 0), 0) : null))]
      : [];
    // Como el Excel real: título, membrete, una fila vacía, encabezados (con grupos si hay), datos y total.
    return [[f.titulo], ["Empresa:", "Comercial Ejemplo SpA"], [], ...(f.grupos ? [f.grupos] : []), f.columnas, ...datos, ...total];
  }

  return {
    /** POST /graphql/inventario-informes. `origen` arma la URL firmada. */
    resolver(query: string, variables: Variables, autorizacion: string, origen: string): unknown {
      const empresa = (() => {
        try {
          return String((JSON.parse(Buffer.from(autorizacion.split(".")[1] ?? "", "base64url").toString()) as { company?: unknown }).company);
        } catch {
          return "";
        }
      })();
      const raiz = /\{\s*([A-Za-z_]\w*)\s*[({]?/.exec(query)?.[1] ?? "";
      if (INFORMES[raiz]) {
        const def = INFORMES[raiz]!;
        if (!/^\s*mutation\b/.test(query)) throw new ErrorConsultaMock(`${raiz} es una mutation`);
        if (!new RegExp(`\\$input\\s*:\\s*${def.tipo}!`).test(query)) throw new ErrorConsultaMock(`El input de ${raiz} es ${def.tipo}!`);
        const input = variables["input"];
        if (!input || typeof input !== "object") throw new ErrorConsultaMock("Falta input");
        validarInput(raiz, input as Record<string, unknown>);
        const id = crypto.randomUUID();
        ops.set(id, { idOperacion: id, tipoInforme: def.nombre, estado: "PENDIENTE", consultas: 0, campo: raiz, input: input as Record<string, unknown>, archivo: false });
        return { [raiz]: { idOperacion: id, estado: "PENDIENTE", tipoInforme: def.nombre, fechaInicio: "2026-11-12T00:00:00Z", userId: "usuario-ejemplo" } };
      }
      if (raiz === "getOperacionesInformes") {
        // Solo los campos pedidos (como GraphQL): el real no trae url ni s3Key aunque se pidan.
        const pedidos = ["idOperacion", "tipoInforme", "estado", "totalFilas", "s3Key", "url", "error"].filter((c) => new RegExp(`\\b${c}\\b`).test(query));
        const lista = [...ops.values()].map((o) => {
          if (o.consultas++ >= 1) o.estado = "COMPLETADO";
          const todo: Record<string, unknown> = { idOperacion: o.idOperacion, tipoInforme: o.tipoInforme, estado: o.estado, totalFilas: 0, s3Key: null, url: null, error: null };
          return Object.fromEntries(pedidos.map((c) => [c, todo[c]]));
        });
        return { getOperacionesInformes: lista };
      }
      if (raiz === "generarArchivoParteAsync") {
        if (!/^\s*mutation\b/.test(query) || !/parte:\s*"part1"/.test(query) || !/formato:\s*"excel"/.test(query)) {
          throw new ErrorConsultaMock("generarArchivoParteAsync: parte/formato inválidos");
        }
        const op = ops.get(String(variables["idOperacion"]));
        if (!op || op.estado !== "COMPLETADO" || variables["tipoInforme"] !== op.tipoInforme) throw new ErrorConsultaMock("Operación inválida");
        op.archivo = true;
        return { generarArchivoParteAsync: op.idOperacion };
      }
      if (raiz === "getPresignedUrl") {
        const clave = String(variables["s3Key"] ?? "");
        const m = /^(\d+)\/([a-z0-9-]+)\/([\w-]+)\/[\w.-]+\.xlsx$/.exec(clave);
        const op = m ? ops.get(m[3]!) : undefined;
        if (!m || m[1] !== empresa || !op) throw new ErrorConsultaMock("Clave S3 inválida");
        // La URL se firma igual (como S3), pero solo la clave real del archivo lo entrega: con otra, 404.
        // Como S3: la URL firmada existe aunque el archivo no esté listo todavía (GET 404).
        const firma = crypto.randomBytes(12).toString("hex");
        firmas.set(firma, clave);
        return { getPresignedUrl: `${origen}/s3/${clave}?firma=${firma}` };
      }
      throw new ErrorConsultaMock(`Campo raíz desconocido en inventario-informes: ${raiz || "(ninguno)"}`);
    },

    /** GET /s3/<clave>?firma=…: el xlsx, o 403 (firma inválida) o 404 (archivo no pedido). */
    archivo(ruta: string, firma: string | null): { estado: number; cuerpo?: Buffer } {
      const clave = decodeURIComponent(ruta.replace(/^\/s3\//, ""));
      if (!firma || firmas.get(firma) !== clave) return { estado: 403 };
      const id = clave.split("/")[2] ?? "";
      const op = ops.get(id);
      if (!op?.archivo || clave !== claveReal(op)) return { estado: 404 };
      return { estado: 200, cuerpo: xlsxDeFilas(filasDe(op)) };
    },
  };
}
