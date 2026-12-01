/**
 * `contabilidad_consultar_saldos` (§6.1): Balance de comprobación y saldos de
 * un período, por cuenta. Solo lectura.
 *
 * Técnica UI + export (pantalla ASP en iframe): abre el informe con el menú,
 * fija y verifica TODOS los filtros (el formulario recuerda la última
 * selección), exporta el `.xls` (que es HTML) y lo parsea. La acción comprueba
 * que el informe cuadre consigo mismo antes de devolver nada.
 */
import { z } from "zod";
import { definirAccion } from "../../../../src/nucleo/accion.js";
import { ErrorConCodigo } from "../../../../src/nucleo/ejecutor.js";
import { Fecha, limpiarCodigo, normalizarTexto } from "../../../../src/nucleo/parseo.js";
import { filasXlsHtml, montoXls, ubicarCabecera } from "../../../../src/nucleo/xls-html.js";
import { TIMEOUT_ACCION_ASP_MS } from "../../../../src/sesion/asp.js";

const HASH = "#/contabilidad/balance";

/**
 * Meses del formulario real de Balance: se envían por NOMBRE, con mayúscula inicial (ciclo 11, P1;
 * `coordinacion/ciclo11-asp.md`). Libros, en cambio, usa el número del mes: no reusar este formato allí.
 */
const MESES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];

/** Último día del mes `mes` (1-12) del año `anio`. */
const ultimoDia = (anio: string, mes: number) => new Date(Date.UTC(Number(anio), mes, 0)).getUTCDate();

const COLUMNAS = {
  cuenta: ["cuenta"],
  nombre: ["descripcion", "nombre"],
  debe: ["debitos", "debe"],
  haber: ["creditos", "haber"],
  deudor: ["deudor", "saldo deudor"],
  acreedor: ["acreedor", "saldo acreedor"],
} as const;

const Fila = z.object({
  cuenta: z.string().describe("Código de la cuenta (o del grupo, según el nivel)"),
  nombre: z.string().describe("Nombre de la cuenta"),
  debe: z.number().int().describe("Suma de débitos del período, en CLP"),
  haber: z.number().int().describe("Suma de créditos del período, en CLP"),
  saldoDeudor: z.number().int().describe("Saldo deudor (debe − haber si es positivo; si no, 0), en CLP"),
  saldoAcreedor: z.number().int().describe("Saldo acreedor (haber − debe si es positivo; si no, 0), en CLP"),
});

