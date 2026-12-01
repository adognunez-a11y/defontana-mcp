/**
 * Arma el núcleo (registro, ejecutor, limitador, logger, sesión) a partir de la
 * configuración. Lo usan `mcp`, `run`, `acciones` y `demo`.
 */
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { acciones as accionesReales, accionesDePrueba } from "../acciones/index.js";
import type { AccionCualquiera, Contexto, HelpersDescargas, OpcionesGuardar } from "../nucleo/accion.js";
import type { Configuracion } from "../nucleo/config.js";
import { Confirmaciones } from "../nucleo/confirmacion.js";
import { Ejecutor, ErrorConCodigo } from "../nucleo/ejecutor.js";
import { Limitador } from "../nucleo/limitador.js";
import { crearLogger, type Logger } from "../nucleo/redaccion.js";
import { crearRegistro, type Registro } from "../nucleo/registro.js";
import type { Anotador } from "../nucleo/traza.js";
import { crearKeychainSistema, leerCredenciales, type AlmacenSecretos, type Credenciales } from "../sesion/credenciales.js";
import { Sesion, type OpcionesVideo } from "../sesion/navegador.js";
import { crearHelpersRed } from "../sesion/red.js";
import { crearHelpersAsp } from "../sesion/asp.js";
import {
  ErrorDestinoOcupado,
  escribirSinSobrescribir,
  fueraDeRepoOIgnorado,
  rutaResuelta,
  tieneComponenteOculto,
} from "../sesion/archivos.js";

/** Contrato del mock (lo implementa `mock/servidor.ts`, compilado a `dist/mock/servidor.js`). */
export interface MockEnEjecucion {
  url: string;
  cerrar(): Promise<void>;
}
export type ArrancadorMock = () => Promise<MockEnEjecucion>;

/** Busca `iniciarMock()` en dist/mock/servidor.js. Si no existe, error claro. */
export const arrancadorMockPorDefecto: ArrancadorMock = async () => {
  const aqui = path.dirname(fileURLToPath(import.meta.url));
  const candidato = pathToFileURL(path.join(aqui, "..", "mock", "servidor.js")).href;
  let mod: { iniciarMock?: (o?: { puerto?: number }) => Promise<MockEnEjecucion> };
  try {
    mod = (await import(candidato)) as typeof mod;
  } catch {
    throw new ErrorConCodigo(
      "no_se_pudo_entrar",
      "Mock pendiente: no está dist/mock/servidor.js. Pasa --url-base o DEFONTANA_MCP_URL_BASE con la URL de un mock en ejecución.",
    );
  }
  if (typeof mod.iniciarMock !== "function") {
    throw new ErrorConCodigo("no_se_pudo_entrar", "dist/mock/servidor.js no exporta iniciarMock()");
  }
  return mod.iniciarMock();
};

export type CargadorCredencialesMock = () => Promise<Credenciales>;

/**
 * Busca `CREDENCIALES_MOCK` en `dist/mock/credenciales.js` (nunca en `src/`:
 * `mock/` compila aparte y `src/` no puede importar sus fuentes TS sin romper
 * `rootDir`). Se usa solo con `--entorno mock`; no depende de si el mock ya
 * está corriendo (puede apuntar a uno externo vía `--url-base`).
 */
export const credencialesMockPorDefecto: CargadorCredencialesMock = async () => {
  const aqui = path.dirname(fileURLToPath(import.meta.url));
  const candidato = pathToFileURL(path.join(aqui, "..", "mock", "credenciales.js")).href;
  let mod: { CREDENCIALES_MOCK?: Credenciales };
  try {
    mod = (await import(candidato)) as typeof mod;
  } catch {
    throw new ErrorConCodigo(
      "no_se_pudo_entrar",
      "Mock pendiente: no está dist/mock/credenciales.js. Corre `npm run build`.",
    );
  }
  if (!mod.CREDENCIALES_MOCK) {
    throw new ErrorConCodigo("no_se_pudo_entrar", "dist/mock/credenciales.js no exporta CREDENCIALES_MOCK");
  }
  return mod.CREDENCIALES_MOCK;
};

export interface DepsMontaje {
  log?: Logger;
  keychain?: () => Promise<AlmacenSecretos>;
  arrancadorMock?: ArrancadorMock;
  /** Credenciales del mock (solo `--entorno mock`); por defecto, las de `mock/credenciales.ts`. */
  credencialesMock?: CargadorCredencialesMock;
  /** Reemplaza la lista de acciones (tests). */
  acciones?: readonly AccionCualquiera[];
  /** Graba video del navegador (solo mock; lo usa `demo --grabar`). */
  video?: OpcionesVideo;
  /** Mide `entrar_erp`/`abrir_pantalla` para `doctor --verificar-acciones --debug` (ciclo 6, P1). */
  anotador?: Anotador;
}

export interface Montaje {
  config: Configuracion;
  log: Logger;
  limitador: Limitador;
  registro: Registro;
  ejecutor: Ejecutor;
  sesion: Sesion;
  urlBase(): Promise<string>;
  cerrar(): Promise<void>;
}

export function accionesSegunConfig(config: Configuracion): AccionCualquiera[] {
  return [...accionesReales, ...(config.accionesDePrueba ? accionesDePrueba : [])];
}

