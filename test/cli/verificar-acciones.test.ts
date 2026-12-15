/**
 * `doctor --verificar-acciones`: la salida (texto y JSON) NUNCA contiene
 * campos de datos. Se corre contra el mock y se busca en la salida cada valor
 * de los fixtures (nombres "Ejemplo", RUT, montos, códigos ART-, folios).
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { CREDENCIALES_MOCK } from "../../mock/credenciales.js";
import { iniciarMock } from "../../mock/servidor.js";
import listarFacturas from "../ayudas/reserva/ventas/listar-facturas.js";
import { acciones as registradas } from "../../src/acciones/index.js";
import buscarProductos from "../ayudas/reserva/inventario/hipotesis-articulos.js";
import exportarReporte from "../ayudas/reserva/reportes/exportar-reporte.js";
import {
  CLAVES_VERIFICACION,
  comandoVerificarAcciones,
  correrVerificacion,
} from "../../src/cli/comandos/verificar-acciones.js";
import { CLAVE_OMITIDA, CLAVES_HOMOGENEAS_MAX, formaDe } from "../../src/cli/comandos/forma-respuestas.js";
import { definirAccion, type AccionCualquiera } from "../../src/nucleo/accion.js";
import { fueraDeRepoOIgnorado } from "../../src/sesion/archivos.js";
import { resolverConfiguracion } from "../../src/nucleo/config.js";
import { formatoClp } from "../../src/nucleo/parseo.js";
import { ejecutorDePrueba } from "../ayudas/nucleo.js";
import { Captura, keychainFalso } from "../ayudas/keychain-falso.js";

const execFileP = promisify(execFile);
const RAIZ = path.resolve(import.meta.dirname, "../..");
const CLI = path.join(RAIZ, "dist/cli/index.js");
const FIXTURES = path.join(RAIZ, "mock/fixtures");

const ENUMS_NO_DATO = new Set(["venta", "compra", "ventas", "compras", "cliente", "proveedor"]);

/** Todos los valores "de datos" de los fixtures que jamás deben aparecer. */
function valoresProhibidos(): string[] {
  const valores = new Set<string>(["Ejemplo", "ART-", "$", "11.111.111-1", "11111111-1", "@ejemplo.cl", "http"]);
  let enMisInformes = false;
  const visitar = (v: unknown, clave = "") => {
    if (clave === "_nota") return;
    // Encabezados de los Excel de Mis Informes (nombres de columna del ERP, no datos).
    if (enMisInformes && (clave === "columnas" || clave === "grupos")) return;
    // Enums que coinciden con los nombres de las acciones (`ventas_listar_facturas`), no datos:
    // `tipo` venta/compra/cliente/proveedor y `libro` ventas/compras. Cualquier otro valor de
    // esas claves (p. ej. los tipos de documento FVE/FCE/NCE) sigue prohibido.
    if ((clave === "tipo" || clave === "libro") && typeof v === "string" && ENUMS_NO_DATO.has(v)) return;
    if (Array.isArray(v)) v.forEach((x) => visitar(x));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) visitar(x, k);
    else if (typeof v === "string" && v.length >= 3) {
      valores.add(v);
      if (/^\d{1,2}\.\d{3}\.\d{3}-[\dkK]$/.test(v)) valores.add(v.replace(/\./g, ""));
    } else if (typeof v === "number" && Math.abs(v) >= 100) {
      // Montos, folios y stocks de 3+ cifras (los números chicos chocarían con "filas" o "segundos").
      valores.add(String(v));
      valores.add(formatoClp(v));
    }
  };
  const recorrer = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) recorrer(p);
      else if (e.name.endsWith(".json")) {
        enMisInformes = p.includes(`${path.sep}mis-informes${path.sep}`);
        visitar(JSON.parse(fs.readFileSync(p, "utf8")));
      }
    }
  };
  recorrer(FIXTURES);
  return [...valores];
}

function sinDatos(salida: string) {
  const prohibidos = valoresProhibidos();
  expect(prohibidos.length).toBeGreaterThan(30);
  // Cubre también los fixtures de balance y libros (cuentas "… Ejemplo", terceros, montos, folios).
  for (const v of [
    "Banco Ejemplo",
    "Ventas Ejemplo",
    "Costo de ventas Ejemplo",
    "Activo circulante",
    "Comercializadora Ejemplo del Pacífico SpA",
    "88.888.888-8",
    "10000000",
    formatoClp(10000000),
    "1190000",
    "5501",
    "FVE",
  ]) {
    expect(prohibidos).toContain(v);
  }
  const encontrados = prohibidos.filter((v) => salida.includes(v));
  expect(encontrados).toEqual([]);
}

