/**
 * Interfaz de una acción y del contexto que recibe al ejecutarse.
 *
 * Una acción no sabe si la llamó un agente (MCP) o una persona (CLI): ambos
 * adaptadores pasan por el mismo registro y el mismo ejecutor.
 */
import type { z } from "zod";
import type { BrowserContext, Frame, Page } from "playwright";
import type { Logger } from "./redaccion.js";
import type { Limitador } from "./limitador.js";
import type { Entorno } from "./config.js";

export type Modo = "lectura" | "escritura";
export type Generacion = "asp" | "angular-graphql" | "rest-serverless";
/** "prueba" solo existe para las acciones de prueba (tests y mock). */
export type Dominio =
  | "contabilidad"
  | "ventas"
  | "compras"
  | "inventario"
  | "tesoreria"
  | "reportes"
  | "prueba";

/** Request capturada al abrir una pantalla (de ahí sale el token del módulo). */
export interface RequestCapturada {
  url: string;
  /** Headers tal como los mandó el navegador. Contienen el token: nunca loguearlos. */
  headers: Record<string, string>;
  post: string | null;
}

/** API de un módulo (GraphQL/REST) lista para llamarse desde Node con su token. */
export interface ApiCapturada {
  request: RequestCapturada;
  /**
   * POST GraphQL a la misma URL y con el mismo `authorization` que usó la pantalla.
   * Pasa por el limitador de APIs. En modo lectura rechaza cualquier `mutation`.
   */
  graphql<T = unknown>(consulta: string, variables?: Record<string, unknown>): Promise<T>;
}

/** Tope por defecto de un archivo bajado con `descargarArchivo` (50 MB). */
export const MAX_BYTES_ARCHIVO = 50 * 1024 * 1024;

export interface HelpersRed {
  /**
   * GET sin credenciales de un archivo firmado de informe (`esUrlArchivoInforme`: S3 por https o el
   * mock). Devuelve `null` si todavía no está (403/404), para que quien llama reintente. Pasa por el
   * limitador de APIs y corta si el archivo supera `maxBytes`.
   */
  descargarArchivo(url: string, opciones?: { maxBytes?: number }): Promise<Buffer | null>;
  /**
   * Abre `hash` en la SPA (clic en el menú, nunca goto) y devuelve la primera
   * request que cumpla `filtro`. Así se obtiene el token de la API del módulo.
   */
  capturar(
    hash: string,
    filtro: (r: RequestCapturada) => boolean,
    opciones?: { esperaMs?: number },
  ): Promise<ApiCapturada>;
  /**
   * Plan B: abre `hash` y devuelve el cuerpo JSON de la primera respuesta que
   * cumpla `filtro` (la que pidió la propia pantalla).
   */
  escucharRespuesta<T = unknown>(
    hash: string,
    filtro: (r: RequestCapturada) => boolean,
    opciones?: { esperaMs?: number },
  ): Promise<T>;
}

/** Valor de un campo de formulario ASP: texto/select por valor, radio por su `value`, checkbox por booleano. */
export type ValorCampoAsp = string | boolean;

/** Archivo descargado desde una pantalla (p. ej. el `.xls` de un ASP). Vive solo en memoria. */
export interface DescargaAsp {
  /** Nombre que sugirió el servidor (`content-disposition`). */
  nombreSugerido: string;
  contenido: Buffer;
  /** `contenido` decodificado (utf-8 si el HTML lo declara; si no, latin1). */
  texto: string;
}

/** Formulario ASP ya cargado dentro de su iframe. */
export interface FormularioAsp {
  /** Frame del iframe (para casos especiales; preferir los métodos). */
  frame: Frame;
  /**
   * Fija los campos por su `name` (por JS: los radios legacy no tienen tamaño)
   * y dispara `change`/`blur`. Después los vuelve a leer y lanza si alguno no
   * quedó con el valor pedido. Como el formulario recuerda la última selección,
   * hay que pasar **todos** los filtros que importan, no solo los que cambian.
   */
  fijar(campos: Record<string, ValorCampoAsp>): Promise<void>;
  /** Valores actuales de los campos (radio: el `value` marcado o ""; checkbox: booleano). */
  leer(nombres: string[]): Promise<Record<string, ValorCampoAsp>>;
  /**
   * Aprieta Exportar (`button[value=exportar]`, o el texto "Exportar") y espera
   * la descarga (en la página o en un popup). Pasa por el limitador de APIs.
   * Si el formulario rechaza los filtros con un `alert`, lanza con ese mensaje.
   */
  exportar(opciones?: { esperaMs?: number }): Promise<DescargaAsp>;
}

export interface HelpersAsp {
  /**
   * Abre `hash` con el menú (`ctx.ir`) y busca, en todas las pestañas y marcos del contexto, el
   * marco ASP: criterio estructural (ciclo 10, P1), no un nombre de archivo `.asp` adivinado por
   * pantalla — una ruta reducida que empiece por `/sistema/` y que tenga al menos un `form`. Si
   * `ir()` no encontró el link del menú, falla de inmediato (ciclo 10, P3) con `menu_no_encontrado`
   * o `menu_ambiguo`, sin esperar el iframe. Si hay más de un marco compatible a la vez, falla con
   * `asp_marco_ambiguo`; si no hay ninguno, `asp_sin_marco`; si hay exactamente uno pero nunca tuvo
   * un `form` dentro del plazo, `asp_sin_formulario`.
   * Balance y Libros requieren además sus campos conocidos antes de devolver el marco;
   * un formulario ajeno al vencer el plazo falla con `asp_campo_faltante`.
   */
  abrir(hash: string, opciones?: { esperaMs?: number }): Promise<FormularioAsp>;
}

