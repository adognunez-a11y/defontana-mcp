/**
 * Flujo común de Inventario › Mis Informes (las 8 acciones `inventario_informe_*`).
 *
 * Como la pantalla: `generarInforme<X>` crea la operación, se espera en `getOperacionesInformes`
 * a que quede COMPLETADO, `generarArchivoParteAsync` pide el Excel y el archivo queda en S3 en
 * `<empresa>/<tipo-informe>/<idOperacion>/excel_completo.xlsx`; `getPresignedUrl` da la URL firmada.
 * La empresa sale del claim `company` del token que usa la propia pantalla (nunca se escribe en el
 * código). Las dos mutations están en la lista cerrada de `src/nucleo/informes.ts`: generan un
 * informe, no modifican datos. Verificado contra el ERP real: `docs/ficha-inventario.md`.
 */
import { z } from "zod";
import type { Contexto, RequestCapturada } from "../../nucleo/accion.js";
import { ErrorConCodigo } from "../../nucleo/ejecutor.js";
import { esUrlApiInformes } from "../../nucleo/informes.js";
import { limpiarCodigo, normalizarTexto } from "../../nucleo/parseo.js";
import { leerXlsx, tablaDesdeFilas, ErrorXlsx } from "../../nucleo/xlsx.js";
import { formaInesperada, resolverBodegasInforme } from "./buscar-productos.js";
import { CodigoArticulo } from "./consultar-stock.js";

export const HASH_MIS_INFORMES = "#/Inventario/Inventario/MisInformes";
export const PANTALLA_MIS_INFORMES = "Inventario › Mis Informes";

/** Request de la pantalla hacia la API de informes, con su token (loopback: solo la del mock). */
export const esApiInformes = (r: RequestCapturada, loopback = false) =>
  !!r.headers["authorization"] && (esUrlApiInformes(r.url) || (loopback && esUrlApiInformes(r.url, true)));

const MAX_CODIGOS = 100;
export const CodigoBodega = z.string().trim().min(1).max(100);

/** Filtros de bodega y artículo, comunes a casi todos los informes. */
export const filtrosBodega = {
  bodegas: z.array(CodigoBodega).min(1).max(MAX_CODIGOS).optional().describe("Bodegas por código o nombre (sin esto: todas). Incluye las que no son de venta, como producción; una bodega que no existe da error"),
};
export const filtrosArticulo = {
  articulos: z.array(CodigoArticulo).min(1).max(MAX_CODIGOS).optional().describe("Códigos de artículo (sin esto: todos)"),
  articuloDesde: CodigoArticulo.optional().describe("Rango de códigos: desde (va con articuloHasta)"),
  articuloHasta: CodigoArticulo.optional().describe("Rango de códigos: hasta (va con articuloDesde)"),
};
export const opcionesSalida = {
  limite: z
    .number()
    .int()
    .min(1)
    .max(5000)
    .default(500)
    .describe("Máximo de filas a devolver (1-5000). El servidor puede tener un tope menor (`--max-filas`, 500 por omisión): mira `limiteAplicado`"),
  desdeFila: z
    .number()
    .int()
    .min(0)
    .max(500_000)
    .default(0)
    .describe("Primera fila a devolver (0 = la primera). Para la página siguiente usa el `siguienteFila` de la respuesta anterior: se lee el mismo informe, sin generarlo de nuevo"),
  incluirSubtotales: z
    .boolean()
    .default(false)
    .describe("Incluir las filas de subtotal que el ERP intercala (p. ej. \"Total Artículo …\"). Por omisión se quitan y se cuentan en `subtotalesOmitidos`"),
};

export function filtroBodega(bodegas: string[] | undefined) {
  return bodegas ? { tipo: "SELECCION", codigos: bodegas } : { tipo: "TODAS" };
}
export function filtroArticulo(o: { articulos?: string[]; articuloDesde?: string; articuloHasta?: string }) {
  const rango = o.articuloDesde !== undefined || o.articuloHasta !== undefined;
  if (rango && (o.articuloDesde === undefined || o.articuloHasta === undefined)) {
    throw new ErrorConCodigo("entrada_invalida", "`articuloDesde` y `articuloHasta` van juntos.");
  }
  if (rango && o.articulos) throw new ErrorConCodigo("entrada_invalida", "Usa `articulos` o el rango, no los dos.");
  if (o.articulos) return { tipo: "SELECCION", codigos: o.articulos };
  if (rango) return { tipo: "RANGO", desde: o.articuloDesde, hasta: o.articuloHasta };
  return { tipo: "TODOS" };
}

