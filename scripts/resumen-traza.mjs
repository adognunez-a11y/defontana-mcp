#!/usr/bin/env node
/**
 * Resume el JSON de forma y traza que deja `doctor --verificar-acciones --debug`.
 *
 * Uso: node scripts/resumen-traza.mjs <ruta-al-json>
 *
 * Imprime, en este orden: una línea por acción (error y esquema), los `pasos`
 * de cada una, los conteos de `red`/`descartadas`, las etapas ASP (ciclo 12,
 * P2: solo si la acción tiene `etapas`), las pestañas con las pantallas del
 * menú en `true`, y la `estructura` de cada marco. Si todas las
 * acciones comparten `paginas`/`estructura`, el bloque se imprime una sola vez.
 * El formato histórico conserva texto diagnóstico libre y no es un filtro de
 * privacidad. Las grabaciones usan una proyección separada con vocabulario
 * cerrado. Los rechazos no imprimen el contenido ni la ruta del archivo.
 */
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Estas listas limitan la proyección de grabaciones; el histórico conserva texto libre.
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

const siNo = (v) => (v === true ? "sí" : "no");
const entero = (v) => (Number.isFinite(v) ? v : 0);
const texto = (v, siFalta) => (typeof v === "string" && v !== "" ? v : siFalta);

/** Una línea por acción: nombre, error (o "ok") y esquema. */
function bloqueAcciones(acciones) {
  const lineas = ["Acciones:"];
  if (!acciones.length) return [...lineas, "(sin acciones)"];
  for (const a of acciones) {
    const error = texto(a?.error, "ok");
    const esquema = a?.esquema === true ? "true" : a?.esquema === false ? "false" : "null";
    lineas.push(`- ${texto(a?.accion, "<sin nombre>")} | error: ${error} | esquema: ${esquema}`);
  }
  return lineas;
}

/** Los pasos de una acción en una sola línea. */
function lineaPasos(a) {
  if (!Array.isArray(a?.pasos) || !a.pasos.length) return "(sin pasos)";
  return a.pasos
    .map((p) => {
      const estado = p?.ok === true ? "ok" : "FALLO";
      let paso = `${texto(p?.paso, "?")}:${estado}:${entero(p?.ms)}`;
      if (typeof p?.motivo === "string" && p.motivo) paso += ` motivo=${p.motivo}`;
      if (typeof p?.condicion === "string" && p.condicion) paso += ` condicion=${p.condicion}`;
      return paso;
    })
    .join(" ");
}

/** Conteo de requests vistas y descartadas por tipo. */
function lineaRed(a) {
  const red = Array.isArray(a?.red) ? `${a.red.length}` : "(sin red)";
  const d = a?.descartadas;
  const descartadas =
    d && typeof d === "object"
      ? `imagen=${entero(d.imagen)} fuente=${entero(d.fuente)} estilo=${entero(d.estilo)} otro=${entero(d.otro)}`
      : "(sin descartadas)";
  return `red: ${red} | descartadas: ${descartadas}`;
}

/** Pestañas y, por marco, solo las pantallas del menú que dieron true. */
function lineasPaginas(a) {
  if (!Array.isArray(a?.paginas)) return ["(sin paginas)"];
  if (!a.paginas.length) return ["(sin pestañas)"];
  return a.paginas.map((p, i) => {
    const marcos = Array.isArray(p?.marcos) ? p.marcos : [];
    const detalle = marcos.length
      ? marcos
          .map((m, j) => {
            const menu = m && typeof m.menu === "object" && m.menu !== null
              ? PANTALLAS.filter((pantalla) => m.menu[pantalla] === true)
              : null;
            const vistas = menu === null ? "(sin menu)" : menu.length ? menu.join(", ") : "-";
            return `m${j} ${texto(m?.url, "<url>")} menu=${vistas}`;
          })
          .join("; ")
      : "marcos: -";
    return `p${i} ${texto(p?.url, "<url>")} | ${detalle}`;
  });
}

