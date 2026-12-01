/**
 * `ventas_listar_facturas` (§6.2): documentos de venta (o compra) en un rango
 * de fechas, con estado SII y saldo pendiente. Solo lectura.
 *
 * Técnica red: abre la pantalla de documentos con el menú, captura la request
 * GraphQL que la pantalla manda (y su `authorization`) y repite la consulta
 * desde Node con los filtros pedidos. No depende de selectores de tabla.
 */
import { z } from "zod";
import { definirAccion, type RequestCapturada } from "../../../../src/nucleo/accion.js";
import { ErrorConCodigo } from "../../../../src/nucleo/ejecutor.js";
import { Fecha, RutEntrada, monto, normalizarRut } from "../../../../src/nucleo/parseo.js";

/** AAAA-MM-DD local, `dias` días desde hoy. */
function fechaLocal(dias: number): string {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  const dos = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
}

const PANTALLAS = {
  venta: { hash: "#/ventas/documentos", modulo: "ventas" },
  compra: { hash: "#/compras/documentos", modulo: "compras" },
} as const;

/**
 * Nombres de operación conocidos que disparan la pantalla "Documentos" al
 * abrirse, además de `getDocumentos` (el que inventamos originalmente y que
 * probablemente no existe en el ERP real — ver `coordinacion/ciclo6-navegacion.md`
 * §4). Para ventas, la central documenta `listSaleDocuments` y
 * `getSalesByCompany` como nombres reales. Para compras no hay ningún nombre
 * confirmado: se reutiliza la misma lista como mejor hipótesis disponible (no
 * hay evidencia para inventar uno distinto; queda como pregunta abierta para
 * el ciclo 7). Ensanchar esta lista nunca afloja el requisito de "nombre de
 * operación conocido": nunca se acepta cualquier request.
 */
const OPERACIONES_DOCUMENTOS: Readonly<Record<string, readonly string[]>> = {
  ventas: ["getDocumentos", "listSaleDocuments", "getSalesByCompany"],
  compras: ["getDocumentos", "listSaleDocuments", "getSalesByCompany"],
};

/** Request de la API de documentos del módulo (la que dispara la pantalla al abrirse). */
const esApiDocumentos = (modulo: string) => {
  const nombres = OPERACIONES_DOCUMENTOS[modulo] ?? ["getDocumentos"];
  const patronNombres = new RegExp(`\\b(?:${nombres.join("|")})\\b`);
  return (r: RequestCapturada) => new RegExp(`/graphql/${modulo}(\\?|$)`).test(r.url) || patronNombres.test(r.post ?? "");
};

export const CONSULTA_DOCUMENTOS = `query ListarDocumentos($tipo: String, $desde: String!, $hasta: String!, $rut: String, $soloPendientes: Boolean, $limite: Int) {
  getDocumentos(tipo: $tipo, desde: $desde, hasta: $hasta, rut: $rut, soloPendientes: $soloPendientes, limite: $limite) {
    items { tipoSii folio fechaEmision rutFicha nombreFicha montoNeto montoExento montoIva montoTotal saldo estadoSii }
    total
  }
}`;

/** Forma de la respuesta GraphQL (se valida: si cambia, el error lo dice). */
const RespuestaApi = z.object({
  getDocumentos: z.object({
    items: z.array(
      z.object({
        tipoSii: z.number().int(),
        folio: z.number().int(),
        fechaEmision: z.string(),
        rutFicha: z.string(),
        nombreFicha: z.string(),
        montoNeto: z.union([z.number(), z.string()]),
        montoExento: z.union([z.number(), z.string()]).nullish(),
        montoIva: z.union([z.number(), z.string()]),
        montoTotal: z.union([z.number(), z.string()]),
        saldo: z.union([z.number(), z.string()]).nullish(),
        estadoSii: z.string().nullish(),
      }),
    ),
    total: z.number().int().nullish(),
  }),
});

const Documento = z.object({
  tipoSii: z.number().int().describe("Código SII del documento: 33 factura, 34 exenta, 61 nota de crédito, 56 nota de débito…"),
  folio: z.number().int().describe("Folio del documento"),
  fecha: Fecha.describe("Fecha de emisión (AAAA-MM-DD)"),
  rut: z.string().describe("RUT del cliente o proveedor, normalizado 12345678-9"),
  razonSocial: z.string().describe("Razón social del cliente o proveedor"),
  neto: z.number().int().describe("Monto neto en CLP"),
  exento: z.number().int().describe("Monto exento en CLP"),
  iva: z.number().int().describe("IVA en CLP"),
  total: z.number().int().describe("Total del documento en CLP"),
  saldoPendiente: z.number().int().optional().describe("Saldo por cobrar o pagar en CLP (0 si está pagado)"),
  estadoSii: z.string().optional().describe("Estado del documento en el SII, p. ej. ACEPTADO"),
});

