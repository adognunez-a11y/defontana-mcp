/**
 * Etapa 2A, hallazgo B2 de la revisión de seguridad independiente: los listados nuevos de
 * Cotizaciones y Pedidos se abren SOLO por su `href` exacto. Al lado está el listado viejo con el
 * mismo texto y el nuevo lleva "Nuevo" dentro del enlace, así que por texto solo se podría llegar
 * al equivocado. Menús armados a mano contra `ir()` en un Chromium real; cada enlace anota en
 * `window.clic` cuál recibió el clic y ninguno navega.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { ir } from "../../src/sesion/spa.js";

const COT = "#/Ventas/Cotizaciones/ListadoDocumentosBeta";
const OV = "#/Ventas/Pedidos/ListadoDocumentosBeta";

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

const enlace = (id: string, html: string, href = "#") =>
  `<a href="${href}" onclick="window.clic='${id}';return false;">${html}</a>`;
const grupo = (nombre: string, ...hijos: string[]) => `<div class="grupo"><span>${nombre}</span><div>${hijos.join("")}</div></div>`;

async function menu(...grupos: string[]): Promise<void> {
  await page.setContent(`<app-sidenav><app-vertical-menu>${grupos.join("")}${enlace("inicio", "Inicio")}</app-vertical-menu></app-sidenav>`);
  await page.evaluate(() => {
    (window as unknown as { clic: string | null }).clic = null;
  });
}
const clicado = () => page.evaluate(() => (window as unknown as { clic: string | null }).clic);

describe("navegación a los listados nuevos de Ventas", { timeout: 60_000 }, () => {
  it("con el href exacto (forma real) el clic va al listado nuevo, no al viejo ni a uno de escritura", async () => {
    await menu(
      grupo(
        "Ventas",
        grupo(
          "Pedidos",
          enlace("nuevo-pedido", "Nuevo Pedido", "#/Ventas/Pedidos/Nuevo"),
          enlace("viejo", "Listado de Documentos", "#/Ventas/Pedidos/ListadoDocumentos"),
          enlace("beta", 'Listado de Documentos <span class="nuevo">Nuevo</span>', OV),
        ),
      ),
    );
    expect(await ir(page.mainFrame(), OV)).toEqual({ encontrado: true });
    expect(await clicado()).toBe("beta");
  });

  it("elige Cotizaciones o Pedidos por el href, aunque los textos sean iguales", async () => {
    await menu(
      grupo("Ventas", grupo("Pedidos", enlace("ov", "Listado de Documentos", OV)), grupo("Cotizaciones", enlace("cot", "Listado de Documentos", COT))),
    );
    expect(await ir(page.mainFrame(), COT)).toEqual({ encontrado: true });
    expect(await clicado()).toBe("cot");
  });

  it("sin href útil, nunca hace clic por texto (ni en el viejo sin aviso ni en el nuevo)", async () => {
    await menu(
      grupo(
        "Ventas",
        grupo("Pedidos", enlace("viejo", "Listado de Documentos"), enlace("beta", 'Listado de Documentos <span class="nuevo">Nuevo</span>')),
        grupo("Cotizaciones", enlace("cot-viejo", "Listado de Documentos")),
      ),
    );
    expect((await ir(page.mainFrame(), OV)).encontrado).toBe(false);
    expect(await clicado()).toBeNull();
    expect((await ir(page.mainFrame(), COT)).encontrado).toBe(false);
    expect(await clicado()).toBeNull();
  });
});