function jsonSoloClavesPermitidas(texto: string) {
  const filas = JSON.parse(texto) as Array<Record<string, unknown>>;
  expect(Array.isArray(filas)).toBe(true);
  expect(filas.length).toBeGreaterThan(0);
  for (const f of filas) {
    expect(Object.keys(f)).toEqual([...CLAVES_VERIFICACION]);
    expect(typeof f.accion).toBe("string");
    expect(f.esquema === null || typeof f.esquema === "boolean").toBe(true);
    expect(f.filas === null || typeof f.filas === "number").toBe(true);
    expect(typeof f.segundos).toBe("number");
    expect(f.error === null || /^[a-z0-9_]+$/.test(String(f.error))).toBe(true);
  }
  return filas;
}

let dir: string;
/**
 * Carpeta PRIVADA de este archivo de test donde `correrVerificacion` crea su
 * temporal de descargas (ciclo 9, P1). Antes se miraba el `os.tmpdir()`
 * GLOBAL del sistema buscando carpetas `defontana-mcp-verificacion-*`
 * "nuevas"; eso era frágil porque CUALQUIER OTRO proceso del sistema (otro
 * archivo de test corriendo en paralelo, o cualquier otro proceso) que creara
 * una carpeta con ese prefijo en el tmp global rompía la comparación (el
 * Director confirmó 4 de 6 corridas falló por esto en un clon limpio). Ahora
 * cada test pasa esta carpeta privada como `deps.tmpDir` (llamadas directas a
 * `correrVerificacion`) o como `DEFONTANA_MCP_VERIFICACION_TMP_DIR` (llamadas
 * al CLI compilado como subproceso, mismo patrón que `DEFONTANA_MCP_DIR` más
 * abajo), y `temporalesVerificacion`/`sinTemporalesNuevos` miran SOLO esta
 * carpeta, nunca el `os.tmpdir()` global.
 */
let tmpVerificacion: string;
beforeAll(async () => {
  if (!fs.existsSync(CLI)) throw new Error("Falta dist/cli/index.js: corre `npm run build` antes de `npm test`.");
  dir = await fsp.mkdtemp(path.join(os.tmpdir(), "defontana-mcp-verificar-"));
  tmpVerificacion = await fsp.mkdtemp(path.join(os.tmpdir(), "defontana-mcp-verificar-test-"));
});
afterAll(async () => {
  await fsp.rm(dir, { recursive: true, force: true });
  await fsp.rm(tmpVerificacion, { recursive: true, force: true });
});

async function cli(args: string[]) {
  try {
    const r = await execFileP(process.execPath, [CLI, "doctor", "--verificar-acciones", ...args], {
      env: { ...process.env, DEFONTANA_MCP_DIR: path.join(dir, "cli"), DEFONTANA_MCP_VERIFICACION_TMP_DIR: tmpVerificacion },
      timeout: 90_000,
    });
    return { codigo: 0, stdout: r.stdout, stderr: r.stderr };
  } catch (e) {
    const x = e as { code?: number; stdout?: string; stderr?: string };
    return { codigo: x.code ?? -1, stdout: x.stdout ?? "", stderr: x.stderr ?? "" };
  }
}

describe("doctor --verificar-acciones (CLI compilado, --entorno mock)", { timeout: 120_000 }, () => {
  it("texto: una fila por acción con esquema/filas/segundos y ningún valor de los fixtures", async () => {
    const r = await cli(["--entorno", "mock"]);
    expect(r.stderr).toBe("");
    expect(r.codigo).toBe(0);
    expect(r.stdout).toContain("entorno: mock");
    expect(r.stdout).toMatch(/^accion\s+esquema\s+filas\s+segundos\s+error$/m);
    expect(r.stdout).toMatch(/^inventario_buscar_productos\s+sí\s+\d+\s+\d+\.\d$/m);
    // La v1.1 registra inventario y la entrega 2A de Ventas: las acciones en reserva no se verifican.
    expect(r.stdout).not.toMatch(/^(contabilidad|reportes)_/m);
    expect(r.stdout).not.toMatch(/^ventas_listar_facturas\b/m);
    expect(r.stdout).toMatch(/^ventas_pedidos_en_riesgo\s+sí\s+\d+/m);
    expect(r.stdout).toContain(`${registradas.length}/${registradas.length} acciones`);
    sinDatos(r.stdout + r.stderr);
    sinArchivosEnDescargas(path.join(dir, "cli", "descargas"));
  });

  it("--json: solo las claves accion, esquema, filas, segundos y error", async () => {
    const r = await cli(["--entorno", "mock", "--json"]);
    expect(r.codigo).toBe(0);
    const filas = jsonSoloClavesPermitidas(r.stdout);
    expect(filas.map((f) => f.accion).sort()).toEqual(registradas.map((a) => a.nombre).sort());
    expect(filas.every((f) => f.esquema === true && f.error === null)).toBe(true);
    sinDatos(r.stdout + r.stderr);
    sinArchivosEnDescargas(path.join(dir, "cli", "descargas"));
  });
});

