/**
 * Búsqueda genérica del objetivo (página + marco donde vive el menú real),
 * ciclo 7, P3: `sesion/navegador.ts` ya no asume que la app real queda
 * siempre en la página principal de la pestaña que abrió "ERP Digital".
 *
 * Dos variantes del mock, ambas con datos ficticios y ambas con la tarjeta
 * abriendo una pestaña NUEVA (eso ya funciona desde antes del ciclo 7: el
 * `page` event de Playwright se captura igual en las dos). Lo que cambia es
 * DÓNDE queda el menú dentro de esa pestaña nueva:
 * (a) en el marco principal de la pestaña nueva (el caso de siempre,
 *     `modoApertura: "pestana"`);
 * (b) dentro de un IFRAME de la pestaña nueva: esa pestaña es una página
 *     "shell" sin menú propio, que monta el ERP real (con su menú) en un
 *     iframe hijo (`modoApertura: "iframe"`, nuevo en el mock para este
 *     ciclo).
 *
 * Antes del ciclo 7, (b) no podía funcionar: `ir()` operaba siempre sobre
 * `erp.mainFrame()` (la página "shell", sin menú), así que ninguna acción
 * real podía navegar ni capturar nada. El e2e de (b) falla con el código de
 * antes de este ciclo y pasa con el código actual (la búsqueda genérica de
 * `sesion/navegador.ts` encuentra el menú dentro del iframe).
 */
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { datos, montarContraMock } from "../ayudas/mock.js";

type SalidaInventario = { articulos: unknown[]; truncado: boolean };