export const CeldaInforme = z.union([z.string(), z.number(), z.boolean(), z.null()]);
/** Salida común: `filas` va primero (la verificación cuenta el primer arreglo). */
export const SalidaInforme = z.object({
  filas: z.array(z.record(z.string(), CeldaInforme)).describe("Filas del informe, con las columnas del Excel del ERP"),
  columnas: z.array(z.string()).describe("Columnas en el orden del informe"),
  totales: z
    .array(z.record(z.string(), CeldaInforme))
    .describe("Filas de total que el ERP pone al final del informe (p. ej. \"Total\"), aparte de `filas` para no sumarlas dos veces"),
  totalFilas: z.number().describe("Filas de datos del informe completo (sin las de total ni los subtotales omitidos)"),
  desdeFila: z.number().describe("Posición (0 = primera) de la primera fila devuelta"),
  siguienteFila: z.number().nullable().describe("Pasa este número como `desdeFila` para la página siguiente; null si no quedan filas"),
  limiteAplicado: z.number().describe("Filas por página que se aplicaron: el menor entre `limite` y el tope del servidor"),
  subtotalesOmitidos: z.number().describe("Filas de subtotal intercaladas que se quitaron del informe COMPLETO, no solo de esta página (0 si `incluirSubtotales`)"),
  truncado: z.boolean().describe("true si la salida no trae todo: quedan filas (ver `siguienteFila`), se agotó el presupuesto de tamaño de la respuesta o sobraron filas de total"),
  informe: z.string().describe("Tipo de informe según el ERP"),
});

const Operacion = z.object({
  idOperacion: z.string(),
  tipoInforme: z.string().nullish(),
  estado: z.string().nullish(),
  error: z.unknown().optional(),
});

/** Empresa del token (claim `company` del JWT de la pantalla). */
export function empresaDelToken(autorizacion: string | undefined): string {
  try {
    const jwt = (autorizacion ?? "").replace(/^Bearer\s+/i, "");
    const carga = JSON.parse(Buffer.from(jwt.split(".")[1] ?? "", "base64url").toString("utf8")) as { company?: unknown };
    const c = String(carga.company ?? "");
    if (/^\d{1,40}$/.test(c)) return c;
  } catch {
    // cae al error de abajo
  }
  throw new ErrorConCodigo("fallo", "El token de Mis Informes no trae la empresa: no se puede ubicar el archivo.", "respuesta_api_inesperada");
}

/**
 * Carpeta del archivo en S3 según `tipoInforme`. La regla general es "MAYOR AUXILIAR" →
 * "mayor-auxiliar"; dos informes usan otra carpeta (visto en el tráfico de la pantalla real).
 */
const CARPETAS_ESPECIALES: Readonly<Record<string, string>> = { "LOTES Y SERIES": "lotes-series", ARTICULOS: "articulo" };
export const slugInforme = (tipo: string) => {
  const t = tipo.trim().toUpperCase().replace(/\s+/g, " ");
  return Object.hasOwn(CARPETAS_ESPECIALES, t) ? CARPETAS_ESPECIALES[t]! : t.toLowerCase().replace(/ /g, "-");
};

export interface PedidoInforme {
  /** Campo raíz de la mutation, p. ej. `generarInformeMayorAuxiliar`. */
  campo: string;
  /** Tipo GraphQL del input, p. ej. `InputInformeMayorAuxiliar`. */
  tipoInput: string;
  input: Record<string, unknown>;
  limite: number;
  desdeFila?: number;
  incluirSubtotales?: boolean;
  /**
   * Filtra las filas por código de artículo también del lado del MCP. Para informes cuyo filtro el
   * ERP no aplica (Stock inmóvil, batería real 2026-11-30).
   */
  filtrarArticulos?: { articulos?: string[]; articuloDesde?: string; articuloHasta?: string };
}

