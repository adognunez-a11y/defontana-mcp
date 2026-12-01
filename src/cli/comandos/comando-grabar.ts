/** Entrada CLI: preparación habitual del núcleo, seguida de una observación pasiva. */
import path from "node:path";
import fs from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import type { Writable } from "node:stream";
import type { Configuracion } from "../../nucleo/config.js";
import { escribirSinSobrescribir, fueraDeRepoOIgnorado } from "../../sesion/archivos.js";
import { montar, type Montaje } from "../montaje.js";
import { abrirContextoManual, type ContextoManual } from "../../sesion/manual.js";
import { RegistroGrabacion, reducirMarcoAsp, type MarcoGrabacion } from "./grabar.js";
import { observarGrabacion } from "./observador-grabacion.js";
import { ErrorPatronGrabacion, validarGrabacion, type DocumentoGrabacion } from "./validar-grabacion.js";

export const TOPE_MARCOS_GRABACION = 100;
export const RECORDATORIO_REVISION = "revisa el archivo antes de pegarlo en cualquier lado — nunca debería traer valores, pero una revisión de más no está de más";

export async function guardarGrabacion(dirConfig: string, doc: DocumentoGrabacion, fecha = new Date(), senal?: AbortSignal): Promise<string> {
  senal?.throwIfAborted();
  validarGrabacion(doc);
  const destino = path.join(dirConfig, "grabaciones", `${fecha.toISOString().replace(/[:.]/g, "-")}.json`);
  const validarDestino = async (archivo: string) => {
    senal?.throwIfAborted();
    if (!(await fueraDeRepoOIgnorado(archivo))) throw new Error("No se escribió: configuración dentro de un repositorio git sin ignorar.");
  };
  await validarDestino(destino);
  const ruta = await escribirSinSobrescribir(destino, Buffer.from(JSON.stringify(doc, null, 2) + "\n"), {
    dirPrivado: true,
    validarCarpeta: (real) => validarDestino(path.join(real, path.basename(destino))),
    validarCandidata: validarDestino,
  });
  if (senal?.aborted) { await fs.rm(ruta, { force: true }); senal.throwIfAborted(); }
  return ruta;
}

export interface DepsGrabacion {
  salida: Writable;
  errores: Writable;
  senal?: AbortSignal;
  crearMontaje?: (config: Configuracion) => Montaje;
  pregunta?: (texto: string, senal: AbortSignal) => Promise<string>;
  manual?: boolean;
  crearManual?: () => Promise<ContextoManual>;
  crearTerminal?: typeof createInterface;
}

