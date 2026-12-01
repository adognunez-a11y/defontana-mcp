/**
 * Navegador único y sesión del ERP (portado de `abrir()`, `login()` y
 * `entrarERP()` del prototipo, sin cambiar su lógica).
 *
 * Contrato que debe imitar el mock (`--entorno mock`), relativo a la URL base:
 * - `GET /login`: un input de correo (placeholder "Correo", o "Correo Electrónico"
 *   en el formulario antiguo), uno `type="password"` y un botón "Confirmar"
 *   (antes "Ingresa aquí"). Con credenciales válidas redirige a `/dashboard`
 *   y deja una cookie de sesión.
 * - `GET /dashboard`: sin sesión válida redirige a `/login`. Muestra el texto
 *   exacto "ERP Digital"; al hacer clic abre el ERP en una pestaña nueva (o en
 *   la misma).
 * - ERP: SPA con un menú de links `a[href="#/..."]`; se navega con clic.
 * - APIs: `POST` GraphQL que la pantalla dispara al abrirse con el header
 *   `authorization`; `ctx.red.capturar` la intercepta.
 * Credenciales del mock: `CREDENCIALES_MOCK` en `mock/credenciales.ts` (la
 * carga `src/cli/montaje.ts`, dinámicamente, en `--entorno mock`).
 */
