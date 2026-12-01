/**
 * Etapa 1, hallazgos 1 y 2 de la revisión de seguridad independiente: la navegación tolerante,
 * para las pantallas nuevas de inventario y OC, exige la frase EXACTA y el grupo correcto, y
 * nunca hace clic en un enlace con un verbo de escritura. Menús armados a mano, sin `href` útil
 * (como el menú real), contra `ir()` en un Chromium real. Cada enlace anota en `window.clic`
 * cuál recibió el clic; ninguno navega.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { ir } from "../../src/sesion/spa.js";

const INV = "#/Inventario/Inventario/ListadoDocumentos";
const OC = "#/Compras/OrdenCompra/ListadoDocumentosV2";

let browser: Browser;
let page: Page;

beforeAll(async () => {
  try {
    browser = await chromium.launch({ headless: true });
  } catch {
    browser = await chromium.launch({ headless: true, channel: "chrome" });
  }
  page = await browser.newPage();
}, 60_000);
afterAll(async () => {
  await browser?.close();
});

const enlace = (id: string, texto: string) => `<a href="#" onclick="window.clic='${id}';return false;"><span>${texto}</span></a>`;
const grupo = (nombre: string, ...hijos: string[]) => `<div class="grupo"><span>${nombre}</span><div>${hijos.join("")}</div></div>`;

async function menu(...grupos: string[]): Promise<void> {
  await page.setContent(`<app-sidenav><app-vertical-menu>${grupos.join("")}${enlace("inicio", "Inicio")}</app-vertical-menu></app-sidenav>`);
  await page.evaluate(() => {
    (window as unknown as { clic: string | null }).clic = null;
  });
}
const clicado = () => page.evaluate(() => (window as unknown as { clic: string | null }).clic);

describe("navegación estricta de las pantallas de la etapa 1", { timeout: 60_000 }, () => {
  it("caso normal: clic en 'Listado de Documentos' bajo Inventario, aunque Ventas tenga uno igual", async () => {
    await menu(
      grupo("Ventas", enlace("ventas-docs", "Listado de Documentos")),
      grupo("Inventario", enlace("inv-art", "Artículos"), enlace("inv-docs", "Listado de Documentos")),
    );
    expect(await ir(page.mainFrame(), INV)).toEqual({ encontrado: true });
    expect(await clicado()).toBe("inv-docs");
  });

  it("caso F: si 'Listado de Documentos' existe solo bajo Ventas, no hace clic", async () => {
    await menu(grupo("Ventas", enlace("ventas-docs", "Listado de Documentos")), grupo("Inventario", enlace("inv-art", "Artículos")));
    expect((await ir(page.mainFrame(), INV)).encontrado).toBe(false);
    expect(await clicado()).toBeNull();
  });

  it("caso D: un enlace de escritura que contiene la frase nunca recibe el clic", async () => {
    await menu(grupo("Compras", grupo("Orden de Compra", enlace("crear", "Crear OC (Mis Documentos)"))));
    expect((await ir(page.mainFrame(), OC)).encontrado).toBe(false);
    expect(await clicado()).toBeNull();
  });

  it("la frase tiene que ser el texto completo: 'Mis Documentos Pendientes' no sirve", async () => {
    await menu(grupo("Compras", grupo("Orden de Compra", enlace("pend", "Mis Documentos Pendientes"))));
    expect((await ir(page.mainFrame(), OC)).encontrado).toBe(false);
    expect(await clicado()).toBeNull();
  });

  it("caso B: con dos 'Mis Documentos' bajo Compras, gana el de 'Orden de Compra'", async () => {
    await menu(
      grupo("Compras", grupo("Solicitud", enlace("solicitud", "Mis Documentos")), grupo("Orden de Compra", enlace("oc", "Mis Documentos"))),
    );
    expect(await ir(page.mainFrame(), OC)).toEqual({ encontrado: true });
    expect(await clicado()).toBe("oc");
  });

  it("mayúsculas, tildes y espacios no cambian el resultado; un verbo con tilde tampoco pasa", async () => {
    await menu(grupo("Inventario", enlace("inv-docs", "  LISTADO   de documentos ")));
    expect(await ir(page.mainFrame(), INV)).toEqual({ encontrado: true });
    expect(await clicado()).toBe("inv-docs");
    await menu(grupo("Inventario", enlace("nuevo", "Listado de Documentos · NUEVO")));
    expect((await ir(page.mainFrame(), INV)).encontrado).toBe(false);
  });

  it("N1: 'Mis Documentos' bajo Compras › Solicitud de Compra no sirve para la OC", async () => {
    await menu(grupo("Compras", grupo("Solicitud de Compra", enlace("solicitud", "Mis Documentos"))));
    expect((await ir(page.mainFrame(), OC)).encontrado).toBe(false);
    expect(await clicado()).toBeNull();
    await menu(grupo("Compras", enlace("suelto", "Mis Documentos")));
    expect((await ir(page.mainFrame(), OC)).encontrado).toBe(false);
    expect(await clicado()).toBeNull();
  });

  it("N2: menú plano, grupo 'Ventas e Inventario' o un span hermano no cuentan como grupo", async () => {
    await page.setContent(
      `<app-vertical-menu><ul><li>Ventas</li><li>${enlace("plano", "Listado de Documentos")}</li><li>Inventario</li></ul></app-vertical-menu>`,
    );
    await page.evaluate(() => ((window as unknown as { clic: null }).clic = null));
    expect((await ir(page.mainFrame(), INV)).encontrado).toBe(false);
    expect(await clicado()).toBeNull();
    await menu(grupo("Ventas e Inventario", enlace("mixto", "Listado de Documentos")));
    expect((await ir(page.mainFrame(), INV)).encontrado).toBe(false);
    expect(await clicado()).toBeNull();
    await menu(grupo("Ventas", `<span>Inventario</span>${enlace("hermano", "Listado de Documentos")}`));
    expect((await ir(page.mainFrame(), INV)).encontrado).toBe(false);
    expect(await clicado()).toBeNull();
  });

  it("N2: también vale el encabezado como texto directo (<li>Compras<ul>…)", async () => {
    await page.setContent(
      `<app-vertical-menu><ul><li>Compras<ul><li>Orden de Compra<ul><li>${enlace("oc", "Mis Documentos")}</li></ul></li></ul></li></ul></app-vertical-menu>`,
    );
    await page.evaluate(() => ((window as unknown as { clic: null }).clic = null));
    expect(await ir(page.mainFrame(), OC)).toEqual({ encontrado: true });
    expect(await clicado()).toBe("oc");
  });

  it("N4: el texto de un icono no impide reconocer el enlace ni el grupo", async () => {
    await menu(
      `<div class="grupo"><span><mat-icon>inventory_2</mat-icon>Inventario</span><div>${enlace("inv", "<mat-icon>description</mat-icon>Listado de Documentos")}</div></div>`,
    );
    expect(await ir(page.mainFrame(), INV)).toEqual({ encontrado: true });
    expect(await clicado()).toBe("inv");
  });

  it("N3: en pantallas no estrictas, sustantivos de escritura, inglés, '+' y spans pegados no reciben el clic", async () => {
    for (const texto of [
      "Ingreso de Artículos",
      "Carga masiva de Artículos",
      "Ajuste de Artículos",
      "New Artículos",
      "+ Artículos",
      "<span>Crear</span><span>Artículos</span>",
    ]) {
      await menu(grupo("Inventario", enlace("escritura", texto)));
      expect((await ir(page.mainFrame(), "#/inventario/articulos")).encontrado, texto).toBe(false);
      expect(await clicado(), texto).toBeNull();
    }
    await menu(grupo("Inventario", enlace("lectura", "Artículos")));
    expect(await ir(page.mainFrame(), "#/inventario/articulos")).toEqual({ encontrado: true });
  });

  it("H2: en un menú plano con subencabezados manda el más cercano; un submódulo dentro de otro módulo no sirve", async () => {
    await page.setContent(
      `<app-vertical-menu><div><h3>Inventario</h3>${enlace("art", "Artículos")}<h3>Ventas</h3><div>${enlace("ventas", "Listado de Documentos")}</div></div></app-vertical-menu>`,
    );
    await page.evaluate(() => ((window as unknown as { clic: null }).clic = null));
    expect((await ir(page.mainFrame(), INV)).encontrado).toBe(false);
    expect(await clicado()).toBeNull();
    await menu(grupo("Ventas", grupo("Inventario", enlace("sub", "Listado de Documentos"))));
    expect((await ir(page.mainFrame(), INV)).encontrado).toBe(false);
    expect(await clicado()).toBeNull();
    await menu(grupo("Ventas", grupo("Compras", grupo("Orden de Compra", enlace("sub-oc", "Mis Documentos")))));
    expect((await ir(page.mainFrame(), OC)).encontrado).toBe(false);
    expect(await clicado()).toBeNull();
    // Un encabezado externo que NO es módulo (p. ej. "Menú") no estorba.
    await menu(grupo("Menú principal", grupo("Inventario", enlace("ok", "Listado de Documentos"))));
    expect(await ir(page.mainFrame(), INV)).toEqual({ encontrado: true });
    expect(await clicado()).toBe("ok");
  });

  it("H3: 'añadir', invisibles dentro del verbo, 'Pago de…' y 'Mayor' dentro de 'Mayorización'", async () => {
    for (const texto of ["Añadir Artículos", "Cre\u200Bar Artículos", "Cre\u00ADar Artículos", "Pago de Artículos", "Asignar Artículos"]) {
      await menu(grupo("Inventario", enlace("escritura", texto)));
      expect((await ir(page.mainFrame(), "#/inventario/articulos")).encontrado, texto).toBe(false);
      expect(await clicado(), texto).toBeNull();
    }
    await menu(grupo("Contabilidad", enlace("mayorizar", "Mayorización")));
    expect((await ir(page.mainFrame(), "#/contabilidad/balance")).encontrado).toBe(false);
    expect(await clicado()).toBeNull();
  });

  it("N4 (revisión de ca1c367): un módulo más afuera, aunque haya grupos intermedios, también descarta", async () => {
    await menu(grupo("Ventas", grupo("Otros", grupo("Inventario", enlace("inv", "Listado de Documentos")))));
    expect((await ir(page.mainFrame(), INV)).encontrado).toBe(false);
    await menu(grupo("Ventas", grupo("Otros", grupo("Compras", grupo("Orden de Compra", enlace("oc", "Mis Documentos"))))));
    expect((await ir(page.mainFrame(), OC)).encontrado).toBe(false);
    expect(await clicado()).toBeNull();
  });

  it("N5 (revisión de ca1c367): marcas bidi dentro de un verbo no lo esconden", async () => {
    await menu(grupo("Ventas", enlace("bidi", "Cre\u202Aar Documentos")));
    expect((await ir(page.mainFrame(), "#/ventas/documentos")).encontrado).toBe(false);
    expect(await clicado()).toBeNull();
  });
});
