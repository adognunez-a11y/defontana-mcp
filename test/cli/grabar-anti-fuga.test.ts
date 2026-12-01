/** Fixtures escritos a mano; todas las URLs y sesiones son del mock local. */
import fs from "node:fs/promises";
import path from "node:path";
import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import { correrGrabacion } from "../../src/cli/comandos/comando-grabar.js";
import { reducirPaso, TOPE_REQUESTS_GRABACION } from "../../src/cli/comandos/grabar.js";
import { montarContraMock } from "../ayudas/mock.js";

const MARCADOR = "ZZ_MARCADOR_VALUE_ZZ";
const capturar = () => {
  let texto = "";
  return { stream: new Writable({ write(c, _e, cb) { texto += c.toString(); cb(); } }), texto: () => texto };
};

describe("grabación: anti-fuga integral", () => {
  it("un href sin protocolo no registra el host como segmento de ruta", () => {
    expect(reducirPaso("//persona.ejemplo.cl/ventas?dato=oculto", "texto", [])).toEqual({ camino: "/ventas", cadena: [] });
  });
  it("ningún marcador de campos, opciones, etiquetas, celdas, links, requests o cabeceras llega al archivo", async () => {
    const e = await montarContraMock({ aspRutaOpaca: true });
    const out = capturar();
    try {
      await e.montaje.sesion.ir("#/contabilidad/balance");
      const p = await e.montaje.sesion.pagina();
      await expect.poll(() => p.frames().some((f) => f.url().includes("/sistema/"))).toBe(true);
      const original = p.frames().find((f) => f.url().includes("/sistema/"))!;
      const urlAsp = new URL(original.url());
      urlAsp.searchParams.set("WCE", "V"); urlAsp.searchParams.set("dato", MARCADOR);
      await original.goto(urlAsp.href);
      await original.setContent(`<form>
        <input name="filtro" id="identificador" value="${MARCADOR}">
        <input type="hidden" name="oculto" value="${MARCADOR}">
        <select name="combo" value="${MARCADOR}"><option value="${MARCADOR}" selected>${MARCADOR}</option></select>
        <textarea name="comentario">${MARCADOR}</textarea>
        <input name="11.111.111-1" value="98765432"><input name="persona@ejemplo.cl"><input name="ART001"><input name="98765432">
        <input type="password" name="${MARCADOR}" id="${MARCADOR}" value="${MARCADOR}">
        <label>${MARCADOR}</label><table><tr><td>${MARCADOR}</td></tr></table>
      </form>`);
      // Si la herramienta intenta leer un value, option, etiqueta/celda o nombre de password, falla.
      await original.evaluate(() => {
        const prohibido = () => { throw new Error("lectura_prohibida_en_fixture"); };
        for (const el of Array.from(document.querySelectorAll("input,select,textarea,option"))) {
          Object.defineProperty(el, "value", { get: prohibido, configurable: true });
        }
        for (const el of Array.from(document.querySelectorAll("label,td,option"))) {
          Object.defineProperty(el, "textContent", { get: prohibido, configurable: true });
          Object.defineProperty(el, "innerText", { get: prohibido, configurable: true });
        }
        const password = document.querySelector('input[type="password"]')!;
        const atributo = password.getAttribute.bind(password);
        password.getAttribute = (nombre) => ["name", "id", "value"].includes(nombre) ? prohibido() : atributo(nombre);
      });
      await p.evaluate((m) => {
        const nav = document.createElement("nav");
        nav.innerHTML = `<section>Contabilidad
          <a id="sin-palabra" href="javascript:void(0)"><span>${m}</span><label>Saldos</label><select><option>Balance</option></select></a>
          <a id="con-palabra" href="#" onclick="event.preventDefault()">VENTAS ${m}</a>
          <a id="con-ruta" href="#/ventas/${m}?dato=${m}" onclick="event.preventDefault()">${m}</a>
        </section>`;
        document.body.append(nav);
        const ajeno = document.createElement("a"); ajeno.id = "fuera-menu"; ajeno.textContent = m; document.body.append(ajeno);
      }, MARCADOR);
      const codigo = await correrGrabacion(e.montaje.config, {
        salida: out.stream, errores: out.stream, crearMontaje: () => e.montaje,
        pregunta: async () => {
          await p.locator("#sin-palabra").click();
          await p.locator("#con-palabra").click();
          await p.locator("#con-ruta").click();
          await p.locator("#fuera-menu").click();
          await p.evaluate(async (m) => {
            await fetch(`/graphql?dato=${m}`, {
              method: "POST",
              headers: { "Content-Type": "application/json", "X-Ejemplo": m, Authorization: `Bearer ${m}` },
              body: JSON.stringify({ operationName: "ListarDocumentos", query: `query ListarDocumentos { ejemplo } # ${m}`, variables: { dato: m, numero: 98765432 }, extra: m }),
            });
          }, MARCADOR);
          return "grabar";
        },
      });
      expect(codigo, out.texto()).toBe(0);
      const dir = path.join(e.montaje.config.rutas.dir, "grabaciones");
      const archivos = await fs.readdir(dir);
      expect(archivos).toHaveLength(1);
      const texto = await fs.readFile(path.join(dir, archivos[0]!), "utf8");
      expect(texto).not.toContain(MARCADOR);
      expect(out.texto()).not.toContain(MARCADOR);
      for (const dato of ["11.111.111-1", "persona@ejemplo.cl", "ART001", "98765432", '"Authorization"', '"variables"', '"body"']) expect(texto).not.toContain(dato);
      const doc = JSON.parse(texto);
      expect(doc.totalPasos).toBe(3);
      expect(doc.pasos.map((p: { camino: string }) => p.camino)).toEqual(["enlace_sin_palabra_conocida", "Ventas", "/ventas/:id"]);
      expect(doc.marcos[0].campos).toEqual(["filtro", "identificador", "oculto", "combo", "comentario", "<campo>"]);
      expect(doc.marcos[0].parametros).toEqual(["WCE"]);
      expect(doc.marcos[0].ruta).toMatch(/\/sistema\/:id\/:id$/);
      expect(doc.red).toContainEqual({ metodo: "POST", url: expect.stringMatching(/\/graphql$/), operationName: "ListarDocumentos", repeticiones: 1 });
    } finally { await e.cerrar(); }
  }, 60_000);

  it("mantiene la escucha tras una recarga y en una pestaña nueva del mock", async () => {
    const e = await montarContraMock();
    const out = capturar();
    try {
      const codigo = await correrGrabacion(e.montaje.config, {
        salida: out.stream, errores: out.stream, crearMontaje: () => e.montaje,
        pregunta: async () => {
          const p = await e.montaje.sesion.pagina();
          await p.reload();
          await Promise.all([p.waitForResponse((r) => r.url().includes("/graphql")), p.locator('a[href="#/inventario/articulos"]').click()]);
          const ctx = await e.montaje.sesion.navegador();
          const nueva = await ctx.newPage();
          await nueva.goto(new URL("/erp", await e.montaje.urlBase()).href);
          await nueva.locator('a[href="#/ventas/documentos"]').click();
          await expect.poll(() => nueva.locator("table").count()).toBe(1);
          return "grabar";
        },
      });
      expect(codigo, out.texto()).toBe(0);
      const dir = path.join(e.montaje.config.rutas.dir, "grabaciones");
      const archivos = await fs.readdir(dir);
      const doc = JSON.parse(await fs.readFile(path.join(dir, archivos[0]!), "utf8"));
      expect(doc.pasos.map((p: { camino: string }) => p.camino)).toEqual(["/inventario/:id", "/ventas/:id"]);
      expect(doc.red.some((r: { operationName?: string }) => r.operationName)).toBe(true);
    } finally { await e.cerrar(); }
  }, 60_000);

  it("alcanzar el tope desde el listener permite guardar truncado", async () => {
    const e = await montarContraMock();
    const out = capturar();
    try {
      const codigo = await correrGrabacion(e.montaje.config, {
        salida: out.stream, errores: out.stream, crearMontaje: () => e.montaje,
        pregunta: async () => {
          const ctx = await e.montaje.sesion.navegador();
          const emisor = ctx as unknown as { emit(evento: string, request: unknown): boolean };
          // Eventos controlados del contexto del mock; nunca se envía una request artificial al ERP.
          for (let i = 0; i < TOPE_REQUESTS_GRABACION; i++) {
            emisor.emit("request", { resourceType: () => "fetch", method: () => "GET", url: () => "http://127.0.0.1/graphql", postData: () => JSON.stringify({ operationName: i % 2 ? "ListarDocumentos" : "BuscarArticulos" }) });
          }
          return "grabar";
        },
      });
      expect(codigo).toBe(0);
      expect(out.texto()).toContain("TOPE_REQUESTS_GRABACION");
      const dir = path.join(e.montaje.config.rutas.dir, "grabaciones");
      const archivos = await fs.readdir(dir);
      const doc = JSON.parse(await fs.readFile(path.join(dir, archivos[0]!), "utf8"));
      expect(doc.truncado).toBe(true);
      expect(doc.red).toHaveLength(TOPE_REQUESTS_GRABACION);
    } finally { await e.cerrar(); }
  }, 60_000);
});
