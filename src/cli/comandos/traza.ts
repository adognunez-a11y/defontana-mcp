/**
 * `doctor --verificar-acciones --debug`: traza de navegación por acción, para
 * diagnosticar DÓNDE se quedó (sin ningún valor). Complementa
 * `forma-respuestas.ts` (que registra la forma de lo que devolvió la
 * API/el export); este módulo registra, por acción:
 *
 * - `pasos`: cada paso con nombre fijo (los cinco del desglose de "entrar al
 *   ERP" del ciclo 7 P4 — `login`, `abrir_dashboard`, `esperar_tarjeta`,
 *   `abrir_pestana_erp`, `esperar_app` —, más `abrir_pantalla`, `esperar_api`,
 *   `esperar_iframe`, `exportar`), si terminó (`ok: true`) o lanzó/expiró
 *   (`ok: false`), cuántos ms tardó y, solo para `abrir_pantalla` cuando no
 *   encontró el link del menú, el motivo fijo `menu_no_encontrado` (ciclo 7,
 *   P2; no cambia que `ir()` siga cambiando el hash como respaldo).
 * - `red`: hasta `TOPE_REQUESTS` requests vistas en la red mientras se
 *   esperaba (nunca imágenes, fuentes ni estilos): método, origen+ruta
 *   reducidos (`redactarUrlEstricta`, sin query ni hash),
 *   `operationName` si el cuerpo es GraphQL y, desde el ciclo 7 (P2), qué
 *   pestaña y marco la originaron (`pagina`: índice; `marco`: URL reducida).
 * - `iframes`/`menu`: igual que en el ciclo 6 (compatibilidad): iframes de la
 *   página principal y sí/no de cada pantalla conocida, evaluado solo ahí.
 * - `paginas` (ciclo 7, P2): cada pestaña del contexto (URL reducida, si
 *   llegó a `domcontentloaded`) y, dentro de ella, cada marco (principal y
 *   cada iframe, recursivo): URL reducida, si cargó, y el mismo sí/no de
 *   `PANTALLAS_CONOCIDAS` pero evaluado DENTRO de ese marco específico (no
 *   solo en el marco principal de la página activa, como `menu`). Nunca
 *   texto libre, nunca más allá de la lista blanca existente.
 *
 * Diseño (elegido sobre tocar `sesion/red.ts`/`sesion/asp.ts`): se envuelve el
 * `Contexto` que recibe la acción, igual que ya hace `forma-respuestas.ts`
 * para las formas de API/ASP, y se escuchan los eventos del contexto de
 * Playwright (`request`) durante la ejecución de la acción. Solo
 * `sesion/navegador.ts` recibe un hook opcional (`Anotador`, en
 * `nucleo/traza.ts`) para los pasos que el `Contexto` no deja ver: entrar al
 * ERP (desglosado) y la navegación por el menú (ambas técnicas, "red" y
 * "asp", navegan con el mismo `Sesion.ir` interno, sin pasar por `ctx.ir`).
 * Esto deja `sesion/red.ts` y `sesion/asp.ts` sin ningún cambio, y a las
 * acciones reales (MCP/CLI) con el comportamiento de siempre: nada de esto
 * corre si no hay `--debug`.
 *
 * También acorta, SOLO en este modo, los `esperaMs` que la acción no fijó
 * (o fijó más largos) a `topeEsperaMs`, para que cada acción falle rápido
 * (criterio del ciclo 6: 15 s o menos por acción). No toca el ritmo del
 * limitador (`nucleo/limitador.ts`): solo el tope de espera de cada paso.
 */
import type { BrowserContext, Frame, Page, Request } from "playwright";
import type {
  AccionCualquiera,
  Contexto,
  FormularioAsp,
  HelpersAsp,
  HelpersRed,
  RequestCapturada,
} from "../../nucleo/accion.js";
import {
  CAMPOS_ASP_CONOCIDOS,
  COMPONENTES_MENU_CONOCIDOS,
  ETIQUETAS_CONTEO,
  ETIQUETAS_CONTEO_ASP,
  PALABRAS_SONDEO,
  PANTALLAS_CONOCIDAS,
  ROLES_CONTEO,
  TIPOS_INPUT_ASP,
} from "../../nucleo/pantallas.js";
import { redactarUrlEstricta, URL_OMITIDA } from "../../nucleo/redaccion.js";
import type { Anotador, NombrePaso } from "../../nucleo/traza.js";
import type { Objetivo } from "../../sesion/navegador.js";

export { PANTALLAS_CONOCIDAS };

/** Por defecto, 10 s: deja margen para que las 4 acciones y el login quepan en menos de 1 minuto. */
export const TOPE_ESPERA_PASO_VERIFICACION_MS = 10_000;

/** Tipos de recurso que nunca se registran en `red` (no son APIs: no ayudan a diagnosticar). */
const TIPOS_RED_OMITIDOS = new Set(["image", "font", "stylesheet"]);
/** Como máximo, esta cantidad de requests por acción. */
export const TOPE_REQUESTS_TRAZA = 30;
/** Como máximo, esta cantidad de iframes por acción (defensa: nunca debería haber tantos). */
const TOPE_IFRAMES_TRAZA = 20;
/** Como máximo, esta cantidad de pestañas por acción (defensa: nunca debería haber tantas). */
const TOPE_PAGINAS_TRAZA = 10;
/** Como máximo, esta cantidad de marcos por pestaña (defensa: nunca debería haber tantos). */
const TOPE_MARCOS_TRAZA = 20;
/** Como máximo, esta cantidad de `hrefs` únicos del contenedor del menú por marco (ciclo 9, P2). */
const TOPE_HREFS_MENU_TRAZA = 120;

/** Ciclo 12, P1b: máximo de nombres de campo que se registran de un marco ASP (nunca un arreglo sin tope). */
export const TOPE_CAMPOS_TRAZA = 60;

/**
 * Motivos fijos adicionales de un paso. Nunca texto libre. `menu_no_encontrado` (ciclo 7, P2): `ir()`
 * no encontró el link ni ninguna alternativa calzó. `menu_ambiguo` (ciclo 9, P4): varias alternativas
 * calzaron igual de bien para la misma pantalla y no se hizo clic en ninguna (ver `sesion/spa.ts`).
 */
export type MotivoPaso = "menu_no_encontrado" | "menu_ambiguo";

