#!/usr/bin/env node
/**
 * Compara dos JSON de forma y traza que deja
 * `doctor --verificar-acciones --debug` e imprime solo lo que cambió.
 *
 * Uso: node scripts/comparar-trazas.mjs <anterior.json> <nuevo.json>
 *
 * Recorre las mismas claves que `scripts/resumen-traza.mjs` (misma lista
 * blanca): error y esquema por acción, pasos (`ok`, motivo, condición y ms),
 * pantallas del menú por marco, conteos de `red`/`descartadas` y la
 * `estructura` de cada marco. Nunca imprime valores fuera de esas claves; si
 * un archivo no es JSON válido o no trae `acciones`, sale con código 1 y un
 * mensaje claro, sin mostrar su contenido.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Listas blancas copiadas de `src/nucleo/pantallas.ts`, igual que en
// `resumen-traza.mjs`: solo se comparan e imprimen estas claves.
const ETIQUETAS = ["a", "button", "nav", "ul", "li", "input", "select", "iframe", "canvas", "img", "form"];
const PALABRAS = [
  "Balance",
  "Balances",
  "Libro",
  "Libros",
  "Mayor",
  "Artículo",
  "Artículos",
  "Producto",
  "Productos",
  "Inventario",
  "Documento",
  "Documentos",
  "Factura",
  "Facturas",
  "Saldo",
  "Saldos",
  "Informe",
  "Informes",
  "Reporte",
  "Reportes",
  "Estado",
  "Estados",
  "Ventas",
  "Compras",
  "Contabilidad",
  "Menú",
  "Inicio",
];
const PANTALLAS = [
  "Ventas › Documentos (o Compras › Documentos)",
  "Inventario › Artículos",
  "Contabilidad › Balance",
  "Contabilidad › Libros de compra y venta",
  "Inventario › Listado de Documentos",
  "Compras › Orden de Compra › Mis Documentos",
];
const BANDERAS = ["appRoot", "selectorEmpresa", "campoContrasena", "scroll"];
const CONTADORES = ["shadowHosts", "largoTexto"];
const DESCARTADAS = ["imagen", "fuente", "estilo", "otro"];
const LIMITE = 2400;

const siNo = (v) => (v === true ? "sí" : "no");
const entero = (v) => (Number.isFinite(v) ? v : 0);
const texto = (v, siFalta) => (typeof v === "string" && v !== "" ? v : siFalta);
const esquemaTexto = (v) => (v === true ? "true" : v === false ? "false" : "null");

/** Lista de acciones indexada por nombre; si se repite, vale la primera. */
function mapaAcciones(acciones) {
  const mapa = new Map();
  for (const a of acciones) {
    const nombre = texto(a?.accion, "<sin nombre>");
    if (!mapa.has(nombre)) mapa.set(nombre, a);
  }
  return mapa;
}

/** Pasos indexados por nombre; si se repite, vale el último. */
function mapaPasos(accion) {
  const mapa = new Map();
  if (!Array.isArray(accion?.pasos)) return mapa;
  for (const p of accion.pasos) mapa.set(texto(p?.paso, "?"), p);
  return mapa;
}

/** ¿La duración cambió más de 50% respecto de la anterior? */
function cambioDuracion(antes, despues) {
  if (antes === despues) return false;
  if (antes === 0) return despues !== 0;
  return Math.abs(despues - antes) / antes > 0.5;
}

function porcentaje(antes, despues) {
  if (antes === 0) return "";
  const pct = Math.round(((despues - antes) / antes) * 100);
  return ` (${pct > 0 ? "+" : ""}${pct}%)`;
}

/** Cambios de error y esquema por acción, incluidas las que aparecen o faltan. */
function lineasAcciones(anteriores, nuevas) {
  const lineas = [];
  for (const [nombre, a] of nuevas) {
    const b = anteriores.get(nombre);
    if (!b) {
      lineas.push(`- ${nombre}: solo en la corrida nueva`);
      continue;
    }
    const cambios = [];
    const errorAntes = texto(b?.error, "ok");
    const errorNuevo = texto(a?.error, "ok");
    if (errorAntes !== errorNuevo) cambios.push(`error ${errorAntes}→${errorNuevo}`);
    const esquemaAntes = esquemaTexto(b?.esquema);
    const esquemaNuevo = esquemaTexto(a?.esquema);
    if (esquemaAntes !== esquemaNuevo) cambios.push(`esquema ${esquemaAntes}→${esquemaNuevo}`);
    if (cambios.length) lineas.push(`- ${nombre}: ${cambios.join(" | ")}`);
  }
  for (const nombre of anteriores.keys()) {
    if (!nuevas.has(nombre)) lineas.push(`- ${nombre}: solo en la corrida anterior`);
  }
  return lineas;
}