export async function correrGrabacion(config: Configuracion, deps: DepsGrabacion): Promise<number> {
  if (deps.senal?.aborted) return 130;
  if (deps.manual && !deps.pregunta && !process.stdin.isTTY) {
    deps.errores.write("La observación manual requiere una terminal interactiva.\n");
    return 1;
  }
  const cancelacion = new AbortController();
  const cancelar = () => cancelacion.abort();
  const avisarTope = (aviso: string) => { deps.errores.write(aviso + " Se conserva lo anterior; puedes guardar con grabar.\n"); };
  const marcos: MarcoGrabacion[] = [];
  let m: Montaje | undefined;
  let manual: ContextoManual | undefined;
  let cerrarObservador: (() => Promise<void>) | undefined;
  let terminal: ReturnType<typeof createInterface> | undefined;
  process.on("SIGINT", cancelar);
  deps.senal?.addEventListener("abort", cancelar, { once: true });
  try {
    const candidato = path.join(config.rutas.dir, "grabaciones", "comprobacion.json");
    if (!(await fueraDeRepoOIgnorado(candidato))) {
      deps.errores.write("No se escribió: configuración dentro de un repositorio git sin ignorar.\n");
      return 1;
    }
    // En modo asistido no se carga sesión, ni se navega o accede al login automáticamente.
    let ctx;
    if (deps.manual) {
      manual = await (deps.crearManual ?? abrirContextoManual)();
      ctx = manual.contexto;
    } else {
      m = (deps.crearMontaje ?? montar)({ ...config, ver: true, debug: false, permitirEscritura: [] });
      ctx = await m.sesion.navegador();
    }
    if (cancelacion.signal.aborted) return 130;
    ctx.on("close", cancelar);
    const registro = new RegistroGrabacion(avisarTope);
    cerrarObservador = await observarGrabacion(ctx, registro, () => { deps.errores.write("Grabación detenida: falló la observación pasiva. No se guardó ningún archivo.\n"); cancelar(); });
    if (manual) {
      const vigilar = (pagina: import("playwright").Page) => pagina.on("close", () => {
        if (ctx.pages().every((p) => p.isClosed())) cancelar();
      });
      ctx.on("page", vigilar);
      await ctx.newPage();
    }
    if (!deps.pregunta) {
      terminal = (deps.crearTerminal ?? createInterface)({ input: process.stdin, output: deps.errores, terminal: Boolean(process.stdin.isTTY) });
      terminal.on("SIGINT", cancelar);
      terminal.on("close", cancelar);
    }
    const pregunta = deps.pregunta ?? ((texto: string, senal: AbortSignal) => terminal!.question(texto, { signal: senal }));
    if (manual) deps.errores.write("Ventana vacía: introduce tú la dirección e inicia sesión manualmente si hace falta. No se carga ni guarda la sesión.\n");
    deps.errores.write("Grabación iniciada. Navega manualmente. sí: anotar pantalla; no: continuar; grabar: guardar y terminar. Ctrl+C cancela sin guardar.\n");
    for (;;) {
      const senal = cancelacion.signal;
      if (senal.aborted) return 130;
      let alAbortar: (() => void) | undefined;
      let respuesta: string;
      try {
        respuesta = (await Promise.race([
          pregunta("¿esta es la pantalla? (sí/no/grabar) ", senal),
          new Promise<never>((_r, rechazar) => {
            alAbortar = () => rechazar(new Error("cancelado"));
            senal.addEventListener("abort", alAbortar, { once: true });
            if (senal.aborted) alAbortar();
          }),
        ])).trim().toLowerCase();
      } finally {
        if (alAbortar) senal.removeEventListener("abort", alAbortar);
      }
      if (senal.aborted) return 130;
      if (respuesta === "no") continue;
      if (!["sí", "si", "grabar"].includes(respuesta)) {
        deps.errores.write("Responde sí, no o grabar.\n"); continue;
      }
      const actuales: MarcoGrabacion[] = [];
      capturarMarcos: for (const p of marcos.length < TOPE_MARCOS_GRABACION ? ctx.pages() : []) {
        for (const f of p.frames()) {
          try {
            const foto = await reducirMarcoAsp(f);
            if (foto) actuales.push(foto);
          } catch {
            // Puede estar navegando o haberse desprendido; no publicar detalles del DOM ni del error.
            registro.omitirMarco();
            deps.errores.write("No se pudo observar un marco; se omitió.\n");
          }
          if (marcos.length + actuales.length === TOPE_MARCOS_GRABACION) break capturarMarcos;
        }
      }
      const guardadosActuales = actuales.slice(0, TOPE_MARCOS_GRABACION - marcos.length);
      marcos.push(...guardadosActuales);
      if (marcos.length === TOPE_MARCOS_GRABACION) registro.truncar("TOPE_MARCOS_GRABACION");
      if (respuesta !== "grabar") continue;
      await cerrarObservador(); cerrarObservador = undefined;
      if (senal.aborted) return 130;
      const documento = registro.documento(marcos);
      const ruta = await guardarGrabacion(config.rutas.dir, documento, new Date(), senal);
      const campos = [...new Set(guardadosActuales.flatMap((m) => m.campos))];
      deps.salida.write(`Pasos: ${documento.totalPasos}; duración: ${documento.duracionMs} ms; requests: ${documento.red.reduce((total, r) => total + r.repeticiones, 0)} (${documento.red.length} grupos)\n`);
      deps.salida.write(`Camino: ${documento.pasos.map((p) => p.camino).join(" › ")}\nCampos finales (${campos.length}): ${campos.join(", ")}\n`);
      deps.salida.write(`Cargas inválidas descartadas: ${documento.descartes}\n`);
      deps.salida.write(`Truncado: ${documento.truncado ? "sí" : "no"}\n`);
      deps.salida.write(`${RECORDATORIO_REVISION}: ${ruta}\n`);
      return 0;
    }
  } catch (e) {
    if (cancelacion.signal.aborted) { deps.errores.write("Cancelado: no se guardó ningún archivo.\n"); return 130; }
    deps.errores.write(e instanceof ErrorPatronGrabacion ? `${e.message}\n` : "No se pudo completar la grabación; no se guardó ningún archivo.\n");
    return 1;
  } finally {
    process.off("SIGINT", cancelar);
    deps.senal?.removeEventListener("abort", cancelar);
    terminal?.close();
    await cerrarObservador?.();
    await m?.cerrar();
    await manual?.cerrar();
  }
}
