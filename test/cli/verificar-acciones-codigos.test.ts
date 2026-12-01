/**
 * Códigos de `doctor --verificar-acciones` (ciclo 4): subcódigos explícitos de
 * `fallo` (ASP, informes, mutation), defensa "filas sin formato" de las dos
 * acciones ASP y coherencia entre la espera de descarga y el timeout de la
 * acción. Nada de esto toca un navegador: `ctx.asp` es un stub.
 */
import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import consultarSaldos from "../ayudas/reserva/contabilidad/consultar-saldos.js";
import { accionesReserva } from "../ayudas/reserva/index.js";
import exportarReporte from "../ayudas/reserva/reportes/exportar-reporte.js";
import { acciones as accionesReales } from "../../src/acciones/index.js";
import {
  CLAVES_VERIFICACION,
  CODIGOS_VERIFICACION,
  codigoGenerico,
  comandoVerificarAcciones,
} from "../../src/cli/comandos/verificar-acciones.js";
import { definirAccion, type Contexto, type DescargaAsp, type FormularioAsp } from "../../src/nucleo/accion.js";
import { ErrorConCodigo, TIMEOUT_POR_DEFECTO_MS, type Resultado } from "../../src/nucleo/ejecutor.js";
import { Limitador } from "../../src/nucleo/limitador.js";
import { crearLogger } from "../../src/nucleo/redaccion.js";
import { ESPERA_DESCARGA_MS, ESPERA_FORMULARIO_MS, ErrorAsp } from "../../src/sesion/asp.js";
import { ErrorMutacionBloqueada, crearHelpersRed } from "../../src/sesion/red.js";
import { ejecutorDePrueba } from "../ayudas/nucleo.js";
import { Captura } from "../ayudas/keychain-falso.js";

/** Texto con "datos" que nunca debe salir en la tabla. */
const DATO = "Ferretería Ejemplo 22.222.222-2 $595.000";

const accion = (nombre: string, ejecutar: () => Promise<unknown>) =>
  definirAccion({
    nombre,
    titulo: nombre,
    descripcion: "prueba",
    dominio: "prueba",
    modo: "lectura",
    generacion: "asp",
    pantalla: "Prueba",
    entrada: z.object({}),
    salida: z.object({ items: z.array(z.object({ n: z.number() })) }),
    entradaVerificacion: {},
    ejecutar: ejecutar as never,
  });

