/**
 * Pantallas ASP antiguas del Defontana SIMULADO (criterio 4, fila 1). Imitan la
 * FORMA de un informe legacy dentro de un iframe, no sus datos:
 *
 * - `GET /sistema/<informe>.asp`: formulario con filtros y un campo oculto
 *   `listo` (señal de "cargó"). El formulario **recuerda la última selección**
 *   de la sesión (como el real): quien lo use debe fijar y verificar todos los
 *   filtros.
 * - `POST /sistema/<informe>.asp` con `accion=vista`: el mismo formulario y la
 *   tabla en pantalla (vista previa).
 * - `POST ... accion=exportar`: descarga `.xls` que en realidad es HTML
 *   (`Content-Type` de Excel, latin1), con filas mal cerradas a propósito y
 *   montos "1,234,567" / "(119,000)".
 * - Validaciones legacy: si los filtros no sirven, el formulario lanza un
 *   `alert` y no envía nada.
 *
 * Informes: `balance.asp` (Balance de comprobación y saldos) y `libros.asp`
 * (Libro de compras / ventas). Datos en `mock/fixtures/contabilidad/` y
 * `mock/fixtures/reportes/`.
 */
import { empresa, leerFixture } from "./fixtures.js";

export type Campos = Record<string, string>;

/** Estado recordado por sesión (cookie) e informe. */
export class MemoriaAsp {
  private readonly m = new Map<string, Campos>();
  leer(sesion: string, informe: string): Campos | undefined {
    return this.m.get(`${sesion}:${informe}`);
  }
  guardar(sesion: string, informe: string, campos: Campos): void {
    this.m.set(`${sesion}:${informe}`, { ...campos });
  }
}

export interface RespuestaAsp {
  codigo: number;
  tipo: string;
  cuerpo: string | Buffer;
  extra?: Record<string, string>;
}

