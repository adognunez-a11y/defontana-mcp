/**
 * Técnica UI + export (criterio 4, fila 1) para las pantallas ASP antiguas que
 * viven en un iframe dentro de la app del ERP (portado de `formulario()`, `marcar()`,
 * `escribir()` y `exportar()` del prototipo).
 *
 * - Se abre con el menú y se buscan marcos `/sistema/...` con formulario.
 *   Para Balance y Libros se exige además su firma de campos conocidos: un
 *   formulario previo (por ejemplo Ventas) no demuestra que la navegación terminó.
 * - Los formularios recuerdan la última selección: `fijar()` escribe todos los
 *   campos pedidos y los verifica leyéndolos de vuelta.
 * - Exportar dispara una descarga (en la página o en un popup); si el
 *   formulario responde con un `alert`, se falla con ese mensaje.
 * - Cada export pasa por el limitador de APIs (es una request al servidor).
 * - El contenido descargado vive solo en memoria: guardarlo es decisión de la
 *   acción (`ctx.descargas`).
 */
import fs from "node:fs/promises";
import type { BrowserContext, Dialog, Download, Frame, Page } from "playwright";
import type { DescargaAsp, FormularioAsp, HelpersAsp, ValorCampoAsp } from "../nucleo/accion.js";
import { ErrorConCodigo, type SubcodigoError } from "../nucleo/ejecutor.js";
import type { Limitador } from "../nucleo/limitador.js";
import { redactarRuta, type Logger } from "../nucleo/redaccion.js";
import { CAMPOS_IDENTIDAD_ASP } from "../nucleo/pantallas.js";
import { decodificarXls } from "../nucleo/xls-html.js";
import type { Sesion } from "./navegador.js";

export interface OpcionesAsp {
  sesion: Sesion;
  limitador: Limitador;
  log: Logger;
  senal: AbortSignal;
}

/**
 * Espera máxima de la descarga de un export (por defecto). Las acciones que
 * exportan declaran un `timeoutMs` mayor que `ESPERA_FORMULARIO_MS +
 * ESPERA_DESCARGA_MS` (ver `TIMEOUT_ACCION_ASP_MS`): si no, el timeout global
 * de la acción cortaría la espera antes y el error sería un `timeout` genérico
 * en vez de `asp_sin_descarga`.
 */
export const ESPERA_DESCARGA_MS = 180_000;
/** Espera máxima de `abrir()` hasta ver el iframe nuevo con su señal de "cargó". */
export const ESPERA_FORMULARIO_MS = 45_000;
/**
 * `timeoutMs` de las acciones ASP con export: abrir (45 s) + fijar + descarga
 * (180 s) + margen para parsear y guardar. Se eligió subir el timeout de la
 * acción (y no bajar la espera de descarga) porque los informes grandes del
 * ERP real pueden tardar varios minutos en generarse.
 */
export const TIMEOUT_ACCION_ASP_MS = 240_000;

/** Cada cuánto se vuelve a revisar el contexto buscando el marco ASP (ciclo 10, P1). */
const PASO_BUSQUEDA_ASP_MS = 250;

/** Único prefijo de ruta reducida que identifica un marco ASP (ciclo 10, P1): ver `coordinacion/ciclo10-asp.md`. */
const PREFIJO_RUTA_ASP = "/sistema/";

/**
 * Marcos (de cualquier pestaña del contexto) cuya ruta reducida empieza por `/sistema/` (ciclo 10,
 * P1): el criterio estructural que reemplaza el nombre de archivo `.asp` adivinado. Nunca filtra por
 * "nuevo"/"viejo": la quinta corrida real mostró el iframe YA cargado cuando se llegó a buscarlo.
 */
function marcosAsp(ctx: BrowserContext): Frame[] {
  const candidatos: Frame[] = [];
  for (const pagina of ctx.pages()) {
    if (pagina.isClosed()) continue;
    for (const marco of pagina.frames()) {
      if (marco.isDetached()) continue;
      let u: URL;
      try {
        u = new URL(marco.url());
      } catch {
        continue;
      }
      if (u.protocol !== "http:" && u.protocol !== "https:") continue;
      if (redactarRuta(u.pathname).startsWith(PREFIJO_RUTA_ASP)) candidatos.push(marco);
    }
  }
  return candidatos;
}