describe("subcódigos de fallo: un código por causa, nunca el mensaje", () => {
  const casos: Array<[string, () => Error]> = [
    ["asp_sin_marco", () => new ErrorAsp("asp_sin_marco", `no apareció ningún marco "/sistema/..." ${DATO}`)],
    ["asp_marco_ambiguo", () => new ErrorAsp("asp_marco_ambiguo", `hay varios marcos "/sistema/..." candidatos ${DATO}`)],
    ["asp_sin_formulario", () => new ErrorAsp("asp_sin_formulario", `no cargó el formulario ${DATO}`)],
    ["asp_campo_faltante", () => new ErrorAsp("asp_campo_faltante", `el formulario no tiene el campo ${DATO}`)],
    ["asp_filtro_no_fijado", () => new ErrorAsp("asp_filtro_no_fijado", `el filtro ${DATO} no quedó fijado`)],
    ["asp_alerta", () => new ErrorAsp("asp_alerta", `el formulario rechazó los filtros: ${DATO}`)],
    ["asp_sin_descarga", () => new ErrorAsp("asp_sin_descarga", `no se descargó ${DATO}`)],
    ["informe_no_cuadra", () => new ErrorConCodigo("fallo", `no cuadra ${DATO}`, "informe_no_cuadra")],
    ["informe_formato_inesperado", () => new ErrorConCodigo("fallo", `sin cuentas ${DATO}`, "informe_formato_inesperado")],
    ["respuesta_api_inesperada", () => new ErrorConCodigo("fallo", `irreconocible ${DATO}`, "respuesta_api_inesperada")],
    // El mensaje NO dice "mutation": el código sale del subcódigo explícito, no de buscar texto.
    ["mutation_bloqueada", () => new ErrorMutacionBloqueada(`bloqueado ${DATO}`)],
    // Ciclo 10, P3: `ir()` no encontró el menú — se falla de inmediato, sin esperar una API/iframe.
    ["menu_no_encontrado", () => new ErrorConCodigo("fallo", `no se encontró el link del menú ${DATO}`, "menu_no_encontrado")],
    ["menu_ambiguo", () => new ErrorConCodigo("fallo", `no se encontró el link del menú ${DATO}`, "menu_ambiguo")],
    // Al revés: un fallo cualquiera que menciona "mutation" en el texto ya no se confunde.
    ["fallo", () => new Error(`la mutation de ${DATO} se cayó`)],
  ];

  it.each(casos)("%s", async (esperado, crear) => {
    const a = accion("prueba_codigo", async () => {
      throw crear();
    });
    const { ejecutor } = ejecutorDePrueba([a]);
    const r = await ejecutor.ejecutar("prueba_codigo", {});
    // Compatibilidad: el código del ejecutor (MCP, `run`) sigue siendo "fallo".
    expect(r).toMatchObject({ estado: "error", codigo: "fallo" });
    expect(codigoGenerico(r as Extract<Resultado, { estado: "error" }>)).toBe(esperado);
    for (const json of [false, true]) {
      const salida = new Captura();
      await comandoVerificarAcciones({
        entorno: "mock",
        acciones: [a],
        ejecutar: (n, e) => ejecutor.ejecutar(n, e),
        salida: salida as never,
        json,
      });
      if (json) {
        const filas = JSON.parse(salida.texto) as Array<Record<string, unknown>>;
        expect(Object.keys(filas[0]!)).toEqual([...CLAVES_VERIFICACION]);
        expect(filas[0]!.error).toBe(esperado);
      } else {
        expect(salida.texto).toMatch(new RegExp(`^prueba_codigo\\s+—\\s+—\\s+\\d+\\.\\d\\s+${esperado}$`, "m"));
      }
      for (const v of ["Ferretería", "Ejemplo", "22.222.222-2", "$595.000", "595", "mutation de"]) {
        expect(salida.texto).not.toContain(v);
      }
    }
  });

  it("todo código posible está en CODIGOS_VERIFICACION y es un identificador sin datos", () => {
    for (const [esperado] of casos) expect(CODIGOS_VERIFICACION).toContain(esperado);
    for (const c of CODIGOS_VERIFICACION) expect(c).toMatch(/^[a-z0-9_]{1,64}$/);
    expect(new Set(CODIGOS_VERIFICACION).size).toBe(CODIGOS_VERIFICACION.length);
  });

  it("red.ts: una mutation en modo lectura lanza ErrorConCodigo con subcódigo mutation_bloqueada", async () => {
    const limitador = new Limitador();
    let llamadas = 0;
    // Camino real: graphql() de una ApiCapturada creada por crearHelpersRed (navegador falso).
    const helpers = crearHelpersRed({
      sesion: {
        navegador: async () => ({
          on(_ev: string, fn: (r: unknown) => void) {
            fn({ url: () => "http://127.0.0.1:1/graphql/ventas", headers: () => ({}), postData: () => null });
          },
          off() {},
        }),
        pagina: async () => ({ waitForTimeout: async () => {} }),
        ir: async () => ({ encontrado: true }),
      } as never,
      limitador,
      log: crearLogger({ destino: new Writable({ write: (_c, _e, cb) => cb() }) }),
      senal: new AbortController().signal,
      fetch: (async () => {
        llamadas++;
        return new Response("{}");
      }) as typeof fetch,
    });
    const capturada = await helpers.capturar("#/ventas", () => true, { esperaMs: 10 });
    const e = await capturada.graphql("mutation Borrar { borrar }").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ErrorConCodigo);
    expect(e).toMatchObject({ codigo: "fallo", subcodigo: "mutation_bloqueada" });
    expect(llamadas).toBe(0);
  });
});

// ------------------------------------------------- acciones ASP con ctx.asp stub

/** Contexto mínimo: `ctx.asp.abrir` devuelve un formulario cuyo export es `xls`. */
function contextoAsp(xls: string): Contexto {
  const formulario: FormularioAsp = {
    frame: null as never,
    fijar: async () => {},
    leer: async () => ({}),
    exportar: async (): Promise<DescargaAsp> => ({ nombreSugerido: "x.xls", contenido: Buffer.from(xls, "latin1"), texto: xls }),
  };
  const nada = () => Promise.reject(new Error("no se usa en este test"));
  return {
    entorno: "mock",
    urlBase: async () => "http://127.0.0.1:1",
    pagina: nada,
    navegador: nada,
    ir: nada,
    red: { capturar: nada, escucharRespuesta: nada, descargarArchivo: nada },
    asp: { abrir: async () => formulario },
    descargas: { dir: "/no-existe/descargas", validar: async () => {}, guardar: async (ruta) => ruta },
    limitador: new Limitador(),
    log: crearLogger({ destino: new Writable({ write: (_c, _e, cb) => cb() }) }),
    senal: new AbortController().signal,
    maxFilas: 500,
  };
}

const tabla = (cabecera: string[], filas: string[][]) =>
  `<html><body><table><tr>${cabecera.map((c) => `<th>${c}</th>`).join("")}</tr>${filas
    .map((f) => `<tr>${f.map((c) => `<td>${c}</td>`).join("")}</tr>`)
    .join("")}</table></body></html>`;

const CAB_BALANCE = ["Cuenta", "Descripción", "Débitos", "Créditos", "Deudor", "Acreedor"];
const CAB_LIBRO = ["Fecha", "Folio", "RUT", "Total"];

