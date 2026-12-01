/** Listeners pasivos; el navegador se obtiene exclusivamente del núcleo. */
import { randomUUID } from "node:crypto";
import type { BrowserContext, Frame, Request } from "playwright";
import { COMPONENTES_MENU_CONOCIDOS, PALABRAS_SONDEO } from "../../nucleo/pantallas.js";
import type { RegistroGrabacion } from "./grabar.js";

interface Instalacion { enlace: string; limpiar: string; palabras: readonly string[]; componentes: readonly string[] }

/** Se serializa en cada documento; solo devuelve palabras conocidas, href y cadena reducida. */
function instalar(a: Instalacion): void {
  const ventana = window as unknown as Record<string, unknown>;
  if (ventana[a.limpiar]) return;
  const normalizar = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const palabrasDe = (s: string) => a.palabras.filter((p) => normalizar(s).includes(normalizar(p)));
  const selector = ['nav', '[role="menu"]', '[role="navigation"]', ...a.componentes].join(",");
  function textoDeEnlace(el: Element): string {
    let texto = "";
    for (const n of Array.from(el.childNodes)) {
      if (n.nodeType === Node.TEXT_NODE) texto += n.textContent ?? "";
      else if (n instanceof Element && !n.matches("input,select,textarea,option,label,table,td,th")) texto += textoDeEnlace(n);
    }
    return texto;
  }
  function contenedorDe(enlace: Element): Element | null {
    const cercano = enlace.closest(selector);
    if (cercano) return cercano;
    // Si el documento declara un menú, un enlace exterior no pertenece a él.
    if (document.querySelector(selector)) return null;
    // Mismo respaldo estructural del menú existente: ancestro común de enlaces conocidos.
    const conocidos = Array.from(document.querySelectorAll("a")).filter((el) => palabrasDe(textoDeEnlace(el)).length);
    if (!conocidos.length) return null;
    let ancestro: Element = conocidos[0]!;
    for (const el of conocidos.slice(1)) {
      while (!ancestro.contains(el) && ancestro.parentElement) ancestro = ancestro.parentElement;
    }
    return ancestro.contains(enlace) ? ancestro : null;
  }
  const alClick = (e: MouseEvent) => {
    if (!e.isTrusted) return;
    const enlace = e.composedPath().find((n) => n instanceof Element && n.matches("a")) as Element | undefined;
    if (!enlace) return;
    const contenedor = contenedorDe(enlace);
    if (!contenedor) return;
    const palabra = palabrasDe(textoDeEnlace(enlace))[0] ?? "";
    const cadena: string[] = [];
    let actual: Element | null = enlace;
    let nivel = 0;
    while (actual && nivel++ < 40) {
      // Texto propio inmediato del mecanismo de desambiguación; nunca etiquetas/celdas/opciones.
      let texto = "";
      for (const n of Array.from(actual.childNodes)) {
        if (n.nodeType === Node.TEXT_NODE) texto += n.textContent ?? "";
        else if (n instanceof Element && n.children.length === 0 && !n.matches("input,select,textarea,option,label,td,th")) texto += n.textContent ?? "";
      }
      for (const p of palabrasDe(texto)) if (!cadena.includes(p)) cadena.push(p);
      if (actual === contenedor) break;
      actual = actual.parentElement;
    }
    const enviar = ventana[a.enlace] as (dato: unknown) => Promise<unknown>;
    void enviar({ href: enlace.getAttribute("href"), palabra, cadena }).catch(() => undefined);
  };
  document.addEventListener("click", alClick, true);
  ventana[a.limpiar] = () => { document.removeEventListener("click", alClick, true); delete ventana[a.limpiar]; };
}

/** Incluye documentos futuros y marcos/pestañas existentes; no navega ni interactúa. */
export async function observarGrabacion(ctx: BrowserContext, registro: RegistroGrabacion, fallo: () => void): Promise<() => Promise<void>> {
  const id = randomUUID().replaceAll("-", "");
  const args: Instalacion = { enlace: `__grabacion_${id}`, limpiar: `__limpiar_${id}`, palabras: PALABRAS_SONDEO, componentes: COMPONENTES_MENU_CONOCIDOS };
  let activo = true;
  const request = (r: Request) => {
    if (!activo) return;
    try {
      if (["xhr", "fetch", "document"].includes(r.resourceType())) registro.request(r);
    } catch { fallo(); }
  };
  const instalarMarco = async (f: Frame) => {
    if (!activo) return;
    try { await f.evaluate(instalar, args); } catch { if (activo && !f.isDetached()) fallo(); }
  };
  const cerrar = async () => {
    activo = false;
    ctx.off("request", request);
    // El contexto se cierra al terminar. No se ejecutan callbacks expuestos por
    // la página: puede haberlos sustituido por código con efectos arbitrarios.

  };
  try {
    await ctx.exposeBinding(args.enlace, (_fuente, dato: unknown) => {
      if (!activo) return;
      if (!dato || typeof dato !== "object") { registro.descartarCarga(); return; }
      const d = dato as { href?: unknown; palabra?: unknown; cadena?: unknown };
      if ((d.href !== null && (typeof d.href !== "string" || d.href.length > 8192)) ||
          typeof d.palabra !== "string" || (d.palabra !== "" && !PALABRAS_SONDEO.some((p) => p === d.palabra)) ||
          !Array.isArray(d.cadena) || d.cadena.length > PALABRAS_SONDEO.length ||
          !d.cadena.every((p) => typeof p === "string" && PALABRAS_SONDEO.some((conocida) => conocida === p))) {
        registro.descartarCarga(); return;
      }
      registro.paso(d.href as string | null, d.palabra, d.cadena as string[]);
    });
    // Playwright aplica este script a cada página y marco nuevo o navegado.
    // No se evalúa otra vez durante framenavigated: puede destruirse el contexto anterior.
    await ctx.addInitScript(instalar, args);
    ctx.on("request", request);
    for (const p of ctx.pages()) {
      for (const f of p.frames()) await instalarMarco(f);
    }
    return cerrar;
  } catch {
    await cerrar();
    throw new Error("No se pudo instalar la observación pasiva.");
  }
}
