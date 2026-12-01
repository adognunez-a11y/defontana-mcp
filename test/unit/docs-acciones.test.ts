/**
 * `docs/acciones.md` se genera desde el registro: si alguien cambia una acción
 * (nombre, descripción, esquema…) y no regenera el archivo, este test falla.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { acciones } from "../../src/acciones/index.js";
import { definirAccion } from "../../src/nucleo/accion.js";
import { ENCABEZADO, generarDocsAcciones } from "../../src/docs/acciones.js";

const RAIZ = path.resolve(import.meta.dirname, "../..");
const ARCHIVO = path.join(RAIZ, "docs/acciones.md");

describe("docs/acciones.md", () => {
  it("está al día con el registro", () => {
    const esperado = generarDocsAcciones(acciones);
    const actual = fs.existsSync(ARCHIVO) ? fs.readFileSync(ARCHIVO, "utf8") : "";
    // Mensaje explícito: el diff completo del markdown es ruido.
    if (actual !== esperado) {
      expect.fail("docs/acciones.md está desactualizado: corre npm run docs:acciones y versiona el resultado");
    }
  });

  it("es determinista e independiente del orden del registro", () => {
    const a = generarDocsAcciones(acciones);
    expect(generarDocsAcciones([...acciones].reverse())).toBe(a);
    expect(a.startsWith(ENCABEZADO)).toBe(true);
    expect(a).not.toMatch(/\b20\d\d-\d\d-\d\dT/); // sin marcas de tiempo
  });

  it("documenta cada acción con metadatos, parámetros, salida y ejemplos", () => {
    const md = generarDocsAcciones(acciones);
    for (const a of acciones) {
      expect(md).toContain(`## \`${a.nombre}\``);
      expect(md).toContain(a.titulo);
      expect(md).toContain(`| Pantalla | ${a.pantalla.replace(/\|/g, "\\|")} |`);
      for (const campo of Object.keys((a.entrada as z.ZodObject).shape)) expect(md).toContain(`| \`${campo}\` |`);
      expect(md).toContain(`defontana-mcp run ${a.nombre} --json`);
      expect(md).toContain(`"name": "${a.nombre}"`);
    }
  });

  it("renderiza tipo, requerido, default, enum y ejemplo CLI con flags", () => {
    const accion = definirAccion({
      nombre: "prueba_docs_demo",
      titulo: "Demo | docs",
      descripcion: "Solo para el test.",
      dominio: "prueba",
      modo: "lectura",
      generacion: "asp",
      pantalla: "Prueba › Docs",
      entrada: z.object({
        texto: z.string().min(2).describe("Texto a buscar"),
        tipo: z.enum(["a", "b"]).default("a").describe("Tipo"),
        todo: z.boolean().default(false).describe("Incluir todo"),
      }),
      salida: z.object({ filas: z.array(z.string()).describe("Filas"), truncado: z.boolean().describe("Si cortó") }),
      ejemplos: [{ entrada: { texto: "perno x", todo: true }, descripcion: "Ejemplo" }],
      ejecutar: async () => ({ filas: [], truncado: false }),
    });
    const md = generarDocsAcciones([accion]);
    expect(md).toContain("| `texto` | string | sí | Texto a buscar | largo ≥ 2 |");
    expect(md).toContain("| `tipo` | string | no | Tipo | default `a`; uno de `a`, `b` |");
    expect(md).toContain("| `filas` | array<string> | sí | Filas |");
    expect(md).toContain("Demo \\| docs");
    expect(md).toContain("defontana-mcp prueba_docs_demo --texto 'perno x' --todo");
  });
});