import { createHmac, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { Browser, BrowserContext, Frame, Locator, Page } from "playwright";
import type { Entorno } from "../nucleo/config.js";
import { ErrorConCodigo } from "../nucleo/ejecutor.js";
import type { Limitador } from "../nucleo/limitador.js";
import { COMPONENTES_MENU_CONOCIDOS, HASHES_MENU_CONOCIDOS, PALABRAS_SONDEO } from "../nucleo/pantallas.js";
import type { Logger } from "../nucleo/redaccion.js";
import type { Anotador, NombrePaso } from "../nucleo/traza.js";
import type { Credenciales } from "./credenciales.js";
import { gitIgnoraSistema } from "./credenciales.js";
import { asegurarDirPrivado, corregirPermisos, escribirPrivado } from "./archivos.js";
import { ir as irSpa, type ResultadoIr } from "./spa.js";

/**
 * Dónde vive la app real del ERP: la página (pestaña) y, dentro de ella, el
 * marco con el menú (ciclo 7, P3). En el caso de siempre (el único que prueba
 * el mock sin la variante de iframe) `marco` es `pagina.mainFrame()`, así que
 * nada cambia para el camino normal. Cuando el menú no apareció en ningún
 * marco conocido (ninguna de las 4 pantallas de `PANTALLAS_CONOCIDAS`), se
 * cae de respaldo a la página principal devuelta por `entrarERP` (mismo
 * comportamiento que antes del ciclo 7).
 */
export interface Objetivo {
  pagina: Page;
  marco: Frame;
  /**
   * Cómo se encontró el objetivo (ciclo 8, P3; ampliado en el ciclo 9, P3):
   * `"selector_menu"` si `primerMarcoConMenu` encontró un link conocido a la
   * primera, `"sidenav"` (ciclo 9, P3) si no apareció ningún link conocido
   * pero sí alguno de `COMPONENTES_MENU_CONOCIDOS` con al menos un enlace `a`
   * adentro (la cuarta corrida real: el menú existe, pero ninguna de las 4
   * pantallas calzaba exactamente), `"sondeo"` si solo apareció tras
   * `reintentarMenu` (clic en un botón "hamburguesa" o tras esperar a que
   * apareciera alguna palabra conocida), `"tiempo"` si se agotó el
   * presupuesto sin encontrar nada (el respaldo de siempre). Nunca texto
   * libre: solo estos cuatro valores fijos.
   */
  condicion: "selector_menu" | "sidenav" | "sondeo" | "tiempo";
}

/** Cuántas veces, como mucho, se sondea el menú mientras se busca el objetivo (cada `PASO_BUSQUEDA_MS`). */
const PASO_BUSQUEDA_OBJETIVO_MS = 250;

/**
 * Presupuesto ADICIONAL (ciclo 8, P3), solo para `reintentarMenu`: se suma al
 * de `esperarApp` (`esperas.trasEntrar`), nunca lo reemplaza. No toca el
 * ritmo del limitador (`Limitador.navegacion()`).
 *
 * Ajustado en el ciclo 9, P3: la cuarta corrida real mostró `esperar_app` +
 * `reintentar_menu` sumando 43 s (15 + 28,5) sin encontrar nunca una
 * condición real (ambas con `condicion: "tiempo"`). El tope total de esperas
 * por acción (`TIMEOUT_NETWORKIDLE_MS` + `esperas.trasEntrar` +
 * `PRESUPUESTO_REINTENTO_MENU_MS`) debe quedar en ≤ 30 s; con
 * `ESPERAS_REAL.trasEntrar` (6 s) y `TIMEOUT_NETWORKIDLE_MS` (5 s), este
 * presupuesto queda en 14 s para que la suma (25 s) deje margen.
 */
const PRESUPUESTO_REINTENTO_MENU_MS = 14_000;

/**
 * Tope de `waitForLoadState("networkidle")` en `esperarApp` (ciclo 9, P3):
 * antes eran 15 s, que por sí solos ya se comían casi todo el presupuesto de
 * 30 s por acción cuando la red nunca queda "idle" (muy común en una SPA con
 * polling o websockets). Se redujo a 5 s: solo es una cortesía para dejar que
 * la app se asiente, no la condición real de "app lista" (eso ahora lo decide
 * `buscarObjetivo`, por `selector_menu`/`sidenav`).
 */
const TIMEOUT_NETWORKIDLE_MS = 5_000;

/** Única palabra de `PALABRAS_SONDEO` usada para reconocer el botón "hamburguesa" del menú colapsado. */
const PALABRA_BOTON_MENU = PALABRAS_SONDEO.find((p) => p === "Menú")!;

/** Comando para bajar el Chromium que calza con la versión fijada de Playwright (no `@latest`). */
export const COMANDO_INSTALAR_CHROMIUM = "npx -y playwright@1.61.1 install chromium";

export interface Esperas {
  /** Tras abrir el dashboard (el portal redirige a /login si la sesión venció). */
  trasDashboard: number;
  /** Tras entrar al ERP: redirige por su cuenta y hay que dejar que se asiente. */
  trasEntrar: number;
  timeoutLogin: number;
}

/** Espera de cada campo y del botón del formulario de login. */
const TIMEOUT_FORMULARIO_MS = 20_000;
/** Botones de ingreso conocidos del portal, por texto exacto: el actual y el antiguo. */
const BOTON_INGRESO = /^\s*(Confirmar|Ingresa aquí)\s*$/i;

export const ESPERAS_REAL: Esperas = { trasDashboard: 2500, trasEntrar: 6000, timeoutLogin: 60_000 };
export const ESPERAS_MOCK: Esperas = { trasDashboard: 0, trasEntrar: 200, timeoutLogin: 15_000 };

export interface OpcionesSesion {
  entorno: Entorno;
  obtenerUrlBase: () => Promise<string>;
  obtenerCredenciales: () => Promise<Credenciales | null>;
  archivoSesion: string;
  limitador: Limitador;
  log: Logger;
  ver?: boolean;
  esperas?: Esperas;
  /**
   * Graba un video (.webm) de cada pestaña con `recordVideo` de Playwright:
   * solo el viewport, sin pestañas ni barra de URL. Solo se acepta en mock
   * (lo usa `demo --grabar`).
   */
  video?: OpcionesVideo;
  /**
   * Mide, paso a paso, el login/entrada al ERP (`login`, `abrir_dashboard`,
   * `esperar_tarjeta`, `abrir_pestana_erp`, `esperar_app`; ciclo 7, P4) y la
   * navegación por el menú (`abrir_pantalla`) para la traza de
   * `doctor --verificar-acciones --debug` (ciclo 6, P1). Nadie más lo usa: si
   * no se pasa, el comportamiento es idéntico al de hoy.
   */
  anotador?: Anotador;
}

export interface OpcionesVideo {
  dir: string;
  ancho: number;
  alto: number;
}

/**
 * Credenciales que el portal ya rechazó en este proceso (huella sha256, nunca el valor). Con las
 * mismas credenciales no se vuelve a intentar: cada intento fallido acerca el bloqueo de la cuenta
 * (pasó en la primera corrida real con una clave mal escrita). Se libera al guardar credenciales
 * nuevas con `defontana-mcp login` (otras credenciales, otra huella) o al reiniciar el proceso.
 */
const CREDENCIALES_RECHAZADAS = new Set<string>();
/** HMAC con clave aleatoria del proceso (H5 de la revisión de 1e7c4d8): nada estable que atacar offline. */
const CLAVE_HUELLA = randomBytes(32);
const huella = (c: { correo: string; contrasena: string }) =>
  createHmac("sha256", CLAVE_HUELLA).update(`${c.correo}\0${c.contrasena}`).digest("hex");

/** Solo para tests: olvida las credenciales rechazadas. */
export function olvidarCredencialesRechazadas(): void {
  CREDENCIALES_RECHAZADAS.clear();
}

export class Sesion {
  private browser: Browser | null = null;
  private contexto: BrowserContext | null = null;
  private erp: Page | null = null;
  /** Marco donde vive el menú real (ciclo 7, P3); `erp.mainFrame()` en el caso de siempre. */
  private marcoObjetivo: Frame | null = null;
  private abriendo: Promise<Page> | null = null;

  constructor(private readonly o: OpcionesSesion) {
    if (o.video && o.entorno !== "mock") {
      throw new ErrorConCodigo("entrada_invalida", "La grabación de video solo se permite con --entorno mock.");
    }
  }

  private get esperas(): Esperas {
    return this.o.esperas ?? (this.o.entorno === "real" ? ESPERAS_REAL : ESPERAS_MOCK);
  }

  /** Mide `fn` como `nombre` si hay `anotador`; si no, la corre igual, sin medir (comportamiento de siempre). */
  private medir<T>(nombre: NombrePaso, fn: () => Promise<T>): Promise<T> {
    return this.o.anotador ? this.o.anotador.paso(nombre, fn) : fn();
  }

  /** Pestaña del ERP autenticada. Abre el navegador al primer uso. */
  pagina(): Promise<Page> {
    if (this.erp && !this.erp.isClosed()) return Promise.resolve(this.erp);
    this.abriendo ??= this.abrir().finally(() => {
      this.abriendo = null;
    });
    return this.abriendo;
  }

  async navegador(): Promise<BrowserContext> {
    await this.pagina();
    return this.contexto!;
  }

  /**
   * Devuelve el `ResultadoIr` de la navegación (ciclo 10, P3: antes se descartaba) para que
   * `sesion/red.ts` y `sesion/asp.ts` puedan fallar de inmediato si el menú no se encontró, en vez
   * de esperar una API/iframe que ya se sabe que no puede llegar.
   */
  async ir(hash: string): Promise<ResultadoIr> {
    await this.pagina();
    const marco = this.marcoObjetivo ?? this.erp!.mainFrame();
    const navegar = () => irSpa(marco, hash, () => this.o.limitador.navegacion());
    return this.medir("abrir_pantalla", navegar);
  }

  async cerrar(): Promise<void> {
    const b = this.browser;
    const ctx = this.contexto;
    this.browser = null;
    this.contexto = null;
    this.erp = null;
    this.marcoObjetivo = null;
    // Cerrar el contexto antes que el navegador: así Playwright termina de escribir los videos.
    await ctx?.close().catch(() => undefined);
    await b?.close().catch(() => undefined);
  }

  private async lanzar(): Promise<Browser> {
    const { chromium } = await import("playwright");
    const headless = !this.o.ver;
    try {
      return await chromium.launch({ headless });
    } catch (e) {
      // Sin Chromium de Playwright: probar con Google Chrome instalado.
      if (e instanceof Error && /Executable doesn't exist|browserType\.launch/i.test(e.message)) {
        try {
          return await chromium.launch({ headless, channel: "chrome" });
        } catch {
          throw new ErrorConCodigo(
            "no_se_pudo_entrar",
            `No hay navegador: instala Google Chrome o corre \`${COMANDO_INSTALAR_CHROMIUM}\`.`,
          );
        }
      }
      throw e;
    }
  }

  private async abrir(): Promise<Page> {
    const log = this.o.log;
    const archivo = this.o.archivoSesion;
    const urlBase = await this.o.obtenerUrlBase();
    await asegurarDirPrivado(path.dirname(archivo));
    if ((await gitIgnoraSistema(archivo)) === false) {
      throw new ErrorConCodigo(
        "no_se_pudo_entrar",
        "El archivo de sesión quedaría dentro de un repo git sin ignorar. Cambia DEFONTANA_MCP_DIR.",
      );
    }
    this.browser = await this.lanzar();
    const v = this.o.video;
    const tamano = v ? { width: v.ancho, height: v.alto } : undefined;
    const opciones = { acceptDownloads: true, ...(v ? { viewport: tamano, recordVideo: { dir: v.dir, size: tamano } } : {}) };
    try {
      if (await existe(archivo)) {
        if (await corregirPermisos(archivo, 0o600)) log.aviso("permisos de la sesión guardada corregidos a 600");
        const ctx = await this.browser.newContext({ ...opciones, storageState: archivo });
        try {
          const objetivo = await this.entrarERP(ctx, urlBase);
          log.info("sesión guardada reutilizada");
          return this.listo(ctx, objetivo);
        } catch {
          log.info("la sesión guardada no sirvió: iniciando sesión");
          await ctx.close();
        }
      }
      const ctx = await this.browser.newContext(opciones);
      await this.medir("login", () => this.login(ctx, urlBase));
      const objetivo = await this.entrarERP(ctx, urlBase);
      return this.listo(ctx, objetivo);
    } catch (e) {
      await this.cerrar();
      if (e instanceof ErrorConCodigo) throw e;
      throw new ErrorConCodigo("no_se_pudo_entrar", "No se pudo entrar al ERP: " + (e instanceof Error ? e.message : String(e)));
    }
  }

  private listo(ctx: BrowserContext, objetivo: Objetivo): Promise<Page> {
    this.contexto = ctx;
    this.erp = objetivo.pagina;
    this.marcoObjetivo = objetivo.marco;
    return this.guardarEstado(ctx).then(() => objetivo.pagina);
  }

  private async guardarEstado(ctx: BrowserContext) {
    const estado = await ctx.storageState();
    await escribirPrivado(this.o.archivoSesion, JSON.stringify(estado));
  }

  private async login(ctx: BrowserContext, urlBase: string) {
    const c = await this.o.obtenerCredenciales();
    if (!c) {
      throw new ErrorConCodigo(
        "sin_credenciales",
        "No hay credenciales guardadas. Ejecuta `defontana-mcp login` en tu terminal.",
      );
    }
    if (CREDENCIALES_RECHAZADAS.has(huella(c))) {
      throw new ErrorConCodigo(
        "no_se_pudo_entrar",
        "El portal ya rechazó estas credenciales: no se reintenta para no bloquear la cuenta. Corrígelas con `defontana-mcp login`.",
      );
    }
    await this.o.limitador.navegacion();
    const p = await ctx.newPage();
    await p.goto(`${urlBase}/login`);
    try {
      await this.llenarLogin(p, urlBase, c);
    } catch (e) {
      // Nunca `e.message`: Playwright copia en sus errores el valor de `fill()`, o sea la
      // contraseña (hallazgo H1 de la revisión independiente).
      if (e instanceof ErrorConCodigo) throw e;
      throw new ErrorConCodigo("no_se_pudo_entrar", "No se encontró el formulario de login esperado (correo, contraseña o botón Confirmar).");
    }
    try {
      await p.waitForURL("**/dashboard", { timeout: this.esperas.timeoutLogin });
    } catch {
      // Solo se dan por RECHAZADAS si el portal se quedó en su propio /login con el formulario a la
      // vista (H2 de la revisión de 1e7c4d8). Un portal lento, una caída de red, otra ruta (cambio de
      // clave, términos, MFA) o la pestaña cerrada no marcan nada: credenciales buenas no quedan
      // bloqueadas para todo el proceso.
      if (await this.sigueEnLogin(p, urlBase)) {
        CREDENCIALES_RECHAZADAS.add(huella(c));
        throw new ErrorConCodigo(
          "no_se_pudo_entrar",
          "El portal rechazó el correo o la contraseña. Corrígelos con `defontana-mcp login`.",
          "credenciales_rechazadas",
        );
      }
      throw new ErrorConCodigo(
        "no_se_pudo_entrar",
        "No se pudo confirmar la entrada: el portal no llegó al dashboard a tiempo. Reintenta más tarde.",
        "login_sin_confirmar",
      );
    }
    this.o.log.info("login ok");
    await this.guardarEstado(ctx);
    await p.close();
  }

  /** Tras enviar: la página sigue abierta, en el origen del portal, en `/login` y con la contraseña visible. */
  private async sigueEnLogin(p: Page, urlBase: string): Promise<boolean> {
    try {
      if (p.isClosed()) return false;
      const u = new URL(p.url());
      if (u.origin !== new URL(urlBase).origin || !/\/login\/?$/.test(u.pathname)) return false;
      return (await p.locator('input[type="password"]').filter({ visible: true }).count()) > 0;
    } catch {
      return false;
    }
  }

  /**
   * Llena el formulario de login (hallazgos H1 y H5, y N1-N3 de la revisión de ca1c367):
   * - todo dentro del ÚNICO formulario que tiene una contraseña visible (no el de recuperación,
   *   registro ni un banner de cookies), o de la página si el portal no usa `<form>`;
   * - correo por prioridad; en cada prioridad tiene que haber 0 o 1 campo visible (2 o más es error);
   * - exactamente un botón de ingreso visible, que envía ESE formulario (`button.form`);
   * - los elementos se fijan como handles: si la página navega, el handle queda inválido y nada se
   *   escribe en el documento nuevo. Antes de cada fill y del clic se revisa el origen del documento
   *   del propio elemento, y cualquier navegación del marco principal a otro origen aborta.
   * Ojo: para Playwright un campo fuera de pantalla o con `opacity: 0` cuenta como visible.
   * El portal cambió el formulario en 2026-11 ("Correo" y "Confirmar"); se aceptan las dos versiones.
   */
  private async llenarLogin(p: Page, urlBase: string, c: { correo: string; contrasena: string }) {
    const fallo = (que: string) => new ErrorConCodigo("no_se_pudo_entrar", `Login: ${que}.`);
    const origen = new URL(urlBase).origin;
    if (new URL(p.url()).origin !== origen) throw fallo("la página de login no está en el portal configurado");
    let fueraDeOrigen = false;
    const alNavegar = (f: Frame) => {
      if (f === p.mainFrame() && new URL(f.url()).origin !== origen) fueraDeOrigen = true;
    };
    p.on("framenavigated", alNavegar);
    try {
      const claveVisible = 'input[type="password"]';
      await p.locator(claveVisible).filter({ visible: true }).first().waitFor({ state: "visible", timeout: TIMEOUT_FORMULARIO_MS });
      const formularios = p.locator("form").filter({ has: p.locator(claveVisible).filter({ visible: true }) });
      const nFormularios = await formularios.count();
      if (nFormularios > 1) throw fallo("hay más de un formulario con contraseña");
      const zona: Page | Locator = nFormularios === 1 ? formularios.first() : p;

      const claves = zona.locator(claveVisible).filter({ visible: true });
      if ((await claves.count()) !== 1) throw fallo("no hay exactamente un campo de contraseña visible");
      let correo: Locator | null = null;
      for (const l of [
        zona.getByPlaceholder("Correo Electrónico", { exact: true }),
        zona.getByPlaceholder("Correo", { exact: true }),
        zona.locator('input[type="email"]'),
      ]) {
        const n = await l.filter({ visible: true }).count();
        if (n > 1) throw fallo("hay más de un campo de correo visible");
        if (n === 1) {
          correo = l.filter({ visible: true });
          break;
        }
      }
      if (!correo) throw fallo("no hay un campo de correo visible");
      const botones = zona.getByRole("button", { name: BOTON_INGRESO }).filter({ visible: true });
      if ((await botones.count()) !== 1) throw fallo("no hay exactamente un botón de ingreso visible");

      // Handles fijos (N1, N3): el formulario, los campos y el botón ya no se vuelven a buscar.
      const hForm = nFormularios === 1 ? await formularios.first().elementHandle() : null;
      const hCorreo = await correo.elementHandle();
      const hClave = await claves.elementHandle();
      const hBoton = await botones.elementHandle();
      if (!hCorreo || !hClave || !hBoton || (nFormularios === 1 && !hForm)) throw fallo("el formulario cambió mientras se leía");
      const delFormulario = await hBoton.evaluate(
        (b, [f, e, k]) => {
          const form = (x: Element) => (x as HTMLInputElement | HTMLButtonElement).form ?? null;
          return form(b) === f && form(e) === f && form(k) === f;
        },
        [hForm, hCorreo, hClave] as const,
      );
      if (!delFormulario) throw fallo("el botón o los campos pertenecen a otro formulario");

      const enOrigen = async (h: { evaluate: (fn: (e: Element) => string) => Promise<string> }) =>
        !fueraDeOrigen && (await h.evaluate((e) => e.ownerDocument.location.origin)) === origen;
      if (!(await enOrigen(hCorreo))) throw fallo("la página cambió de sitio antes de escribir");
      await hCorreo.fill(c.correo, { timeout: TIMEOUT_FORMULARIO_MS });
      if (!(await enOrigen(hClave))) throw fallo("la página cambió de sitio antes de escribir");
      await hClave.fill(c.contrasena, { timeout: TIMEOUT_FORMULARIO_MS });
      if (!(await enOrigen(hBoton))) throw fallo("la página cambió de sitio antes de ingresar");
      // Destino del envío (revisión de 9b966f5): el `action` del formulario (o el `formaction` del
      // botón) tiene que ser del portal, y sin `target` a otra ventana. Se mira justo antes del clic,
      // por si la página lo cambió al escribir.
      const destinoOk = await hBoton.evaluate((b, o) => {
        const btn = b as HTMLButtonElement;
        const form = btn.form;
        if (!form) return true; // sin <form>, el portal envía por script (mismo documento).
        // Atributos, no propiedades: un `<input name="action">` o `name="target"` dentro del form
        // reemplaza `form.action` por el input (DOM clobbering, H1 de la revisión de 1e7c4d8).
        const leer = (el: Element, a: string) => Element.prototype.getAttribute.call(el, a);
        const tiene = (el: Element, a: string) => Element.prototype.hasAttribute.call(el, a);
        const accion = tiene(btn, "formaction") ? (leer(btn, "formaction") ?? "") : (leer(form, "action") ?? "");
        const base = document.querySelector("base[target]");
        const destino = leer(btn, "formtarget") ?? leer(form, "target") ?? (base ? leer(base, "target") : null) ?? "";
        let origenAccion = "null";
        try {
          // Vacío o ausente: la URL del documento (como el navegador).
          origenAccion = new URL(accion || document.URL, document.baseURI).origin;
        } catch {
          return false;
        }
        return origenAccion === o && (destino === "" || destino === "_self");
      }, origen);
      if (!destinoOk) throw fallo("el formulario envía a otro sitio");
      await hBoton.click({ timeout: TIMEOUT_FORMULARIO_MS });
    } finally {
      p.off("framenavigated", alNavegar);
    }
  }

  /**
   * Desde el dashboard, abre la tarjeta "ERP Digital" y devuelve el objetivo
   * (página + marco del menú). Desglosado en sus propias etapas con nombre
   * fijo (ciclo 7, P4): `abrir_dashboard`, `esperar_tarjeta`,
   * `abrir_pestana_erp`, `esperar_app`. Ninguna cambia su espera ni su lógica
   * respecto de antes del ciclo 7: solo se mide cada una por separado.
   */
  private async entrarERP(ctx: BrowserContext, urlBase: string): Promise<Objetivo> {
    const p = await this.medir("abrir_dashboard", () => this.abrirDashboard(ctx, urlBase));
    const card = await this.medir("esperar_tarjeta", () => this.esperarTarjeta(p));
    const erp = await this.medir("abrir_pestana_erp", () => this.abrirPestanaErp(ctx, p, card));
    return this.medir("esperar_app", () => this.esperarApp(ctx, erp));
  }

  /** Abre `/dashboard`; lanza si la sesión venció (volvió a `/login`). */
  private async abrirDashboard(ctx: BrowserContext, urlBase: string): Promise<Page> {
    await this.o.limitador.navegacion();
    const p = await ctx.newPage();
    await p.goto(`${urlBase}/dashboard`);
    if (this.esperas.trasDashboard) await p.waitForTimeout(this.esperas.trasDashboard);
    if (p.url().includes("/login")) {
      await p.close();
      throw new Error("sesión vencida");
    }
    return p;
  }

  /** Espera la tarjeta "ERP Digital" visible en el dashboard. */
  private async esperarTarjeta(p: Page): Promise<Locator> {
    const card = p.getByText("ERP Digital", { exact: true }).first();
    await card.waitFor({ state: "visible", timeout: 30_000 });
    return card;
  }

  /** Clic en la tarjeta: pestaña nueva si la abre, o la misma si navegó ella sola. */
  private async abrirPestanaErp(ctx: BrowserContext, p: Page, card: Locator): Promise<Page> {
    const nueva = ctx.waitForEvent("page", { timeout: 15_000 }).catch(() => null);
    await card.click();
    const erp = await nueva;
    if (erp) return erp;
    await p.waitForURL((u) => !u.pathname.endsWith("/dashboard"), { timeout: 15_000 });
    return p;
  }

  /**
   * Deja que la app se asiente y busca el objetivo real (ciclo 7, P3): si el
   * menú no está en el marco principal de `erp` (p. ej. una página envoltorio
   * sin menú, con la app real en un iframe), recorre todas las pestañas del
   * contexto y todos sus marcos hasta encontrar alguno con un link de
   * `PANTALLAS_CONOCIDAS`. Resuelve en cuanto lo encuentra, sin esperar el
   * resto de `trasEntrar`. Si no encuentra nada, cae de respaldo a la página
   * principal de `erp` (el comportamiento de siempre).
   */
  private async esperarApp(ctx: BrowserContext, erp: Page): Promise<Objetivo> {
    await erp.waitForLoadState("domcontentloaded");
    await erp.waitForLoadState("networkidle", { timeout: TIMEOUT_NETWORKIDLE_MS }).catch(() => undefined);
    const objetivo = await this.buscarObjetivo(ctx, erp, this.esperas.trasEntrar);
    // Ciclo 8, P3: no se da la app por cargada solo porque se acabó el presupuesto de siempre; antes
    // de rendirse se intenta un clic en un menú colapsado conocido y/o un sondeo corto adicional.
    if (objetivo.condicion !== "tiempo") return objetivo;
    return this.medir("reintentar_menu", () => this.reintentarMenu(ctx, erp));
  }

  /**
   * Búsqueda genérica del marco con el menú (ciclo 7, P3; ampliada en el
   * ciclo 9, P3): primero por el link exacto de una pantalla conocida
   * (`"selector_menu"`, el camino de siempre); si ninguna pestaña/marco lo
   * tiene, por la app Angular misma (`"sidenav"`): algún componente de
   * `COMPONENTES_MENU_CONOCIDOS` presente con al menos un enlace `a` adentro,
   * la condición real que mostró la cuarta corrida (`app-sidenav` sí estaba,
   * pero ninguna de las 4 pantallas calzaba por `href` exacto).
   */
  private async buscarObjetivo(ctx: BrowserContext, erp: Page, presupuestoMs: number): Promise<Objetivo> {
    for (let transcurrido = 0; ; transcurrido += PASO_BUSQUEDA_OBJETIVO_MS) {
      for (const pagina of ctx.pages()) {
        if (pagina.isClosed()) continue;
        const marco = await this.primerMarcoConMenu(pagina);
        if (marco) return { pagina, marco, condicion: "selector_menu" };
      }
      for (const pagina of ctx.pages()) {
        if (pagina.isClosed()) continue;
        const marco = await this.primerMarcoConSidenav(pagina);
        if (marco) return { pagina, marco, condicion: "sidenav" };
      }
      if (transcurrido >= presupuestoMs) break;
      await erp.waitForTimeout(Math.min(PASO_BUSQUEDA_OBJETIVO_MS, presupuestoMs - transcurrido));
    }
    // Respaldo: ningún marco de ninguna pestaña tenía un link conocido del menú ni ningún componente
    // conocido del menú con un enlace adentro. Se sigue con la página principal, igual que antes del
    // ciclo 7.
    return { pagina: erp, marco: erp.mainFrame(), condicion: "tiempo" };
  }

  /**
   * Último recurso antes de rendirse (ciclo 8, P3): `buscarObjetivo` no encontró ningún link
   * conocido en ningún marco. Primero prueba un único clic (solo lectura de navegación, nunca otra
   * interacción) en un botón "hamburguesa" conocido por rol/aria; si lo encuentra y el menú aparece,
   * o si el menú aparece solo tras esperar (hasta `PRESUPUESTO_REINTENTO_MENU_MS`, ADEMÁS del
   * presupuesto de siempre, sin tocar el limitador), devuelve el objetivo con `condicion: "sondeo"`.
   * Si no, cae al mismo respaldo de siempre (`condicion: "tiempo"`).
   */
  private async reintentarMenu(ctx: BrowserContext, erp: Page): Promise<Objetivo> {
    // Tiempo de pared REAL desde que arrancó `reintentarMenu`: cada reintento de `buscarObjetivo`
    // (hasta 3 s) cuenta contra el mismo presupuesto de 15 s, para que esta función nunca corra más
    // de `PRESUPUESTO_REINTENTO_MENU_MS` en total, sin importar cuántas veces reaparezca una palabra
    // conocida (si no, una página con "Ventas" siempre visible pero sin el link exacto del menú
    // podría reintentar sin fin).
    const inicio = Date.now();
    const restante = () => PRESUPUESTO_REINTENTO_MENU_MS - (Date.now() - inicio);

    const clicko = await this.clicMenuColapsado(ctx);
    if (clicko) {
      const objetivo = await this.buscarObjetivo(ctx, erp, Math.max(0, Math.min(3_000, restante())));
      if (objetivo.condicion !== "tiempo") return { ...objetivo, condicion: "sondeo" };
    }
    while (restante() > 0) {
      await erp.waitForTimeout(Math.min(PASO_BUSQUEDA_OBJETIVO_MS, restante()));
      if (restante() <= 0) break;
      if (!(await this.algunaPalabraVisible(ctx))) continue;
      const objetivo = await this.buscarObjetivo(ctx, erp, Math.max(0, Math.min(3_000, restante())));
      if (objetivo.condicion !== "tiempo") return { ...objetivo, condicion: "sondeo" };
    }
    // Ningún clic ni espera adicional encontró el menú: mismo respaldo de siempre.
    return { pagina: erp, marco: erp.mainFrame(), condicion: "tiempo" };
  }

  /**
   * Busca, en cualquier página/marco del contexto, un botón "hamburguesa" visible (rol o etiqueta
   * `button` con la palabra "Menú" en su texto o `aria-label`, o con `aria-expanded="false"` dentro
   * de, o junto a, un `nav`) y hace un único clic. Solo lectura de navegación: nunca `.fill()` ni
   * envío de formularios, nunca un clic en otro elemento.
   */
  private async clicMenuColapsado(ctx: BrowserContext): Promise<boolean> {
    for (const pagina of ctx.pages()) {
      if (pagina.isClosed()) continue;
      for (const marco of pagina.frames()) {
        try {
          const clicko = await marco.evaluate((palabra: string) => {
            function visible(el: Element): boolean {
              const r = el.getBoundingClientRect();
              if (r.width <= 0 || r.height <= 0) return false;
              const s = getComputedStyle(el);
              return s.display !== "none" && s.visibility !== "hidden";
            }
            const botones = Array.from(document.querySelectorAll('[role="button"], button'));
            for (const el of botones) {
              if (!visible(el)) continue;
              const texto = `${el.textContent ?? ""} ${el.getAttribute("aria-label") ?? ""}`;
              if (texto.includes(palabra)) {
                (el as HTMLElement).click();
                return true;
              }
            }
            const expandibles = Array.from(document.querySelectorAll('[aria-expanded="false"]'));
            for (const el of expandibles) {
              if (!visible(el)) continue;
              const dentroDeNav = el.closest("nav") !== null;
              const juntoANav = el.previousElementSibling?.tagName === "NAV" || el.nextElementSibling?.tagName === "NAV";
              if (dentroDeNav || juntoANav) {
                (el as HTMLElement).click();
                return true;
              }
            }
            return false;
          }, PALABRA_BOTON_MENU);
          if (clicko) return true;
        } catch {
          // El marco pudo no estar listo o haberse desprendido: se sigue probando con el siguiente.
        }
      }
    }
    return false;
  }

  /** `true`/`false` (nunca cuál palabra) si alguna palabra visible de `PALABRAS_SONDEO` apareció en algún marco. */
  private async algunaPalabraVisible(ctx: BrowserContext): Promise<boolean> {
    for (const pagina of ctx.pages()) {
      if (pagina.isClosed()) continue;
      for (const marco of pagina.frames()) {
        try {
          const hallado = await marco.evaluate((palabras: readonly string[]) => {
            function visible(el: Element): boolean {
              const r = el.getBoundingClientRect();
              if (r.width <= 0 || r.height <= 0) return false;
              const s = getComputedStyle(el);
              return s.display !== "none" && s.visibility !== "hidden";
            }
            for (const el of Array.from(document.querySelectorAll("body *"))) {
              if (!visible(el)) continue;
              const texto = el.textContent ?? "";
              if (palabras.some((p) => texto.includes(p))) return true;
            }
            return false;
          }, PALABRAS_SONDEO);
          if (hallado) return true;
        } catch {
          // El marco pudo no estar listo o haberse desprendido: se reintenta en la próxima vuelta.
        }
      }
    }
    return false;
  }

  /** El primer marco de `pagina` (principal o iframe, en cualquier profundidad) con un link conocido del menú. */
  private async primerMarcoConMenu(pagina: Page): Promise<Frame | null> {
    for (const marco of pagina.frames()) {
      try {
        const hallado = await marco.evaluate(
          (hashes: readonly string[]) => hashes.some((h) => document.querySelector(`a[href="${CSS.escape(h)}"]`) !== null),
          HASHES_MENU_CONOCIDOS,
        );
        if (hallado) return marco;
      } catch {
        // El marco pudo no estar listo aún o haberse desprendido: se reintenta en la próxima vuelta.
      }
    }
    return null;
  }

  /**
   * El primer marco de `pagina` con algún componente de `COMPONENTES_MENU_CONOCIDOS` presente en el
   * DOM con al menos un enlace `a` adentro (ciclo 9, P3): la condición real que faltaba para la
   * cuarta corrida (la app Angular con menú SÍ monta, pero ninguna de las 4 pantallas calzaba por
   * `href` exacto, así que `primerMarcoConMenu` nunca encontraba nada).
   */
  private async primerMarcoConSidenav(pagina: Page): Promise<Frame | null> {
    for (const marco of pagina.frames()) {
      try {
        const hallado = await marco.evaluate(
          (tags: readonly string[]) => tags.some((t) => (document.querySelector(t)?.querySelector("a") ?? null) !== null),
          COMPONENTES_MENU_CONOCIDOS,
        );
        if (hallado) return marco;
      } catch {
        // El marco pudo no estar listo aún o haberse desprendido: se reintenta en la próxima vuelta.
      }
    }
    return null;
  }
}

async function existe(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}