// ---------------------------------------------------------------- utilidades

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Montos al estilo del export: "1,234,567", negativos entre paréntesis. */
function montoXls(n: number): string {
  const s = Math.abs(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return n < 0 ? `(${s})` : s;
}

/** latin1 con entidades para lo que no cabe (el real exporta windows-1252). */
function aLatin1(html: string): Buffer {
  return Buffer.from(
    html.replace(/[Ā-\u{10ffff}]/gu, (c) => `&#${c.codePointAt(0)};`),
    "latin1",
  );
}

const ESTILO = `body{font:13px Verdana,Arial,sans-serif;margin:8px;background:#fff;color:#000}
fieldset{border:1px solid #999;margin:0 0 8px;padding:6px}legend{font-weight:bold}
label{margin-right:12px}input[type=radio]{width:0;height:0;margin:0;opacity:0}
.radio{border-bottom:1px dotted #666;margin-right:10px}table{border-collapse:collapse}
td,th{border:1px solid #999;padding:2px 6px}td.n{text-align:right}`;

/** Script legacy: marca visualmente el radio elegido y valida antes de enviar. */
function scriptFormulario(validar: string): string {
  return `<script>
function pintar(){document.querySelectorAll('input[type=radio]').forEach(function(r){r.parentNode.style.fontWeight=r.checked?'bold':'normal';});}
document.addEventListener('change',pintar);pintar();
document.forms.f.addEventListener('submit',function(e){var f=document.forms.f;var msg=(function(){${validar}})();if(msg){e.preventDefault();alert(msg);}});
</script>`;
}

function paginaAsp(titulo: string, formulario: string, extra = ""): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${titulo}</title><style>${ESTILO}</style></head>
<body><div><b>${esc(titulo)}</b> · DATOS FICTICIOS</div>${formulario}${extra}</body></html>`;
}

function radio(nombre: string, valor: string, etiqueta: string, actual: string): string {
  return `<label class="radio"><input type="radio" name="${nombre}" value="${valor}"${actual === valor ? " checked" : ""}>${esc(etiqueta)}</label>`;
}

function select(nombre: string, opciones: string[], actual: string): string {
  return `<select name="${nombre}">${opciones
    .map((o) => `<option value="${o}"${o === actual ? " selected" : ""}>${o}</option>`)
    .join("")}</select>`;
}

const BOTONES = `<p><button type="submit" name="accion" value="vista">Vista previa</button>
<button type="submit" name="accion" value="exportar">Exportar</button></p>`;

function tablaHtml(cabecera: string[], filas: string[][], numericas: number[]): string {
  return `<table><tr>${cabecera.map((c) => `<th>${esc(c)}</th>`).join("")}</tr>${filas
    .map((f) => `<tr>${f.map((v, i) => `<td${numericas.includes(i) ? ' class="n"' : ""}>${esc(v)}</td>`).join("")}</tr>`)
    .join("")}</table>`;
}

/**
 * Tabla del export, mal formada como la real: a la primera fila le falta
 * `</tr>` y a la última le falta `<tr>` (y las celdas de datos no se cierran).
 */
function tablaXls(encabezado: string[], cabecera: string[], filas: string[][], total: string[]): string {
  const celdas = (f: string[]) => f.map((v) => `<td>${esc(v)}`).join("");
  const ultima = filas.length - 1;
  const datos = filas
    .map((f, i) => {
      if (i === ultima && i >= 2) return `${celdas(f)}</tr>`;
      if (i === 0 && ultima >= 2) return `<tr>${celdas(f)}`;
      return `<tr>${celdas(f)}</tr>`;
    })
    .join("\n");
  return `<html><head><meta http-equiv="Content-Type" content="text/html; charset=windows-1252"></head><body>
<table border="1">
${encabezado.map((e) => `<tr><td colspan="${cabecera.length}"><b>${esc(e)}</b></td></tr>`).join("\n")}
<tr>${cabecera.map((c) => `<th>${esc(c)}</th>`).join("")}</tr>
${datos}
<tr><td><b>${esc(total[0]!)}</b></td>${total.slice(1).map((v) => `<td>${esc(v)}</td>`).join("")}</tr>
</table></body></html>`;
}

function descargaXls(nombre: string, html: string): RespuestaAsp {
  return {
    codigo: 200,
    tipo: "application/vnd.ms-excel; charset=windows-1252",
    cuerpo: aLatin1(html),
    extra: { "content-disposition": `attachment; filename="${nombre}"` },
  };
}

const htmlOk = (cuerpo: string): RespuestaAsp => ({ codigo: 200, tipo: "text/html; charset=utf-8", cuerpo });

// ------------------------------------------------------------------- balance

interface BalanceFixture {
  grupos: Array<{ codigo: string; nombre: string }>;
  cuentas: Array<{ codigo: string; nombre: string }>;
  asientos: Array<{ fecha: string; glosa: string; lineas: Array<{ cuenta: string; debe: number; haber: number }> }>;
}

export interface FilaBalance {
  cuenta: string;
  nombre: string;
  debe: number;
  haber: number;
  deudor: number;
  acreedor: number;
}

/** Largo del código por nivel (1: "1", 2: "11", 3: "1101"). */
const LARGO_NIVEL: Record<string, number> = { "1": 1, "2": 2, "3": 4 };

/** Balance de comprobación y saldos del fixture (también lo usan los tests). */
export function calcularBalance(desde: string, hasta: string, nivel: string, cuenta = ""): FilaBalance[] {
  const fx = leerFixture<BalanceFixture>("contabilidad/consultar-saldos/balance.json");
  const largo = LARGO_NIVEL[nivel] ?? 4;
  const nombres = new Map([...fx.grupos, ...fx.cuentas].map((c) => [c.codigo, c.nombre]));
  const suma = new Map<string, { debe: number; haber: number }>();
  for (const a of fx.asientos) {
    if (a.fecha < desde || a.fecha > hasta) continue;
    for (const l of a.lineas) {
      if (cuenta && !l.cuenta.startsWith(cuenta)) continue;
      const k = l.cuenta.slice(0, largo);
      const s = suma.get(k) ?? { debe: 0, haber: 0 };
      s.debe += l.debe;
      s.haber += l.haber;
      suma.set(k, s);
    }
  }
  return [...suma.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, s]) => ({
      cuenta: k,
      nombre: nombres.get(k) ?? k,
      debe: s.debe,
      haber: s.haber,
      deudor: Math.max(s.debe - s.haber, 0),
      acreedor: Math.max(s.haber - s.debe, 0),
    }));
}

/** Meses del formulario real de Balance: el valor es el NOMBRE en español (ciclo 11, P1; no un número). */
export const MESES_BALANCE = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const ANOS_BALANCE = ["2024", "2025", "2026", "2027"];
/** Lista cerrada de campos del formulario de Balance (ciclo 11, P1; nombres reales de la central). */
const CAMPOS_BALANCE = [
  "anofiscal", "MesIni", "MesFin", "nivel", "SubTotales", "encero", "FiltraCtas",
  "txtDesde1", "txtDesde2", "txtDesde3", "txtDesde4", "txtDesde5",
  "txtHasta1", "txtHasta2", "txtHasta3", "txtHasta4", "txtHasta5",
];
const DEF_BALANCE: Campos = { anofiscal: "2025", MesIni: "Enero", MesFin: "Diciembre", nivel: "1" };

function formularioBalance(c: Campos): string {
  // Ciclo 10, P1: sin `action` (ni un nombre de archivo `.asp` hardcoded): el formulario se envía a
  // su propia URL, sea esta `/sistema/balance.asp` o la ruta OPACA `/sistema/<id>/<id>` que simula
  // la quinta corrida real (el servidor despacha por el `pathname`, no por lo que el HTML diga).
  // Ciclo 11, P1: nombres de campo reales (`coordinacion/ciclo11-asp.md`); datos ficticios.
  const marcada = (n: string) => (c[n] === "on" ? " checked" : "");
  const texto = (n: string) => `<input name="${n}" size="6" value="${esc(c[n] ?? "")}">`;
  return `<form name="f" method="post">
<input type="hidden" name="empresa" value="EJEMPLO"><input type="hidden" id="listo" name="listo" value="1">
<fieldset><legend>Período</legend>Año fiscal ${select("anofiscal", ANOS_BALANCE, c.anofiscal ?? "")}
Mes inicial ${select("MesIni", MESES_BALANCE, c.MesIni ?? "")} Mes final ${select("MesFin", MESES_BALANCE, c.MesFin ?? "")}</fieldset>
<fieldset><legend>Nivel</legend>${radio("nivel", "1", "Nivel 1", c.nivel ?? "")}${radio("nivel", "2", "Nivel 2", c.nivel ?? "")}${radio("nivel", "3", "Nivel 3", c.nivel ?? "")}</fieldset>
<fieldset><legend>Opciones</legend>
<label><input type="checkbox" name="SubTotales" value="on"${marcada("SubTotales")}> Subtotales</label>
<label><input type="checkbox" name="encero" value="on"${marcada("encero")}> Cuentas en cero</label>
<label><input type="checkbox" name="FiltraCtas" value="on"${marcada("FiltraCtas")}> Filtrar cuentas</label></fieldset>
<fieldset><legend>Rango de cuentas</legend>
Desde ${[1, 2, 3, 4, 5].map((i) => texto(`txtDesde${i}`)).join(" ")}<br>
Hasta ${[1, 2, 3, 4, 5].map((i) => texto(`txtHasta${i}`)).join(" ")}</fieldset>
${BOTONES}</form>${scriptFormulario(`
var M=${JSON.stringify(MESES_BALANCE)};
if(M.indexOf(f.MesIni.value)>M.indexOf(f.MesFin.value))return 'El mes inicial es posterior al mes final';
if(!f.querySelector('input[name=nivel]:checked'))return 'Seleccione un nivel';
return '';`)}`;
}

/**
 * Quita del HTML generado los controles con esos `name` (ciclo 11, P1: simula un formulario al que le
 * faltan campos). Solo para el mock; el código bajo prueba nunca ve este HTML en otra forma.
 */
function quitarCampos(html: string, nombres: string[]): string {
  let r = html;
  for (const n of nombres) {
    r = r.replace(new RegExp(`<select name="${n}">.*?</select>`, "g"), "");
    r = r.replace(new RegExp(`<input[^>]*name="${n}"[^>]*>`, "g"), "");
  }
  return r;
}

/**
 * Traduce el formulario real (año + nombres de mes + nivel) al período ISO. Los meses van por NOMBRE;
 * `null` si algo no calza (el ERP real rechazaría la consulta).
 */
function periodoBalance(campos: Campos): { desde: string; hasta: string } | null {
  const anio = campos.anofiscal ?? "";
  const ini = MESES_BALANCE.indexOf(campos.MesIni ?? "") + 1;
  const fin = MESES_BALANCE.indexOf(campos.MesFin ?? "") + 1;
  if (!/^\d{4}$/.test(anio) || ini < 1 || fin < 1 || ini > fin) return null;
  const ultimoDia = new Date(Date.UTC(Number(anio), fin, 0)).getUTCDate();
  const mm = (m: number) => String(m).padStart(2, "0");
  return { desde: `${anio}-${mm(ini)}-01`, hasta: `${anio}-${mm(fin)}-${ultimoDia}` };
}

/** Opciones de prueba de un informe ASP: solo las usa el mock (ver `atenderAsp`). */
export interface OpcionesInforme {
  sinCampos?: string[];
  conTabla?: boolean;
  /** Libros (ciclo 12, P3): "V" (Libro de Ventas) o "C" (Libro de Compras), puesto por el link del menú. */
  wce?: string;
}

/**
 * Tablas FICTICIAS para la traza (ciclo 11, P4): una dentro del formulario (2 filas) y otra fuera
 * (4 filas, la de más filas). Solo existen con `conTabla`; nunca traen datos reales.
 */
const TABLA_DENTRO_FORMULARIO = "<table><tr><th>Ejemplo</th><th>Dato</th></tr><tr><td>A</td><td>1</td></tr></table>";
const TABLA_FUERA_FORMULARIO =
  "<table><tr><th>Ejemplo</th><th>Dato</th><th>Otro</th></tr><tr><td>A</td><td>1</td><td>2</td></tr><tr><td>B</td><td>3</td><td>4</td></tr><tr><td>C</td><td>5</td><td>6</td></tr></table>";

function conTablasDePrueba(html: string): string {
  return html.replace("</form>", `${TABLA_DENTRO_FORMULARIO}</form>`) + TABLA_FUERA_FORMULARIO;
}

function balance(metodo: string, campos: Campos, recordado: Campos | undefined, opciones: OpcionesInforme = {}): { r: RespuestaAsp; recordar?: Campos } {
  const titulo = "Balance de Comprobación y Saldos";
  if (metodo === "GET") {
    let html = quitarCampos(formularioBalance(recordado ?? DEF_BALANCE), opciones.sinCampos ?? []);
    if (opciones.conTabla) html = conTablasDePrueba(html);
    return { r: htmlOk(paginaAsp(titulo, html)) };
  }
  const periodo = periodoBalance(campos);
  const nivel = campos.nivel ?? "";
  if (!periodo || !LARGO_NIVEL[nivel]) {
    return { r: { codigo: 400, tipo: "text/html; charset=utf-8", cuerpo: "Parámetros inválidos" } };
  }
  const { desde, hasta } = periodo;
  // Se recuerda todo el formulario (como el real): los campos no enviados quedan en "".
  const recordar: Campos = Object.fromEntries(CAMPOS_BALANCE.map((n) => [n, campos[n] ?? ""]));
  const filas = calcularBalance(desde, hasta, nivel);
  const t = filas.reduce(
    (s, f) => ({ debe: s.debe + f.debe, haber: s.haber + f.haber, deudor: s.deudor + f.deudor, acreedor: s.acreedor + f.acreedor }),
    { debe: 0, haber: 0, deudor: 0, acreedor: 0 },
  );
  const cabecera = ["Cuenta", "Descripción", "Débitos", "Créditos", "Deudor", "Acreedor"];
  const celdas = filas.map((f) => [
    f.cuenta,
    f.nombre,
    montoXls(f.debe),
    montoXls(f.haber),
    f.deudor ? montoXls(f.deudor) : "",
    f.acreedor ? montoXls(f.acreedor) : "",
  ]);
  if (campos.accion === "exportar") {
    const e = empresa();
    const html = tablaXls(
      [titulo.toUpperCase(), `${e.razonSocial} - ${e.rut}`, `Desde ${desde} hasta ${hasta} - Nivel ${nivel}`],
      cabecera,
      celdas,
      ["TOTALES", "", montoXls(t.debe), montoXls(t.haber), montoXls(t.deudor), montoXls(t.acreedor)],
    );
    return { r: descargaXls("balance.xls", html), recordar };
  }
  const vista = tablaHtml(cabecera, [...celdas, ["TOTALES", "", montoXls(t.debe), montoXls(t.haber), montoXls(t.deudor), montoXls(t.acreedor)]], [2, 3, 4, 5]);
  return { r: htmlOk(paginaAsp(titulo, formularioBalance(recordar), vista)), recordar };
}

// -------------------------------------------------------------------- libros

interface DocumentoLibro {
  libro: "compras" | "ventas";
  tipo: string;
  folio: number;
  fecha: string;
  rut: string;
  razonSocial: string;
  exento: number;
  neto: number;
  iva: number;
  total: number;
}

/** Documentos del libro de un mes (también lo usan los tests). */
export function documentosLibro(libro: string, mes: string): DocumentoLibro[] {
  const { documentos } = leerFixture<{ documentos: DocumentoLibro[] }>("reportes/exportar-reporte/libros.json");
  return documentos
    .filter((d) => d.libro === libro && d.fecha.startsWith(mes))
    .sort((a, b) => a.fecha.localeCompare(b.fecha) || a.folio - b.folio);
}

const DEF_LIBROS: Campos = { mes: "1", ano: "2025", localT: "on", documT: "on" };
/** Mes del formulario real de Libros: número SIN cero a la izquierda (ciclo 11, P2; distinto de Balance). */
const MESES = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"];
const ANOS = ["2024", "2025", "2026", "2027"];

function formularioLibros(c: Campos): string {
  // Ciclo 10, P1: sin `action` hardcoded (ver `formularioBalance`): el formulario se envía a su
  // propia URL, literal u opaca. Ciclo 11, P2: `localT`/`documT` son casillas (ciclo11-asp.md).
  // Ciclo 12, P3: no hay selector de libro: compras/ventas lo decide `WCE` en la URL (ver `libros`).
  const marcada = (n: string) => (c[n] === "on" ? " checked" : "");
  return `<form name="f" method="post">
<input type="hidden" name="empresa" value="EJEMPLO"><input type="hidden" id="listo" name="listo" value="1">
<fieldset><legend>Período</legend>Mes ${select("mes", MESES, c.mes ?? "")} Año ${select("ano", ANOS, c.ano ?? "")}</fieldset>
<fieldset><legend>Local y documento</legend>
<label><input type="checkbox" name="localT" value="on"${marcada("localT")}> Todos los locales</label>
<label><input type="checkbox" name="documT" value="on"${marcada("documT")}> Todos los documentos</label></fieldset>
${BOTONES}</form>${scriptFormulario(`
if(!f.mes.value||!f.ano.value)return 'Seleccione el período';
return '';`)}`;
}

function libros(metodo: string, campos: Campos, recordado: Campos | undefined, opciones: OpcionesInforme = {}): { r: RespuestaAsp; recordar?: Campos } {
  const titulo = "Libro de Compras y Ventas";
  if (metodo === "GET") {
    let html = quitarCampos(formularioLibros(recordado ?? DEF_LIBROS), opciones.sinCampos ?? []);
    if (opciones.conTabla) html = conTablasDePrueba(html);
    return { r: htmlOk(paginaAsp(titulo, html)) };
  }
  // Ciclo 12, P3: el tipo lo fija el parámetro `WCE` del link del menú, nunca un campo del formulario.
  const libro = opciones.wce === "V" ? "ventas" : opciones.wce === "C" ? "compras" : "";
  const mes = campos.mes ?? "";
  const ano = campos.ano ?? "";
  // Solo "todos los locales" y "todos los documentos": el mock no modela filtros de local ni de tipo.
  if (!["compras", "ventas"].includes(libro) || !MESES.includes(mes) || !ANOS.includes(ano) || campos.localT !== "on" || campos.documT !== "on") {
    return { r: { codigo: 400, tipo: "text/html; charset=utf-8", cuerpo: "Parámetros inválidos" } };
  }
  const recordar: Campos = { mes, ano, localT: "on", documT: "on" };
  const docs = documentosLibro(libro, `${ano}-${mes.padStart(2, "0")}`);
  const t = docs.reduce(
    (s, d) => ({ exento: s.exento + d.exento, neto: s.neto + d.neto, iva: s.iva + d.iva, total: s.total + d.total }),
    { exento: 0, neto: 0, iva: 0, total: 0 },
  );
  const cabecera = ["Tipo", "Folio", "Fecha", "RUT", "Razón Social", "Exento", "Neto", "IVA", "Total"];
  const celdas = docs.map((d) => [
    d.tipo,
    String(d.folio),
    d.fecha.split("-").reverse().join("/"),
    d.rut,
    d.razonSocial,
    montoXls(d.exento),
    montoXls(d.neto),
    montoXls(d.iva),
    montoXls(d.total),
  ]);
  const totales = ["TOTALES", "", "", "", `${docs.length} documentos`, montoXls(t.exento), montoXls(t.neto), montoXls(t.iva), montoXls(t.total)];
  if (campos.accion === "exportar") {
    const e = empresa();
    const html = tablaXls(
      [`LIBRO DE ${libro.toUpperCase()}`, `${e.razonSocial} - ${e.rut}`, `Período ${mes}/${ano}`],
      cabecera,
      celdas,
      totales,
    );
    return { r: descargaXls(`libro_${libro}_${ano}${mes}.xls`, html), recordar };
  }
  const vista = tablaHtml(cabecera, [...celdas, totales], [5, 6, 7, 8]);
  return { r: htmlOk(paginaAsp(titulo, formularioLibros(recordar), vista)), recordar };
}

// ----------------------------------------------------------------- despacho

const INFORMES: Record<string, typeof balance> = { "balance.asp": balance, "libros.asp": libros };

/**
 * Rutas OPACAS (ciclo 10, P1): simulan el `*.defontana.com/sistema/:id/:id` que mostró la quinta
 * corrida real (dos segmentos numéricos, SIN el nombre del archivo `.asp`) — la forma que el código
 * de antes de este ciclo (que adivinaba un regex por nombre de archivo) nunca iba a reconocer. El
 * segundo segmento identifica el informe solo para el despacho INTERNO del mock (nunca algo que el
 * código bajo prueba lea): el criterio estructural nuevo (`/sistema/...` + al menos un `form`) no
 * necesita saber qué informe es.
 */
const INFORMES_POR_ID_OPACO: Record<string, string> = { "100": "balance.asp", "200": "libros.asp" };

/** Atiende `/sistema/<informe>.asp` o `/sistema/<id>/<id>` (ciclo 10, P1). `null` si no es un informe conocido. */
export function atenderAsp(
  ruta: string,
  metodo: string,
  sesion: string,
  campos: Campos,
  memoria: MemoriaAsp,
  opciones: { sinFormulario?: boolean; sinCampos?: string[]; conTabla?: boolean; wce?: string } = {},
): RespuestaAsp | null {
  if (ruta === "/sistema/482913/300" && metodo === "GET") {
    return htmlOk(paginaAsp("Ventas ficticias", '<form><input name="estado"><p>Factura Ejemplo</p></form>'));
  }
  const directo = /^\/sistema\/([a-z]+\.asp)$/.exec(ruta);
  const opaco = /^\/sistema\/\d+\/(\d+)$/.exec(ruta);
  const archivo = directo ? directo[1]! : opaco ? INFORMES_POR_ID_OPACO[opaco[1]!] : undefined;
  const informe = archivo ? INFORMES[archivo] : undefined;
  if (!archivo || !informe || (metodo !== "GET" && metodo !== "POST")) return null;
  // Variante "sin formulario" (ciclo 10, P1): simula el marco ASP ya reconocido estructuralmente
  // pero todavía "cargando" (sin ningún `<form>` adentro), para ejercitar `asp_sin_formulario` sin
  // depender de ganarle una carrera al tiempo real.
  if (opciones.sinFormulario && metodo === "GET") {
    return { codigo: 200, tipo: "text/html; charset=utf-8", cuerpo: paginaAsp("Cargando…", "<p>Cargando informe… DATOS FICTICIOS</p>") };
  }
  const { r, recordar } = informe(metodo, campos, memoria.leer(sesion, archivo), {
    sinCampos: opciones.sinCampos,
    conTabla: opciones.conTabla,
    wce: opciones.wce,
  });
  if (recordar) memoria.guardar(sesion, archivo, recordar);
  return r;
}
