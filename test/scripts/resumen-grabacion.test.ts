import { describe, expect, it } from "vitest";
import { Writable } from "node:stream";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { main, resumirTraza } from "../../scripts/resumen-traza.mjs";

function capturar() {
  let salida = "";
  let errores = "";
  const out = new Writable({ write(c, _e, cb) { salida += c.toString(); cb(); } });
  const err = new Writable({ write(c, _e, cb) { errores += c.toString(); cb(); } });
  return { out, err, leer: () => salida, leerErrores: () => errores };
}

describe("resumen de grabación manual", () => {
  it("reconoce formato real y presenta camino, palabras y conteos seguros", () => {
    const json = JSON.stringify({ formato: 1, pasos: [{ camino: "/ventas/:id", cadena: ["Ventas", "Documentos"] }], totalPasos: 1, duracionMs: 100, descartes: 0, marcosOmitidos: 0, truncado: false, marcos: [{ ruta: "https://<host>/sistema/:id", campos: ["marcadorejemplo"] }], red: [{ metodo: "POST", url: "https://<host>/graphql", repeticiones: 2 }] });
    const salida = resumirTraza(json);
    expect(salida).toContain("/ventas/:id");
    expect(salida).toContain("Ventas > Documentos");
    expect(salida).toContain("pasos=1");
    expect(salida).toContain("requests=2");
    expect(salida).not.toContain("marcadorejemplo");
  });
  it("omite entradas hostiles en todos los canales", () => {
    const marcador = "marcadorejemplo";
    const malos = [marcador, `/ventas/${marcador}`, `/ventas/%${marcador}`, `/ventas/${marcador}?dato`, `/ventas/#${marcador}`, `https://usuario:${marcador}@ejemplo.cl/ventas`, "/ventas/а", "/ventas/\u001b[31m", "/constructor", "/__proto__"];
    const doc = { formato: 1, pasos: malos.map((camino) => ({ camino, cadena: [marcador, "Ventas", "constructor"] })),
      totalPasos: Number.MAX_VALUE, duracionMs: marcador, descartes: -1, marcosOmitidos: 1.1, truncado: marcador,
      marcos: [{ ruta: marcador, campos: [marcador], parametros: [marcador] }],
      red: [{ metodo: marcador, url: marcador, operationName: marcador, repeticiones: Number.MAX_VALUE }],
      ["__proto__"]: { marcador }, constructor: marcador };
    const salida = resumirTraza(JSON.stringify(doc));
    expect(salida).not.toContain(marcador);
    expect(salida).not.toContain("constructor");
    expect(salida).not.toContain("\u001b");
    expect(salida).toContain("pasos=0");
    expect(salida).toContain("requests=0");
    expect(salida).toContain("Ventas");
    expect(salida.match(/\(omitido\)/g)).toHaveLength(malos.length);
  });

  it("mantiene la semántica de última ocurrencia de JSON.parse para claves duplicadas", () => {
    const contenido = '{"formato":1,"pasos":[{"camino":"/ventas/marcadorejemplo","camino":"/ventas/:id","cadena":["marcadorejemplo"],"cadena":["Ventas","Documentos"]}],"marcos":[],"red":[]}';
    const salida = resumirTraza(contenido);

    expect(salida).toContain("- /ventas/:id | Ventas > Documentos");
    expect(salida).not.toContain("marcadorejemplo");
  });

  it("omite invisibles y conserva los límites exactos de cadena y camino", () => {
    const invisible = String.fromCharCode(0x200b);
    const palabraInvisible = `Ventas${invisible}`;
    const cadena32 = Array(32).fill("Ventas");
    const cadena33 = [...cadena32, "Inicio"];
    const camino256 = "/ventas".repeat(36) + "/:id";
    const camino257 = "/ventas".repeat(35) + "/erp".repeat(3);
    expect(camino256).toHaveLength(256);
    expect(camino257).toHaveLength(257);

    const entrada = (camino: string, cadena: string[]) => resumirTraza(JSON.stringify({
      formato: 1,
      pasos: [{ camino, cadena }],
      marcos: [],
      red: [],
    }));
    const exactos = entrada(camino256, cadena32);
    const sobre = entrada(camino257, cadena33);
    const conInvisible = entrada(`/ventas${invisible}`, [palabraInvisible]);

    expect(exactos).toContain(`- ${camino256} | ${cadena32.join(" > ")}`);
    expect(sobre).toContain(`- (omitido) | ${cadena32.join(" > ")}`);
    expect(sobre).not.toContain("Inicio");
    expect(conInvisible).toContain("- (omitido)");
    expect(conInvisible).not.toContain(invisible);
    expect(conInvisible).not.toContain(palabraInvisible);
  });

  it("acota arreglos, tamaños y rechaza JSON roto sin revelar contenido ni ruta", () => {
    const json = JSON.stringify({ formato: 1, pasos: Array.from({ length: 205 }, () => ({ camino: "/", cadena: [] })), marcos: Array(101).fill({}), red: Array(501).fill({}) });
    const salida = resumirTraza(json);
    expect(salida.match(/^- \/$/gm)).toHaveLength(200);
    expect(salida).toContain("(resumen limitado)");
    expect(() => resumirTraza("{" + "marcadorejemplo")).toThrow("no es JSON válido");
    expect(() => resumirTraza("x".repeat(1024 * 1024 + 1))).toThrow("demasiado grande");
    let capturada = ""; let errores = "";
    const err = new Writable({ write(c, _e, cb) { errores += c.toString(); cb(); } });
    const out = new Writable({ write(c, _e, cb) { capturada += c.toString(); cb(); } });
    expect(main(["/no-existe/marcadorejemplo"], out, err)).toBe(1);
    expect(capturada).toBe("");
    expect(errores).toBe("[resumen-traza] no se pudo leer el archivo o excede el límite.\n");
  });

  it("acepta el límite exacto de entrada y rechaza el byte siguiente por canales fijos", () => {
    const limite = 1024 * 1024;
    const prefijo = '{"formato":1,"pasos":[],"marcos":[],"red":[],"extra":"';
    const sufijo = '"}';
    const contenidoExacto = `${prefijo}${"x".repeat(limite - Buffer.byteLength(prefijo) - Buffer.byteLength(sufijo))}${sufijo}`;
    const contenidoExcesivo = `${contenidoExacto.slice(0, -2)}x"}`;
    expect(Buffer.byteLength(contenidoExacto, "utf8")).toBe(limite);
    expect(Buffer.byteLength(contenidoExcesivo, "utf8")).toBe(limite + 1);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "resumen-limite-"));
    const exacto = path.join(dir, "exacto.json");
    const excesivo = path.join(dir, "excesivo.json");
    try {
      fs.writeFileSync(exacto, contenidoExacto, "utf8");
      fs.writeFileSync(excesivo, contenidoExcesivo, "utf8");
      const a = capturar();
      expect(main([exacto], a.out, a.err)).toBe(0);
      expect(a.leer()).toBe(resumirTraza(contenidoExacto));
      expect(a.leerErrores()).toBe("");

      const b = capturar();
      expect(main([excesivo], b.out, b.err)).toBe(1);
      expect(b.leer()).toBe("");
      expect(b.leerErrores()).toBe("[resumen-traza] no se pudo leer el archivo o excede el límite.\n");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rechaza grabación malformada sin confundirla con traza", () => {
    expect(() => resumirTraza(JSON.stringify({ formato: 1, pasos: [], marcos: [], red: "marcadorejemplo" }))).toThrow("formato de grabación inválido");
  });

  it("rechaza la mezcla de grabación y acciones sin imprimir marcadores", () => {
    const contenido = JSON.stringify({ formato: 1, pasos: [], marcos: [], red: [], acciones: [{ accion: "marcadorejemplo", error: "marcadorejemplo" }] });
    expect(() => resumirTraza(contenido)).toThrow("formatos mezclados");
  });

  it("rechaza archivo grande, enlace simbólico y FIFO sin leerlos ni revelar ruta", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "resumen-ficticio-"));
    try {
      const grande = path.join(dir, "marcadorejemplo");
      fs.writeFileSync(grande, Buffer.alloc(1024 * 1024 + 1));
      const enlace = path.join(dir, "enlace"); fs.symlinkSync(grande, enlace);
      const fifo = path.join(dir, "fifo");
      if (process.platform !== "win32") expect(spawnSync("mkfifo", [fifo]).status).toBe(0);
      for (const ruta of process.platform === "win32" ? [grande] : [grande, enlace, fifo]) {
        let salida = ""; let errores = "";
        const err = new Writable({ write(c, _e, cb) { errores += c.toString(); cb(); } });
        const out = new Writable({ write(c, _e, cb) { salida += c.toString(); cb(); } });
        expect(main([ruta], out, err)).toBe(1);
        expect(salida).toBe("");
        expect(errores).not.toContain("marcadorejemplo");
        expect(errores).toBe("[resumen-traza] no se pudo leer el archivo o excede el límite.\n");
      }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

});