interface InformeLeido {
  columnas: string[];
  filas: FilaInforme[];
  tipo: string;
}

/**
 * Último informe leído, en memoria y por poco tiempo, para paginar con `desdeFila` sin volver a
 * generarlo (generar tarda minutos). Solo se usa con `desdeFila > 0`: una consulta nueva siempre
 * genera el informe. La clave incluye la empresa del token, así que otra sesión no lo ve.
 */
const CACHE_INFORMES = new Map<string, { vence: number; informe: InformeLeido }>();
const CACHE_TTL_MS = 10 * 60_000;
const CACHE_MAX = 3;

/** Tope de espera a que el ERP termine el informe y deje el archivo. */
const ESPERA_INFORME_MS = 8 * 60_000;
const ESPERA_ARCHIVO_MS = 3 * 60_000;

export async function generarInforme(ctx: Contexto, p: PedidoInforme): Promise<z.input<typeof SalidaInforme>> {
  const api = await ctx.red.capturar(HASH_MIS_INFORMES, (r) => esApiInformes(r, ctx.entorno === "mock"));
  const empresa = empresaDelToken(api.request.headers["authorization"]);
  const reloj = ctx.limitador.reloj;
  const desdeFila = p.desdeFila ?? 0;
  const clave = JSON.stringify([ctx.entorno, empresa, p.campo, p.input]);
  for (const [k, v] of CACHE_INFORMES) if (v.vence <= reloj.ahora()) CACHE_INFORMES.delete(k);
  let informe = desdeFila > 0 ? CACHE_INFORMES.get(clave)?.informe : undefined;
  if (!informe) {
    informe = await generarYLeer(ctx, api, empresa, { ...p, input: await conBodegasResueltas(ctx, p.input) });
    if (p.filtrarArticulos) informe = filtrarPorArticulo(informe, p.filtrarArticulos);
    CACHE_INFORMES.delete(clave);
    CACHE_INFORMES.set(clave, { vence: reloj.ahora() + CACHE_TTL_MS, informe });
    while (CACHE_INFORMES.size > CACHE_MAX) CACHE_INFORMES.delete(CACHE_INFORMES.keys().next().value!);
  }
  return paginar(informe, p, ctx.maxFilas);
}

/** Traduce los nombres de bodega del filtro a códigos y valida que existan (el ERP no avisa: da 0 filas). */
async function conBodegasResueltas(ctx: Contexto, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const f = input["filtroBodega"] as { tipo?: string; codigos?: string[] } | undefined;
  if (f?.tipo !== "SELECCION" || !f.codigos) return input;
  return { ...input, filtroBodega: { tipo: "SELECCION", codigos: await resolverBodegasInforme(ctx, f.codigos) } };
}

/**
 * Deja solo las filas de los artículos pedidos. El código sale de la primera columna llamada
 * "Código…" (o de la primera columna). Los subtotales se conservan; en las filas de total del
 * final, los números se recalculan con las filas que quedaron (el ERP los sumó sin filtrar).
 */
export function filtrarPorArticulo(informe: InformeLeido, f: NonNullable<PedidoInforme["filtrarArticulos"]>): InformeLeido {
  if (!f.articulos && f.articuloDesde === undefined) return informe;
  const col = informe.columnas.find((c) => normalizarTexto(c).startsWith("codigo")) ?? informe.columnas[0];
  if (col === undefined) return informe;
  const pedidos = new Set((f.articulos ?? []).map((c) => c.trim()));
  const calza = (c: string) => (f.articulos ? pedidos.has(c) : c >= (f.articuloDesde ?? "") && c <= (f.articuloHasta ?? "\uffff"));
  const { datos, totales } = separarTotales(informe.filas, informe.columnas, informe.tipo);
  const quedan = datos.filter((fila) => {
    if (esFilaSubtotal(fila, informe.columnas)) return true;
    const v = fila[col];
    return calza(typeof v === "string" ? limpiarCodigo(v) : v === null || v === undefined ? "" : String(v));
  });
  if (quedan.length === datos.length) return informe;
  const soloDatos = quedan.filter((fila) => !esFilaSubtotal(fila, informe.columnas));
  const recalculados = totales.map((t) =>
    Object.fromEntries(Object.entries(t).map(([k, v]) => [k, typeof v === "number" ? soloDatos.reduce((a, x) => a + (typeof x[k] === "number" ? (x[k] as number) : 0), 0) : v])),
  );
  return { ...informe, filas: [...quedan, ...recalculados] };
}