export interface PasoTraza {
  paso: NombrePaso;
  ok: boolean;
  ms: number;
  motivo?: MotivoPaso;
  /**
   * Solo para `esperar_app`/`reintentar_menu` (ciclo 8, P3): cómo se encontró
   * el objetivo (ver `Objetivo.condicion` en `sesion/navegador.ts`). Nunca
   * cambia `ok`: es información adicional, no un resultado de éxito/fracaso.
   */
  condicion?: Objetivo["condicion"];
  /**
   * Solo para `abrir_pantalla` cuando `motivo` es `"menu_ambiguo"` (ciclo 10, P2): diagnóstico de
   * los candidatos que calzaron la palabra clave pero no se pudieron desempatar (ver
   * `sesion/spa.ts`, `ResultadoIr.candidatos`). Nunca texto libre: `cadena` son solo palabras de
   * `PALABRAS_SONDEO`.
   */
  candidatos?: Array<{ cadena: string[]; profundidad: number; posicion: number }>;
}

/**
 * Foto del marco ASP encontrado por `ctx.asp.abrir` (ciclo 10, P1): solo números y claves de listas
 * blancas fijas, nunca el `name`/valor real de ningún campo. `etiquetas`: conteo de
 * `ETIQUETAS_CONTEO_ASP` (`form`, `select`, `table`, `button`). `inputPorTipo`: conteo de
 * `TIPOS_INPUT_ASP` más `otros` (cualquier tipo de `<input>` fuera de esa lista).
 * `camposConocidos`: por cada nombre de `CAMPOS_ASP_CONOCIDOS`, cuántos campos con ese `name` hay
 * (conteo, nunca el valor).
 */
export interface CandidatoTablaTraza {
  criterio: "mas_filas" | "primera_bajo_formulario";
  filas: number;
  columnas: number;
}

export interface AspMarcoTraza {
  etiquetas: Record<string, number>;
  inputPorTipo: Record<string, number>;
  otros: number;
  camposConocidos: Record<string, number>;
  /** Ciclo 11, P4: foto antes de consultar (tras `abrir`) o después de `exportar` (solo si terminó bien). */
  momento: "antes_de_consultar" | "despues_de_consultar";
  /** Ciclo 11, P4: `true` si hay un botón "exportar" (por nombre/valor o texto exacto "Exportar"). Nunca hace clic. */
  botonExportar: boolean;
  /** Ciclo 11, P4: conteo total de `<table>` en el marco. */
  tablas: number;
  /** Ciclo 11, P4: dos criterios candidatos para la tabla de resultados (vacío si `tablas` es 0). Solo conteos. */
  candidatos: CandidatoTablaTraza[];
  /**
   * Ciclo 12, P1b: nombres de campo (`name`, o `id` si no hay `name`) de inputs, selects y textareas
   * que son identificadores de programa (`/^[A-Za-z0-9_]{1,30}$/`), sin repetir y con tope
   * `TOPE_CAMPOS_TRAZA`. NUNCA un `value`.
   */
  nombresCampo: string[];
  /** Ciclo 12, P1b: por cada palabra de `PALABRAS_SONDEO`, cuántos elementos del marco contienen esa palabra en su `textContent`. Solo conteos. */
  palabras: Record<string, number>;
}

export interface RequestVista {
  metodo: string;
  /** Origen + ruta reducidos, sin query ni hash (misma forma que `apis[].url` de `forma-respuestas.ts`). */
  url: string;
  operationName?: string;
  /** Índice de la pestaña que la originó (orden de aparición; ciclo 7, P2). */
  pagina?: number;
  /** URL reducida (`redactarUrlEstricta`) del marco que la originó (ciclo 7, P2). */
  marco?: string;
}

export interface IframeVisto {
  url: string;
}

/**
 * Conteo de una palabra de `PALABRAS_SONDEO` (ciclo 8, P2; `visibles`/`ocultos` ampliado en el ciclo
 * 9, P2). `total` cuenta CUALQUIER elemento (visible u oculto) cuyo `textContent` (agregado, incluye
 * el de sus hijos) contenga la palabra, no solo los de "hoja" — por eso un ancestro y su hijo con la
 * misma palabra pueden contarse los dos; es la opción más simple y se documenta aquí a propósito.
 * `visibles`/`ocultos` son el mismo conteo, partido por el criterio de visibilidad de
 * `estructuraDeMarco` (`getBoundingClientRect` + `display`/`visibility`); `total === visibles +
 * ocultos` siempre.
 */
export interface PalabraTraza {
  total: number;
  visibles: number;
  ocultos: number;
  porEtiqueta: Record<string, number>;
  dentroDeNavOMenu: number;
}

/**
 * Contenedor del menú (ciclo 9, P2): el ancestro común de los enlaces que contienen alguna palabra
 * de `PALABRAS_SONDEO`, afinado al componente/rol conocido más cercano (ver `estructuraDeMarco`).
 * Nunca guarda texto libre: `componente`/`rol` son claves de una lista blanca fija
 * (`COMPONENTES_MENU_CONOCIDOS`/`ROLES_CONTEO`); si no calzó ninguno de los dos, `desconocido: true`
 * y ni `componente` ni `rol` se incluyen (solo la bandera, nunca el nombre de etiqueta real).
 */
export interface ContenedorMenuTraza {
  /** `false` si no había ningún enlace con alguna palabra de `PALABRAS_SONDEO` (no hay contenedor). */
  encontrado: boolean;
  /** Nombre de etiqueta de `COMPONENTES_MENU_CONOCIDOS` que calzó (el contenedor es o contiene esa etiqueta). */
  componente?: string;
  /** Rol ARIA de `ROLES_CONTEO` que calzó, si no calzó por `componente`. */
  rol?: string;
  /** `true` si no calzó ni por `componente` ni por `rol`: se usó el ancestro común por estructura. */
  desconocido: boolean;
  totalEnlaces: number;
  enlacesVisibles: number;
  enlacesOcultos: number;
  /** Ancestros dentro del contenedor con `aria-expanded="true"`. */
  acordeonExpandido: number;
  /** Ancestros dentro del contenedor con `aria-expanded="false"` (plegados). */
  acordeonColapsado: number;
  /**
   * Señal adicional de plegado (ciclo 9, P2, punto 2): cuántos elementos dentro del contenedor
   * tienen el atributo `hidden`. Se eligió `hidden` (genérico, estándar, nunca un nombre de clase
   * CSS inventado) en vez de agregar algún nombre de etiqueta/clase nuevo: ninguno de los
   * confirmados por la traza real (`COMPONENTES_MENU_CONOCIDOS`) representa, por sí solo, "este
   * grupo está plegado" (son contenedores del menú en general, no de un grupo puntual).
   */
  conAtributoHidden: number;
  /** Profundidad máxima de anidación del menú (ver `estructuraDeMarco` para el criterio). */
  profundidadMaxima: number;
  /** Cuántos enlaces hay en cada nivel de anidación (índice 0 = el nivel más superficial). */
  enlacesPorNivel: number[];
}