describe("búsqueda genérica del objetivo (ciclo 7, P3)", { timeout: 60_000 }, () => {
  let e2e: Awaited<ReturnType<typeof montarContraMock>> | null = null;
  afterEach(async () => {
    await e2e?.cerrar();
    e2e = null;
  });
  afterAll(async () => {
    await e2e?.cerrar();
    e2e = null;
  });

  it("(a) pestaña nueva: la app real queda en una pestaña distinta de la del dashboard", async () => {
    e2e = await montarContraMock({ conReserva: true, modoApertura: "pestana" });
    const r = datos<SalidaInventario>(await e2e.ejecutar("inventario_hipotesis_articulos", { texto: "perno", limite: 5 }));
    expect(r.articulos.length).toBeGreaterThan(0);

    const erp = await e2e.montaje.sesion.pagina();
    expect(new URL(erp.url()).pathname).toBe("/erp");
    const ctx = await e2e.montaje.sesion.navegador();
    // El dashboard (donde se hizo clic) y el ERP (pestaña nueva) quedan como dos pestañas distintas.
    expect(ctx.pages().length).toBeGreaterThanOrEqual(2);
    expect(ctx.pages().some((p) => new URL(p.url()).pathname === "/dashboard")).toBe(true);
  });

  it("(b) iframe: la app real vive en un iframe de la página 'shell' sin menú propio", async () => {
    e2e = await montarContraMock({ conReserva: true, modoApertura: "iframe" });
    const r = datos<SalidaInventario>(await e2e.ejecutar("inventario_hipotesis_articulos", { texto: "perno", limite: 5 }));
    expect(r.articulos.length).toBeGreaterThan(0);

    const erp = await e2e.montaje.sesion.pagina();
    // La página principal es la "shell" (sin menú): el objetivo real es su iframe.
    expect(new URL(erp.url()).pathname).toBe("/erp-shell");
    const marcoConMenu = erp.frames().find((f) => new URL(f.url()).pathname === "/erp");
    expect(marcoConMenu).toBeDefined();
    // La "shell" no tiene ningún link del menú en su propio marco principal (confirma que la
    // búsqueda tuvo que mirar dentro del iframe, no le bastó con `erp.mainFrame()`).
    const tieneMenuEnPrincipal = await erp.mainFrame().evaluate(() => document.querySelector('a[href="#/inventario/articulos"]') !== null);
    expect(tieneMenuEnPrincipal).toBe(false);
  });

  /**
   * (c) menú colapsado (ciclo 8, P3): el menú real está en el marco principal de siempre, pero sus
   * links NO existen en el DOM hasta que se hace clic en un botón "hamburguesa" (ver
   * `mock/paginas.ts`, `paginaErp` con `menuColapsado`). Antes de este ciclo, `buscarObjetivo` nunca
   * encontraba nada (`primerMarcoConMenu` solo mira `document.querySelector`) y `esperarApp` se
   * rendía con el respaldo de siempre (la página principal, sin haber intentado destapar el menú).
   * Este e2e corre el código de PRODUCCIÓN (sin `--debug`/`RecolectorTraza`): prueba que
   * `Sesion.esperarApp` por sí sola, con su `reintentarMenu`, encuentra igual el objetivo tras un
   * único clic.
   */
  it("(c) menú colapsado: un botón 'hamburguesa' esconde el menú hasta el clic de reintentarMenu", async () => {
    e2e = await montarContraMock({ conReserva: true, modoApertura: "colapsado" });
    const r = datos<SalidaInventario>(await e2e.ejecutar("inventario_hipotesis_articulos", { texto: "perno", limite: 5 }));
    expect(r.articulos.length).toBeGreaterThan(0);

    const erp = await e2e.montaje.sesion.pagina();
    expect(new URL(erp.url()).pathname).toBe("/erp");
    // El botón ya se clickeó (reintentarMenu) y el menú real quedó en el DOM del marco principal.
    const tieneMenuAhora = await erp
      .mainFrame()
      .evaluate(() => document.querySelector('a[href="#/inventario/articulos"]') !== null);
    expect(tieneMenuAhora).toBe(true);
  });

  /**
   * (d) sidenav (ciclo 9, P3): la variante "angular" del mock (ver `mock/paginas.ts`) usa `href`
   * reales DISTINTOS de los de `PANTALLAS_CONOCIDAS` (simula que el router real usa otras rutas),
   * así que `primerMarcoConMenu` (que busca el `href` exacto) nunca encuentra nada en NINGÚN marco.
   * Antes de este ciclo, `esperarApp` se habría rendido con `condicion: "tiempo"` y recién después
   * intentado `reintentarMenu`. Ahora `buscarObjetivo` también reconoce `app-sidenav` (con al menos
   * un enlace `a` adentro) como la app lista: la acción encuentra el objetivo (y la acción completa,
   * vía el buscador tolerante de P4) sin pasar por `reintentar_menu`.
   */
  it("(d) sidenav: ningún href exacto, pero `app-sidenav` con enlaces adentro basta para dar la app por lista", async () => {
    e2e = await montarContraMock({ conReserva: true, modoApertura: "angular" });
    const r = datos<SalidaInventario>(await e2e.ejecutar("inventario_hipotesis_articulos", { texto: "perno", limite: 5 }));
    expect(r.articulos.length).toBeGreaterThan(0);

    const erp = await e2e.montaje.sesion.pagina();
    expect(new URL(erp.url()).pathname).toBe("/erp");
    // Ningún link de `HASHES_MENU_CONOCIDOS` existe tal cual en el DOM (los `href` reales son otros):
    // confirma que `primerMarcoConMenu` no pudo haber sido el camino que encontró el objetivo.
    const tieneHrefAdivinado = await erp
      .mainFrame()
      .evaluate(() => document.querySelector('a[href="#/inventario/articulos"]') !== null);
    expect(tieneHrefAdivinado).toBe(false);
    // Pero `app-sidenav` sí está, con enlaces adentro: la condición nueva de "app lista".
    const tieneSidenavConEnlaces = await erp
      .mainFrame()
      .evaluate(() => (document.querySelector("app-sidenav")?.querySelector("a") ?? null) !== null);
    expect(tieneSidenavConEnlaces).toBe(true);
  });
});