/** Corta una página del informe ya leído. Pura: la prueban los tests sin ERP. */
export function paginar(
  informe: InformeLeido,
  p: Pick<PedidoInforme, "limite" | "desdeFila" | "incluirSubtotales">,
  maxFilas: number,
): z.input<typeof SalidaInforme> {
  const { datos: conSubtotales, totales, totalesDescartados } = separarTotales(informe.filas, informe.columnas, informe.tipo);
  const { datos, omitidos } = p.incluirSubtotales ? { datos: conSubtotales, omitidos: 0 } : quitarSubtotales(conSubtotales, informe.columnas);
  const tope = Math.min(p.limite, maxFilas);
  if ((p.desdeFila ?? 0) > 0 && (p.desdeFila ?? 0) >= datos.length) {
    throw new ErrorConCodigo(
      "entrada_invalida",
      `\`desdeFila\` (${p.desdeFila}) está más allá del final: el informe tiene ${datos.length} fila(s). Usa el \`siguienteFila\` de la respuesta anterior.`,
    );
  }
  const desde = p.desdeFila ?? 0;
  const { filas } = acotarFilas(datos.slice(desde, desde + tope), informe.columnas, totales);
  const fin = desde + filas.length;
  return {
    filas,
    columnas: informe.columnas,
    totales,
    totalFilas: datos.length,
    desdeFila: desde,
    siguienteFila: fin < datos.length ? fin : null,
    limiteAplicado: tope,
    subtotalesOmitidos: omitidos,
    truncado: fin < datos.length || totalesDescartados > 0,
    informe: informe.tipo,
  };
}