/** La carpeta de descargas configurada no existe o está vacía. */
function sinArchivosEnDescargas(carpeta: string) {
  const archivos = fs.existsSync(carpeta) ? fs.readdirSync(carpeta, { recursive: true }) : [];
  expect(archivos).toEqual([]);
}

/** Solo mira la carpeta PRIVADA de este archivo (`tmpVerificacion`), nunca el `os.tmpdir()` global. */
const temporalesVerificacion = () =>
  fs.readdirSync(tmpVerificacion).filter((n) => n.startsWith("defontana-mcp-verificacion-"));

/**
 * Espera a que los temporales nuevos (no listados en `antes`) desaparezcan.
 * Como `temporalesVerificacion` mira solo la carpeta privada de este archivo
 * (`tmpVerificacion`), lo único que puede aparecer ahí es un `correrVerificacion`
 * de ESTE archivo todavía cerrando su `fs.rm` final; el margen es por si ese
 * cierre no fue instantáneo, no por otros procesos (que ya no comparten esta
 * carpeta).
 */
async function sinTemporalesNuevos(antes: readonly string[]): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const nuevos = temporalesVerificacion().filter((n) => !antes.includes(n));
    if (nuevos.length === 0) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  expect(temporalesVerificacion().filter((n) => !antes.includes(n))).toEqual([]);
}

/**
 * Simula "otro proceso" cualquiera del sistema creando y borrando, en el
 * `os.tmpdir()` GLOBAL (no en `tmpVerificacion`), carpetas con un prefijo
 * parecido al de la verificación (`defontana-mcp-verificacion-ruido-...`).
 * Reproduce el escenario real que vio el Director: con la vieja lógica (que
 * miraba el tmp global) esto rompía `sinTemporalesNuevos`; con `tmpDir`
 * inyectable, este ruido es invisible para el test. Se limpia solo al parar.
 */
function ruidoEnTmpGlobal(): () => Promise<void> {
  let detenido = false;
  let enCurso: Promise<void> = Promise.resolve();
  const creadas: string[] = [];
  const intervalo = setInterval(() => {
    if (detenido) return;
    enCurso = enCurso.then(async () => {
      if (detenido) return;
      try {
        const d = await fsp.mkdtemp(path.join(os.tmpdir(), "defontana-mcp-verificacion-ruido-"));
        creadas.push(d);
        await fsp.rm(d, { recursive: true, force: true });
      } catch {
        // Ruido: si falla una vuelta, no importa, se reintenta en la próxima.
      }
    });
  }, 50);
  return async () => {
    detenido = true;
    clearInterval(intervalo);
    await enCurso;
    await Promise.all(creadas.map((d) => fsp.rm(d, { recursive: true, force: true }).catch(() => undefined)));
  };
}

describe("exportes en la verificación: nada queda en disco", { timeout: 120_000 }, () => {
  it("reportes_exportar_reporte escribe en un temporal que se borra; descargas queda vacía (con otro proceso ensuciando el tmp global)", async () => {
    const base = path.join(dir, "exporte");
    const config = resolverConfiguracion({ entorno: "mock" }, { DEFONTANA_MCP_DIR: base });
    // La carpeta de descargas ya existe (caso normal del usuario) y no debe recibir nada.
    await fsp.mkdir(config.rutas.descargas, { recursive: true });
    const antes = temporalesVerificacion();
    // Otro proceso del sistema crea/borra carpetas `defontana-mcp-verificacion-ruido-*` en el
    // os.tmpdir() GLOBAL mientras corre esta verificación (ver `ruidoEnTmpGlobal`): antes de este
    // fix eso rompía `sinTemporalesNuevos`; ahora es invisible porque solo mira `tmpVerificacion`.
    const detenerRuido = ruidoEnTmpGlobal();
    try {
      const salida = new Captura();
      const codigo = await correrVerificacion(config, {
        salida: salida as never,
        json: true,
        acciones: [exportarReporte],
        arrancadorMock: () => iniciarMock(),
        credencialesMock: async () => CREDENCIALES_MOCK,
        tmpDir: tmpVerificacion,
      });
      expect(codigo).toBe(0);
      const filas = jsonSoloClavesPermitidas(salida.texto);
      expect(filas).toHaveLength(1);
      expect(filas[0]).toMatchObject({ accion: "reportes_exportar_reporte", esquema: true, error: null });
      expect(typeof filas[0]!.filas).toBe("number");
      // Ni la ruta ni el nombre del archivo se imprimen.
      expect(salida.texto).not.toContain(".xls");
      expect(salida.texto).not.toContain(base);
      sinDatos(salida.texto);
      sinArchivosEnDescargas(config.rutas.descargas);
      await sinTemporalesNuevos(antes);
    } finally {
      await detenerRuido();
    }
  });
});

