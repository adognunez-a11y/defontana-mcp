import fs from "node:fs/promises";
import path from "node:path";
import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import { correrGrabacion, TOPE_MARCOS_GRABACION } from "../../src/cli/comandos/comando-grabar.js";
import { TOPE_PASOS_GRABACION, TOPE_REQUESTS_GRABACION } from "../../src/cli/comandos/grabar.js";
import { montarContraMock } from "../ayudas/mock.js";

const capturar = () => {
  let texto = "";
  return { stream: new Writable({ write(c, _e, cb) { texto += c.toString(); cb(); } }), texto: () => texto };
};
const evento = (tipo: string, operacion = "ListarDocumentos", metodo = "GET") => ({
  resourceType: () => tipo, method: () => metodo, url: () => "http://localhost/graphql",
  postData: () => JSON.stringify({ operationName: operacion }),
});
const emisor = (ctx: unknown) => ctx as { emit(evento: string, dato: unknown): boolean };
async function leer(e: Awaited<ReturnType<typeof montarContraMock>>) {
  const dir = path.join(e.montaje.config.rutas.dir, "grabaciones");
  const archivos = await fs.readdir(dir);
  expect(archivos).toHaveLength(1);
  return JSON.parse(await fs.readFile(path.join(dir, archivos[0]!), "utf8"));
}

describe("topes conservan la grabación", () => {
  it("600 imágenes/fuentes/estilos/terceros no consumen cupo; solo xhr/fetch/document y duplicados contados", async () => {
    const e = await montarContraMock(); const out = capturar();
    try {
      const codigo = await correrGrabacion(e.montaje.config, { salida: out.stream, errores: out.stream, crearMontaje: () => e.montaje,
        pregunta: async () => {
          const ctx = emisor(await e.montaje.sesion.navegador());
          const tipos = ["image", "font", "stylesheet", "script", "media", "other"];
          for (let i = 0; i < 600; i++) ctx.emit("request", evento(tipos[i % tipos.length]!));
          for (let i = 0; i < 20; i++) ctx.emit("request", evento("fetch"));
          ctx.emit("request", evento("xhr"));
          ctx.emit("request", evento("document", "BuscarArticulos"));
          ctx.emit("request", evento("fetch"));
          return "grabar";
        },
      });
      expect(codigo, out.texto()).toBe(0);
      const doc = await leer(e);
      expect(doc.truncado).toBe(false);
      expect(doc.red.map((r: { repeticiones: number }) => r.repeticiones)).toEqual([21, 1, 1]);
    } finally { await e.cerrar(); }
  }, 60_000);

  it("superar el tope de requests permite guardar lo anterior", async () => {
    const e = await montarContraMock(); const out = capturar();
    try {
      const codigo = await correrGrabacion(e.montaje.config, { salida: out.stream, errores: out.stream, crearMontaje: () => e.montaje,
        pregunta: async () => {
          const ctx = emisor(await e.montaje.sesion.navegador());
          for (let i = 0; i <= TOPE_REQUESTS_GRABACION; i++) ctx.emit("request", evento("xhr", i % 2 ? "ListarDocumentos" : "BuscarArticulos"));
          return "grabar";
        },
      });
      expect(codigo, out.texto()).toBe(0);
      const doc = await leer(e);
      expect(doc.truncado).toBe(true);
      expect(doc.red).toHaveLength(TOPE_REQUESTS_GRABACION);
      expect(doc.red[0].operationName).toBe("BuscarArticulos");
      expect(out.texto()).toContain("puedes guardar");
    } finally { await e.cerrar(); }
  }, 60_000);

  it("superar el tope de pasos permite guardar el camino acumulado", async () => {
    const e = await montarContraMock(); const out = capturar();
    try {
      const codigo = await correrGrabacion(e.montaje.config, { salida: out.stream, errores: out.stream, crearMontaje: () => e.montaje,
        pregunta: async () => {
          const p = await e.montaje.sesion.pagina();
          for (let i = 0; i <= TOPE_PASOS_GRABACION; i++) await p.locator('a[href="#/inicio"]').click();
          return "grabar";
        },
      });
      expect(codigo, out.texto()).toBe(0);
      const doc = await leer(e);
      expect(doc.truncado).toBe(true);
      expect(doc.pasos).toHaveLength(TOPE_PASOS_GRABACION);
      expect(doc.pasos[0].camino).toBe("/:id");
    } finally { await e.cerrar(); }
  }, 60_000);

  it("superar el tope de marcos guarda los anteriores, sin crecer indefinidamente", async () => {
    const e = await montarContraMock(); const out = capturar(); let preguntas = 0;
    try {
      await e.montaje.sesion.ir("#/contabilidad/balance");
      const p = await e.montaje.sesion.pagina();
      await expect.poll(() => p.frames().some((f) => f.url().includes("/sistema/"))).toBe(true);
      await p.frames().find((f) => f.url().includes("/sistema/"))!.waitForSelector("form");
      const codigo = await correrGrabacion(e.montaje.config, { salida: out.stream, errores: out.stream, crearMontaje: () => e.montaje,
        pregunta: async () => preguntas++ <= TOPE_MARCOS_GRABACION ? "sí" : "grabar",
      });
      expect(codigo, out.texto()).toBe(0);
      const doc = await leer(e);
      expect(doc.truncado).toBe(true);
      expect(doc.marcos).toHaveLength(TOPE_MARCOS_GRABACION);
      expect(doc.marcos[0].campos).toContain("MesIni");
      expect(doc.marcos.at(-1).campos).toContain("MesIni");
    } finally { await e.cerrar(); }
  }, 60_000);
});
