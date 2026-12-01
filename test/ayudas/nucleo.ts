/** Arma un ejecutor con contexto falso (sin navegador) para probar el núcleo directo. */
import { Writable } from "node:stream";
import type { AccionCualquiera, Contexto } from "../../src/nucleo/accion.js";
import { Confirmaciones } from "../../src/nucleo/confirmacion.js";
import { Ejecutor } from "../../src/nucleo/ejecutor.js";
import { Limitador, type Reloj } from "../../src/nucleo/limitador.js";
import { crearLogger } from "../../src/nucleo/redaccion.js";
import { crearRegistro } from "../../src/nucleo/registro.js";

export function relojManual(inicio = 1_000_000) {
  let ahora = inicio;
  const reloj: Reloj = {
    ahora: () => ahora,
    dormir: async (ms) => {
      ahora += ms;
    },
  };
  return { reloj, avanzar: (ms: number) => (ahora += ms) };
}

export function ejecutorDePrueba(acciones: AccionCualquiera[], permitirEscritura: string[] = [], reloj?: Reloj) {
  let logs = "";
  const destino = new Writable({
    write(c, _e, cb) {
      logs += c.toString();
      cb();
    },
  });
  const log = crearLogger({ destino, nivel: "debug" });
  const limitador = new Limitador({ reloj });
  const registro = crearRegistro(acciones, { permitirEscritura });
  const confirmaciones = new Confirmaciones({ reloj });
  const sinNavegador = () => Promise.reject(new Error("sin navegador en este test"));
  const crearContexto = (senal: AbortSignal): Contexto => ({
    entorno: "mock",
    urlBase: async () => "http://127.0.0.1:1",
    pagina: sinNavegador,
    navegador: sinNavegador,
    ir: sinNavegador,
    red: { capturar: sinNavegador, escucharRespuesta: sinNavegador, descargarArchivo: sinNavegador },
    asp: { abrir: sinNavegador },
    descargas: { dir: "/no-existe/descargas", guardar: sinNavegador, validar: sinNavegador },
    limitador,
    log,
    senal,
    maxFilas: 500,
  });
  return { ejecutor: new Ejecutor({ registro, confirmaciones, limitador, log, crearContexto }), registro, logs: () => logs };
}