/** Archivos que una acción entrega al usuario (exportes). Nunca dentro de un repo git sin ignorar. */
export interface HelpersDescargas {
  /** Carpeta por defecto: `<dir de config>/descargas` (respeta DEFONTANA_MCP_DIR). */
  dir: string;
  /**
   * Escribe `contenido` en `ruta` (absoluta) con permisos 600, de forma atómica
   * y sin sobrescribir nunca: si el nombre está ocupado usa `-1`, `-2`…
   * Devuelve la ruta final. Lanza `entrada_invalida` si la ruta (tal cual o
   * resuelta, con symlinks) queda dentro de un repo git y git no la ignora, o,
   * con `rechazarOcultos`, si la ruta resuelta pasa por una carpeta oculta.
   */
  guardar(ruta: string, contenido: Buffer, opciones?: OpcionesGuardar): Promise<string>;
  /** Las mismas reglas de `guardar`, sin escribir nada (para fallar antes de tocar el ERP). */
  validar(ruta: string, opciones?: OpcionesGuardar): Promise<void>;
}

export interface OpcionesGuardar {
  /**
   * Rechaza la ruta si ella o su ruta resuelta (symlinks) pasa por un
   * componente oculto (`.ssh`, `.zshrc`…). Para destinos que elige el usuario o
   * el modelo; la carpeta por defecto (`~/.config/…`) no lo usa.
   */
  rechazarOcultos?: boolean;
}

export interface Contexto {
  entorno: Entorno;
  /**
   * Origen del portal (real o mock). Ninguna acción escribe hosts en el código.
   * Es asíncrono porque en `--entorno mock` sin URL el mock se arranca al primer uso.
   */
  urlBase(): Promise<string>;
  /** Pestaña del ERP ya autenticada. Perezosa: abre el navegador al primer uso. */
  pagina(): Promise<Page>;
  /** Contexto Playwright (descargas, escuchar requests). Perezoso. */
  navegador(): Promise<BrowserContext>;
  /**
   * Navegación por el menú del ERP (hash): clic en el link; respeta el ritmo de §5.6.
   * Si `hash` ya es la pantalla abierta, pasa antes por `#/inicio` para que vuelva a cargar.
   */
  ir(hash: string): Promise<void>;
  red: HelpersRed;
  /** Pantallas ASP en iframe (criterio 4, fila 1): formulario, filtros verificados y export. */
  asp: HelpersAsp;
  /** Dónde y cómo guardar archivos exportados para el usuario. */
  descargas: HelpersDescargas;
  limitador: Limitador;
  /** Logger con redacción, a stderr. Nunca usar console.log. */
  log: Logger;
  /** Cancelación por timeout o por el cliente MCP. */
  senal: AbortSignal;
  /** Tope de filas por acción (§5.6). Las acciones truncan y marcan `truncado: true`. */
  maxFilas: number;
}

export interface ResumenEscritura {
  operacion: string;
  efectos: string[];
  reversible: boolean;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Esquema = z.ZodType<any, any>;

export interface Accion<I extends Esquema = Esquema, O extends Esquema = Esquema> {
  /** snake_case y único: `^[a-z]+_[a-z_]+$`, p. ej. "ventas_listar_facturas". */
  nombre: string;
  titulo: string;
  /** Para el LLM: qué hace, cuándo usarla, límites. */
  descripcion: string;
  dominio: Dominio;
  /** "escritura" queda oculta salvo `--permitir-escritura <nombre>`. */
  modo: Modo;
  generacion: Generacion;
  /**
   * Solo en lectura: la acción no modifica datos de la empresa, pero SÍ crea algo en el ERP (p. ej.
   * una operación de informe en Mis Informes). El servidor MCP no la anuncia como `readOnlyHint`,
   * para que el cliente no la apruebe sola como si fuera una consulta sin efectos.
   */
  generaEnErp?: boolean;
  /** Ruta funcional del menú, sin IDs: "Ventas › Documentos". */
  pantalla: string;
  /** Esquema zod de entrada. Debe ser un `z.object`. */
  entrada: I;
  /** Esquema zod de salida; el ejecutor valida el resultado. */
  salida: O;
  ejemplos?: Array<{ entrada: z.input<I>; descripcion: string }>;
  /** Entrada mínima para `doctor --verificar-acciones` (rango corto, límite bajo). */
  entradaVerificacion?: z.input<I>;
  /** Por defecto 120 000. */
  timeoutMs?: number;
  /** Obligatorio en escritura: describe lo que haría, sin hacerlo (solo lecturas). */
  resumir?: (ctx: Contexto, input: z.output<I>) => Promise<ResumenEscritura>;
  ejecutar: (ctx: Contexto, input: z.output<I>) => Promise<z.input<O>>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AccionCualquiera = Accion<any, any>;

/** Solo tipa; no tiene efectos. */
export function definirAccion<I extends Esquema, O extends Esquema>(a: Accion<I, O>): Accion<I, O> {
  return a;
}

export const PATRON_NOMBRE = /^[a-z]+_[a-z_]+$/;
