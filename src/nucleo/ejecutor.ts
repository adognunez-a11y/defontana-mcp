/**
 * Ejecutor: valida entrada y salida con zod, aplica las guardas (solo lectura,
 * confirmación, concurrencia 1, timeout), mide y maneja errores.
 */
import type { Contexto, ResumenEscritura, AccionCualquiera } from "./accion.js";
import type { Registro } from "./registro.js";
import type { Confirmaciones } from "./confirmacion.js";
import type { Limitador } from "./limitador.js";
import { redactarTexto, type Logger } from "./redaccion.js";

export type CodigoError =
  | "no_existe"
  | "entrada_invalida"
  | "confirmacion_invalida"
  | "salida_invalida"
  | "timeout"
  | "cancelada"
  | "sin_credenciales"
  | "no_se_pudo_entrar"
  | "fallo";

/**
 * Detalle estable de un `fallo` (u otro código) para diagnosticar sin leer el
 * mensaje. No cambia `codigo` (compatibilidad: quien mira `codigo` sigue
 * viendo "fallo"); lo usa `doctor --verificar-acciones` para el código genérico.
 */
export type SubcodigoError =
  /** No apareció NINGÚN marco cuya ruta reducida empiece con "/sistema/" (ciclo 10, P1). */
  | "asp_sin_marco"
  /** Apareció más de un marco candidato "/sistema/..." a la vez: no se puede elegir uno (ciclo 10, P1). */
  | "asp_marco_ambiguo"
  /** Hay exactamente un marco candidato "/sistema/..." pero nunca tuvo ningún `form` dentro del plazo. */
  | "asp_sin_formulario"
  /** El formulario no tiene un campo pedido (o esa opción de radio). */
  | "asp_campo_faltante"
  /** Un filtro se escribió pero al leerlo de vuelta no quedó fijado. */
  | "asp_filtro_no_fijado"
  /** El formulario respondió con un `alert` (el texto del ERP nunca se expone en la verificación). */
  | "asp_alerta"
  /** Se pidió exportar y no llegó ninguna descarga a tiempo. */
  | "asp_sin_descarga"
  /** El informe no cuadra consigo mismo (fila de totales o debe ≠ haber). */
  | "informe_no_cuadra"
  /** El informe trae filas de datos pero ninguna con el formato esperado (cuenta, folio…). */
  | "informe_formato_inesperado"
  /** El informe o la API cambió de forma (cabecera o respuesta irreconocible). */
  | "respuesta_api_inesperada"
  /** Se intentó enviar una mutation GraphQL en modo lectura. */
  | "mutation_bloqueada"
  /**
   * `ir()` no encontró el link del menú ni ninguna alternativa calzó (ciclo 10, P3): se falla de
   * inmediato en vez de esperar una API/iframe que ya se sabe que no puede llegar.
   */
  | "menu_no_encontrado"
  /** `ir()` encontró varios candidatos igual de buenos y no hizo clic en ninguno (ciclo 10, P3). */
  | "menu_ambiguo"
  /** El portal se quedó en su /login con el formulario a la vista: rechazó el correo o la clave. */
  | "credenciales_rechazadas"
  /** Tras enviar el login no se llegó al dashboard por otra causa (lentitud, red, otra ruta). */
  | "login_sin_confirmar";

/** Error con un código estable y un mensaje legible y sin datos. */
export class ErrorConCodigo extends Error {
  constructor(
    readonly codigo: CodigoError,
    mensaje: string,
    readonly subcodigo?: SubcodigoError,
  ) {
    super(mensaje);
    this.name = "ErrorConCodigo";
  }
}

export type Resultado =
  | { estado: "ok"; accion: string; datos: unknown; duracionMs: number }
  | {
      estado: "requiere_confirmacion";
      accion: string;
      resumen: ResumenEscritura;
      token: string;
      expiraEn: string;
      instrucciones: string;
    }
  | { estado: "error"; accion: string; codigo: CodigoError; mensaje: string; subcodigo?: SubcodigoError };

export interface OpcionesEjecutor {
  registro: Registro;
  confirmaciones: Confirmaciones;
  limitador: Limitador;
  log: Logger;
  /** Construye el contexto de una ejecución. El navegador se abre perezosamente. */
  crearContexto: (senal: AbortSignal, accion: AccionCualquiera) => Contexto;
}

export const TIMEOUT_POR_DEFECTO_MS = 120_000;

export class Ejecutor {
  constructor(private readonly o: OpcionesEjecutor) {}

  async ejecutar(nombre: string, entradaCruda: unknown, opciones: { senal?: AbortSignal } = {}): Promise<Resultado> {
    const accion = this.o.registro.buscar(nombre);
    if (!accion) {
      return {
        estado: "error",
        accion: nombre,
        codigo: "no_existe",
        mensaje: `No existe la acción "${nombre}" o no está habilitada en este modo.`,
      };
    }
    const { confirmacion, resto } = separarConfirmacion(entradaCruda);
    const parseo = accion.entrada.safeParse(resto);
    if (!parseo.success) {
      return {
        estado: "error",
        accion: nombre,
        codigo: "entrada_invalida",
        mensaje: "Entrada inválida: " + resumirIssues(parseo.error.issues),
      };
    }
    const input = parseo.data;
    return this.o.limitador.ejecutar(() => this.correr(accion, input, confirmacion, opciones.senal));
  }

