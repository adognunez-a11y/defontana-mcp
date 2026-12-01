/**
 * Tokens de confirmación para acciones de escritura (§5.5).
 *
 * token = "cf_" + nonce + "." + HMAC(secreto_del_proceso, nonce | nombre | hash(input canónico) | expira)
 * - un solo uso (se borra al consumir);
 * - expira a los 5 min;
 * - corresponde exactamente al mismo input: si cambia un campo, se pide otro token.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { relojSistema, type Reloj } from "./limitador.js";

export const VIGENCIA_CONFIRMACION_MS = 5 * 60 * 1000;

/** JSON con claves ordenadas, para que el hash no dependa del orden. */
export function jsonCanonico(valor: unknown): string {
  if (valor === undefined) return "null";
  if (valor === null || typeof valor !== "object") return JSON.stringify(valor);
  if (Array.isArray(valor)) return `[${valor.map(jsonCanonico).join(",")}]`;
  const obj = valor as Record<string, unknown>;
  const claves = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${claves.map((k) => `${JSON.stringify(k)}:${jsonCanonico(obj[k])}`).join(",")}}`;
}

const hashInput = (input: unknown) => createHash("sha256").update(jsonCanonico(input)).digest("hex");

export type MotivoRechazo = "formato" | "desconocido" | "expirado" | "no_coincide";

export interface ResultadoVerificacion {
  ok: boolean;
  motivo?: MotivoRechazo;
}

export class Confirmaciones {
  private readonly secreto: Buffer;
  private readonly reloj: Reloj;
  private readonly vigenciaMs: number;
  /** nonce → expira (ms). Solo en memoria del proceso. */
  private readonly emitidos = new Map<string, number>();

  constructor(opciones: { reloj?: Reloj; secreto?: Buffer; vigenciaMs?: number } = {}) {
    this.reloj = opciones.reloj ?? relojSistema;
    this.secreto = opciones.secreto ?? randomBytes(32);
    this.vigenciaMs = opciones.vigenciaMs ?? VIGENCIA_CONFIRMACION_MS;
  }

  private firmar(nonce: string, nombre: string, input: unknown, expira: number): string {
    return createHmac("sha256", this.secreto)
      .update(`${nonce}|${nombre}|${hashInput(input)}|${expira}`)
      .digest("base64url");
  }

  emitir(nombre: string, input: unknown): { token: string; expiraEn: string; expiraMs: number } {
    this.purgar();
    const nonce = randomBytes(12).toString("base64url");
    const expira = this.reloj.ahora() + this.vigenciaMs;
    this.emitidos.set(nonce, expira);
    return {
      token: `cf_${nonce}.${this.firmar(nonce, nombre, input, expira)}`,
      expiraEn: `${Math.round(this.vigenciaMs / 60000)} min`,
      expiraMs: expira,
    };
  }

  /** Verifica y consume. Un token rechazado por no coincidir NO se consume. */
  consumir(token: string, nombre: string, input: unknown): ResultadoVerificacion {
    const m = /^cf_([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(token);
    if (!m) return { ok: false, motivo: "formato" };
    const [, nonce, firma] = m as unknown as [string, string, string];
    const expira = this.emitidos.get(nonce);
    if (expira === undefined) return { ok: false, motivo: "desconocido" };
    if (this.reloj.ahora() > expira) {
      this.emitidos.delete(nonce);
      return { ok: false, motivo: "expirado" };
    }
    const esperada = Buffer.from(this.firmar(nonce, nombre, input, expira));
    const recibida = Buffer.from(firma);
    if (esperada.length !== recibida.length || !timingSafeEqual(esperada, recibida)) {
      return { ok: false, motivo: "no_coincide" };
    }
    this.emitidos.delete(nonce);
    return { ok: true };
  }

  private purgar() {
    const ahora = this.reloj.ahora();
    for (const [n, e] of this.emitidos) if (ahora > e) this.emitidos.delete(n);
  }
}