/**
 * Foto estructural de un marco (ciclo 8, P2; ampliada en el ciclo 9, P2 con el contenedor del menú y
 * sus rutas): solo números, booleanos, claves de listas blancas fijas
 * (`ETIQUETAS_CONTEO`/`ROLES_CONTEO`/`PALABRAS_SONDEO`/`COMPONENTES_MENU_CONOCIDOS`) y rutas
 * reducidas (lista cerrada de `redactarUrlEstricta`). Nunca texto libre del DOM.
 */
export interface EstructuraTraza {
  /** Conteo de elementos por etiqueta, una clave por cada de `ETIQUETAS_CONTEO`. */
  etiquetas: Record<string, number>;
  /** Conteo de elementos por `role` ARIA, una clave por cada de `ROLES_CONTEO`. */
  roles: Record<string, number>;
  /** Hay una etiqueta `app-root` o cualquier etiqueta cuyo nombre empiece con `app-`. */
  appRoot: boolean;
  /** Cuántos elementos tienen un `shadowRoot` adjunto (solo el conteo, nunca su contenido). */
  shadowHosts: number;
  /** Hay un `<select>` visible, o un elemento `role="listbox"`/`role="combobox"` visible. */
  selectorEmpresa: boolean;
  /** Hay un `input[type=password]` visible (indica que volvió al login). */
  campoContrasena: boolean;
  /** `document.documentElement.scrollHeight > clientHeight`. */
  scroll: boolean;
  /** `document.body.innerText.length`: SOLO el número, nunca el texto. */
  largoTexto: number;
  /** Una clave por cada palabra de `PALABRAS_SONDEO`. Ver `PalabraTraza`. */
  palabras: Record<string, PalabraTraza>;
  /** Contenedor del menú (ciclo 9, P2): ver `ContenedorMenuTraza`. */
  contenedorMenu: ContenedorMenuTraza;
  /**
   * `href` reducidos (lista cerrada de `redactarUrlEstricta`, pero el "path" de un enlace de hash-routing
   * como `#/ventas/documentos` es lo que viene después del `#`: ahí vive la ruta real, a diferencia
   * de una URL http donde el hash se descarta) de TODOS los enlaces dentro del contenedor del menú,
   * sin repetidos, máximo 120. Vacío si no se encontró el contenedor.
   */
  hrefs: string[];
}

/** Un marco (principal o iframe) de una pestaña, con el mismo sí/no de `PANTALLAS_CONOCIDAS` evaluado adentro. */
export interface MarcoTraza {
  url: string;
  cargado: boolean;
  menu: Record<string, boolean>;
  /** Foto estructural (ciclo 8, P2); ausente si el marco falló antes de poder evaluarla. */
  estructura?: EstructuraTraza;
}

/** Una pestaña del contexto, con todos sus marcos (ciclo 7, P2). */
export interface PaginaTraza {
  url: string;
  cargado: boolean;
  marcos: MarcoTraza[];
}

/** Cuántas requests vistas se descartaron de `red` por su tipo, o por no ser http(s) (ciclo 8, P1). Sin tope. */
export interface DescartadasTraza {
  imagen: number;
  fuente: number;
  estilo: number;
  otro: number;
}

export interface EntradaTraza {
  pasos: PasoTraza[];
  red: RequestVista[];
  iframes: IframeVisto[];
  /** Una entrada por cada etiqueta de `PANTALLAS_CONOCIDAS`: true si su link apareció en el menú. */
  menu: Record<string, boolean>;
  /** Pestañas y marcos vistos al terminar la acción (ciclo 7, P2). */
  paginas: PaginaTraza[];
  /** Conteo de requests descartadas de `red` (ciclo 8, P1): nunca duplica una request ya contada. */
  descartadas: DescartadasTraza;
  /** Foto del marco ASP encontrado, una por cada `ctx.asp.abrir` que tuvo éxito (ciclo 10, P1). */
  asp: AspMarcoTraza[];
  /** Ciclo 12, P2: etapas nombradas de una acción ASP. Solo aparece si la acción intentó abrir un marco ASP. */
  etapas?: EtapaAsp[];
}

/** Etapas nombradas de una acción ASP (ciclo 12, P2), en orden. */
export type NombreEtapaAsp =
  | "pantalla_abierta"
  | "formulario_encontrado"
  | "campos_llenados"
  | "consulta_enviada"
  | "resultado_visible"
  | "tabla_leida"
  | "esquema_valido";

/**
 * Una etapa nombrada (ciclo 12, P2): DERIVADA de los `pasos` ya grabados y del código final de la
 * acción; nunca se instrumenta dentro de `sesion/asp.ts`. `motivo` es siempre un código fijo
 * (`codigoGenerico` o `MotivoPaso`), nunca texto libre.
 */
export interface EtapaAsp {
  etapa: NombreEtapaAsp;
  ok: boolean;
  ms?: number;
  motivo?: string;
}

/**
 * Deriva las etapas nombradas de una acción ASP (ciclo 12, P2) a partir de los `pasos` ya grabados y
 * del código final (`codigoGenerico`, o `null` si la acción salió bien). La primera etapa que falla
 * corta la lista: las siguientes no se alcanzaron y no se agregan.
 */
export function derivarEtapasAsp(pasos: readonly PasoTraza[], codigoFinal: string | null): EtapaAsp[] {
  const buscar = (nombre: NombrePaso) => pasos.find((p) => p.paso === nombre);
  const iframe = buscar("esperar_iframe");
  if (!iframe) return []; // Esta acción nunca intentó abrir un marco ASP.
  const etapas: EtapaAsp[] = [];
  const motivoDe = (fallo: boolean) => (fallo && codigoFinal ? codigoFinal : undefined);

  const pantalla = buscar("abrir_pantalla");
  const pantallaOk = pantalla?.ok ?? true;
  etapas.push({ etapa: "pantalla_abierta", ok: pantallaOk, ms: pantalla?.ms, motivo: pantalla?.motivo ?? motivoDe(!pantallaOk) });
  if (!pantallaOk) return etapas;

  etapas.push({ etapa: "formulario_encontrado", ok: iframe.ok, ms: iframe.ms, motivo: motivoDe(!iframe.ok) });
  if (!iframe.ok) return etapas;

  const exportar = buscar("exportar");
  // Si `fijar()` lanzó, nunca se llegó a envolver `exportar()`: no hay paso "exportar".
  etapas.push({ etapa: "campos_llenados", ok: exportar !== undefined, motivo: motivoDe(exportar === undefined) });
  if (exportar === undefined) return etapas;

  if (!exportar.ok) {
    // La descarga no llegó: la consulta sí se envió; lo que falta es el resultado.
    const sinDescarga = codigoFinal === "asp_sin_descarga";
    etapas.push({ etapa: "consulta_enviada", ok: sinDescarga, ms: exportar.ms, motivo: sinDescarga ? undefined : motivoDe(true) });
    if (sinDescarga) etapas.push({ etapa: "resultado_visible", ok: false, ms: exportar.ms, motivo: codigoFinal ?? undefined });
    return etapas;
  }
  etapas.push({ etapa: "consulta_enviada", ok: true });
  etapas.push({ etapa: "resultado_visible", ok: true, ms: exportar.ms });

  const tablaFallo = codigoFinal === "respuesta_api_inesperada" || codigoFinal === "informe_formato_inesperado" || codigoFinal === "informe_no_cuadra";
  etapas.push({ etapa: "tabla_leida", ok: !tablaFallo, motivo: motivoDe(tablaFallo) });
  if (tablaFallo) return etapas;

  etapas.push({ etapa: "esquema_valido", ok: codigoFinal === null, motivo: motivoDe(codigoFinal !== null) });
  return etapas;
}

