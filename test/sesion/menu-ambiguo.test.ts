/**
 * Desambiguación del menú sin `href` útil (ciclo 10, P2) y falla rápida cuando sigue ambiguo
 * (ciclo 10, P3). La quinta corrida real mostró ventas e inventario con 325 enlaces visibles y
 * NINGÚN `href` útil: el criterio de "href más corto" del ciclo 9 no podía desempatar ahí.
 *
 * Variante del mock `menuAngularAmbiguo` (ver `mock/paginas.ts`): el grupo "Ventas" tiene DOS
 * enlaces que mencionan "Documentos", ambos sin `href` útil (`href="#"`), el real menos anidado que
 * el señuelo. El filtro por grupo de antes de este ciclo no alcanza a desambiguar (los dos ya están
 * bajo "Ventas"): depende de la cadena de ancestros nueva para elegir el correcto.
 *
 * Variante `menuAngularEmpate`: los dos enlaces quedan a la MISMA profundidad (ningún criterio
 * puede desempatar), así que la pantalla SIEMPRE queda `menu_ambiguo`: sirve para medir que la
 * acción falla rápido en vez de esperar 10-25 s una API que ya se sabe que no puede llegar.
 */
import { afterEach, describe, expect, it } from "vitest";
import { datos, montarContraMock } from "../ayudas/mock.js";

describe("desambiguación por cadena de ancestros (ciclo 10, P2)", { timeout: 60_000 }, () => {
  let e2e: Awaited<ReturnType<typeof montarContraMock>> | null = null;
  afterEach(async () => {
    await e2e?.cerrar();
    e2e = null;
  });

  it("dos enlaces 'Documentos' bajo el mismo grupo, sin href útil: elige el menos anidado (el real)", async () => {
    e2e = await montarContraMock({ conReserva: true, modoApertura: "angular", menuAngularAmbiguo: true });
    type Salida = { documentos: unknown[]; total: { documentos: number } };
    const r = datos<Salida>(
      await e2e.ejecutar("ventas_listar_facturas", { tipo: "venta", desde: "2026-09-01", hasta: "2026-09-30", limite: 5 }),
    );
    // Si hubiera clickeado el señuelo ("Documentos Recientes", hash inexistente en los diccionarios
    // de la pantalla), la navegación habría quedado en Inicio y la acción nunca habría capturado la
    // API de documentos: el resultado ok con filas confirma que eligió el enlace REAL.
    expect(r.documentos.length).toBeGreaterThan(0);
  });
});

describe("falla rápido cuando el menú sigue ambiguo (ciclo 10, P3)", { timeout: 60_000 }, () => {
  let e2e: Awaited<ReturnType<typeof montarContraMock>> | null = null;
  afterEach(async () => {
    await e2e?.cerrar();
    e2e = null;
  });

  it("menu_ambiguo persistente: la acción termina en ≤ 3 s (no espera la API 30 s)", async () => {
    e2e = await montarContraMock({ conReserva: true, modoApertura: "angular", menuAngularEmpate: true });
    const entrada = { tipo: "venta" as const, desde: "2026-09-01", hasta: "2026-09-30", limite: 5 };
    // Primera llamada: incluye el arranque del navegador y el login (no se mide). También confirma
    // el código del error.
    const r1 = await e2e.ejecutar("ventas_listar_facturas", entrada);
    expect(r1).toMatchObject({ estado: "error", codigo: "fallo", subcodigo: "menu_ambiguo" });

    // Segunda llamada: la sesión ya está abierta (mismo navegador, mismo login); se mide solo esta.
    const inicio = Date.now();
    const r2 = await e2e.ejecutar("ventas_listar_facturas", entrada);
    const ms = Date.now() - inicio;
    expect(r2).toMatchObject({ estado: "error", codigo: "fallo", subcodigo: "menu_ambiguo" });
    expect(ms).toBeLessThan(3_000);
  });
});
