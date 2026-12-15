import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { acciones, accionesDePrueba } from "../../src/acciones/index.js";
import { accionesReserva } from "../ayudas/reserva/index.js";
import { definirAccion, PATRON_NOMBRE } from "../../src/nucleo/accion.js";
import { CAMPOS_IDENTIDAD_ASP, PANTALLAS_CONOCIDAS } from "../../src/nucleo/pantallas.js";
import { crearRegistro } from "../../src/nucleo/registro.js";

const RAIZ = path.resolve(import.meta.dirname, "../..");
const DIR_ACCIONES = path.join(RAIZ, "src/acciones");

function archivosDeAcciones(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return archivosDeAcciones(p);
    return e.name.endsWith(".ts") ? [p] : [];
  });
}

const base = {
  titulo: "t",
  descripcion: "d",
  dominio: "prueba" as const,
  generacion: "asp" as const,
  pantalla: "x",
  entrada: z.object({}),
  salida: z.object({}),
  ejecutar: async () => ({}),
};

describe("registro de acciones", () => {
  it("todas las acciones del índice tienen nombre válido y único", () => {
    const todas = [...acciones, ...accionesDePrueba];
    for (const a of todas) expect(a.nombre).toMatch(PATRON_NOMBRE);
    expect(new Set(todas.map((a) => a.nombre)).size).toBe(todas.length);
    expect(() => crearRegistro(todas)).not.toThrow();
  });

  it("cada archivo de src/acciones/** está importado en el índice", () => {
    const indice = fs.readFileSync(path.join(DIR_ACCIONES, "index.ts"), "utf8");
    for (const archivo of archivosDeAcciones(DIR_ACCIONES)) {
      if (archivo.endsWith("index.ts")) continue;
      // Módulos de apoyo sin acción propia (p. ej. el flujo común de Mis Informes) no se registran.
      if (!/export default definirAccion\(/.test(fs.readFileSync(archivo, "utf8"))) continue;
      const rel = "./" + path.relative(DIR_ACCIONES, archivo).replace(/\\/g, "/").replace(/\.ts$/, ".js");
      expect(indice, `falta registrar ${rel} en src/acciones/index.ts`).toContain(`"${rel}"`);
    }
  });

  it("la v1.1 no registra acciones ASP ni que usen descargas (inventario y ventas por GraphQL)", () => {
    expect(acciones.filter((a) => a.generacion === "asp")).toEqual([]);
    expect(acciones.every((a) => a.dominio === "inventario" || a.dominio === "ventas")).toBe(true);
    for (const archivo of fs.readdirSync(path.join(RAIZ, "src/acciones"), { recursive: true }) as string[]) {
      if (!archivo.endsWith(".ts") || archivo === "prueba.ts") continue;
      const codigo = fs.readFileSync(path.join(RAIZ, "src/acciones", archivo), "utf8");
      expect(codigo, archivo).not.toMatch(/ctx\.(asp|descargas)\b/);
    }
  });

  it("toda pantalla ASP (acciones en reserva) declara una firma de identidad no vacía", () => {
    const asp = accionesReserva.filter((a) => a.generacion === "asp");
    expect(asp.length).toBeGreaterThan(0);
    for (const accion of asp) {
      const hashes = PANTALLAS_CONOCIDAS[accion.pantalla];
      expect(hashes, `pantalla ASP no registrada: ${accion.pantalla}`).toBeDefined();
      expect(hashes!.length).toBeGreaterThan(0);
      for (const hash of hashes!) {
        expect(CAMPOS_IDENTIDAD_ASP[hash], `falta firma ASP para ${hash}`).toBeDefined();
        expect(CAMPOS_IDENTIDAD_ASP[hash]!.length).toBeGreaterThan(0);
      }
    }
  });

  it("rechaza nombres inválidos, repetidos y escrituras sin resumir()", () => {
    const ok = definirAccion({ ...base, nombre: "prueba_ok", modo: "lectura" });
    expect(() => crearRegistro([{ ...ok, nombre: "MalNombre" }])).toThrow(/inválido/);
    expect(() => crearRegistro([ok, ok])).toThrow(/repetida/);
    expect(() => crearRegistro([{ ...ok, nombre: "prueba_esc", modo: "escritura" }])).toThrow(/resumir/);
    expect(() => crearRegistro([{ ...ok, entrada: z.object({ confirmacion: z.string() }) }])).toThrow(/reservado/);
  });

  it("las escrituras solo son visibles si están en la lista blanca", () => {
    const r1 = crearRegistro(accionesDePrueba);
    expect(r1.visibles().map((a) => a.nombre)).toEqual(["prueba_eco"]);
    expect(r1.buscar("prueba_escribir_nota")).toBeUndefined();
    const r2 = crearRegistro(accionesDePrueba, { permitirEscritura: ["prueba_escribir_nota"] });
    expect(r2.visibles().map((a) => a.nombre)).toEqual(["prueba_eco", "prueba_escribir_nota"]);
    expect(() => crearRegistro(accionesDePrueba, { permitirEscritura: ["no_existe"] })).toThrow(/no existe/);
    expect(() => crearRegistro(accionesDePrueba, { permitirEscritura: ["prueba_eco"] })).toThrow(/no es de escritura/);
  });
});
