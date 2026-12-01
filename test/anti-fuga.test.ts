/**
 * Anti-fuga: ningún fixture, snapshot ni archivo del mock puede traer datos
 * que parezcan reales.
 *
 * Recorre:
 * - `mock/**` (fixtures JSON y código del mock);
 * - cualquier carpeta `fixtures/` o archivo `*fixture*` dentro de `test/`;
 * - cualquier `__snapshots__/` del repo (fuera de node_modules, dist y .git).
 *
 * Falla ante:
 * - un RUT chileno (con o sin puntos) que no esté en RUT_PERMITIDOS;
 * - un correo que no termine en `@ejemplo.cl`;
 * - un ID numérico largo (10 dígitos o más) o un ID de API de 26 caracteres;
 * - una URL a un host que no sea 127.0.0.1, localhost o ejemplo.cl.
 *
 * NO agregues excepciones a estas listas para que pase un fixture: cambia el fixture.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = path.resolve(import.meta.dirname, "..");

/** RUT de dígitos repetidos, claramente ficticios. Normalizados sin puntos. */
export const RUT_PERMITIDOS = new Set([
  "11111111-1",
  "22222222-2",
  "33333333-3",
  "44444444-4",
  "88888888-8",
  "66666666-6",
  "77777777-7",
]);
const DOMINIO_CORREO = "@ejemplo.cl";
const HOSTS_PERMITIDOS = /^(127\.0\.0\.1|localhost|(.+\.)?ejemplo\.cl)$/i;

const RE_RUT = /\b\d{1,2}\.?\d{3}\.?\d{3}-[\dkK]\b/g;
const RE_CORREO = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const RE_ID_NUMERICO = /\b\d{10,}\b/g;
const RE_ID_API = /\b(?=[a-z0-9]*\d)(?=[a-z0-9]*[a-z])[a-z0-9]{26}\b/g;
const RE_URL = /\bhttps?:\/\/([^/\s"'`<>:]+)/g;

export interface Fuga {
  tipo: "rut" | "correo" | "id" | "host";
  valor: string;
}

const normalizarRut = (r: string) => r.replace(/\./g, "").toUpperCase();

/** Función pura: devuelve las fugas que encuentra en un texto. */
export function buscarFugas(texto: string): Fuga[] {
  const fugas: Fuga[] = [];
  for (const m of texto.matchAll(RE_RUT)) {
    if (!RUT_PERMITIDOS.has(normalizarRut(m[0]))) fugas.push({ tipo: "rut", valor: m[0] });
  }
  for (const m of texto.matchAll(RE_CORREO)) {
    if (!m[0].toLowerCase().endsWith(DOMINIO_CORREO)) fugas.push({ tipo: "correo", valor: m[0] });
  }
  for (const m of texto.matchAll(RE_ID_NUMERICO)) fugas.push({ tipo: "id", valor: m[0] });
  for (const m of texto.matchAll(RE_ID_API)) fugas.push({ tipo: "id", valor: m[0] });
  for (const m of texto.matchAll(RE_URL)) {
    if (!HOSTS_PERMITIDOS.test(m[1]!)) fugas.push({ tipo: "host", valor: m[1]! });
  }
  return fugas;
}

const IGNORAR = new Set(["node_modules", "dist", ".git", "coverage"]);

function recorrer(dir: string, dentro = false, salida: string[] = []): string[] {
  if (!fs.existsSync(dir)) return salida;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORAR.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) recorrer(p, dentro, salida);
    else if (dentro) salida.push(p);
  }
  return salida;
}

/** Todos los archivos que revisa el test (rutas absolutas). */
export function archivosRevisados(): string[] {
  const archivos = new Set<string>(recorrer(path.join(RAIZ, "mock"), true));
  const buscar = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (IGNORAR.has(e.name)) continue;
      const p = path.join(dir, e.name);
      const relTest = path.relative(path.join(RAIZ, "test"), p);
      const enTest = !relTest.startsWith("..");
      if (e.isDirectory()) {
        if (e.name === "__snapshots__" || (enTest && e.name === "fixtures")) recorrer(p, true).forEach((a) => archivos.add(a));
        else buscar(p);
      } else if (enTest && /fixture/i.test(e.name)) archivos.add(p);
    }
  };
  buscar(RAIZ);
  return [...archivos].filter((a) => !/\.(png|jpe?g|gif|webp|zip|ico)$/i.test(a)).sort();
}