/** Foto estructural de cada marco, solo con las claves de las listas blancas. */
function lineasEstructura(a) {
  if (!Array.isArray(a?.paginas)) return ["(sin estructura)"];
  const lineas = [];
  a.paginas.forEach((p, i) => {
    const marcos = Array.isArray(p?.marcos) ? p.marcos : [];
    marcos.forEach((m, j) => {
      const e = m?.estructura;
      if (!e || typeof e !== "object") return;
      const etiquetas = ETIQUETAS.map((k) => [k, entero(e.etiquetas?.[k])])
        .filter(([, n]) => n > 0)
        .map(([k, n]) => `${k}=${n}`)
        .join(" ");
      const palabras = PALABRAS.map((k) => [k, e.palabras?.[k]])
        .filter(([, p]) => p && entero(p.total) > 0)
        .map(([k, p]) => `${k}=${entero(p.total)}/${entero(p.dentroDeNavOMenu)}`)
        .join(" ");
      lineas.push(
        `p${i}/m${j} etiquetas: ${etiquetas || "-"} | ` +
          `appRoot=${siNo(e.appRoot)} shadowHosts=${entero(e.shadowHosts)} ` +
          `selectorEmpresa=${siNo(e.selectorEmpresa)} campoContrasena=${siNo(e.campoContrasena)} ` +
          `scroll=${siNo(e.scroll)} largoTexto=${entero(e.largoTexto)} | ` +
          `palabras: ${palabras || "-"}`,
      );
    });
  });
  return lineas.length ? lineas : ["(sin estructura)"];
}

/** Lista blanca de etapas ASP (ciclo 12, P2): mismos nombres que `NombreEtapaAsp` en `traza.ts`. */
const ETAPAS_ASP = [
  "pantalla_abierta",
  "formulario_encontrado",
  "campos_llenados",
  "consulta_enviada",
  "resultado_visible",
  "tabla_leida",
  "esquema_valido",
];

/** Las etapas ASP de una acción en una línea: `etapa:ok` o `etapa:FALLO motivo=…` (solo códigos fijos). */
function lineaEtapas(a) {
  if (!Array.isArray(a?.etapas) || !a.etapas.length) return null;
  return a.etapas
    .filter((e) => ETAPAS_ASP.includes(e?.etapa))
    .map((e) => {
      let etapa = `${e.etapa}:${e?.ok === true ? "ok" : "FALLO"}`;
      if (typeof e?.motivo === "string" && /^[a-z0-9_]{1,64}$/.test(e.motivo)) etapa += ` motivo=${e.motivo}`;
      return etapa;
    })
    .join(" ");
}

/** Agrupa bloques idénticos para imprimirlos una sola vez. */
function agrupar(acciones, bloqueDe) {
  const grupos = new Map();
  for (const a of acciones) {
    const bloque = bloqueDe(a);
    const clave = bloque.join("\n");
    const grupo = grupos.get(clave);
    if (grupo) grupo.acciones.push(texto(a?.accion, "<sin nombre>"));
    else grupos.set(clave, { bloque, acciones: [texto(a?.accion, "<sin nombre>")] });
  }
  return [...grupos.values()];
}

function etiquetaGrupo(grupo, total) {
  if (total === 1) return "(1 acción)";
  if (grupo.acciones.length === total) return `(igual en las ${total} acciones)`;
  return `(acciones: ${grupo.acciones.join(", ")})`;
}

function bloqueAgrupado(titulo, acciones, bloqueDe) {
  const lineas = [titulo];
  for (const grupo of agrupar(acciones, bloqueDe)) {
    lineas.push(`- ${etiquetaGrupo(grupo, acciones.length)}`);
    for (const linea of grupo.bloque) lineas.push(`  ${linea}`);
  }
  return lineas;
}

