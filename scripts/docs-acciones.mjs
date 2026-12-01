#!/usr/bin/env node
/**
 * Escribe `docs/acciones.md` desde el registro compilado (`dist/`).
 * Uso: `npm run docs:acciones` (compila antes). No editar el .md a mano.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const desdeDist = (rel) => import(pathToFileURL(path.join(raiz, "dist", rel)).href);
const { acciones } = await desdeDist("acciones/index.js");
const { generarDocsAcciones } = await desdeDist("docs/acciones.js");

const destino = path.join(raiz, "docs/acciones.md");
fs.mkdirSync(path.dirname(destino), { recursive: true });
fs.writeFileSync(destino, generarDocsAcciones(acciones));
console.error(`docs/acciones.md: ${acciones.length} acciones`);