describe("verificación con filas reales del mock (entradas que sí traen datos)", { timeout: 120_000 }, () => {
  // Mismas acciones, con una entrada de verificación que cae en los fixtures (septiembre, "perno").
  const conDatos: AccionCualquiera[] = [
    { ...listarFacturas, entradaVerificacion: { desde: "2026-09-01", hasta: "2026-09-30", limite: 5 } },
    { ...buscarProductos, entradaVerificacion: { texto: "perno", limite: 5 } },
  ];

  it.each([false, true])("json=%s: cuenta filas y no imprime ningún valor", async (json) => {
    const config = resolverConfiguracion({ entorno: "mock" }, { DEFONTANA_MCP_DIR: path.join(dir, `datos-${json}`) });
    const salida = new Captura();
    const codigo = await correrVerificacion(config, {
      salida: salida as never,
      json,
      acciones: conDatos,
      arrancadorMock: () => iniciarMock(),
      credencialesMock: async () => CREDENCIALES_MOCK,
      tmpDir: tmpVerificacion,
    });
    expect(codigo).toBe(0);
    if (json) {
      const filas = jsonSoloClavesPermitidas(salida.texto);
      expect(filas.map((f) => [f.accion, f.filas])).toEqual([
        ["ventas_listar_facturas", 5],
        ["inventario_hipotesis_articulos", 2],
      ]);
    } else {
      expect(salida.texto).toMatch(/^ventas_listar_facturas\s+sí\s+5\s/m);
      expect(salida.texto).toMatch(/^inventario_hipotesis_articulos\s+sí\s+2\s/m);
    }
    sinDatos(salida.texto);
  });
});

describe("doctor --verificar-acciones --accion <nombre>", { timeout: 120_000 }, () => {
  const conDatos: AccionCualquiera[] = [
    { ...listarFacturas, entradaVerificacion: { desde: "2026-09-01", hasta: "2026-09-30", limite: 5 } },
    { ...buscarProductos, entradaVerificacion: { texto: "perno", limite: 5 } },
  ];

  it("nombre verificable: corre solo esa acción", async () => {
    const config = resolverConfiguracion({ entorno: "mock" }, { DEFONTANA_MCP_DIR: path.join(dir, "accion-valida") });
    const salida = new Captura();
    const codigo = await correrVerificacion(config, {
      salida: salida as never,
      json: true,
      accion: "inventario_hipotesis_articulos",
      acciones: conDatos,
      arrancadorMock: () => iniciarMock(),
      credencialesMock: async () => CREDENCIALES_MOCK,
      tmpDir: tmpVerificacion,
    });
    expect(codigo).toBe(0);
    const filas = jsonSoloClavesPermitidas(salida.texto);
    expect(filas.map((f) => f.accion)).toEqual(["inventario_hipotesis_articulos"]);
    sinDatos(salida.texto);
  });

  it("nombre desconocido: error claro en texto, código 1, y nunca se monta el mock", async () => {
    const config = resolverConfiguracion({ entorno: "mock" }, { DEFONTANA_MCP_DIR: path.join(dir, "accion-desconocida") });
    const salida = new Captura();
    let montado = false;
    const codigo = await correrVerificacion(config, {
      salida: salida as never,
      accion: "no_existe_esta_accion",
      acciones: conDatos,
      arrancadorMock: async () => {
        montado = true;
        return iniciarMock();
      },
      credencialesMock: async () => CREDENCIALES_MOCK,
      tmpDir: tmpVerificacion,
    });
    expect(codigo).toBe(1);
    expect(montado).toBe(false);
    expect(salida.texto).toMatch(/no existe o no es verificable/);
    expect(salida.texto).toContain("ventas_listar_facturas, inventario_hipotesis_articulos");
    // El nombre que pidió el usuario no se repite en la salida.
    expect(salida.texto).not.toContain("no_existe_esta_accion");
  });

  it("nombre desconocido con --json: objeto de error con la lista fija, sin filas", async () => {
    const config = resolverConfiguracion({ entorno: "mock" }, { DEFONTANA_MCP_DIR: path.join(dir, "accion-desconocida-json") });
    const salida = new Captura();
    const codigo = await correrVerificacion(config, {
      salida: salida as never,
      json: true,
      accion: "no_existe_esta_accion",
      acciones: conDatos,
      arrancadorMock: () => iniciarMock(),
      credencialesMock: async () => CREDENCIALES_MOCK,
      tmpDir: tmpVerificacion,
    });
    expect(codigo).toBe(1);
    expect(JSON.parse(salida.texto)).toEqual({ error: "accion_no_verificable", acciones: ["ventas_listar_facturas", "inventario_hipotesis_articulos"] });
  });
});