export default definirAccion({
  nombre: "contabilidad_consultar_saldos",
  titulo: "Consultar saldos contables (balance de comprobación)",
  descripcion:
    "Balance de comprobación y saldos de un período: por cada cuenta, débitos, créditos, saldo deudor y saldo acreedor, " +
    "más los totales del informe y si cuadra (debe = haber). Úsala para preguntas como \"¿cuánto hay en bancos a septiembre?\" " +
    "o \"¿cuadra el balance del año?\". Solo lectura. `desde` y `hasta` deben estar en el mismo año y ser meses completos " +
    "(`desde` día 1, `hasta` último día de su mes). " +
    "Devuelve como máximo `limite` cuentas; si hay más, marca `truncado: true` (los totales siempre son del informe completo).",
  dominio: "contabilidad",
  modo: "lectura",
  generacion: "asp",
  pantalla: "Contabilidad › Balance",
  // Abrir + export ASP pueden tardar más que el timeout por defecto (ver `TIMEOUT_ACCION_ASP_MS`).
  timeoutMs: TIMEOUT_ACCION_ASP_MS,
  entrada: z.object({
    desde: Fecha.describe("Fecha inicial del período, inclusive (AAAA-MM-DD)"),
    hasta: Fecha.describe("Fecha final del período, inclusive (AAAA-MM-DD), del mismo año que `desde`"),
    nivel: z
      .enum(["1", "2", "3"])
      .default("3")
      .describe("Nivel del plan de cuentas: 1 (grupos mayores), 2 (subgrupos) o 3 (cuentas de detalle)"),
    cuenta: z
      .string()
      .regex(/^\d{1,8}$/, "solo dígitos")
      .optional()
      .describe("Filtro por prefijo de cuenta. Todavía no soportado contra el ERP real: si se envía, la consulta se rechaza (entrada_invalida)"),
    limite: z.number().int().min(1).max(500).default(200).describe("Máximo de cuentas a devolver (1-500)"),
  }),
  salida: z.object({
    periodo: z.object({ desde: Fecha, hasta: Fecha }).describe("Período consultado"),
    nivel: z.enum(["1", "2", "3"]).describe("Nivel consultado"),
    cuentas: z.array(Fila).describe("Cuentas con movimiento en el período, ordenadas por código"),
    totales: z
      .object({
        debe: z.number().int().describe("Total de débitos del informe, en CLP"),
        haber: z.number().int().describe("Total de créditos del informe, en CLP"),
        saldoDeudor: z.number().int().describe("Total de saldos deudores, en CLP"),
        saldoAcreedor: z.number().int().describe("Total de saldos acreedores, en CLP"),
        cuadra: z.boolean().describe("true si debe = haber y saldo deudor = saldo acreedor"),
      })
      .describe("Totales del informe completo (no se ven afectados por `limite`)"),
    truncado: z.boolean().describe("true si había más cuentas que el límite"),
  }),
  ejemplos: [
    { entrada: { desde: "2026-01-01", hasta: "2026-09-30" }, descripcion: "Balance de enero a septiembre de 2026" },
  ],
  entradaVerificacion: { desde: "2026-09-01", hasta: "2026-09-30", nivel: "1", limite: 5 },
  async ejecutar(ctx, { desde, hasta, nivel, cuenta, limite }) {
    if (desde > hasta) throw new ErrorConCodigo("entrada_invalida", "`desde` debe ser anterior o igual a `hasta`.");
    if (desde.slice(0, 4) !== hasta.slice(0, 4)) {
      throw new ErrorConCodigo("entrada_invalida", "`desde` y `hasta` deben estar en el mismo año (año contable).");
    }
    // El formulario real pide meses completos (nombres de mes): un día suelto no es representable.
    const mesDesde = Number(desde.slice(5, 7));
    const mesHasta = Number(hasta.slice(5, 7));
    if (desde.slice(8, 10) !== "01" || Number(hasta.slice(8, 10)) !== ultimoDia(hasta.slice(0, 4), mesHasta)) {
      throw new ErrorConCodigo("entrada_invalida", "El balance se consulta por meses completos: `desde` debe ser día 1 y `hasta` el último día de su mes.");
    }
    // Pendiente: el formato exacto de los 5 rangos de cuenta no está confirmado contra el ERP real.
    if (cuenta !== undefined) {
      throw new ErrorConCodigo("entrada_invalida", "El filtro `cuenta` todavía no está soportado contra el ERP real (pendiente de confirmar el formato exacto); omite `cuenta` por ahora.");
    }
    const tope = Math.min(limite, ctx.maxFilas);

    const f = await ctx.asp.abrir(HASH);
    // Todos los campos, siempre: el formulario recuerda la última selección. Los rangos de cuenta y las
    // casillas quedan en blanco/apagadas (no se filtra por cuenta todavía).
    await f.fijar({
      anofiscal: desde.slice(0, 4),
      MesIni: MESES[mesDesde - 1]!,
      MesFin: MESES[mesHasta - 1]!,
      nivel,
      SubTotales: false,
      encero: false,
      FiltraCtas: false,
      txtDesde1: "",
      txtDesde2: "",
      txtDesde3: "",
      txtDesde4: "",
      txtDesde5: "",
      txtHasta1: "",
      txtHasta2: "",
      txtHasta3: "",
      txtHasta4: "",
      txtHasta5: "",
    });
    const { texto } = await f.exportar();

    const filas = filasXlsHtml(texto);
    const cab = ubicarCabecera(filas, COLUMNAS);
    if (!cab) {
      throw new ErrorConCodigo("fallo", "El informe de balance cambió de forma (no se encontró la cabecera).", "respuesta_api_inesperada");
    }
    const { indice } = cab;
    const celda = (fila: string[], k: keyof typeof COLUMNAS) => fila[indice[k]] ?? "";

    const cuentas: Array<z.infer<typeof Fila>> = [];
    let totalInforme: string[] | null = null;
    let filasDeDatos = 0;
    for (const fila of filas.slice(cab.fila + 1)) {
      const primera = normalizarTexto(fila[0] ?? "");
      if (primera.startsWith("total") || primera.startsWith("suma")) {
        totalInforme = fila;
        continue;
      }
      if (fila.some((c) => c.trim() !== "")) filasDeDatos++;
      const codigo = limpiarCodigo(celda(fila, "cuenta"));
      if (!/^[\d.]+$/.test(codigo)) continue;
      cuentas.push({
        cuenta: codigo,
        nombre: celda(fila, "nombre"),
        debe: montoXls(celda(fila, "debe")),
        haber: montoXls(celda(fila, "haber")),
        saldoDeudor: montoXls(celda(fila, "deudor")),
        saldoAcreedor: montoXls(celda(fila, "acreedor")),
      });
    }

    // Defensa contra el "0 = 0 cuadra": si hay filas de datos y ninguna tiene un código de cuenta
    // reconocible, el formato cambió; no se devuelve un balance vacío.
    if (filasDeDatos > 0 && cuentas.length === 0) {
      throw new ErrorConCodigo(
        "fallo",
        "El informe de balance trae filas pero ninguna con un código de cuenta reconocible (¿cambió el formato?).",
        "informe_formato_inesperado",
      );
    }

    const suma = (k: "debe" | "haber" | "saldoDeudor" | "saldoAcreedor") => cuentas.reduce((s, c) => s + c[k], 0);
    const totales = { debe: suma("debe"), haber: suma("haber"), saldoDeudor: suma("saldoDeudor"), saldoAcreedor: suma("saldoAcreedor") };
    // El informe debe cuadrar con su propia fila de totales (si la trae).
    if (totalInforme) {
      const delInforme = {
        debe: montoXls(celda(totalInforme, "debe")),
        haber: montoXls(celda(totalInforme, "haber")),
        saldoDeudor: montoXls(celda(totalInforme, "deudor")),
        saldoAcreedor: montoXls(celda(totalInforme, "acreedor")),
      };
      if (JSON.stringify(delInforme) !== JSON.stringify(totales)) {
        throw new ErrorConCodigo(
          "fallo",
          "El balance exportado no coincide con su propia fila de totales (¿filas mal leídas?).",
          "informe_no_cuadra",
        );
      }
    }
    const cuadra = totales.debe === totales.haber && totales.saldoDeudor === totales.saldoAcreedor;
    if (!cuadra) {
      throw new ErrorConCodigo(
        "fallo",
        "El balance exportado no cuadra (debe ≠ haber): no se devuelve un resultado dudoso.",
        "informe_no_cuadra",
      );
    }

    return {
      periodo: { desde, hasta },
      nivel,
      cuentas: cuentas.slice(0, tope),
      totales: { ...totales, cuadra },
      truncado: cuentas.length > tope,
    };
  },
});