// El archivo de grabación es entrada no confiable, incluso si fue redactado antes.
const LIMITE_BYTES = 1024 * 1024;
const LIMITE_RESUMEN_BYTES = 256 * 1024;
const AVISO_HISTORICO = "Histórico: diagnóstico con texto libre; no es un filtro de privacidad.";
const ERRORES_PUBLICOS = new Set([
  "archivo demasiado grande",
  "archivo inválido",
  "el archivo no es JSON válido",
  "formatos mezclados",
  "formato de grabación inválido",
  'el archivo no tiene una lista "acciones"',
  "versión histórica no admitida",
  "el formato no está admitido",
  "el resumen supera 256 KiB",
]);
const SEGMENTOS_GRABACION = new Set(["login", "logout", "dashboard", "erp", "erp-shell", "graphql", "sistema", "ventas", "compras", "inventario", "contabilidad", "balance.asp", "libros.asp", ":id"]);
const PALABRAS_GRABACION = new Set([...PALABRAS, "enlace_sin_palabra_conocida"]);
const propio = (obj, clave) => obj !== null && typeof obj === "object" && Object.hasOwn(obj, clave) ? obj[clave] : undefined;
const cuentaSegura = (n) => Number.isSafeInteger(n) && n >= 0 && n <= 1000000 ? n : 0;

function caminoSeguro(camino) {
  if (typeof camino !== "string" || camino.length > 256) return null;
  if (PALABRAS_GRABACION.has(camino)) return camino;
  if (camino === "/") return camino;
  if (!/^\/(?:[a-z.:_-]+(?:\/[a-z.:_-]+)*)?$/.test(camino)) return null;
  return camino.split("/").slice(1).every((s) => SEGMENTOS_GRABACION.has(s)) ? camino : null;
}

function resumirGrabacion(datos) {
  const pasos = propio(datos, "pasos");
  const marcos = propio(datos, "marcos");
  const red = propio(datos, "red");
  if (propio(datos, "formato") !== 1 || !Array.isArray(pasos) || !Array.isArray(marcos) || !Array.isArray(red)) {
    throw new Error("formato de grabación inválido");
  }
  const visibles = pasos.slice(0, 200);
  const lineas = ["Grabación:", `pasos=${cuentaSegura(propio(datos, "totalPasos"))} marcos=${Math.min(marcos.length, 100)} gruposRed=${Math.min(red.length, 500)}`];
  let requests = 0;
  for (const r of red.slice(0, 500)) requests = Math.min(1000000, requests + cuentaSegura(propio(r, "repeticiones")));
  lineas.push(`requests=${requests} descartes=${cuentaSegura(propio(datos, "descartes"))} marcosOmitidos=${cuentaSegura(propio(datos, "marcosOmitidos"))} truncado=${propio(datos, "truncado") === true ? "sí" : "no"}`);
  lineas.push("Pasos:");
  for (const p of visibles) {
    const camino = caminoSeguro(propio(p, "camino"));
    const cadena = propio(p, "cadena");
    const palabras = Array.isArray(cadena) ? cadena.slice(0, 32).filter((v) => typeof v === "string" && PALABRAS.includes(v)) : [];
    lineas.push(`- ${camino ?? "(omitido)"}${palabras.length ? ` | ${palabras.join(" > ")}` : ""}`);
  }
  if (pasos.length > 200 || marcos.length > 100 || red.length > 500) lineas.push("(resumen limitado)");
  return lineas.join("\n") + "\n";
}