describe("errores: solo un código genérico, nunca el mensaje", () => {
  const Salida = z.object({ items: z.array(z.object({ n: z.number() })) });
  const accion = (nombre: string, ejecutar: () => Promise<unknown>) =>
    definirAccion({
      nombre,
      titulo: nombre,
      descripcion: "prueba",
      dominio: "prueba",
      modo: "lectura",
      generacion: "angular-graphql",
      pantalla: "Prueba",
      entrada: z.object({}),
      salida: Salida,
      entradaVerificacion: {},
      ejecutar: ejecutar as never,
    });
  const acciones = [
    accion("prueba_mala_forma", async () => ({ items: [{ n: "Cliente Ejemplo 22.222.222-2 $595.000" }] })),
    accion("prueba_sin_api", async () => {
      throw new Error("no se capturó la API de la pantalla #/ventas/documentos?rut=22.222.222-2");
    }),
    accion("prueba_http", async () => {
      throw new Error("La API https://ejemplo.cl/graphql?token=abc respondió 503");
    }),
    accion("prueba_otro", async () => {
      throw new Error("Ferretería Ejemplo Los Andes Ltda. debe $595.000");
    }),
    { ...accion("prueba_sin_entrada", async () => ({ items: [] })), entradaVerificacion: undefined },
  ];

  it.each([false, true])("json=%s", async (json) => {
    const { ejecutor } = ejecutorDePrueba(acciones);
    const salida = new Captura();
    const codigo = await comandoVerificarAcciones({
      entorno: "mock",
      acciones,
      ejecutar: (n, e) => ejecutor.ejecutar(n, e),
      salida: salida as never,
      json,
    });
    expect(codigo).toBe(1);
    const t = salida.texto;
    // "595" solo (sin el punto) se quita de esta lista: puede coincidir con el puerto aleatorio
    // del mock (p. ej. 59590) y hacer fallar el test sin ninguna fuga real; "$595.000" ya cubre
    // que el monto del fixture no se filtra.
    for (const v of ["Ejemplo", "22.222.222-2", "$595.000", "token", "https", "?rut", "Ferretería"]) {
      expect(t).not.toContain(v);
    }
    if (json) {
      const filas = jsonSoloClavesPermitidas(t);
      expect(filas.map((f) => [f.accion, f.esquema, f.error])).toEqual([
        ["prueba_mala_forma", false, "salida_invalida"],
        ["prueba_sin_api", null, "no_se_capturo_api"],
        ["prueba_http", null, "http_503"],
        ["prueba_otro", null, "fallo"],
      ]);
    } else {
      expect(t).toMatch(/^prueba_mala_forma\s+no\s+—\s+\d+\.\d\s+salida_invalida$/m);
      expect(t).toContain("Sin entrada de verificación (no se corrieron): prueba_sin_entrada");
      expect(t).toContain("0/4 acciones");
    }
  });
});

describe("entorno real: nunca hay fallback al mock ni a datos de ejemplo", { timeout: 60_000 }, () => {
  it("sin credenciales informa sin_credenciales, no arranca el mock y sale con 2", async () => {
    const config = resolverConfiguracion({ entorno: "real" }, { DEFONTANA_MCP_DIR: path.join(dir, "real") });
    const arrancador = vi.fn(() => iniciarMock());
    const salida = new Captura();
    const codigo = await correrVerificacion(config, {
      salida: salida as never,
      json: true,
      keychain: keychainFalso().fabrica,
      arrancadorMock: arrancador,
      tmpDir: tmpVerificacion,
    });
    expect(codigo).toBe(2);
    expect(arrancador).not.toHaveBeenCalled();
    const filas = jsonSoloClavesPermitidas(salida.texto);
    expect(filas.every((f) => f.error === "sin_credenciales" && f.filas === null && f.esquema === null)).toBe(true);
    sinDatos(salida.texto);
  });
});

/** Archivos de forma que dejó `--debug` en `<dir>/verificacion/`. */
function archivosDeForma(dirConfig: string): string[] {
  const d = path.join(dirConfig, "verificacion");
  return fs.existsSync(d) ? fs.readdirSync(d).map((n) => path.join(d, n)) : [];
}

/**
 * Revisa un archivo de forma: fuera del repo, 0600 en carpeta 0700, y ni un valor de los fixtures.
 * Las URL (origen + ruta, sin query) se verifican aparte y se sacan antes de buscar valores,
 * porque el origen del mock (`http://127.0.0.1:<puerto>`) chocaría con "http" y el puerto
 * podría coincidir por azar con un monto. Desde el ciclo 7 (P2), `red[].marco` (el marco que
 * originó cada request) también es una URL reducida, igual que cualquier campo `url`: se trata
 * igual.
 */
