/** Grabación pasiva: únicamente caminos reducidos y nombres de campos. */
import type { Frame, Request } from "playwright";
import { PALABRAS_SONDEO } from "../../nucleo/pantallas.js";
import { redactarUrlEstricta } from "../../nucleo/redaccion.js";
import { claveVisible } from "./forma-respuestas.js";
import { vistaDe, type RequestVista } from "./traza.js";

export const TOPE_PASOS_GRABACION = 200;
export const TOPE_REQUESTS_GRABACION = 500;
export const ENLACE_DESCONOCIDO = "enlace_sin_palabra_conocida";
export interface PasoGrabacion { camino: string; cadena: string[] }
export interface MarcoGrabacion { ruta: string; parametros: string[]; campos: string[] }

function palabraConocida(texto: string): string | undefined {
  const normalizar = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return PALABRAS_SONDEO.find((p) => normalizar(texto).includes(normalizar(p)));
}

/** No conserva el texto original del enlace ni sus ancestros. */
export function reducirPaso(href: string | null, texto: string, cadena: readonly string[]): PasoGrabacion {
  let ruta = href ?? "";
  if (ruta.startsWith("#")) ruta = ruta.slice(1);
  else if (/^(https?:)?\/\//.test(ruta)) {
    try { const u = new URL(ruta.startsWith("//") ? `https:${ruta}` : ruta); ruta = u.hash.startsWith("#/") ? u.hash.slice(1) : u.pathname; }
    catch { ruta = ""; }
  }
  ruta = ruta.split(/[?#]/, 1)[0] ?? "";
  return {
    camino: ruta.startsWith("/") ? redactarUrlEstricta(`http://localhost${ruta}`).slice("http://localhost".length) : palabraConocida(texto) ?? ENLACE_DESCONOCIDO,
    cadena: cadena.flatMap((s) => { const p = palabraConocida(s); return p ? [p] : []; }),
  };
}

/** Solo marcos ASP con formulario. No lee valores, etiquetas, tablas ni opciones. */
export async function reducirMarcoAsp(marco: Frame): Promise<MarcoGrabacion | null> {
  const url = new URL(marco.url());
  const ruta = redactarUrlEstricta(url.href);
  if (!url.pathname.startsWith("/sistema/")) return null;
  const nombres = await marco.evaluate(() => {
    if (!document.querySelector("form")) return null;
    const salida: string[] = [];
    for (const el of Array.from(document.querySelectorAll("form input, form select, form textarea"))) {
      if (el.tagName === "INPUT" && (el as HTMLInputElement).type === "password") continue;
      for (const atributo of ["name", "id"]) {
        const n = el.getAttribute(atributo);
        if (n) salida.push(n);
      }
    }
    return salida;
  });
  if (nombres === null) return null;
  return {
    ruta,
    parametros: url.searchParams.has("WCE") ? ["WCE"] : [],
    campos: [...new Set(nombres.map((n) => claveVisible(n) ? n : "<campo>"))],
  };
}

export class RegistroGrabacion {
  private readonly pasos: PasoGrabacion[] = [];
  private readonly red: Array<RequestVista & { repeticiones: number }> = [];
  private readonly inicio = Date.now();
  private detenida = false;
  private descartes = 0;
  private marcosOmitidos = 0;
  constructor(private readonly aviso: (mensaje: string) => void = () => undefined) {}
  paso(href: string | null, texto: string, cadena: readonly string[] = []): void {
    if (this.detenida) return;
    this.pasos.push(reducirPaso(href, texto, cadena));
    if (this.pasos.length === TOPE_PASOS_GRABACION) {
      this.truncar("TOPE_PASOS_GRABACION");
    }
  }
  request(r: Pick<Request, "url" | "method" | "postData">): void {
    if (this.detenida) return;
    const vista = vistaDe(r);
    if (!vista) return;
    const anterior = this.red.at(-1);
    if (anterior && anterior.metodo === vista.metodo && anterior.url === vista.url && anterior.operationName === vista.operationName) {
      anterior.repeticiones++;
      return;
    }
    this.red.push({ ...vista, repeticiones: 1 });
    if (this.red.length === TOPE_REQUESTS_GRABACION) this.truncar("TOPE_REQUESTS_GRABACION");
  }
  truncar(tope: "TOPE_PASOS_GRABACION" | "TOPE_REQUESTS_GRABACION" | "TOPE_MARCOS_GRABACION"): void {
    if (this.detenida) return;
    this.detenida = true;
    this.aviso(`Grabación truncada: se alcanzó ${tope}.`);
  }
  descartarCarga(): void { this.descartes++; }
  omitirMarco(): void { this.marcosOmitidos++; }
  documento(marcos: MarcoGrabacion[] = []) {
    return { formato: 1, marcosOmitidos: this.marcosOmitidos, descartes: this.descartes, truncado: this.detenida, pasos: [...this.pasos], totalPasos: this.pasos.length, duracionMs: Date.now() - this.inicio, marcos, red: [...this.red] };
  }
}
