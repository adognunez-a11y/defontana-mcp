/**
 * Rate limit (§5.6):
 * - acciones en cola FIFO con concurrencia 1;
 * - navegaciones del ERP: 1 cada 2 s (normal) o 4 s (lento);
 * - llamadas directas a APIs: 2 por segundo, ráfaga de 4.
 * No existe un ritmo más rápido que el normal.
 */

export interface Reloj {
  ahora(): number;
  dormir(ms: number): Promise<void>;
}

/** Reloj real. Usa Date.now y setTimeout, así que vi.useFakeTimers() también lo controla. */
export const relojSistema: Reloj = {
  ahora: () => Date.now(),
  dormir: (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms))),
};

export type Ritmo = "normal" | "lento";

export interface OpcionesLimitador {
  reloj?: Reloj;
  ritmo?: Ritmo;
  /** Mínimo entre navegaciones. Si es menor que 2000 se fuerza a 2000. */
  intervaloNavegacionMs?: number;
  apiPorSegundo?: number;
  apiRafaga?: number;
}

export const INTERVALO_NAVEGACION_MS = 2000;

export class Limitador {
  readonly reloj: Reloj;
  readonly intervaloNavegacionMs: number;
  private readonly apiPorSegundo: number;
  private readonly apiRafaga: number;

  private cola: Promise<unknown> = Promise.resolve();
  private enCurso = 0;
  private maxEnCurso = 0;
  private ultimaNavegacion = Number.NEGATIVE_INFINITY;
  private navegacionPendiente: Promise<void> = Promise.resolve();
  private fichas: number;
  private ultimaRecarga: number;
  private apiPendiente: Promise<void> = Promise.resolve();

  constructor(opciones: OpcionesLimitador = {}) {
    this.reloj = opciones.reloj ?? relojSistema;
    const base = opciones.ritmo === "lento" ? INTERVALO_NAVEGACION_MS * 2 : INTERVALO_NAVEGACION_MS;
    this.intervaloNavegacionMs = Math.max(base, opciones.intervaloNavegacionMs ?? base);
    const factor = opciones.ritmo === "lento" ? 0.5 : 1;
    this.apiPorSegundo = Math.min(2, opciones.apiPorSegundo ?? 2) * factor;
    this.apiRafaga = Math.min(4, opciones.apiRafaga ?? 4);
    this.fichas = this.apiRafaga;
    this.ultimaRecarga = this.reloj.ahora();
  }

  /** Ejecuta `fn` cuando terminan las anteriores (FIFO, concurrencia 1). */
  ejecutar<T>(fn: () => Promise<T>): Promise<T> {
    const turno = this.cola.then(async () => {
      this.enCurso++;
      this.maxEnCurso = Math.max(this.maxEnCurso, this.enCurso);
      try {
        return await fn();
      } finally {
        this.enCurso--;
      }
    });
    // La cola sigue aunque una acción falle.
    this.cola = turno.catch(() => undefined);
    return turno;
  }

  /** Espera hasta que se permita la siguiente navegación del ERP. */
  navegacion(): Promise<void> {
    const siguiente = this.navegacionPendiente.then(async () => {
      const espera = this.ultimaNavegacion + this.intervaloNavegacionMs - this.reloj.ahora();
      if (espera > 0) await this.reloj.dormir(espera);
      this.ultimaNavegacion = this.reloj.ahora();
    });
    this.navegacionPendiente = siguiente.catch(() => undefined);
    return siguiente;
  }

  /** Espera una ficha del cubo de APIs (2/s, ráfaga de 4). */
  api(): Promise<void> {
    const siguiente = this.apiPendiente.then(async () => {
      for (;;) {
        this.recargar();
        if (this.fichas >= 1) {
          this.fichas -= 1;
          return;
        }
        const faltaMs = ((1 - this.fichas) / this.apiPorSegundo) * 1000;
        await this.reloj.dormir(Math.ceil(faltaMs));
      }
    });
    this.apiPendiente = siguiente.catch(() => undefined);
    return siguiente;
  }

  private recargar() {
    const ahora = this.reloj.ahora();
    const transcurrido = (ahora - this.ultimaRecarga) / 1000;
    this.fichas = Math.min(this.apiRafaga, this.fichas + transcurrido * this.apiPorSegundo);
    this.ultimaRecarga = ahora;
  }

  /** Para tests y `doctor`: máximo de acciones simultáneas observado. */
  get concurrenciaMaximaObservada(): number {
    return this.maxEnCurso;
  }
}