/**
 * Reemplaza por 0 cualquier número dentro de un objeto `estructura` (ciclo 8, P2): son conteos
 * estructurales (etiquetas, roles, largo de texto, palabras…), nunca datos del ERP, pero por azar
 * pueden caer en el rango de folios/montos que `sinDatos` prohíbe abajo (igual motivo que `ms`).
 */
function sinNumerosDeEstructura(v: unknown): unknown {
  if (typeof v === "number") return 0;
  if (Array.isArray(v)) return v.map(sinNumerosDeEstructura);
  if (v && typeof v === "object") {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) o[k] = sinNumerosDeEstructura(x);
    return o;
  }
  return v;
}

async function revisarArchivoDeForma(archivo: string): Promise<{ texto: string; doc: Record<string, unknown> }> {
  expect(path.relative(RAIZ, archivo).startsWith("..")).toBe(true);
  expect(await fueraDeRepoOIgnorado(archivo)).toBe(true);
  if (process.platform !== "win32") {
    expect(fs.statSync(archivo).mode & 0o777).toBe(0o600);
    expect(fs.statSync(path.dirname(archivo)).mode & 0o777).toBe(0o700);
  }
  const texto = fs.readFileSync(archivo, "utf8");
  const doc = JSON.parse(texto) as Record<string, unknown>;
  const urls: string[] = [];
  const sinUrls = JSON.parse(texto, (k, v) => {
    // Un campo `url` de una respuesta (p. ej. getOperacionesInformes) aparece como su FORMA
    // ("string", "null"), no como una URL: eso no es un valor.
    if (k === "url" && (v === "string" || v === "null")) return v;
    if ((k === "url" || k === "marco") && typeof v === "string") {
      urls.push(v);
      return "<url>";
    }
    // Duración de un paso de la traza (`pasos[].ms`, ciclo 6 P1): un número legítimo (milisegundos),
    // no un dato del ERP, que por azar puede caer en el rango de folios/montos que se prohíben abajo.
    if (k === "ms" && typeof v === "number") return 0;
    // Foto estructural por marco (ciclo 8, P2): mismo motivo que `ms`, ver `sinNumerosDeEstructura`.
    if (k === "estructura" && v && typeof v === "object") return sinNumerosDeEstructura(v);
    return v;
  }) as unknown;
  // "<url>" (URL_OMITIDA) es el valor cuando el marco no tenía una URL http(s) todavía (p. ej. un
  // iframe recién creado, sin navegar); el resto siempre es origen+ruta del mock, sin query.
  for (const u of urls) expect(u).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[A-Za-z0-9/._-]*$|^<url>$/);
  sinDatos(JSON.stringify(sinUrls));
  return { texto, doc };
}

const accionDePrueba = (nombre: string, ejecutar: () => Promise<unknown>) =>
  definirAccion({
    nombre,
    titulo: nombre,
    descripcion: "prueba",
    dominio: "prueba",
    modo: "lectura",
    generacion: "angular-graphql",
    pantalla: "Prueba",
    entrada: z.object({}),
    salida: z.object({ items: z.array(z.object({ n: z.number() })) }),
    entradaVerificacion: {},
    ejecutar: ejecutar as never,
  });