export default definirAccion({
  nombre: "ventas_listar_facturas",
  titulo: "Listar facturas de venta o compra",
  descripcion:
    "Lista los documentos tributarios de venta (o de compra) de un rango de fechas, con estado SII y saldo pendiente. " +
    "Úsala para preguntas como \"¿qué facturas de septiembre siguen pendientes de pago?\". Solo lectura. " +
    "Devuelve como máximo `limite` filas (y nunca más que el tope del servidor); si hay más, marca `truncado: true`.",
  dominio: "ventas",
  modo: "lectura",
  generacion: "angular-graphql",
  pantalla: "Ventas › Documentos (o Compras › Documentos)",
  entrada: z.object({
    tipo: z.enum(["venta", "compra"]).default("venta").describe("venta o compra"),
    desde: Fecha.describe("Fecha inicial, inclusive (AAAA-MM-DD)"),
    hasta: Fecha.describe("Fecha final, inclusive (AAAA-MM-DD)"),
    rut: RutEntrada.optional().describe("Filtra por RUT del cliente o proveedor, con o sin puntos (p. ej. 22.222.222-2)"),
    soloPendientes: z.boolean().default(false).describe("Solo documentos con saldo por cobrar o pagar"),
    limite: z.number().int().min(1).max(500).default(100).describe("Máximo de documentos a devolver (1-500)"),
  }),
  salida: z.object({
    documentos: z.array(Documento).describe("Documentos ordenados por fecha y folio"),
    total: z
      .object({
        documentos: z.number().int().describe("Cantidad de documentos devueltos"),
        monto: z.number().int().describe("Suma de `total` de los documentos devueltos, en CLP"),
      })
      .describe("Totales de las filas devueltas (si truncado es true, no incluyen las filas omitidas)"),
    truncado: z.boolean().describe("true si había más documentos que el límite"),
  }),
  ejemplos: [
    {
      entrada: { desde: "2026-09-01", hasta: "2026-09-30", soloPendientes: true },
      descripcion: "Facturas de venta de septiembre con saldo pendiente",
    },
  ],
  /** Últimos 7 días (se calcula al leerla, con la fecha local) y a lo más 5 filas. */
  get entradaVerificacion() {
    return { tipo: "venta" as const, desde: fechaLocal(-7), hasta: fechaLocal(0), limite: 5 };
  },
  async ejecutar(ctx, { tipo, desde, hasta, rut, soloPendientes, limite }) {
    if (desde > hasta) throw new ErrorConCodigo("entrada_invalida", "`desde` debe ser anterior o igual a `hasta`.");
    const tope = Math.min(limite, ctx.maxFilas);
    const { hash, modulo } = PANTALLAS[tipo];
    const api = await ctx.red.capturar(hash, esApiDocumentos(modulo));
    const crudo = await api.graphql(CONSULTA_DOCUMENTOS, {
      tipo,
      desde,
      hasta,
      rut: rut ? normalizarRut(rut) : null,
      soloPendientes,
      // Uno más que el tope para saber si hay que truncar.
      limite: tope + 1,
    });
    const r = RespuestaApi.safeParse(crudo);
    if (!r.success) throw new Error("La API de documentos cambió de forma (no coincide con lo esperado).");
    const items = r.data.getDocumentos.items;
    const documentos = items.slice(0, tope).map((d) => {
      const saldo = d.saldo == null ? undefined : monto(d.saldo);
      return {
        tipoSii: d.tipoSii,
        folio: d.folio,
        fecha: d.fechaEmision.slice(0, 10),
        rut: normalizarRut(d.rutFicha),
        razonSocial: d.nombreFicha,
        neto: monto(d.montoNeto),
        exento: d.montoExento == null ? 0 : monto(d.montoExento),
        iva: monto(d.montoIva),
        total: monto(d.montoTotal),
        ...(saldo === undefined ? {} : { saldoPendiente: saldo }),
        ...(d.estadoSii ? { estadoSii: d.estadoSii } : {}),
      };
    });
    // Defensa: si la API ignorara el filtro, se aplica igual.
    const filtrados = soloPendientes ? documentos.filter((d) => (d.saldoPendiente ?? 0) > 0) : documentos;
    return {
      documentos: filtrados,
      total: { documentos: filtrados.length, monto: filtrados.reduce((s, d) => s + d.total, 0) },
      truncado: items.length > tope,
    };
  },
});
