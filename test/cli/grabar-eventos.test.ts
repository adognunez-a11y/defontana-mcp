import fs from "node:fs/promises";
import path from "node:path";
import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import { correrGrabacion } from "../../src/cli/comandos/comando-grabar.js";
import { montarContraMock } from "../ayudas/mock.js";

const capturar = () => {
  let texto = "";
  return { stream: new Writable({ write(c, _e, cb) { texto += c.toString(); cb(); } }), texto: () => texto };
};
async function documento(e: Awaited<ReturnType<typeof montarContraMock>>) {
  const dir = path.join(e.montaje.config.rutas.dir, "grabaciones");
  const archivos = await fs.readdir(dir);
  return fs.readFile(path.join(dir, archivos[0]!), "utf8");
}

describe("eventos y cargas de grabación", () => {
  it("ignora un clic sintético y conserva uno confiable de Playwright en el mock", async () => {
    const e = await montarContraMock(); const out = capturar();
    try {
      const codigo = await correrGrabacion(e.montaje.config, { salida: out.stream, errores: out.stream, crearMontaje: () => e.montaje,
        pregunta: async () => {
          const p = await e.montaje.sesion.pagina();
          await p.locator('a[href="#/inicio"]').dispatchEvent("click");
          await p.locator('a[href="#/inicio"]').click();
          return "grabar";
        },
      });
      expect(codigo, out.texto()).toBe(0);
      const doc = JSON.parse(await documento(e));
      expect(doc.totalPasos).toBe(1);
      expect(doc.descartes).toBe(0);
    } finally { await e.cerrar(); }
  }, 60_000);

  it("descarta cargas inválidas, las cuenta y permite seguir y guardar sin sus textos", async () => {
    const e = await montarContraMock(); const out = capturar();
    try {
      const codigo = await correrGrabacion(e.montaje.config, { salida: out.stream, errores: out.stream, crearMontaje: () => e.montaje,
        pregunta: async () => {
          const p = await e.montaje.sesion.pagina();
          await p.evaluate(async () => {
            const nombre = Object.getOwnPropertyNames(window).find((k) => k.startsWith("__grabacion_"))!;
            const enviar = (window as unknown as Record<string, (dato: unknown) => Promise<unknown>>)[nombre]!;
            for (const dato of [null, { href: 42, palabra: "Ventas", cadena: [] },
              { href: null, palabra: "ferreteria-ejemplo", cadena: [] },
              { href: null, palabra: "Ventas", cadena: ["juanito-prueba"] }]) await enviar(dato);
          });
          await p.locator('a[href="#/inicio"]').click();
          return "grabar";
        },
      });
      expect(codigo, out.texto()).toBe(0);
      const texto = await documento(e); const doc = JSON.parse(texto);
      expect(doc.totalPasos).toBe(1);
      expect(doc.descartes).toBe(4);
      expect(out.texto()).toContain("Cargas inválidas descartadas: 4");
      for (const nombre of ["ferreteria-ejemplo", "juanito-prueba"]) {
        expect(texto).not.toContain(nombre); expect(out.texto()).not.toContain(nombre);
      }
    } finally { await e.cerrar(); }
  }, 60_000);
});

it("detener la observación ignora funciones reemplazadas y eventos posteriores", async () => {
  const e = await montarContraMock();
  try {
    const ctx = await e.montaje.sesion.navegador();
    const pagina = await e.montaje.sesion.pagina();
    const { RegistroGrabacion } = await import("../../src/cli/comandos/grabar.js");
    const { observarGrabacion } = await import("../../src/cli/comandos/observador-grabacion.js");
    const registro = new RegistroGrabacion();
    let invocaciones = 0;
    await ctx.exposeBinding("avisarPrueba", () => { invocaciones++; });
    const detener = await observarGrabacion(ctx, registro, () => { throw new Error("fallo de observación"); });
    await pagina.evaluate(() => {
      const w = window as unknown as Record<string, unknown>;
      const limpiar = Object.keys(w).find((k) => k.startsWith("__limpiar_"));
      if (!limpiar) throw new Error("falta limpiador");
      w[limpiar] = () => (w.avisarPrueba as () => void)();
    });
    await detener();
    await pagina.locator('a[href="#/inicio"]').click();
    expect(invocaciones).toBe(0);
    expect(registro.documento().totalPasos).toBe(0);
  } finally { await e.cerrar(); }
}, 60_000);