  private async correr(
    accion: AccionCualquiera,
    input: unknown,
    confirmacion: string | undefined,
    senalExterna?: AbortSignal,
  ): Promise<Resultado> {
    const nombre = accion.nombre;
    const log = this.o.log.hijo({ accion: nombre });
    const inicio = Date.now();
    const control = new AbortController();
    const timeoutMs = accion.timeoutMs ?? TIMEOUT_POR_DEFECTO_MS;
    const temporizador = setTimeout(() => control.abort(new ErrorConCodigo("timeout", `Se superó el tiempo máximo (${timeoutMs} ms).`)), timeoutMs);
    const alCancelar = () => control.abort(new ErrorConCodigo("cancelada", "La llamada fue cancelada."));
    senalExterna?.addEventListener("abort", alCancelar, { once: true });
    const ctx = this.o.crearContexto(control.signal, accion);

    try {
      if (accion.modo === "escritura") {
        if (!this.o.registro.escrituraHabilitada(nombre)) {
          // Defensa en profundidad: buscar() ya la oculta.
          return { estado: "error", accion: nombre, codigo: "no_existe", mensaje: "Acción de escritura no habilitada." };
        }
        if (confirmacion === undefined) {
          const resumen = await conCancelacion(control.signal, accion.resumir!(ctx, input));
          const { token, expiraEn } = this.o.confirmaciones.emitir(nombre, input);
          log.info("confirmación requerida", { generacion: accion.generacion });
          return {
            estado: "requiere_confirmacion",
            accion: nombre,
            resumen,
            token,
            expiraEn,
            instrucciones:
              "Muestra el resumen al usuario y pide un sí explícito. Si acepta, vuelve a llamar con la misma entrada más `confirmacion: <token>`. El token sirve una sola vez.",
          };
        }
        const v = this.o.confirmaciones.consumir(confirmacion, nombre, input);
        if (!v.ok) {
          const motivos = {
            formato: "el token no tiene el formato esperado",
            desconocido: "el token no existe o ya se usó",
            expirado: "el token expiró (vale 5 min)",
            no_coincide: "el token corresponde a otra entrada; pide uno nuevo",
          } as const;
          return {
            estado: "error",
            accion: nombre,
            codigo: "confirmacion_invalida",
            mensaje: `Confirmación inválida: ${motivos[v.motivo ?? "formato"]}. Llama sin \`confirmacion\` para obtener un resumen y un token nuevos.`,
          };
        }
      }

      const crudo = await conCancelacion(control.signal, accion.ejecutar(ctx, input));
      const salida = accion.salida.safeParse(crudo);
      if (!salida.success) {
        log.error("salida inválida", { problemas: salida.error.issues.length });
        return {
          estado: "error",
          accion: nombre,
          codigo: "salida_invalida",
          mensaje:
            "La respuesta de Defontana no tiene la forma esperada (¿cambió la pantalla o la API?): " +
            resumirIssues(salida.error.issues),
        };
      }
      const duracionMs = Date.now() - inicio;
      log.info("acción ok", { duracionMs, generacion: accion.generacion, filas: contarFilas(salida.data) });
      return { estado: "ok", accion: nombre, datos: salida.data, duracionMs };
    } catch (e) {
      const err = control.signal.aborted && control.signal.reason instanceof ErrorConCodigo ? control.signal.reason : e;
      const codigo: CodigoError = err instanceof ErrorConCodigo ? err.codigo : "fallo";
      const subcodigo = err instanceof ErrorConCodigo ? err.subcodigo : undefined;
      const mensaje = redactarTexto(err instanceof Error ? err.message : String(err));
      log.error("acción falló", { codigo, ...(subcodigo ? { subcodigo } : {}), duracionMs: Date.now() - inicio, error: mensaje });
      return { estado: "error", accion: nombre, codigo, mensaje, ...(subcodigo ? { subcodigo } : {}) };
    } finally {
      clearTimeout(temporizador);
      senalExterna?.removeEventListener("abort", alCancelar);
    }
  }
}

function separarConfirmacion(entrada: unknown): { confirmacion?: string; resto: unknown } {
  if (entrada && typeof entrada === "object" && !Array.isArray(entrada) && "confirmacion" in entrada) {
    const { confirmacion, ...resto } = entrada as Record<string, unknown>;
    return { confirmacion: typeof confirmacion === "string" ? confirmacion : String(confirmacion), resto };
  }
  return { resto: entrada ?? {} };
}

function resumirIssues(issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>): string {
  // Solo ruta y mensaje: nunca el valor recibido.
  return issues
    .slice(0, 5)
    .map((i) => `${i.path.map(String).join(".") || "(raíz)"}: ${i.message}`)
    .join("; ");
}

function contarFilas(datos: unknown): number | undefined {
  if (!datos || typeof datos !== "object") return undefined;
  for (const v of Object.values(datos)) if (Array.isArray(v)) return v.length;
  return undefined;
}

function conCancelacion<T>(senal: AbortSignal, p: Promise<T>): Promise<T> {
  if (senal.aborted) return Promise.reject(senal.reason);
  return new Promise<T>((resolve, reject) => {
    const alAbortar = () => reject(senal.reason);
    senal.addEventListener("abort", alAbortar, { once: true });
    p.then(
      (v) => {
        senal.removeEventListener("abort", alAbortar);
        resolve(v);
      },
      (e) => {
        senal.removeEventListener("abort", alAbortar);
        reject(e);
      },
    );
  });
}
