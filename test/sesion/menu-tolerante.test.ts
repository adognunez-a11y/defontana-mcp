/**
 * Buscador de pantallas tolerante (ciclo 9, P4): coincidencia normalizada por palabra clave (no
 * `href` exacto) y apertura de un grupo plegado antes de rendirse. La variante `"angular"` del mock
 * (`mock/paginas.ts`) usa, A PROPÓSITO, `href` reales DISTINTOS de los de `PANTALLAS_CONOCIDAS` (no
 * solo texto distinto): así el respaldo de siempre de `ir()` (`location.hash = <hash adivinado>`)
 * deja la pantalla en Inicio (el diccionario `PANTALLAS`/`ASP` del mock, en esta variante, solo
 * reconoce las rutas alternativas, nunca las adivinadas) y la acción falla si NINGÚN código clickeó
 * el enlace real. Es justamente la propiedad que hace que estos 4 e2e (uno por pantalla, las 4 de
 * `PANTALLAS_CONOCIDAS`) fallen con el código de antes del ciclo 9 (ver `git show
 * HEAD~1:src/sesion/spa.ts`, la versión sin coincidencia difusa) y pasen con el código actual.
 *
 * De paso, como ningún `href` de `HASHES_MENU_CONOCIDOS` existe nunca en el DOM de esta variante,
 * estos mismos e2e ejercitan también la condición `"sidenav"` del ciclo 9, P3 (ver
 * `test/sesion/objetivo.test.ts`, variante "(d)"): `primerMarcoConMenu` nunca encuentra nada, así
 * que encontrar el objetivo depende de `primerMarcoConSidenav`.
 */
import { afterEach, describe, expect, it } from "vitest";
import { datos, montarContraMock } from "../ayudas/mock.js";

describe("buscador de pantallas tolerante (ciclo 9, P4), un e2e por pantalla", { timeout: 60_000 }, () => {
  let e2e: Awaited<ReturnType<typeof montarContraMock>> | null = null;
  afterEach(async () => {
    await e2e?.cerrar();
    e2e = null;
  });

  it("Ventas › Documentos: etiqueta 'Ver Documentos', grupo 'Ventas' ABIERTO (sin necesidad de abrir nada)", async () => {
    e2e = await montarContraMock({ conReserva: true, modoApertura: "angular" });
    type Salida = { documentos: unknown[]; total: { documentos: number } };
    const r = datos<Salida>(
      await e2e.ejecutar("ventas_listar_facturas", { tipo: "venta", desde: "2026-09-01", hasta: "2026-09-30", limite: 5 }),
    );
    expect(r.documentos.length).toBeGreaterThan(0);
  });

  it("Inventario › Artículos: etiqueta 'Listado de Artículos', grupo 'Inventario' ABIERTO", async () => {
    e2e = await montarContraMock({ conReserva: true, modoApertura: "angular" });
    type Salida = { articulos: unknown[] };
    const r = datos<Salida>(await e2e.ejecutar("inventario_hipotesis_articulos", { texto: "perno", limite: 5 }));
    expect(r.articulos.length).toBeGreaterThan(0);
  });

  it("Contabilidad › Balance: etiqueta 'Saldos y Movimientos' (de ALTERNATIVAS_BALANCE, no 'Balance'), grupo 'Contabilidad' PLEGADO", async () => {
    e2e = await montarContraMock({ conReserva: true, modoApertura: "angular" });
    type Salida = { totales: { cuadra: boolean } };
    const r = datos<Salida>(
      await e2e.ejecutar("contabilidad_consultar_saldos", { desde: "2026-09-01", hasta: "2026-09-30", nivel: "1", limite: 5 }),
    );
    expect(typeof r.totales.cuadra).toBe("boolean");

    // El grupo "Contabilidad" estaba plegado (`aria-expanded="false"`): la acción solo pudo abrir el
    // informe si antes hizo un clic que lo expandió (el respaldo de siempre, `location.hash = ...`,
    // nunca toca ningún `aria-expanded`).
    const erp = await e2e.montaje.sesion.pagina();
    const expandido = await erp.mainFrame().evaluate(() => {
      const grupos = Array.from(document.querySelectorAll(".grupo"));
      const contabilidad = grupos.find((g) => (g.textContent ?? "").includes("Contabilidad"));
      return contabilidad?.getAttribute("aria-expanded");
    });
    expect(expandido).toBe("true");
  });

  it("Ventas › Libro de Ventas: etiqueta 'Libro de Ventas', grupo 'Ventas' ABIERTO; la pantalla es la de ventas (WCE=V)", async () => {
    e2e = await montarContraMock({ conReserva: true, modoApertura: "angular" });
    type Salida = { filas: number };
    const r = datos<Salida>(await e2e.ejecutar("reportes_exportar_reporte", { tipo: "libro_ventas", periodo: "2026-09" }));
    expect(r.filas).toBe(4);
    // Ciclo 12, P3: el link del menú pone WCE=V en la URL del iframe; el mock lo registra (solo "V"/"C").
    const llegadas = e2e.mock()!.estado.asp.filter((x) => x.ruta === "/sistema/libros.asp" && x.accion === null);
    expect(llegadas.at(-1)?.wce).toBe("V");
  });

  it("Compras › Libro de Compras: etiqueta 'Libro de Compras', grupo 'Compras' PLEGADO; la pantalla es la de compras (WCE=C)", async () => {
    e2e = await montarContraMock({ conReserva: true, modoApertura: "angular" });
    type Salida = { filas: number };
    const r = datos<Salida>(await e2e.ejecutar("reportes_exportar_reporte", { tipo: "libro_compras", periodo: "2026-09" }));
    expect(r.filas).toBe(3);
    const llegadas = e2e.mock()!.estado.asp.filter((x) => x.ruta === "/sistema/libros.asp" && x.accion === null);
    expect(llegadas.at(-1)?.wce).toBe("C");

    // El grupo "Compras" estaba plegado: el libro solo pudo abrirse si antes el buscador lo expandió.
    const erp = await e2e.montaje.sesion.pagina();
    const expandido = await erp.mainFrame().evaluate(() => {
      const grupos = Array.from(document.querySelectorAll(".grupo"));
      const compras = grupos.find((g) => (g.textContent ?? "").includes("Compras"));
      return compras?.getAttribute("aria-expanded");
    });
    expect(expandido).toBe("true");
  });
});
