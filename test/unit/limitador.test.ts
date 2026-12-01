import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Limitador, INTERVALO_NAVEGACION_MS } from "../../src/nucleo/limitador.js";

describe("limitador (§5.6) con reloj falso", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-31T12:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("ejecuta acciones de a una, en orden FIFO", async () => {
    const l = new Limitador();
    const eventos: string[] = [];
    const tarea = (id: string, ms: number) =>
      l.ejecutar(async () => {
        eventos.push(`inicio ${id}`);
        await new Promise((r) => setTimeout(r, ms));
        eventos.push(`fin ${id}`);
        return id;
      });
    const ps = [tarea("a", 1000), tarea("b", 10), tarea("c", 500)];
    await vi.runAllTimersAsync();
    expect(await Promise.all(ps)).toEqual(["a", "b", "c"]);
    expect(eventos).toEqual(["inicio a", "fin a", "inicio b", "fin b", "inicio c", "fin c"]);
    expect(l.concurrenciaMaximaObservada).toBe(1);
  });

  it("una acción que falla no bloquea la cola", async () => {
    const l = new Limitador();
    const p1 = l.ejecutar(async () => {
      throw new Error("x");
    });
    const p2 = l.ejecutar(async () => "ok");
    await expect(p1).rejects.toThrow("x");
    await expect(p2).resolves.toBe("ok");
  });

  it("permite 1 navegación cada 2 s", async () => {
    const l = new Limitador();
    expect(l.intervaloNavegacionMs).toBe(INTERVALO_NAVEGACION_MS);
    const tiempos: number[] = [];
    const t0 = Date.now();
    const ps = [0, 1, 2, 3].map(() => l.navegacion().then(() => tiempos.push(Date.now() - t0)));
    await vi.runAllTimersAsync();
    await Promise.all(ps);
    expect(tiempos).toEqual([0, 2000, 4000, 6000]);
  });

  it("la navegación espera solo lo que falta para completar 2 s", async () => {
    const l = new Limitador();
    await l.navegacion();
    await vi.advanceTimersByTimeAsync(1500);
    let lista = false;
    const p = l.navegacion().then(() => (lista = true));
    await vi.advanceTimersByTimeAsync(499);
    expect(lista).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await p;
    expect(lista).toBe(true);
  });

  it("no hay ritmo más rápido que el normal; lento duplica el intervalo", () => {
    expect(new Limitador({ intervaloNavegacionMs: 100 }).intervaloNavegacionMs).toBe(2000);
    expect(new Limitador({ ritmo: "lento" }).intervaloNavegacionMs).toBe(4000);
  });

  it("APIs: ráfaga de 4 y luego 2 por segundo", async () => {
    const l = new Limitador();
    const t0 = Date.now();
    const tiempos: number[] = [];
    const ps = Array.from({ length: 8 }, () => l.api().then(() => tiempos.push(Date.now() - t0)));
    await vi.runAllTimersAsync();
    await Promise.all(ps);
    expect(tiempos.slice(0, 4)).toEqual([0, 0, 0, 0]);
    expect(tiempos.slice(4)).toEqual([500, 1000, 1500, 2000]);
  });

  it("acepta un reloj inyectado", async () => {
    let ahora = 0;
    const dormidas: number[] = [];
    const reloj = {
      ahora: () => ahora,
      dormir: async (ms: number) => {
        dormidas.push(ms);
        ahora += ms;
      },
    };
    const l = new Limitador({ reloj });
    await l.navegacion();
    await l.navegacion();
    await l.navegacion();
    expect(dormidas).toEqual([2000, 2000]);
  });
});