/** Cambios de un paso: estado, motivo, condición y duración. */
function cambiosDePasos(antes, despues) {
  const viejos = mapaPasos(antes);
  const nuevos = mapaPasos(despues);
  const lineas = [];
  for (const [paso, p] of nuevos) {
    const q = viejos.get(paso);
    if (!q) {
      lineas.push(`${paso}: solo en la corrida nueva`);
      continue;
    }
    const cambios = [];
    const okAntes = q?.ok === true;
    const okNuevo = p?.ok === true;
    if (okAntes !== okNuevo) cambios.push(okAntes ? "ok→FALLO" : "FALLO→ok");
    const motivoAntes = texto(q?.motivo, "-");
    const motivoNuevo = texto(p?.motivo, "-");
    if (motivoAntes !== motivoNuevo) cambios.push(`motivo ${motivoAntes}→${motivoNuevo}`);
    const condicionAntes = texto(q?.condicion, "-");
    const condicionNueva = texto(p?.condicion, "-");
    if (condicionAntes !== condicionNueva) cambios.push(`condicion ${condicionAntes}→${condicionNueva}`);
    const msAntes = entero(q?.ms);
    const msNuevo = entero(p?.ms);
    if (cambioDuracion(msAntes, msNuevo)) {
      cambios.push(`ms ${msAntes}→${msNuevo}${porcentaje(msAntes, msNuevo)}`);
    }
    if (cambios.length) lineas.push(`${paso}: ${cambios.join(" | ")}`);
  }
  for (const paso of viejos.keys()) {
    if (!nuevos.has(paso)) lineas.push(`${paso}: solo en la corrida anterior`);
  }
  return lineas;
}

function lineasPasos(comunes) {
  const lineas = [];
  for (const { nombre, antes, despues } of comunes) {
    const cambios = cambiosDePasos(antes, despues);
    if (!cambios.length) continue;
    lineas.push(`- ${nombre}:`);
    for (const cambio of cambios) lineas.push(`  ${cambio}`);
  }
  return lineas;
}

/** Pantallas del menú que cambiaron, por pestaña y marco. */
function cambiosDeMenu(antes, despues) {
  const paginasAntes = Array.isArray(antes?.paginas) ? antes.paginas : [];
  const paginasNuevas = Array.isArray(despues?.paginas) ? despues.paginas : [];
  const lineas = [];
  const paginas = Math.min(paginasAntes.length, paginasNuevas.length);
  for (let i = 0; i < paginas; i++) {
    const marcosAntes = Array.isArray(paginasAntes[i]?.marcos) ? paginasAntes[i].marcos : [];
    const marcosNuevos = Array.isArray(paginasNuevas[i]?.marcos) ? paginasNuevas[i].marcos : [];
    const marcos = Math.min(marcosAntes.length, marcosNuevos.length);
    for (let j = 0; j < marcos; j++) {
      const menuAntes = marcosAntes[j]?.menu;
      const menuNuevo = marcosNuevos[j]?.menu;
      const cambios = [];
      for (const pantalla of PANTALLAS) {
        const vistoAntes = menuAntes && typeof menuAntes === "object" ? menuAntes[pantalla] === true : false;
        const vistoNuevo = menuNuevo && typeof menuNuevo === "object" ? menuNuevo[pantalla] === true : false;
        if (vistoAntes !== vistoNuevo) cambios.push(`${pantalla} ${vistoAntes}→${vistoNuevo}`);
      }
      if (!cambios.length) continue;
      const url = texto(marcosNuevos[j]?.url, texto(marcosAntes[j]?.url, "<url>"));
      lineas.push(`p${i}/m${j} ${url} | ${cambios.join("; ")}`);
    }
  }
  return lineas;
}

