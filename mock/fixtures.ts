/**
 * Lectura de fixtures del mock. Viven en `mock/fixtures/` (y se copian a
 * `dist/mock/fixtures/` en `npm run build`), siempre junto a este módulo.
 * Todos son FICTICIOS y escritos a mano: `test/anti-fuga.test.ts` los revisa.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DIR_FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");

const cache = new Map<string, unknown>();

/** Lee y cachea `mock/fixtures/<rel>` (JSON). */
export function leerFixture<T>(rel: string): T {
  if (!cache.has(rel)) {
    const archivo = path.join(DIR_FIXTURES, rel);
    cache.set(rel, JSON.parse(fs.readFileSync(archivo, "utf8")));
  }
  return cache.get(rel) as T;
}

export interface Empresa {
  razonSocial: string;
  rut: string;
  usuario: { nombre: string; correo: string };
}

export function empresa(): Empresa {
  return leerFixture<Empresa>("empresa.json");
}

/** "22.222.222-2" → "22222222-2" (para comparar RUT con o sin puntos). */
export function normalizarRut(rut: string): string {
  const limpio = rut.replace(/[.\s]/g, "").toUpperCase();
  return limpio.includes("-") ? limpio : `${limpio.slice(0, -1)}-${limpio.slice(-1)}`;
}

/** Minúsculas y sin tildes, para búsquedas de texto. */
export function normalizarTexto(t: string): string {
  return t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}