describe("anti-fuga", () => {
  it("detecta fugas en un texto (la función de verdad atrapa datos no permitidos)", () => {
    // Se arman por partes para que este archivo no parezca una fuga a otras herramientas.
    const rutAjeno = ["12", "345", "678"].join(".") + "-5";
    const correoAjeno = "contacto" + "@" + "empresa-real.cl";
    const texto = `{"rut":"${rutAjeno}","correo":"${correoAjeno}","api":"https://` + `api.otra-empresa.com/x"}`;
    const fugas = buscarFugas(texto);
    expect(fugas).toEqual(
      expect.arrayContaining([
        { tipo: "rut", valor: rutAjeno },
        { tipo: "correo", valor: correoAjeno },
        { tipo: "host", valor: "api.otra-empresa.com" },
      ]),
    );
    // Sin puntos también.
    expect(buscarFugas("rut 12345678-5")).toEqual([{ tipo: "rut", valor: "12345678-5" }]);
    // IDs largos.
    expect(buscarFugas("id 1234567890123").map((f) => f.tipo)).toEqual(["id"]);
    expect(buscarFugas("api " + "abcdefghijklmnopqrstuvwx12").map((f) => f.tipo)).toEqual(["id"]);
  });

  it("no marca los valores permitidos", () => {
    expect(
      buscarFugas(
        '{"rut":"11.111.111-1","otro":"22222222-2","correo":"demo@ejemplo.cl","url":"http://127.0.0.1:3000/login","monto":1190000,"fecha":"2026-09-05"}',
      ),
    ).toEqual([]);
  });

  it("revisa los fixtures del mock (y encuentra al menos los de las 4 acciones)", () => {
    const archivos = archivosRevisados().map((a) => path.relative(RAIZ, a).replace(/\\/g, "/"));
    expect(archivos).toEqual(
      expect.arrayContaining([
        "mock/fixtures/empresa.json",
        "mock/fixtures/ventas/listar-facturas/documentos.json",
        "mock/fixtures/inventario/hipotesis-articulos/articulos.json",
        "mock/fixtures/contabilidad/consultar-saldos/balance.json",
        "mock/fixtures/reportes/exportar-reporte/libros.json",
        "mock/asp.ts",
      ]),
    );
  });

  it("ningún fixture, snapshot ni archivo del mock tiene datos no permitidos", () => {
    const problemas: string[] = [];
    for (const archivo of archivosRevisados()) {
      const texto = fs.readFileSync(archivo, "utf8");
      for (const f of buscarFugas(texto)) problemas.push(`${path.relative(RAIZ, archivo)}: ${f.tipo} "${f.valor}"`);
    }
    expect(problemas, "posibles datos reales en fixtures o snapshots").toEqual([]);
  });

  it("los fixtures del mock usan solo la empresa ficticia y terceros con 'Ejemplo' en el nombre", () => {
    const empresa = JSON.parse(fs.readFileSync(path.join(RAIZ, "mock/fixtures/empresa.json"), "utf8")) as {
      razonSocial: string;
      rut: string;
      fichas: Array<{ nombre: string }>;
    };
    expect(empresa.razonSocial).toBe("Comercial Ejemplo SpA");
    expect(empresa.rut).toBe("11.111.111-1");
    for (const f of empresa.fichas) expect(f.nombre).toContain("Ejemplo");
    const docs = JSON.parse(
      fs.readFileSync(path.join(RAIZ, "mock/fixtures/ventas/listar-facturas/documentos.json"), "utf8"),
    ) as { documentos: Array<{ nombreFicha: string }> };
    for (const d of docs.documentos) expect(d.nombreFicha).toContain("Ejemplo");
    const arts = JSON.parse(
      fs.readFileSync(path.join(RAIZ, "mock/fixtures/inventario/hipotesis-articulos/articulos.json"), "utf8"),
    ) as { articulos: Array<{ descripcion: string }> };
    for (const a of arts.articulos) expect(a.descripcion).toContain("Ejemplo");
    const balance = JSON.parse(
      fs.readFileSync(path.join(RAIZ, "mock/fixtures/contabilidad/consultar-saldos/balance.json"), "utf8"),
    ) as { cuentas: Array<{ nombre: string }> };
    for (const c of balance.cuentas) expect(c.nombre).toContain("Ejemplo");
    const libros = JSON.parse(fs.readFileSync(path.join(RAIZ, "mock/fixtures/reportes/exportar-reporte/libros.json"), "utf8")) as {
      documentos: Array<{ razonSocial: string; rut: string }>;
    };
    for (const d of libros.documentos) {
      expect(d.razonSocial).toContain("Ejemplo");
      expect(RUT_PERMITIDOS.has(d.rut.replace(/\./g, ""))).toBe(true);
    }
  });

  it("el balance ficticio cuadra: cada asiento tiene debe = haber", () => {
    const balance = JSON.parse(
      fs.readFileSync(path.join(RAIZ, "mock/fixtures/contabilidad/consultar-saldos/balance.json"), "utf8"),
    ) as { asientos: Array<{ lineas: Array<{ debe: number; haber: number }> }> };
    for (const a of balance.asientos) expect(a.lineas.reduce((s, l) => s + l.debe - l.haber, 0)).toBe(0);
  });
});