/** Etiquetas, banderas, contadores y palabras que cambiaron en una estructura. */
function cambiosDeEstructura(antes, despues) {
  if (!antes && !despues) return [];
  const partes = [];

  const etiquetas = ETIQUETAS.map((k) => [k, entero(antes?.etiquetas?.[k]), entero(despues?.etiquetas?.[k])])
    .filter(([, a, b]) => a !== b)
    .map(([k, a, b]) => `${k} ${a}→${b}`);
  if (etiquetas.length) partes.push(`etiquetas ${etiquetas.join(", ")}`);

  const banderas = BANDERAS.filter((k) => (antes?.[k] === true) !== (despues?.[k] === true)).map(
    (k) => `${k} ${siNo(antes?.[k])}→${siNo(despues?.[k])}`,
  );
  const contadores = CONTADORES.map((k) => [k, entero(antes?.[k]), entero(despues?.[k])])
    .filter(([, a, b]) => a !== b)
    .map(([k, a, b]) => `${k} ${a}→${b}`);
  const numeros = [...banderas, ...contadores];
  if (numeros.length) partes.push(numeros.join(", "));

  const palabras = PALABRAS.map((k) => {
    const a = antes?.palabras?.[k];
    const b = despues?.palabras?.[k];
    return [k, entero(a?.total), entero(a?.dentroDeNavOMenu), entero(b?.total), entero(b?.dentroDeNavOMenu)];
  })
    .filter(([, ta, da, tb, db]) => ta !== tb || da !== db)
    .map(([k, ta, da, tb, db]) => `${k} ${ta}/${da}→${tb}/${db}`);
  if (palabras.length) partes.push(`palabras ${palabras.join(", ")}`);

  return partes;
}

/** Estructura que cambió, por pestaña y marco. */
function lineasEstructura(antes, despues) {
  const paginasAntes = Array.isArray(antes?.paginas) ? antes.paginas : [];
  const paginasNuevas = Array.isArray(despues?.paginas) ? despues.paginas : [];
  const lineas = [];
  const paginas = Math.min(paginasAntes.length, paginasNuevas.length);
  for (let i = 0; i < paginas; i++) {
    const marcosAntes = Array.isArray(paginasAntes[i]?.marcos) ? paginasAntes[i].marcos : [];
    const marcosNuevos = Array.isArray(paginasNuevas[i]?.marcos) ? paginasNuevas[i].marcos : [];
    const marcos = Math.min(marcosAntes.length, marcosNuevos.length);
    for (let j = 0; j < marcos; j++) {
      const cambios = cambiosDeEstructura(marcosAntes[j]?.estructura, marcosNuevos[j]?.estructura);
      if (!cambios.length) continue;
      const url = texto(marcosNuevos[j]?.url, texto(marcosAntes[j]?.url, "<url>"));
      lineas.push(`p${i}/m${j} ${url} | ${cambios.join(" | ")}`);
    }
  }
  return lineas;
}

/** Conteos de red y descartadas que cambiaron por acción. */
function lineasRed(comunes) {
  const lineas = [];
  for (const { nombre, antes, despues } of comunes) {
    const cambios = [];
    const redAntes = Array.isArray(antes?.red) ? antes.red.length : 0;
    const redNueva = Array.isArray(despues?.red) ? despues.red.length : 0;
    if (redAntes !== redNueva) cambios.push(`red ${redAntes}→${redNueva}`);
    for (const clave of DESCARTADAS) {
      const antesN = entero(antes?.descartadas?.[clave]);
      const despuesN = entero(despues?.descartadas?.[clave]);
      if (antesN !== despuesN) cambios.push(`descartadas ${clave} ${antesN}→${despuesN}`);
    }
    if (cambios.length) lineas.push(`- ${nombre}: ${cambios.join(" | ")}`);
  }
  return lineas;
}

function etiquetaGrupo(grupo, total) {
  if (total === 1) return "(1 acción)";
  if (grupo.acciones.length === total) return `(igual en las ${total} acciones)`;
  return `(acciones: ${grupo.acciones.join(", ")})`;
}

/** Agrupa bloques idénticos de menú o estructura para no repetirlos. */
function lineasAgrupadas(comunes, bloqueDe) {
  const grupos = new Map();
  for (const { nombre, antes, despues } of comunes) {
    const bloque = bloqueDe(antes, despues);
    if (!bloque.length) continue;
    const clave = bloque.join("\n");
    const grupo = grupos.get(clave);
    if (grupo) grupo.acciones.push(nombre);
    else grupos.set(clave, { bloque, acciones: [nombre] });
  }
  const lineas = [];
  for (const grupo of grupos.values()) {
    lineas.push(`- ${etiquetaGrupo(grupo, comunes.length)}`);
    for (const linea of grupo.bloque) lineas.push(`  ${linea}`);
  }
  return lineas;
}

