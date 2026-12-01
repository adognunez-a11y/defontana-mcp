import fs from "node:fs/promises";
import path from "node:path";
import { Writable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import * as reductores from "../../src/cli/comandos/grabar.js";
import { correrGrabacion } from "../../src/cli/comandos/comando-grabar.js";
import { montarContraMock } from "../ayudas/mock.js";

describe("fallos aislados de marcos", () => {
  it("omite el marco que lanza y guarda el formulario sano sin publicar el error", async () => {
    const e = await montarContraMock(); let texto = "";
    const out = new Writable({ write(c, _e, cb) { texto += c.toString(); cb(); } });
    let restaurar: (() => void) | undefined;
    try {
      await e.montaje.sesion.ir("#/contabilidad/balance");
      const p = await e.montaje.sesion.pagina();
      await expect.poll(() => p.frames().some((f) => f.url().includes("/sistema/"))).toBe(true);
      await p.frames().find((f) => f.url().includes("/sistema/"))!.waitForSelector("form");
      const original = reductores.reducirMarcoAsp;
      const espia = vi.spyOn(reductores, "reducirMarcoAsp").mockImplementation(async (marco) => {
        if (marco === p.mainFrame()) throw new Error("marco-navegando-juanito-prueba");
        return original(marco);
      });
      restaurar = () => espia.mockRestore();
      expect(await correrGrabacion(e.montaje.config, { salida: out, errores: out, crearMontaje: () => e.montaje, pregunta: async () => "grabar" }), texto).toBe(0);
      const dir = path.join(e.montaje.config.rutas.dir, "grabaciones");
      const archivos = await fs.readdir(dir);
      expect(archivos).toHaveLength(1);
      const contenido = await fs.readFile(path.join(dir, archivos[0]!), "utf8");
      const doc = JSON.parse(contenido);
      expect(doc.marcos).toHaveLength(1);
      expect(doc.marcosOmitidos).toBe(1);
      expect(doc.marcos[0].campos).toContain("MesIni");
      expect(texto).toContain("se omitió");
      expect(texto + contenido).not.toContain("marco-navegando-juanito-prueba");
    } finally { restaurar?.(); await e.cerrar(); }
  }, 60_000);
});

it("cuenta omisiones acumuladas sin conservar detalles de los errores", () => {
  const registro = new reductores.RegistroGrabacion();
  expect(registro.documento().marcosOmitidos).toBe(0);
  registro.omitirMarco(); registro.omitirMarco();
  expect(registro.documento().marcosOmitidos).toBe(2);
});