describe("doctor --verificar-acciones --debug: guarda solo la forma, fuera del repo", { timeout: 120_000 }, () => {
  it("CLI: tabla igual, stderr sin valores y un archivo 0600 con nombres de campo y tipos", async () => {
    const dirConfig = path.join(dir, "cli-debug");
    const r = await execFileP(process.execPath, [CLI, "doctor", "--verificar-acciones", "--entorno", "mock", "--debug"], {
      env: { ...process.env, DEFONTANA_MCP_DIR: dirConfig },
      timeout: 90_000,
    });
    expect(r.stdout).toContain(`${registradas.length}/${registradas.length} acciones`);
    const archivos = archivosDeForma(dirConfig);
    // La ruta del archivo lleva la hora con milisegundos (`…-150Z.json`): se quita antes de buscar
    // valores, o un milisegundo que coincida con un número del fixture daría un falso positivo.
    sinDatos((r.stdout + r.stderr).split(archivos[0] ?? "\0").join("<archivo>"));
    expect(archivos).toHaveLength(1);
    expect(archivos[0]).toMatch(/verificacion[/\\]\d{4}-\d{2}-\d{2}T[\d-]+Z\.json$/);
    expect(r.stderr).toContain(`guardada en ${archivos[0]}`);
    // El archivo no se menciona en stdout (lo que el humano pega).
    expect(r.stdout).not.toContain("verificacion");
    const { texto, doc } = await revisarArchivoDeForma(archivos[0]!);
    expect(doc.entorno).toBe("mock");
    for (const campo of ["getArticulos", "items", "articulos", "truncado"]) {
      expect(texto).toContain(`"${campo}"`);
    }
    expect(texto).toContain("/graphql/inventario");
    expect(texto).not.toContain("?");
    // Los Excel de Mis Informes quedan como patrones de celdas, nunca su contenido.
    const conArchivo = (doc.acciones as Array<{ accion: string; archivos?: unknown[] }>).filter((a) => a.accion.startsWith("inventario_informe_"));
    expect(conArchivo.length).toBeGreaterThan(0);
    for (const a of conArchivo) expect(a.archivos?.length, a.accion).toBeGreaterThan(0);
    for (const v of ["Comercial Ejemplo", "(ficticio)", "ART-0001", "excel_completo", "amazonaws", "/s3/"]) expect(texto).not.toContain(v);
    const filasDoc = doc.acciones as Array<{ accion: string; esquema: boolean; error: string | null }>;
    expect(filasDoc.map((a) => [a.accion, a.esquema, a.error]).sort()).toEqual(
      registradas.map((a) => [a.nombre, true, null]).sort(),
    );
    sinArchivosEnDescargas(path.join(dirConfig, "descargas"));
  });

  it("con filas reales y errores con datos: el archivo y stderr no traen valores, solo forma y código", async () => {
    const dirConfig = path.join(dir, "debug-datos");
    const config = { ...resolverConfiguracion({ entorno: "mock" }, { DEFONTANA_MCP_DIR: dirConfig }), debug: true };
    const acciones: AccionCualquiera[] = [
      { ...listarFacturas, entradaVerificacion: { desde: "2026-09-01", hasta: "2026-09-30", limite: 5 } },
      { ...buscarProductos, entradaVerificacion: { texto: "perno", limite: 5 } },
      accionDePrueba("prueba_falla_con_datos", async () => {
        throw new Error("Ferretería Ejemplo Los Andes Ltda. 22.222.222-2 debe $595.000 https://ejemplo.cl/x?rut=1");
      }),
      // Claves que son datos (RUT, código de cuenta) y un valor que no calza con el esquema.
      accionDePrueba("prueba_mala_forma_debug", async () => ({
        items: [{ n: "Cliente Ejemplo $595.000" }],
        porRut: { "22.222.222-2": 595000, "5501": 1 },
      })),
    ];
    const salida = new Captura();
    const stderr = new Captura();
    const codigo = await correrVerificacion(config, {
      salida: salida as never,
      stderr: stderr as never,
      json: true,
      acciones,
      arrancadorMock: () => iniciarMock(),
      credencialesMock: async () => CREDENCIALES_MOCK,
      ahora: () => new Date("2030-01-02T03:04:05.006Z"),
      tmpDir: tmpVerificacion,
    });
    expect(codigo).toBe(1);
    sinDatos(salida.texto + stderr.texto);
    // "595.000" (con el punto) en vez de "595" solo: un puerto aleatorio del mock (p. ej. 59590)
    // nunca trae un punto, así que esto prueba lo mismo sin el riesgo de coincidir con el puerto.
    for (const v of ["Ferretería", "22.222.222-2", "595.000", "ejemplo.cl", "rut=", "?"]) expect(stderr.texto).not.toContain(v);
    expect(stderr.texto).toContain('acción falló {"accion":"prueba_falla_con_datos","codigo":"fallo"}');
    const archivos = archivosDeForma(dirConfig);
    expect(archivos.map((a) => path.basename(a))).toEqual(["2030-01-02T03-04-05-006Z.json"]);
    const { texto, doc } = await revisarArchivoDeForma(archivos[0]!);
    for (const v of ["Ferretería", "22.222.222-2", "595.000", "5501"]) expect(texto).not.toContain(v);
    const porAccion = Object.fromEntries((doc.acciones as Array<Record<string, unknown>>).map((a) => [a.accion, a]));
    expect(porAccion.ventas_listar_facturas).toMatchObject({
      esquema: true,
      error: null,
      salida: {
        tipo: "object",
        campos: { documentos: { tipo: "array", longitud: 5, elemento: { campos: { razonSocial: "string", total: "number" } } } },
      },
    });
    expect(porAccion.inventario_hipotesis_articulos).toMatchObject({ salida: { campos: { articulos: { longitud: 2 } } } });
    expect(porAccion.prueba_falla_con_datos).toMatchObject({ esquema: null, error: "fallo", salida: null, apis: [], asp: [] });
    // La forma de lo que no calzó con el esquema queda (es lo útil para ajustar la acción), sin valores ni claves-dato.
    // Esta acción de prueba nunca toca ctx.red/ctx.asp: la traza (ciclo 6, P1) le queda sin pasos ni red/iframes,
    // pero con el sí/no del menú (la sesión ya estaba abierta por las acciones anteriores).
    expect(porAccion.prueba_mala_forma_debug).toMatchObject({
      accion: "prueba_mala_forma_debug",
      esquema: false,
      error: "salida_invalida",
      salida: {
        tipo: "object",
        campos: {
          items: { tipo: "array", longitud: 1, elemento: { tipo: "object", campos: { n: "string" } } },
          porRut: { tipo: "object", campos: { [CLAVE_OMITIDA]: "number" } },
        },
      },
      apis: [],
      asp: [],
      pasos: [],
      red: [],
      iframes: [],
    });
    expect(Object.keys((porAccion.prueba_mala_forma_debug as { menu: Record<string, boolean> }).menu).sort()).toEqual(
      [
        "Compras › Orden de Compra › Mis Documentos",
        "Contabilidad › Balance",
        "Contabilidad › Libros de compra y venta",
        "Inventario › Artículos",
        "Inventario › Listado de Documentos",
        "Inventario › Mis Informes",
        "Ventas › Cotizaciones › Listado de Documentos",
        "Ventas › Documentos (o Compras › Documentos)",
        "Ventas › Pedidos › Listado de Documentos",
      ].sort(),
    );
  });

  it("si la carpeta de config cae en un repo git sin ignorar, no guarda nada y lo avisa", async () => {
    const repo = await fsp.mkdtemp(path.join(os.tmpdir(), "defontana-mcp-verif-repo-"));
    try {
      await execFileP("git", ["init", "-q", repo]);
      const cfg = path.join(repo, "cfg");
      const config = { ...resolverConfiguracion({ entorno: "mock" }, { DEFONTANA_MCP_DIR: cfg }), debug: true };
      const stderr = new Captura();
      await correrVerificacion(config, {
        salida: new Captura() as never,
        stderr: stderr as never,
        json: true,
        acciones: [{ ...buscarProductos, entradaVerificacion: { texto: "perno", limite: 5 } }],
        arrancadorMock: () => iniciarMock(),
        credencialesMock: async () => CREDENCIALES_MOCK,
        tmpDir: tmpVerificacion,
      });
      // (La sesión tampoco se guarda en un repo, así que la acción falla; lo que importa aquí es el archivo.)
      expect(stderr.texto).toContain("no guardé la forma");
      expect(archivosDeForma(cfg)).toEqual([]);
    } finally {
      await fsp.rm(repo, { recursive: true, force: true });
    }
  });
});