async function generarYLeer(
  ctx: Contexto,
  api: Awaited<ReturnType<Contexto["red"]["capturar"]>>,
  empresa: string,
  p: PedidoInforme,
): Promise<InformeLeido> {
  const pausa = ctx.entorno === "mock" ? 100 : 3000;
  const reloj = ctx.limitador.reloj;

  const g = z
    .object({ [p.campo]: Operacion })
    .safeParse(
      await api.graphql(`mutation Generar($input: ${p.tipoInput}!) { ${p.campo}(input: $input) { idOperacion estado tipoInforme } }`, {
        input: p.input,
      }),
    );
  if (!g.success) throw formaInesperada("informes de inventario");
  const id = (g.data[p.campo] as z.infer<typeof Operacion>).idOperacion;
  if (!/^[\w-]{1,100}$/.test(id)) throw formaInesperada("informes de inventario (id de operación)");

  // 1) Esperar COMPLETADO.
  let op: z.infer<typeof Operacion> | undefined;
  for (const inicio = reloj.ahora(); ; ) {
    if (ctx.senal.aborted) throw new ErrorConCodigo("cancelada", "Cancelada mientras el ERP generaba el informe.");
    await reloj.dormir(pausa);
    const r = z
      .object({ getOperacionesInformes: z.array(Operacion) })
      .safeParse(await api.graphql("query Operaciones { getOperacionesInformes { idOperacion tipoInforme estado error } }"));
    if (!r.success) throw formaInesperada("operaciones de informes");
    op = r.data.getOperacionesInformes.find((o) => o.idOperacion === id);
    const estado = String(op?.estado ?? "").toUpperCase();
    if (op?.error || /^(ERROR|FALL)/.test(estado)) {
      throw new ErrorConCodigo("fallo", "El ERP informó un error al generar el informe.", "respuesta_api_inesperada");
    }
    if (estado.startsWith("COMPLET")) break;
    if (reloj.ahora() - inicio > ESPERA_INFORME_MS) throw new ErrorConCodigo("timeout", "El ERP no terminó el informe a tiempo.");
  }
  const tipo = String(op?.tipoInforme ?? "");
  const slug = slugInforme(tipo);
  if (!/^[a-z0-9-]{1,60}$/.test(slug)) throw formaInesperada("informes de inventario (tipo de informe)");

  // 2) Pedir el Excel y bajarlo de la clave que arma la propia app: <empresa>/<carpeta>/<id>/excel_completo.xlsx.
  await api.graphql(
    'mutation Archivo($idOperacion: String!, $tipoInforme: String!) { generarArchivoParteAsync(idOperacion: $idOperacion, parte: "part1", formato: "excel", tipoInforme: $tipoInforme) }',
    { idOperacion: id, tipoInforme: tipo },
  );
  const s3Key = `${empresa}/${slug}/${id}/excel_completo.xlsx`;
  let buf: Buffer | null = null;
  for (const inicio = reloj.ahora(); !buf; ) {
    if (ctx.senal.aborted) throw new ErrorConCodigo("cancelada", "Cancelada mientras se esperaba el archivo del informe.");
    await reloj.dormir(pausa);
    const u = z.object({ getPresignedUrl: z.string() }).safeParse(await api.graphql("query Presigned($s3Key: String!) { getPresignedUrl(s3Key: $s3Key) }", { s3Key }));
    if (!u.success) throw formaInesperada("URL del archivo del informe");
    buf = await ctx.red.descargarArchivo(u.data.getPresignedUrl);
    if (!buf && reloj.ahora() - inicio > ESPERA_ARCHIVO_MS) throw new ErrorConCodigo("timeout", "El archivo del informe no quedó disponible a tiempo.");
  }

  // 3) Leer la tabla.
  let tabla;
  try {
    tabla = tablaDesdeFilas(leerXlsx(buf));
  } catch (e) {
    if (e instanceof ErrorXlsx) throw new ErrorConCodigo("fallo", `El Excel del informe no se pudo leer: ${e.message}.`, "informe_formato_inesperado");
    throw e;
  }
  // La v1.0 no escribe archivos en disco: el Excel vive solo en memoria y se devuelve como tabla.
  return { columnas: tabla.columnas, filas: tabla.filas, tipo };
}

/**
 * Presupuesto de la salida: se mide con la serialización real (cubre escapes, números y los nombres
 * de columna, que se repiten en cada fila). Un archivo hostil con celdas largas no debe agotar la
 * memoria; la primera fila siempre entra (los nombres y celdas ya están acotados en el lector).
 */
export function acotarFilas(
  candidatas: readonly FilaInforme[],
  columnas: readonly string[],
  totales: readonly FilaInforme[],
  maxCaracteres = MAX_CARACTERES_SALIDA,
): { filas: FilaInforme[]; sinPresupuesto: boolean } {
  const filas: FilaInforme[] = [];
  let gasto = JSON.stringify(columnas).length + JSON.stringify(totales).length;
  for (const f of candidatas) {
    const costo = JSON.stringify(f).length;
    if (gasto + costo > maxCaracteres && filas.length > 0) return { filas, sinPresupuesto: true };
    gasto += costo;
    filas.push(f);
  }
  return { filas, sinPresupuesto: false };
}

/** Un informe real trae una o dos filas de total. */
const MAX_FILAS_TOTAL = 10;
/** Tope de caracteres de la salida serializada de un informe. El servidor la envía dos veces (texto y structuredContent). */
const MAX_CARACTERES_SALIDA = 3_000_000;

type FilaInforme = Record<string, string | number | boolean | null>;

/**
 * Fila de total: la primera celda con algo es exactamente "Total", "Totales", "Total general" o
 * "Total <nombre del informe>" (p. ej. "Total Reposición", visto en la batería real de 2026-11-30),
 * con ":" opcional, y el resto de las celdas con algo son números (en el ERP real: "T------000",
 * visto con `--debug`). Límite conocido: una última fila cuyo único texto sea un código "TOTAL"
 * se tomaría como total.
 */