async function errorDe(p: Promise<unknown>): Promise<ErrorConCodigo> {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(ErrorConCodigo);
  return e as ErrorConCodigo;
}

describe("contabilidad_consultar_saldos: filas sin formato de cuenta no se devuelven como vacío", () => {
  const entrada = consultarSaldos.entrada.parse(consultarSaldos.entradaVerificacion);

  it("filas de datos con códigos en otro formato (guiones/letras) → informe_formato_inesperado", async () => {
    const xls = tabla(CAB_BALANCE, [
      ["1-101", "Caja Ejemplo", "1,000", "0", "1,000", "0"],
      ["CTA-2", "Proveedores Ejemplo", "0", "1,000", "0", "1,000"],
      ["Total", "", "1,000", "1,000", "1,000", "1,000"],
    ]);
    const e = await errorDe(consultarSaldos.ejecutar(contextoAsp(xls), entrada));
    expect(e).toMatchObject({ codigo: "fallo", subcodigo: "informe_formato_inesperado" });
  });

  it("un período sin movimiento (solo la fila de totales) sigue siendo un resultado vacío válido", async () => {
    const xls = tabla(CAB_BALANCE, [["Total", "", "0", "0", "0", "0"]]);
    const d = await consultarSaldos.ejecutar(contextoAsp(xls), entrada);
    expect(d).toMatchObject({ cuentas: [], totales: { cuadra: true } });
  });

  it("totales que no calzan → informe_no_cuadra; sin cabecera → respuesta_api_inesperada", async () => {
    const descuadre = tabla(CAB_BALANCE, [
      ["1101", "Caja Ejemplo", "1,000", "0", "1,000", "0"],
      ["2101", "Proveedores Ejemplo", "0", "1,000", "0", "1,000"],
      ["Total", "", "9,000", "1,000", "1,000", "1,000"],
    ]);
    expect(await errorDe(consultarSaldos.ejecutar(contextoAsp(descuadre), entrada))).toMatchObject({ subcodigo: "informe_no_cuadra" });
    const sinCab = tabla(["Otra", "Cosa"], [["1", "2"]]);
    expect(await errorDe(consultarSaldos.ejecutar(contextoAsp(sinCab), entrada))).toMatchObject({
      subcodigo: "respuesta_api_inesperada",
    });
  });
});

describe("reportes_exportar_reporte: filas sin folio válido no cuentan como 0 documentos", () => {
  const entrada = exportarReporte.entrada.parse(exportarReporte.entradaVerificacion);

  it("folios con puntos de miles o prefijos → informe_formato_inesperado", async () => {
    const xls = tabla(CAB_LIBRO, [
      ["01/09/2026", "F-1.234", "11.111.111-1", "1,190"],
      ["02/09/2026", "1.235", "11.111.111-1", "2,380"],
      ["Total", "", "", "3,570"],
    ]);
    const e = await errorDe(exportarReporte.ejecutar(contextoAsp(xls), entrada));
    expect(e).toMatchObject({ codigo: "fallo", subcodigo: "informe_formato_inesperado" });
  });

  it("mes vacío (solo totales) devuelve 0 filas; total que no calza → informe_no_cuadra", async () => {
    const vacio = tabla(CAB_LIBRO, [["Total", "", "", "0"]]);
    expect(await exportarReporte.ejecutar(contextoAsp(vacio), entrada)).toMatchObject({ filas: 0 });
    const descuadre = tabla(CAB_LIBRO, [
      ["01/09/2026", "1234", "11.111.111-1", "1,190"],
      ["Total", "", "", "9,999"],
    ]);
    expect(await errorDe(exportarReporte.ejecutar(contextoAsp(descuadre), entrada))).toMatchObject({ subcodigo: "informe_no_cuadra" });
  });
});

describe("timeout coherente con la espera del export ASP", () => {
  it("toda acción ASP tiene timeoutMs mayor que abrir + esperar la descarga", () => {
    // La v1.0 no registra acciones ASP; la regla se sigue exigiendo a las de reserva.
    expect(accionesReales.filter((a) => a.generacion === "asp")).toEqual([]);
    const asp = accionesReserva.filter((a) => a.generacion === "asp");
    expect(asp.map((a) => a.nombre).sort()).toEqual(["contabilidad_consultar_saldos", "reportes_exportar_reporte"]);
    for (const a of asp) {
      const timeout = a.timeoutMs ?? TIMEOUT_POR_DEFECTO_MS;
      expect(ESPERA_DESCARGA_MS).toBeLessThan(timeout);
      expect(ESPERA_FORMULARIO_MS + ESPERA_DESCARGA_MS).toBeLessThan(timeout);
    }
    // El caso que motivó el cambio: la espera de descarga (180 s) superaba el timeout por defecto (120 s).
    expect(ESPERA_DESCARGA_MS).toBeGreaterThan(TIMEOUT_POR_DEFECTO_MS);
  });
});