/**
 * Error de un formulario ASP (mensajes sin valores de datos, salvo el texto
 * de un `alert`, que la verificación nunca imprime). Es un `fallo` con un
 * subcódigo estable (`asp_*`) para diagnosticar sin leer el mensaje.
 */
export class ErrorAsp extends ErrorConCodigo {
  constructor(subcodigo: SubcodigoError, mensaje: string) {
    super("fallo", mensaje, subcodigo);
    this.name = "ErrorAsp";
  }
}

function formulario(frame: Frame, erp: Page, o: OpcionesAsp): FormularioAsp {
  async function leer(nombres: string[]): Promise<Record<string, ValorCampoAsp>> {
    return frame.evaluate((ns) => {
      const r: Record<string, string | boolean> = {};
      for (const n of ns) {
        const els = Array.from(document.getElementsByName(n)) as HTMLInputElement[];
        const el = els[0];
        if (!el) continue;
        if (el.type === "radio") r[n] = els.find((e) => e.checked)?.value ?? "";
        else if (el.type === "checkbox") r[n] = el.checked;
        else r[n] = el.value;
      }
      return r;
    }, nombres);
  }

  return {
    frame,
    leer,
    async fijar(campos) {
      // Primero se revisan TODOS los campos (sin escribir nada): así el error nombra todos los que
      // faltan y no se deja el formulario a medio llenar.
      const faltan = await frame.evaluate((cs) => {
        const sinCampo: string[] = [];
        for (const [n, v] of Object.entries(cs)) {
          const els = Array.from(document.getElementsByName(n)) as HTMLInputElement[];
          if (!els[0]) sinCampo.push(n);
          else if (els[0].type === "radio" && !els.some((e) => e.value === String(v))) sinCampo.push(n);
        }
        return sinCampo;
      }, campos);
      if (faltan.length > 0) {
        const lista = faltan.map((n) => `"${n}"`).join(", ");
        throw new ErrorAsp("asp_campo_faltante", `el formulario no tiene los campos ${lista} (o esas opciones): la pantalla cambió`);
      }
      await frame.evaluate((cs) => {
        for (const [n, v] of Object.entries(cs)) {
          const els = Array.from(document.getElementsByName(n)) as HTMLInputElement[];
          const el = els[0]!;
          if (el.type === "radio") {
            const r = els.find((e) => e.value === String(v))!;
            if (!r.checked) r.click();
          } else if (el.type === "checkbox") {
            if (el.checked !== Boolean(v)) el.click();
          } else {
            el.value = String(v);
            el.dispatchEvent(new Event("input", { bubbles: true }));
            el.dispatchEvent(new Event("change", { bubbles: true }));
            el.dispatchEvent(new Event("blur"));
          }
        }
      }, campos);
      // El formulario recuerda la selección anterior: se verifica todo lo pedido.
      const quedo = await leer(Object.keys(campos));
      for (const [n, v] of Object.entries(campos)) {
        const esperado = typeof v === "boolean" ? v : String(v);
        if (quedo[n] !== esperado) throw new ErrorAsp("asp_filtro_no_fijado", `el filtro "${n}" no quedó fijado en el formulario`);
      }
    },
    async exportar(opciones = {}) {
      const esperaMs = opciones.esperaMs ?? ESPERA_DESCARGA_MS;
      const ctx = erp.context();
      let alerta: string | null = null;
      let descarga: Download | null = null;
      const oirDialogo = (d: Dialog) => {
        alerta = d.message();
        d.dismiss().catch(() => undefined);
      };
      const oirDescarga = (d: Download) => {
        descarga ??= d;
      };
      const popups: Page[] = [];
      const oirPopup = (p: Page) => {
        popups.push(p);
        p.on("download", oirDescarga);
        p.on("dialog", oirDialogo);
      };
      erp.on("dialog", oirDialogo);
      erp.on("download", oirDescarga);
      ctx.on("page", oirPopup);
      try {
        await o.limitador.api();
        const boton = frame.locator('button[value="exportar"], input[type="submit"][value="exportar"], button[name="exportar"]');
        if (await boton.count()) await boton.first().click();
        else await frame.getByText("Exportar", { exact: true }).first().click();
        for (let t = 0; t < esperaMs && !descarga && !alerta && !o.senal.aborted; t += 100) await erp.waitForTimeout(100);
      } finally {
        erp.off("dialog", oirDialogo);
        erp.off("download", oirDescarga);
        ctx.off("page", oirPopup);
        for (const p of popups) {
          p.off("download", oirDescarga);
          p.off("dialog", oirDialogo);
        }
      }
      if (alerta) throw new ErrorAsp("asp_alerta", `el formulario rechazó los filtros: ${alerta}`);
      const d = descarga as Download | null;
      if (!d) throw new ErrorAsp("asp_sin_descarga", "el informe no se descargó a tiempo");
      const ruta = await d.path();
      const contenido = await fs.readFile(ruta);
      await d.delete().catch(() => undefined);
      for (const p of popups) await p.close().catch(() => undefined);
      const r: DescargaAsp = { nombreSugerido: d.suggestedFilename(), contenido, texto: decodificarXls(contenido) };
      o.log.debug("informe ASP descargado", { bytes: contenido.length });
      return r;
    },
  };
}