/** Texto del resumen a partir del contenido del JSON. Lanza Error si no sirve. */
export function resumirTraza(contenido) {
  if (typeof contenido !== "string" || Buffer.byteLength(contenido, "utf8") > LIMITE_BYTES) throw new Error("archivo demasiado grande");
  let datos;
  try {
    datos = JSON.parse(contenido);
  } catch {
    throw new Error("el archivo no es JSON válido");
  }
  if (!datos || typeof datos !== "object" || Array.isArray(datos)) {
    throw new Error("el formato no está admitido");
  }
  if (datos && typeof datos === "object") {
    const acciones = Object.hasOwn(datos, "acciones");
    const grabacion = ["pasos", "marcos", "red"].some((k) => Object.hasOwn(datos, k));
    if (acciones && grabacion) throw new Error("formatos mezclados");
    if (acciones) {
      if (Object.hasOwn(datos, "formato") && datos.formato !== 1) {
        throw new Error("versión histórica no admitida");
      }
    } else if (grabacion || Object.hasOwn(datos, "formato")) {
      return acotarResumen(resumirGrabacion(datos));
    } else {
      throw new Error('el archivo no tiene una lista "acciones"');
    }
  }
  if (!Array.isArray(datos.acciones)) throw new Error('el archivo no tiene una lista "acciones"');

  const acciones = datos.acciones;
  const lineas = [AVISO_HISTORICO, ...bloqueAcciones(acciones)];
  if (!acciones.length) return acotarResumen(lineas.join("\n") + "\n");

  lineas.push("", "Pasos:");
  for (const a of acciones) lineas.push(`- ${texto(a?.accion, "<sin nombre>")}: ${lineaPasos(a)}`);

  lineas.push("", "Red:");
  for (const a of acciones) lineas.push(`- ${texto(a?.accion, "<sin nombre>")} | ${lineaRed(a)}`);

  const etapas = acciones.filter((a) => lineaEtapas(a) !== null);
  if (etapas.length) {
    lineas.push("", "Etapas ASP:");
    for (const a of etapas) lineas.push(`- ${texto(a?.accion, "<sin nombre>")}: ${lineaEtapas(a)}`);
  }

  lineas.push("", ...bloqueAgrupado("Páginas:", acciones, lineasPaginas));
  lineas.push("", ...bloqueAgrupado("Estructura:", acciones, lineasEstructura));
  return acotarResumen(lineas.join("\n") + "\n");
}

function acotarResumen(resumen) {
  if (Buffer.byteLength(resumen, "utf8") > LIMITE_RESUMEN_BYTES) {
    throw new Error("el resumen supera 256 KiB");
  }
  return resumen;
}

/** Lee como máximo el límite más un byte y solo archivos regulares. */
function leerAcotado(ruta) {
  const flags = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0);
  const fd = openSync(ruta, flags);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > LIMITE_BYTES) throw new Error("archivo inválido");
    const buffer = Buffer.alloc(LIMITE_BYTES + 1);
    let total = 0;
    while (total < buffer.length) {
      const n = readSync(fd, buffer, total, buffer.length - total, null);
      if (!n) break;
      total += n;
    }
    if (total > LIMITE_BYTES) throw new Error("archivo demasiado grande");
    return buffer.subarray(0, total).toString("utf8");
  } finally { closeSync(fd); }
}

/** CLI: lee el archivo, imprime el resumen y devuelve el código de salida. */
export function main(argv = process.argv.slice(2), salida = process.stdout, error = process.stderr, resumidor = resumirTraza) {
  const ruta = argv[0];
  if (!ruta) {
    error.write("uso: node scripts/resumen-traza.mjs <ruta-al-json>\n");
    return 2;
  }

  let contenido;
  try {
    contenido = leerAcotado(ruta);
  } catch {
    error.write("[resumen-traza] no se pudo leer el archivo o excede el límite.\n");
    return 1;
  }

  let resumen;
  try {
    resumen = resumidor(contenido);
  } catch (e) {
    const motivo = e instanceof Error && ERRORES_PUBLICOS.has(e.message) ? e.message : "archivo inválido";
    error.write(`[resumen-traza] ${motivo}\n`);
    return 1;
  }

  salida.write(resumen);
  return 0;
}

const ejecutadoDirecto = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (ejecutadoDirecto) process.exitCode = main();