describe("formaDe", () => {
  it("solo tipos, largos y nombres de campo con pinta de identificador", () => {
    expect(
      formaDe({ a: "x", b: 1, c: null, d: [], e: [{ f: true }, { g: 1 }], "11.111.111-1": "x", "con espacio": 1, "1101": 2 }),
    ).toEqual({
      tipo: "object",
      campos: {
        // Object.entries pone primero las claves numéricas ("1101"): su forma representa a todas las claves-dato.
        [CLAVE_OMITIDA]: "number",
        a: "string",
        b: "number",
        c: "null",
        d: { tipo: "array", longitud: 0, elemento: null },
        e: { tipo: "array", longitud: 2, elemento: { tipo: "object", campos: { f: "boolean" } } },
      },
    });
  });

  it("omite claves que mezclan letras y dígitos o tienen guion+dígitos", () => {
    const f = formaDe({ ART001: 1, cta1101: 2, "rut-76123456": 3, "folio-1": 4, tipoSii: "x", "x-api-key": "y", snake_case: true });
    expect(f).toEqual({
      tipo: "object",
      campos: { [CLAVE_OMITIDA]: "number", tipoSii: "string", "x-api-key": "string", snake_case: "boolean" },
    });
  });

  it(`colapsa un objeto de más de ${CLAVES_HOMOGENEAS_MAX} claves con valores de igual forma (diccionario por dato)`, () => {
    const dic = Object.fromEntries(
      Array.from({ length: 25 }, (_, i) => [`cliente${String.fromCharCode(97 + (i % 26))}x${"y".repeat(i)}`, { monto: i, nombre: "x" }]),
    );
    expect(formaDe({ porCliente: dic })).toEqual({
      tipo: "object",
      campos: {
        porCliente: {
          tipo: "object",
          claves: 25,
          campos: { [CLAVE_OMITIDA]: { tipo: "object", campos: { monto: "number", nombre: "string" } } },
        },
      },
    });
    // Ninguna de las claves-dato aparece.
    expect(JSON.stringify(formaDe(dic))).not.toMatch(/cliente/);
    // Con 20 claves (no más de 20) o con formas distintas no se colapsa.
    const veinte = Object.fromEntries(Array.from({ length: CLAVES_HOMOGENEAS_MAX }, (_, i) => [`k${"a".repeat(i)}`, 1]));
    expect(formaDe(veinte)).not.toHaveProperty("claves");
    const mixto = { ...dic, otro: "string" };
    expect(formaDe(mixto)).not.toHaveProperty("claves");
  });
});
