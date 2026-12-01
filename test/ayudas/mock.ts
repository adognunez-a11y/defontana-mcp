/**
 * Arma el núcleo REAL (registro, ejecutor, sesión Playwright headless) contra
 * el mock de `mock/servidor.ts`, en un puerto libre y con la configuración en
 * un directorio temporal. Para los tests e2e de acciones.
 *
 *   const e2e = await montarContraMock();
 *   const r = await e2e.ejecutar("inventario_buscar_productos", { texto: "perno" });
 *   await e2e.cerrar();
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { CREDENCIALES_MOCK } from "../../mock/credenciales.js";
import { iniciarMock, type MockEnEjecucion } from "../../mock/servidor.js";
import { montar } from "../../src/cli/montaje.js";
import { resolverConfiguracion } from "../../src/nucleo/config.js";
import { crearLogger } from "../../src/nucleo/redaccion.js";
import { acciones as accionesReales } from "../../src/acciones/index.js";
import type { AccionCualquiera } from "../../src/nucleo/accion.js";
import { accionesReserva } from "./reserva/index.js";

export async function montarContraMock(
  opciones: {
    maxFilas?: number;
    operacionVentas?: string;
    modoApertura?: "pestana" | "iframe" | "colapsado" | "angular";
    aspRutaOpaca?: boolean;
    aspPantallaPrevia?: boolean;
    aspSinFormulario?: boolean;
    aspSinCampos?: string[];
    menuAngularAmbiguo?: boolean;
    menuAngularEmpate?: boolean;
    menuDuro?: boolean;
    /** Suma las acciones en reserva (ventas, contabilidad, reportes) al registro real. */
    conReserva?: boolean;
    /** Reemplaza la lista de acciones. */
    acciones?: readonly AccionCualquiera[];
  } = {},
) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "defontana-mcp-e2e-"));
  let logs = "";
  const log = crearLogger({
    nivel: "debug",
    destino: new Writable({
      write(c, _e, cb) {
        logs += c.toString();
        cb();
      },
    }),
  });
  let mock: MockEnEjecucion | null = null;
  const config = resolverConfiguracion(
    { entorno: "mock", maxFilas: opciones.maxFilas },
    { DEFONTANA_MCP_DIR: dir, DEFONTANA_MCP_EN_TEST: "1" },
  );
  const acciones = opciones.acciones ?? (opciones.conReserva ? [...accionesReales, ...accionesReserva] : undefined);
  const m = montar(config, {
    log,
    ...(acciones ? { acciones } : {}),
    arrancadorMock: async () => {
      mock = await iniciarMock({
        operacionVentas: opciones.operacionVentas,
        modoApertura: opciones.modoApertura,
        aspRutaOpaca: opciones.aspRutaOpaca,
        aspPantallaPrevia: opciones.aspPantallaPrevia,
        aspSinFormulario: opciones.aspSinFormulario,
        aspSinCampos: opciones.aspSinCampos,
        menuAngularAmbiguo: opciones.menuAngularAmbiguo,
        menuAngularEmpate: opciones.menuAngularEmpate,
        menuDuro: opciones.menuDuro,
      });
      return mock;
    },
    credencialesMock: async () => CREDENCIALES_MOCK,
  });
  return {
    montaje: m,
    /** El mock en ejecución (después de la primera acción). */
    mock: () => mock,
    logs: () => logs,
    ejecutar: (nombre: string, entrada: unknown) => m.ejecutor.ejecutar(nombre, entrada),
    async cerrar() {
      await m.cerrar();
      await fs.rm(dir, { recursive: true, force: true });
    },
  };
}

/** Extrae los datos de un resultado ok o falla con el mensaje del error. */
export function datos<T>(r: Awaited<ReturnType<Awaited<ReturnType<typeof montarContraMock>>["ejecutar"]>>): T {
  if (r.estado !== "ok") throw new Error(`se esperaba ok y llegó ${r.estado}: ${JSON.stringify(r)}`);
  return r.datos as T;
}