const TEXTO_TOTAL = /^\s*total(es)?(\s+general)?\s*:?\s*$/i;
function esTextoTotal(texto: string, tipo: string | undefined): boolean {
  if (TEXTO_TOTAL.test(texto)) return true;
  const m = /^total(?:es)?\s+(\S+)\s*:?$/.exec(normalizarTexto(texto));
  const informe = normalizarTexto(tipo ?? "").split(/\s+/)[0];
  return !!m && !!informe && m[1] === informe;
}
function esFilaTotal(f: FilaInforme, columnas: readonly string[], tipo?: string): boolean {
  const llenas = columnas.map((c) => f[c] ?? null).filter((v) => !(v === null || (typeof v === "string" && v.trim() === "")));
  const [primera, ...resto] = llenas;
  return typeof primera === "string" && esTextoTotal(primera, tipo) && resto.every((v) => typeof v === "number");
}

/**
 * Subtotal intercalado: la primera celda con algo EMPIEZA con "Total" seguido de algo más
 * (p. ej. "Total Artículo …", visto en la cuenta real en el informe Inventario) y el resto de las
 * celdas con algo son números, salvo a lo más un texto corto sin espacios: la unidad ("UN", "MT").
 * Forma real (batería 2026-11-30): Código, Categoría y Bodega vacías; Descripción "Total Artículo
 * <código>:"; Unidad con texto; Saldo y Valorización con números. Las filas de total exactas ("Total", "Totales") del final ya salieron.
 */
const TEXTO_SUBTOTAL = /^\s*total(es)?\s+\S/i;
function esFilaSubtotal(f: FilaInforme, columnas: readonly string[]): boolean {
  const llenas = columnas.map((c) => f[c] ?? null).filter((v) => !(v === null || (typeof v === "string" && v.trim() === "")));
  const [primera, ...resto] = llenas;
  if (typeof primera !== "string" || !TEXTO_SUBTOTAL.test(primera)) return false;
  const textos = resto.filter((v) => typeof v !== "number");
  return resto.some((v) => typeof v === "number") && textos.length <= 1 && textos.every((v) => typeof v === "string" && /^\S{1,6}$/.test(v));
}

/** Quita los subtotales intercalados y los cuenta. */
export function quitarSubtotales(filas: readonly FilaInforme[], columnas: readonly string[]): { datos: FilaInforme[]; omitidos: number } {
  const datos = filas.filter((f) => !esFilaSubtotal(f, columnas));
  return { datos, omitidos: filas.length - datos.length };
}

/** Separa las filas de total del FINAL del informe; las de en medio (subtotales) quedan donde están. */
export function separarTotales(
  filas: readonly FilaInforme[],
  columnas: readonly string[],
  tipo?: string,
): { datos: FilaInforme[]; totales: FilaInforme[]; totalesDescartados: number } {
  let fin = filas.length;
  while (fin > 0 && esFilaTotal(filas[fin - 1]!, columnas, tipo)) fin--;
  // Tope a las filas de total: un archivo con miles de "Total" al final no debe saltarse maxFilas.
  const totales = filas.slice(Math.max(fin, filas.length - MAX_FILAS_TOTAL));
  return { datos: filas.slice(0, fin), totales, totalesDescartados: filas.length - fin - totales.length };
}

/** Rango máximo de fechas de los informes con período (un año). */
export const MAX_DIAS_INFORME = 366;

/** `hasta` no anterior a `desde` y a lo más `MAX_DIAS_INFORME` días. */
export function validarRango(desde: string, hasta: string): void {
  if (hasta < desde) throw new ErrorConCodigo("entrada_invalida", "`hasta` es anterior a `desde`.");
  const dias = (Date.parse(hasta) - Date.parse(desde)) / 86_400_000;
  if (!Number.isFinite(dias) || dias > MAX_DIAS_INFORME) {
    throw new ErrorConCodigo("entrada_invalida", `El rango máximo es de ${MAX_DIAS_INFORME} días; divide la consulta.`);
  }
}

/** Texto común de las descripciones: qué hace en el ERP y cuánto puede tardar. */
export const NOTA_INFORME =
  " Genera el informe en Defontana, como apretar \"Generar\" en Inventario › Mis Informes (no modifica datos), " +
  "espera a que esté listo y lee su Excel: puede tardar varios minutos. Devuelve las columnas tal como las nombra el ERP.";