export function montar(config: Configuracion, deps: DepsMontaje = {}): Montaje {
  if (deps.video && config.entorno !== "mock") {
    throw new ErrorConCodigo("entrada_invalida", "La grabación de video solo se permite con --entorno mock.");
  }
  const log = deps.log ?? crearLogger({ nivel: config.debug ? "debug" : "info" });
  const limitador = new Limitador({ ritmo: config.ritmo });
  const registro = crearRegistro(deps.acciones ?? accionesSegunConfig(config), {
    permitirEscritura: config.permitirEscritura,
  });
  const confirmaciones = new Confirmaciones({ reloj: limitador.reloj });

  let mock: MockEnEjecucion | null = null;
  let resolviendo: Promise<string> | null = null;
  const urlBase = (): Promise<string> => {
    if (config.urlBase) return Promise.resolve(config.urlBase);
    // En real jamás se levanta el mock: ahí el login usaría las credenciales del keychain.
    if (config.entorno === "real") return Promise.reject(new Error("En --entorno real falta la URL base del portal"));
    resolviendo ??= (async () => {
      mock = await (deps.arrancadorMock ?? arrancadorMockPorDefecto)();
      log.info("mock local iniciado", { url: mock.url });
      return new URL(mock.url).origin;
    })();
    return resolviendo;
  };

  const sesion = new Sesion({
    entorno: config.entorno,
    obtenerUrlBase: urlBase,
    // En mock nunca se tocan las credenciales reales del usuario.
    obtenerCredenciales: async () =>
      config.entorno === "mock"
        ? { ...(await (deps.credencialesMock ?? credencialesMockPorDefecto)()) }
        : ((await leerCredenciales({
            keychain: deps.keychain ?? crearKeychainSistema,
            archivoFallback: config.rutas.envFallback,
          }))?.credenciales ?? null),
    archivoSesion: config.rutas.sesion(config.entorno),
    limitador,
    log,
    ver: config.ver,
    video: deps.video,
    anotador: deps.anotador,
  });

  // Reglas sobre la ruta pedida y sobre la resuelta (symlinks de las carpetas existentes).
  const validarDestino = async (archivo: string, opciones: OpcionesGuardar = {}) => {
    const abs = path.resolve(archivo);
    if (opciones.rechazarOcultos && (tieneComponenteOculto(abs) || tieneComponenteOculto(await rutaResuelta(abs)))) {
      throw new ErrorConCodigo(
        "entrada_invalida",
        "`destino` no puede apuntar (ni por un enlace simbólico) a carpetas o archivos ocultos.",
      );
    }
    if (!(await fueraDeRepoOIgnorado(abs))) {
      throw new ErrorConCodigo(
        "entrada_invalida",
        "Me niego a escribir el archivo dentro de un repositorio git sin ignorar: elige otra ruta o agrégala a .gitignore.",
      );
    }
  };
  const descargas: HelpersDescargas = {
    dir: config.rutas.descargas,
    validar: validarDestino,
    async guardar(ruta, contenido, opciones = {}) {
      const abs = path.resolve(ruta);
      // Antes de crear nada, y otra vez sobre la carpeta real justo antes de publicar el archivo.
      await validarDestino(abs, opciones);
      // La carpeta de descargas de la config queda privada (0700); las del usuario se dejan como están.
      try {
        return await escribirSinSobrescribir(abs, contenido, {
          dirPrivado: path.dirname(abs) === path.resolve(config.rutas.descargas),
          validarCarpeta: (dirReal) => validarDestino(path.join(dirReal, path.basename(abs)), opciones),
          // Cada nombre que se intenta (libro.xls, libro-1.xls…), no solo el pedido: un .gitignore
          // puede ignorar exactamente el nombre base y dejar versionable el que tiene sufijo.
          validarCandidata: (candidata) => validarDestino(candidata, opciones),
        });
      } catch (e) {
        if (e instanceof ErrorDestinoOcupado) throw new ErrorConCodigo("entrada_invalida", e.message);
        throw e;
      }
    },
  };

  const crearContexto = (senal: AbortSignal, accion: AccionCualquiera): Contexto => ({
    entorno: config.entorno,
    urlBase,
    pagina: () => sesion.pagina(),
    navegador: () => sesion.navegador(),
    ir: async (hash) => {
      await sesion.ir(hash);
    },
    red: crearHelpersRed({
      sesion,
      limitador,
      log,
      senal,
      loopbackPermitido: config.entorno === "mock",
      // Solo las acciones declaradas `generaEnErp` (las que el cliente MCP no aprueba como lectura pura).
      permitirMutacionesDeInforme: accion.modo === "lectura" && accion.generaEnErp === true,
    }),
    asp: crearHelpersAsp({ sesion, limitador, log, senal }),
    descargas,
    limitador,
    log,
    senal,
    maxFilas: config.maxFilas,
  });

  const ejecutor = new Ejecutor({ registro, confirmaciones, limitador, log, crearContexto });

  return {
    config,
    log,
    limitador,
    registro,
    ejecutor,
    sesion,
    urlBase,
    async cerrar() {
      await sesion.cerrar();
      const m = mock as MockEnEjecucion | null;
      mock = null;
      await m?.cerrar().catch(() => undefined);
    },
  };
}