function descartadasVacias(): DescartadasTraza {
  return { imagen: 0, fuente: 0, estilo: 0, otro: 0 };
}

function urlReducida(url: string): string | null {
  const reducida = redactarUrlEstricta(url);
  return reducida === URL_OMITIDA ? null : reducida;
}

const OPERACIONES_CONOCIDAS = new Set(["ListarDocumentos", "BuscarArticulos", "StockArticulos"]);
const METODOS_HTTP = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
function nombreOperacionValido(nombre: string): string | undefined {
  return OPERACIONES_CONOCIDAS.has(nombre) ? nombre : undefined;
}

/** `operationName` del cuerpo (JSON GraphQL) si lo hay; nunca variables ni datos. */
function operationNameDe(post: string | null): string | undefined {
  if (!post) return undefined;
  try {
    const j = JSON.parse(post) as { operationName?: unknown; query?: unknown };
    if (typeof j.operationName === "string") return nombreOperacionValido(j.operationName);
    if (typeof j.query === "string") {
      const m = /^\s*(?:query|mutation|subscription)\s+([A-Za-z_][A-Za-z0-9_]*)(?=[\s({@]|$)/.exec(j.query);
      if (m) return nombreOperacionValido(m[1]!);
    }
  } catch {
    // No es JSON (login o ASP van form-encoded): no hay operationName.
  }
  return undefined;
}

export function vistaDe(r: Pick<Request, "url" | "method" | "postData">): RequestVista | null {
  const url = urlReducida(r.url());
  if (url === null) return null;
  const metodo = r.method();
  if (!METODOS_HTTP.has(metodo)) return null;
  const operationName = operationNameDe(r.postData());
  return operationName ? { metodo, url, operationName } : { metodo, url };
}

/** `true` si `r` tiene la forma `{ encontrado: boolean }` de `ResultadoIr` (ver `sesion/spa.ts`). */
function esResultadoIrSinMenu(r: unknown): boolean {
  return typeof r === "object" && r !== null && "encontrado" in r && (r as { encontrado: unknown }).encontrado !== true;
}

/**
 * `condicion` de `r` si tiene la forma de `Objetivo` (ver `sesion/navegador.ts`), un shape distinto
 * del de `ResultadoIr` que usa `esResultadoIrSinMenu` (ciclo 8, P3). `undefined` si `r` no tiene un
 * campo `condicion` con uno de los cuatro valores fijos (p. ej. el `ResultadoIr` de `abrir_pantalla`).
 */
function condicionDeObjetivo(r: unknown): Objetivo["condicion"] | undefined {
  if (typeof r !== "object" || r === null || !("condicion" in r)) return undefined;
  const c = (r as { condicion: unknown }).condicion;
  return c === "selector_menu" || c === "sidenav" || c === "sondeo" || c === "tiempo" ? c : undefined;
}

/**
 * `motivo` de `r` si `r` tiene la forma de `ResultadoIr` (ver `sesion/spa.ts`) sin menú encontrado:
 * `"menu_ambiguo"` si `r.motivo` lo dice explícitamente (ciclo 9, P4: varios candidatos calzaron
 * igual de bien y no se hizo clic en ninguno), o `"menu_no_encontrado"` en cualquier otro caso de
 * `encontrado: false` (el de siempre, ciclo 7, P2).
 */
function motivoDeResultadoIr(r: unknown): MotivoPaso | undefined {
  if (!esResultadoIrSinMenu(r)) return undefined;
  const motivo = typeof r === "object" && r !== null && "motivo" in r ? (r as { motivo: unknown }).motivo : undefined;
  return motivo === "menu_ambiguo" ? "menu_ambiguo" : "menu_no_encontrado";
}

/**
 * `candidatos` de `r` si tiene la forma de `ResultadoIr` sin menú encontrado (ciclo 10, P2): se
 * valida la forma (nunca se confía en que el llamador ya la filtró) y se descarta cualquier campo
 * que no sea del tipo esperado, para no dejar pasar texto libre por error.
 */
function candidatosDeResultadoIr(r: unknown): PasoTraza["candidatos"] {
  if (!esResultadoIrSinMenu(r)) return undefined;
  const c = typeof r === "object" && r !== null && "candidatos" in r ? (r as { candidatos: unknown }).candidatos : undefined;
  if (!Array.isArray(c)) return undefined;
  const limpio = c
    .filter((x): x is { cadena: unknown; profundidad: unknown; posicion: unknown } => typeof x === "object" && x !== null)
    .map((x) => ({
      // Defensa en profundidad (revisión de Seguridad, ciclo 10): no basta con que sea un string,
      // además tiene que ser una de las palabras de la lista blanca — nunca se confía ciegamente en
      // que `spa.ts` (el productor) ya filtró correctamente.
      cadena: Array.isArray(x.cadena)
        ? x.cadena.filter((p): p is string => typeof p === "string" && (PALABRAS_SONDEO as readonly string[]).includes(p))
        : [],
      profundidad: typeof x.profundidad === "number" ? x.profundidad : 0,
      posicion: typeof x.posicion === "number" ? x.posicion : 0,
    }));
  return limpio.length ? limpio : undefined;
}

/**
 * Traza por acción de `doctor --verificar-acciones --debug` (ciclo 6, P1).
 * Implementa `Anotador` (lo usa `sesion/navegador.ts` para los pasos del
 * desglose de "entrar al ERP" y para `abrir_pantalla`) y además envuelve
 * acciones para medir `esperar_api`, `esperar_iframe` y `exportar`, acortar
 * sus `esperaMs`, y anotar la red, los iframes, el menú y las páginas/marcos
 * vistos.
 */
export class RecolectorTraza implements Anotador {
  readonly porAccion = new Map<string, EntradaTraza>();
  private actual: string | null = null;

  constructor(private readonly o: { topeEsperaMs?: number } = {}) {}

  private get tope(): number {
    return this.o.topeEsperaMs ?? TOPE_ESPERA_PASO_VERIFICACION_MS;
  }

  private entrada(nombre: string): EntradaTraza {
    let e = this.porAccion.get(nombre);
    if (!e) {
      e = { pasos: [], red: [], iframes: [], menu: {}, paginas: [], descartadas: descartadasVacias(), asp: [] };
      this.porAccion.set(nombre, e);
    }
    return e;
  }

  async paso<T>(nombre: NombrePaso, fn: () => Promise<T>): Promise<T> {
    const accion = this.actual;
    const inicio = Date.now();
    try {
      const r = await fn();
      if (accion) {
        // `abrir_pantalla` solo queda `ok: true` si de verdad encontró el link del menú (ciclo 7,
        // P2; motivo ampliado en el ciclo 9, P4 con `menu_ambiguo`). Esto es solo diagnóstico: `ir()`
        // (en `sesion/spa.ts`) sigue cambiando el hash como respaldo igual que siempre.
        const motivo = nombre === "abrir_pantalla" ? motivoDeResultadoIr(r) : undefined;
        const condicion =
          nombre === "esperar_app" || nombre === "reintentar_menu" ? condicionDeObjetivo(r) : undefined;
        const candidatos = nombre === "abrir_pantalla" ? candidatosDeResultadoIr(r) : undefined;
        this.entrada(accion).pasos.push({
          paso: nombre,
          ok: !motivo,
          ms: Date.now() - inicio,
          ...(motivo ? { motivo } : {}),
          ...(condicion ? { condicion } : {}),
          ...(candidatos ? { candidatos } : {}),
        });
      }
      return r;
    } catch (e) {
      if (accion) this.entrada(accion).pasos.push({ paso: nombre, ok: false, ms: Date.now() - inicio });
      throw e;
    }
  }

  /** Ciclo 12, P2: deriva las etapas ASP de una acción ya terminada (lo llama `correrVerificacion`). */
  etapasAsp(nombre: string, codigoFinal: string | null): void {
    const e = this.porAccion.get(nombre);
    if (!e) return;
    const etapas = derivarEtapasAsp(e.pasos, codigoFinal);
    if (etapas.length) e.etapas = etapas;
  }

  /** Envuelve la acción: mide pasos, escucha la red y anota iframes/menú al terminar. */
  envolver(accion: AccionCualquiera): AccionCualquiera {
    return {
      ...accion,
      ejecutar: async (ctx: Contexto, entrada: unknown) => {
        const anterior = this.actual;
        this.actual = accion.nombre;
        this.entrada(accion.nombre);
        const detenerRed = this.escucharRed(ctx, accion.nombre);
        try {
          return await accion.ejecutar(this.ctxConPasos(ctx), entrada as never);
        } finally {
          detenerRed();
          await this.anotarPaginaYMenu(ctx, accion.nombre);
          this.actual = anterior;
        }
      },
    } as AccionCualquiera;
  }

  /**
   * Escucha `request` del contexto de Playwright mientras corre la acción
   * (hasta `TOPE_REQUESTS_TRAZA`). A nivel de `BrowserContext` (no de una
   * página puntual): ya cubre requests de cualquier pestaña o marco, no solo
   * de la página "activa" (ciclo 7, P2). Cada request queda anotada con la
   * pestaña (`pagina`, por la posición REAL de su `Page` en `real.pages()`
   * al momento de la request, ciclo 8, P1 — antes se asignaba por orden de
   * llegada de la primera request de cada página, lo que podía desincronizar
   * el índice si, p. ej., una pestaña anterior ya se había cerrado) y el
   * marco (`marco`, URL reducida) que la originó. Nunca restringe por host:
   * `vistaDe`/`urlReducida` solo descartan por protocolo no-http y por
   * `TIPOS_RED_OMITIDOS`, así que ya captura cualquier origen (no hace falta
   * ninguna lista blanca de host aquí).
   *
   * También cuenta (`e.descartadas`, ciclo 8, P1) cada request vista que NO
   * se agrega a `red` por ser imagen/fuente/estilo o por no ser http(s),
   * clasificándola ANTES de aplicar el tope de 30 (una request que sí calza
   * pero llega después del tope no se cuenta en ningún lado, igual que
   * antes). Nunca cuenta dos veces la misma request.
   */
  private escucharRed(ctx: Contexto, nombre: string): () => void {
    const e = this.entrada(nombre);
    let detenido = false;
    let real: BrowserContext | null = null;
    const oir = (r: Request) => {
      if (detenido) return;
      const tipo = r.resourceType();
      if (TIPOS_RED_OMITIDOS.has(tipo)) {
        if (tipo === "image") e.descartadas.imagen++;
        else if (tipo === "font") e.descartadas.fuente++;
        else if (tipo === "stylesheet") e.descartadas.estilo++;
        return;
      }
      const v = vistaDe(r);
      if (!v) {
        e.descartadas.otro++;
        return;
      }
      if (e.red.length >= TOPE_REQUESTS_TRAZA) return;
      try {
        const marco = r.frame();
        v.marco = redactarUrlEstricta(marco.url());
        const indice = real ? real.pages().indexOf(marco.page()) : -1;
        if (indice >= 0) v.pagina = indice;
      } catch {
        // El marco pudo haberse desprendido justo al llegar la request: se deja sin esos dos campos.
      }
      e.red.push(v);
    };
    const listo = ctx
      .navegador()
      .then((c) => {
        real = c;
        if (!detenido) c.on("request", oir);
      })
      .catch(() => undefined);
    return () => {
      detenido = true;
      void listo.then(() => real?.off("request", oir));
    };
  }

  /** Sí/no de cada pantalla conocida, evaluado dentro de `marco`. */
  private async menuDeMarco(marco: Frame): Promise<Record<string, boolean>> {
    const etiquetas = Object.keys(PANTALLAS_CONOCIDAS);
    const listas = etiquetas.map((k) => PANTALLAS_CONOCIDAS[k]!);
    const vistos = await marco.evaluate(
      (ls: readonly (readonly string[])[]) => ls.map((hashes) => hashes.some((h) => document.querySelector(`a[href="${h}"]`) !== null)),
      listas,
    );
    return Object.fromEntries(etiquetas.map((k, i) => [k, vistos[i]!]));
  }

  /**
   * Foto estructural de `marco` (ciclo 8, P2; ampliada en el ciclo 9, P2 con el contenedor del menú):
   * solo números, booleanos, claves fijas de
   * `ETIQUETAS_CONTEO`/`ROLES_CONTEO`/`PALABRAS_SONDEO`/`COMPONENTES_MENU_CONOCIDOS` y rutas
   * reducidas, nunca texto libre del DOM. Ver `EstructuraTraza`/`ContenedorMenuTraza` para los
   * criterios elegidos (palabras: cualquier elemento cuyo `textContent` agregado contenga la
   * palabra, sin exigir que sea "de hoja"; contenedor: ancestro común de los enlaces con alguna
   * palabra de `PALABRAS_SONDEO`, afinado al componente/rol conocido más cercano; profundidad: ver
   * `profundidadDeEnlace` adentro del `evaluate`).
   */
  private async estructuraDeMarco(marco: Frame): Promise<EstructuraTraza> {
    const foto = await marco.evaluate(
      (args: {
        etiquetas: readonly string[];
        roles: readonly string[];
        palabras: readonly string[];
        componentes: readonly string[];
        topeHrefs: number;
      }) => {
        const { etiquetas, roles, palabras, componentes, topeHrefs } = args;
        function visible(el: Element): boolean {
          const r = el.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) return false;
          const s = getComputedStyle(el);
          return s.display !== "none" && s.visibility !== "hidden";
        }
        const todos = Array.from(document.querySelectorAll("*"));
        const etiquetasOut: Record<string, number> = {};
        for (const tag of etiquetas) etiquetasOut[tag] = document.getElementsByTagName(tag).length;
        const rolesOut: Record<string, number> = {};
        for (const role of roles) rolesOut[role] = document.querySelectorAll(`[role="${role}"]`).length;
        const appRoot = todos.some((el) => el.tagName.toLowerCase().startsWith("app-"));
        let shadowHosts = 0;
        for (const el of todos) if ((el as Element & { shadowRoot?: unknown }).shadowRoot) shadowHosts++;
        const selectorEmpresa = todos.some(
          (el) =>
            visible(el) &&
            (el.tagName === "SELECT" || el.getAttribute("role") === "listbox" || el.getAttribute("role") === "combobox"),
        );
        const campoContrasena = todos.some(
          (el) => el.tagName === "INPUT" && (el as HTMLInputElement).type === "password" && visible(el),
        );
        const scroll = document.documentElement.scrollHeight > document.documentElement.clientHeight;
        const largoTexto = document.body.innerText.length;

        const palabrasOut: Record<
          string,
          { total: number; visibles: number; ocultos: number; porEtiqueta: Record<string, number>; dentroDeNavOMenu: number }
        > = {};
        for (const palabra of palabras) {
          let total = 0;
          let visibles = 0;
          let ocultos = 0;
          let dentroDeNavOMenu = 0;
          const porEtiqueta: Record<string, number> = {};
          for (const el of todos) {
            if (!(el.textContent ?? "").includes(palabra)) continue;
            total++;
            if (visible(el)) visibles++;
            else ocultos++;
            const tag = el.tagName.toLowerCase();
            porEtiqueta[tag] = (porEtiqueta[tag] ?? 0) + 1;
            if (el.closest('nav, [role="menu"], [role="navigation"]')) dentroDeNavOMenu++;
          }
          palabrasOut[palabra] = { total, visibles, ocultos, porEtiqueta, dentroDeNavOMenu };
        }

        // --- Contenedor del menú (ciclo 9, P2): ancestro común de los enlaces `a` cuyo texto
        // agregado contiene alguna palabra de la lista blanca.
        const anclasMenu = Array.from(document.querySelectorAll("a")).filter((a) =>
          palabras.some((p) => (a.textContent ?? "").includes(p)),
        );
        let contenedor: Element | null = null;
        if (anclasMenu.length > 0) {
          let ancestro: Element = anclasMenu[0]!;
          for (let i = 1; i < anclasMenu.length; i++) {
            while (!ancestro.contains(anclasMenu[i]!)) {
              const padre: Element | null = ancestro.parentElement;
              if (!padre) break;
              ancestro = padre;
            }
          }
          contenedor = ancestro;
        }

        let componente: string | undefined;
        let rol: string | undefined;
        if (contenedor) {
          // Afinar al componente/rol conocido más cercano, subiendo desde el ancestro estructural
          // (nunca más allá de <html>, defensa contra un documento sin <body>/<html> normales).
          let actual: Element | null = contenedor;
          let saltos = 0;
          while (actual && saltos < 40) {
            const tag = actual.tagName.toLowerCase();
            if (componentes.includes(tag)) {
              componente = tag;
              contenedor = actual;
              break;
            }
            const rolActual = actual.getAttribute("role");
            if (rolActual && roles.includes(rolActual)) {
              rol = rolActual;
              contenedor = actual;
              break;
            }
            actual = actual.parentElement;
            saltos++;
          }
        }

        let contenedorMenu: {
          encontrado: boolean;
          componente?: string;
          rol?: string;
          desconocido: boolean;
          totalEnlaces: number;
          enlacesVisibles: number;
          enlacesOcultos: number;
          acordeonExpandido: number;
          acordeonColapsado: number;
          conAtributoHidden: number;
          profundidadMaxima: number;
          enlacesPorNivel: number[];
        };
        let hrefsOut: string[] = [];

        if (!contenedor) {
          contenedorMenu = {
            encontrado: false,
            desconocido: false,
            totalEnlaces: 0,
            enlacesVisibles: 0,
            enlacesOcultos: 0,
            acordeonExpandido: 0,
            acordeonColapsado: 0,
            conAtributoHidden: 0,
            profundidadMaxima: 0,
            enlacesPorNivel: [],
          };
        } else {
          const enlaces = Array.from(contenedor.querySelectorAll("a"));
          let enlacesVisibles = 0;
          let enlacesOcultos = 0;
          for (const a of enlaces) {
            if (visible(a)) enlacesVisibles++;
            else enlacesOcultos++;
          }
          const acordeonExpandido = contenedor.querySelectorAll('[aria-expanded="true"]').length;
          const acordeonColapsado = contenedor.querySelectorAll('[aria-expanded="false"]').length;
          const conAtributoHidden = contenedor.querySelectorAll("[hidden]").length;

          // Profundidad de un enlace (ciclo 9, P2, punto 5): cuántos ancestros, entre el enlace y el
          // contenedor (sin contar ninguno de los dos extremos), agrupan más de un enlace. Es un
          // criterio estructural (no depende de ningún nombre de etiqueta fuera de las listas
          // blancas): cada nivel de anidación real del menú (un submenú con 2+ opciones) suma 1,
          // mientras que un simple `<span>`/`<div>` envoltorio de UN solo enlace no cuenta como nivel.
          function profundidadDeEnlace(a: Element): number {
            let profundidad = 0;
            let cur = a.parentElement;
            while (cur && cur !== contenedor) {
              if (cur.querySelectorAll("a").length > 1) profundidad++;
              cur = cur.parentElement;
            }
            return profundidad;
          }
          const enlacesPorNivel: number[] = [];
          let profundidadMaxima = 0;
          for (const a of enlaces) {
            const nivel = profundidadDeEnlace(a);
            if (nivel > profundidadMaxima) profundidadMaxima = nivel;
            enlacesPorNivel[nivel] = (enlacesPorNivel[nivel] ?? 0) + 1;
          }
          for (let i = 0; i < enlacesPorNivel.length; i++) enlacesPorNivel[i] ??= 0;

          // Rutas reducidas (ciclo 9, P2, punto 3): mismo criterio que `redactarRuta`, pero el "path"
          // de un `href` de hash-routing (`#/ventas/documentos`) es lo de después del `#` (ahí vive
          // la ruta real); un `href` normal se corta en su propio `#`/`?`.
          const segmentoSinDato = /^[a-z][a-z._-]*$/;
          function rutaDeHref(href: string): string | null {
            let s = href;
            if (s.startsWith("#")) s = s.slice(1);
            else {
              const i = s.indexOf("#");
              if (i >= 0) s = s.slice(0, i);
            }
            const q = s.indexOf("?");
            if (q >= 0) s = s.slice(0, q);
            if (!s.startsWith("/")) return null;
            return s
              .split("/")
              .map((seg) => (seg === "" || segmentoSinDato.test(seg) ? seg : ":id"))
              .join("/");
          }
          const vistos = new Set<string>();
          for (const a of enlaces) {
            const href = a.getAttribute("href");
            if (!href) continue;
            const ruta = rutaDeHref(href);
            if (ruta === null || vistos.has(ruta)) continue;
            vistos.add(ruta);
            if (vistos.size > topeHrefs) break;
          }
          hrefsOut = Array.from(vistos).slice(0, topeHrefs);

          contenedorMenu = {
            encontrado: true,
            ...(componente ? { componente } : {}),
            ...(rol ? { rol } : {}),
            desconocido: !componente && !rol,
            totalEnlaces: enlaces.length,
            enlacesVisibles,
            enlacesOcultos,
            acordeonExpandido,
            acordeonColapsado,
            conAtributoHidden,
            profundidadMaxima,
            enlacesPorNivel,
          };
        }

        return {
          etiquetas: etiquetasOut,
          roles: rolesOut,
          appRoot,
          shadowHosts,
          selectorEmpresa,
          campoContrasena,
          scroll,
          largoTexto,
          palabras: palabrasOut,
          contenedorMenu,
          hrefs: hrefsOut,
        };
      },
      {
        etiquetas: ETIQUETAS_CONTEO,
        roles: ROLES_CONTEO,
        palabras: PALABRAS_SONDEO,
        componentes: COMPONENTES_MENU_CONOCIDOS,
        topeHrefs: TOPE_HREFS_MENU_TRAZA,
      },
    );
    // Revalidar también los hrefs con la lista cerrada, no solo su forma sintáctica.
    const hrefs = [...new Set(foto.hrefs.map((ruta) => redactarUrlEstricta(`http://localhost${ruta}`).slice("http://localhost".length)))];
    return { ...foto, hrefs };
  }

  /**
   * Foto del marco ASP encontrado por `ctx.asp.abrir` (ciclo 10, P1): ver `AspMarcoTraza`. Se anota
   * contra la acción ACTUAL (`this.actual`), no contra el marco genérico de `paginas`: es diagnóstico
   * de la propia acción, no de la estructura de toda la pestaña.
   */
  private async anotarMarcoAsp(frame: Frame, momento: AspMarcoTraza["momento"]): Promise<void> {
    const accion = this.actual;
    if (!accion) return;
    try {
      const foto = await frame.evaluate(
        (args: {
          etiquetas: readonly string[];
          tipos: readonly string[];
          campos: readonly string[];
          momento: AspMarcoTraza["momento"];
          palabras: readonly string[];
          tope: number;
        }) => {
          const { etiquetas, tipos, campos } = args;
          const etiquetasOut: Record<string, number> = {};
          for (const tag of etiquetas) etiquetasOut[tag] = document.getElementsByTagName(tag).length;
          const inputPorTipo: Record<string, number> = {};
          for (const t of tipos) inputPorTipo[t] = 0;
          let otros = 0;
          for (const el of Array.from(document.getElementsByTagName("input"))) {
            const t = (el.getAttribute("type") || "text").toLowerCase();
            if (tipos.includes(t)) inputPorTipo[t] = (inputPorTipo[t] ?? 0) + 1;
            else otros++;
          }
          const camposConocidos: Record<string, number> = {};
          for (const nombre of campos) camposConocidos[nombre] = document.getElementsByName(nombre).length;
          // Ciclo 11, P4: solo lectura. El botón se detecta por atributo o por texto exacto; nunca se pulsa.
          const botonExportar =
            document.querySelector('button[value="exportar"], input[type="submit"][value="exportar"], button[name="exportar"]') !== null ||
            Array.from(document.querySelectorAll("button, input[type=submit]")).some(
              (el) => (el.textContent ?? "").trim() === "Exportar" || (el as HTMLInputElement).value === "Exportar",
            );
          const tablas = Array.from(document.getElementsByTagName("table"));
          const resumen = (t: HTMLTableElement) => ({ filas: t.rows.length, columnas: t.rows[0]?.cells.length ?? 0 });
          const candidatos: Array<{ criterio: "mas_filas" | "primera_bajo_formulario"; filas: number; columnas: number }> = [];
          if (tablas.length > 0) {
            const masFilas = tablas.reduce((a, b) => (b.rows.length > a.rows.length ? b : a));
            const bajoFormulario = tablas.find((t) => t.closest("form") !== null) ?? tablas[0]!;
            candidatos.push({ criterio: "mas_filas", ...resumen(masFilas) });
            candidatos.push({ criterio: "primera_bajo_formulario", ...resumen(bajoFormulario) });
          }
          // Ciclo 12, P1b: solo identificadores de programa (nunca un `value`), sin repetir y con tope.
          const nombresCampo: string[] = [];
          for (const el of Array.from(document.querySelectorAll("input, select, textarea"))) {
            if (nombresCampo.length >= args.tope) break;
            const n = el.getAttribute("name") || el.getAttribute("id") || "";
            if (/^[A-Za-z0-9_]{1,30}$/.test(n) && !/\d{6,}/.test(n) && !nombresCampo.includes(n)) nombresCampo.push(n);
          }
          // Ciclo 12, P1b: un número por palabra de la lista cerrada (mismo criterio de `textContent` que el sondeo de estructura).
          const todos = Array.from(document.querySelectorAll("*"));
          const palabrasOut: Record<string, number> = {};
          for (const palabra of args.palabras) palabrasOut[palabra] = todos.filter((el) => (el.textContent ?? "").includes(palabra)).length;
          return {
            etiquetas: etiquetasOut,
            inputPorTipo,
            otros,
            camposConocidos,
            momento: args.momento,
            botonExportar,
            tablas: tablas.length,
            candidatos,
            nombresCampo,
            palabras: palabrasOut,
          };
        },
        {
          etiquetas: ETIQUETAS_CONTEO_ASP,
          tipos: TIPOS_INPUT_ASP,
          campos: CAMPOS_ASP_CONOCIDOS,
          momento,
          palabras: PALABRAS_SONDEO,
          tope: TOPE_CAMPOS_TRAZA,
        },
      );
      this.entrada(accion).asp.push(foto);
    } catch {
      // El marco pudo desprenderse justo al terminar `abrir`: se deja sin esta foto antes que fallar
      // la verificación.
    }
  }

  /** `true` si el marco llegó, al menos, a `domcontentloaded` (nunca más que eso). */
  private async cargoDomContentLoaded(marco: { waitForLoadState(estado: "domcontentloaded", o?: { timeout?: number }): Promise<void> }): Promise<boolean> {
    try {
      await marco.waitForLoadState("domcontentloaded", { timeout: 200 });
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Iframes de la página principal y sí/no del menú en ella (compatibilidad
   * con el ciclo 6), más `paginas`: cada pestaña del contexto y, en cada una,
   * cada marco (principal y cada iframe, recursivo) con su propio sí/no de
   * `PANTALLAS_CONOCIDAS` (ciclo 7, P2).
   */
  private async anotarPaginaYMenu(ctx: Contexto, nombre: string): Promise<void> {
    const e = this.entrada(nombre);
    let pagina: Page | null = null;
    try {
      pagina = await ctx.pagina();
    } catch {
      return; // Nunca se llegó a abrir el ERP (p. ej. sin_credenciales): no hay nada que anotar.
    }
    if (!pagina || pagina.isClosed()) return;
    try {
      const principal = pagina.mainFrame();
      e.iframes = pagina
        .frames()
        .filter((f) => f !== principal)
        .slice(0, TOPE_IFRAMES_TRAZA)
        .map((f) => ({ url: redactarUrlEstricta(f.url()) }));
    } catch {
      // La página pudo cerrarse justo ahora: se deja sin iframes antes que fallar la verificación.
    }
    try {
      e.menu = await this.menuDeMarco(pagina.mainFrame());
    } catch {
      // La página pudo navegar lejos o cerrarse: se deja sin menú antes que fallar la verificación.
    }
    try {
      e.paginas = await this.paginasVistas(ctx);
    } catch {
      // Defensa: si algo falla armando `paginas`, se deja vacío antes que fallar la verificación.
    }
  }

  /** `paginas` de la traza (ciclo 7, P2): ver `anotarPaginaYMenu`. */
  private async paginasVistas(ctx: Contexto): Promise<PaginaTraza[]> {
    let navegador: BrowserContext;
    try {
      navegador = await ctx.navegador();
    } catch {
      return [];
    }
    const resultado: PaginaTraza[] = [];
    for (const p of navegador.pages().slice(0, TOPE_PAGINAS_TRAZA)) {
      if (p.isClosed()) continue;
      const marcos: MarcoTraza[] = [];
      for (const f of p.frames().slice(0, TOPE_MARCOS_TRAZA)) {
        const url = redactarUrlEstricta(f.url());
        const cargado = await this.cargoDomContentLoaded(f);
        let menu: Record<string, boolean> = {};
        try {
          menu = await this.menuDeMarco(f);
        } catch {
          // El marco pudo no estar listo o haberse desprendido: se deja sin menú.
        }
        let estructura: EstructuraTraza | undefined;
        try {
          estructura = await this.estructuraDeMarco(f);
        } catch {
          // El marco pudo no estar listo o haberse desprendido: se deja sin estructura (ciclo 8, P2).
        }
        marcos.push({ url, cargado, menu, ...(estructura ? { estructura } : {}) });
      }
      resultado.push({ url: redactarUrlEstricta(p.url()), cargado: await this.cargoDomContentLoaded(p), marcos });
    }
    return resultado;
  }

  /** `ctx` con `red`/`asp` medidos y con `esperaMs` acortado al tope de verificación. */
  private ctxConPasos(ctx: Contexto): Contexto {
    const tope = this.tope;
    const capar = (ms: number | undefined) => Math.min(ms ?? tope, tope);
    const red: HelpersRed = {
      descargarArchivo: (url, opciones) => ctx.red.descargarArchivo(url, opciones),
      capturar: (hash, filtro, opciones) =>
        this.paso("esperar_api", () => ctx.red.capturar(hash, filtro, { ...opciones, esperaMs: capar(opciones?.esperaMs) })),
      escucharRespuesta: <T>(hash: string, filtro: (r: RequestCapturada) => boolean, opciones?: { esperaMs?: number }) =>
        this.paso("esperar_api", () =>
          ctx.red.escucharRespuesta<T>(hash, filtro, { ...opciones, esperaMs: capar(opciones?.esperaMs) }),
        ),
    };
    const asp: HelpersAsp = {
      abrir: async (hash, opciones = {}) => {
        const f: FormularioAsp = await this.paso("esperar_iframe", () =>
          ctx.asp.abrir(hash, { ...opciones, esperaMs: capar(opciones.esperaMs) }),
        );
        await this.anotarMarcoAsp(f.frame, "antes_de_consultar");
        return {
          ...f,
          exportar: async (o) => {
            const resultado = await this.paso("exportar", () => f.exportar({ ...o, esperaMs: capar(o?.esperaMs) }));
            // Solo si el export terminó bien: una foto "después" de un fallo no aporta nada.
            await this.anotarMarcoAsp(f.frame, "despues_de_consultar");
            return resultado;
          },
        };
      },
    };
    return { ...ctx, red, asp };
  }
}

/** Para los tests: forma vacía de una entrada (ninguna acción corrió, o `--debug` no está activo). */
export const ENTRADA_TRAZA_VACIA: EntradaTraza = {
  pasos: [],
  red: [],
  iframes: [],
  menu: {},
  paginas: [],
  descartadas: { imagen: 0, fuente: 0, estilo: 0, otro: 0 },
  asp: [],
};