export function crearHelpersAsp(o: OpcionesAsp): HelpersAsp {
  return {
    async abrir(hash, { esperaMs = ESPERA_FORMULARIO_MS } = {}) {
      const erp = await o.sesion.pagina();
      // Ciclo 10, P3: si `ir()` no encontró el link del menú, se falla de inmediato (nunca se llega
      // a esperar un iframe que ya se sabe que no puede llegar).
      const resultadoIr = await o.sesion.ir(hash);
      if (!resultadoIr.encontrado) {
        throw new ErrorConCodigo(
          "fallo",
          `no se encontró el link del menú para abrir la pantalla ${hash}`,
          resultadoIr.motivo === "menu_ambiguo" ? "menu_ambiguo" : "menu_no_encontrado",
        );
      }
      const ctx = erp.context();
      const campos = CAMPOS_IDENTIDAD_ASP[hash] ?? [];
      let candidatos: Frame[] = [];
      let faltantes: string[] = [];
      for (let t = 0; t < esperaMs && !o.senal.aborted; t += PASO_BUSQUEDA_ASP_MS) {
        candidatos = marcosAsp(ctx);
        const validos: Frame[] = [];
        faltantes = [];
        for (const marco of candidatos) {
          const estado = await marco.evaluate((nombres) => ({
            formulario: document.querySelector("form") !== null,
            faltan: nombres.filter((n) => document.getElementsByName(n).length === 0),
          }), campos).catch(() => null);
          if (!estado?.formulario) continue;
          if (estado.faltan.length === 0) validos.push(marco);
          else faltantes = estado.faltan;
        }
        if (validos.length === 1) return formulario(validos[0]!, erp, o);
        await erp.waitForTimeout(PASO_BUSQUEDA_ASP_MS);
      }
      candidatos = marcosAsp(ctx);
      if (faltantes.length > 0 && candidatos.length === 1) {
        throw new ErrorAsp("asp_campo_faltante", `el marco ASP no contiene los campos ${faltantes.map((n) => `"${n}"`).join(", ")} de la pantalla ${hash}; la navegación no se confirmó`);
      }
      if (candidatos.length > 1) {
        throw new ErrorAsp("asp_marco_ambiguo", `hay ${candidatos.length} marcos "/sistema/..." candidatos para la pantalla ${hash}`);
      }
      if (candidatos.length === 0) {
        throw new ErrorAsp("asp_sin_marco", `no apareció ningún marco "/sistema/..." para la pantalla ${hash}`);
      }
      throw new ErrorAsp("asp_sin_formulario", `no cargó el formulario de la pantalla ${hash}`);
    },
  };
}