function agregarSeccion(destino, titulo, cuerpo) {
  if (!cuerpo.length) return;
  if (destino.length) destino.push("");
  destino.push(titulo, ...cuerpo);
}

/** Recorta por líneas completas para no pasar el límite de caracteres. */
function limitarSalida(lineas) {
  const completa = `${lineas.join("\n")}\n`;
  if (completa.length <= LIMITE) return completa;
  const reserva = "\n… (recortado)\n".length;
  const recorte = [];
  let largo = 0;
  for (const linea of lineas) {
    if (largo + linea.length + 1 > LIMITE - reserva) break;
    recorte.push(linea);
    largo += linea.length + 1;
  }
  return `${recorte.join("\n")}\n… (recortado)\n`;
}

/** Compara dos trazas ya parseadas y devuelve el texto de los cambios. */
function comparar(anterior, nuevo) {
  const accionesAnteriores = mapaAcciones(anterior.acciones);
  const accionesNuevas = mapaAcciones(nuevo.acciones);
  const comunes = [];
  for (const [nombre, despues] of accionesNuevas) {
    const antes = accionesAnteriores.get(nombre);
    if (antes) comunes.push({ nombre, antes, despues });
  }

  const lineas = [];
  agregarSeccion(lineas, "Acciones:", lineasAcciones(accionesAnteriores, accionesNuevas));
  agregarSeccion(lineas, "Pasos:", lineasPasos(comunes));
  agregarSeccion(lineas, "Menú:", lineasAgrupadas(comunes, cambiosDeMenu));
  agregarSeccion(lineas, "Red:", lineasRed(comunes));
  agregarSeccion(lineas, "Estructura:", lineasAgrupadas(comunes, lineasEstructura));

  return lineas.length ? limitarSalida(lineas) : "Sin cambios\n";
}

function parsearTraza(contenido, rol) {
  let datos;
  try {
    datos = JSON.parse(contenido);
  } catch {
    throw new Error(`el archivo ${rol} no es JSON válido`);
  }
  if (!datos || typeof datos !== "object" || !Array.isArray(datos.acciones)) {
    throw new Error(`el archivo ${rol} no tiene una lista "acciones"`);
  }
  return datos;
}

/** Texto de la comparación a partir del contenido de los dos JSON. */
export function compararTrazas(contenidoAnterior, contenidoNuevo) {
  return comparar(parsearTraza(contenidoAnterior, "anterior"), parsearTraza(contenidoNuevo, "nuevo"));
}

/** CLI: lee los dos archivos, imprime los cambios y devuelve el código de salida. */
export function main(argv = process.argv.slice(2), salida = process.stdout, error = process.stderr) {
  const [rutaAnterior, rutaNuevo] = argv;
  if (!rutaAnterior || !rutaNuevo) {
    error.write("uso: node scripts/comparar-trazas.mjs <anterior.json> <nuevo.json>\n");
    return 2;
  }

  let contenidoAnterior;
  try {
    contenidoAnterior = readFileSync(rutaAnterior, "utf8");
  } catch {
    error.write(`[comparar-trazas] no se pudo leer el archivo anterior: ${rutaAnterior}\n`);
    return 1;
  }

  let contenidoNuevo;
  try {
    contenidoNuevo = readFileSync(rutaNuevo, "utf8");
  } catch {
    error.write(`[comparar-trazas] no se pudo leer el archivo nuevo: ${rutaNuevo}\n`);
    return 1;
  }

  let anterior;
  try {
    anterior = parsearTraza(contenidoAnterior, "anterior");
  } catch (e) {
    const motivo = e instanceof Error ? e.message : "archivo inválido";
    error.write(`[comparar-trazas] ${motivo}: ${rutaAnterior}\n`);
    return 1;
  }

  let nuevo;
  try {
    nuevo = parsearTraza(contenidoNuevo, "nuevo");
  } catch (e) {
    const motivo = e instanceof Error ? e.message : "archivo inválido";
    error.write(`[comparar-trazas] ${motivo}: ${rutaNuevo}\n`);
    return 1;
  }

  salida.write(comparar(anterior, nuevo));
  return 0;
}

const ejecutadoDirecto = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (ejecutadoDirecto) process.exitCode = main();
