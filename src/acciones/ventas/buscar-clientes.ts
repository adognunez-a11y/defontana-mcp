/**
 * ventas_buscar_clientes: clientes por código, RUT o parte del nombre (etapa 2, entrega 2A).
 * Fuente: `getClientes` de la API de inventario (`docs/ficha-ventas.md`), que no filtra por texto:
 * se recorre la cartera y se filtra acá, igual que `inventario_buscar_productos`.
 */
import { z } from "zod";
import { definirAccion } from "../../nucleo/accion.js";
import { capturarInventario, PANTALLA_INVENTARIO } from "../inventario/buscar-productos.js";
import { ClienteSalida, type ClienteErp, filtrarClientes, MAX_CLIENTES, recorrerClientes, TextoCliente } from "./comun.js";

export default definirAccion({
  nombre: "ventas_buscar_clientes",
  titulo: "Buscar clientes",
  descripcion:
    "Busca clientes por código, RUT o parte del nombre (sin importar tildes ni mayúsculas) y devuelve código, nombre y RUT. " +
    "Úsala para \"¿cuál es el código de la ferretería Los Andes?\" o para saber qué cliente es un RUT. Si el texto es un código " +
    "o un RUT exacto devuelve solo ese cliente; si no, todos los nombres que contienen todas las palabras. " +
    "El ERP no filtra clientes por texto: recorre la cartera completa (puede tardar con muchos clientes). Solo lectura.",
  dominio: "ventas",
  modo: "lectura",
  generacion: "angular-graphql",
  pantalla: PANTALLA_INVENTARIO,
  entrada: z.object({
    texto: TextoCliente,
    limite: z.number().int().min(1).max(200).default(20).describe("Máximo de clientes a devolver (1-200)"),
  }),
  salida: z.object({
    clientes: z.array(ClienteSalida).describe("Clientes que calzan, en el orden del ERP"),
    totalCoincidencias: z.number().describe("Cuántos clientes calzan en total (puede ser más que los devueltos)"),
    truncado: z.boolean().describe("true si había más coincidencias que el límite"),
    carteraIncompleta: z
      .boolean()
      .describe(`true si la cartera tenía más de ${MAX_CLIENTES} clientes y no se leyó entera: puede faltar alguno`),
  }),
  ejemplos: [
    { entrada: { texto: "los andes" }, descripcion: "Clientes cuyo nombre contiene \"los andes\"" },
    { entrada: { texto: "22.222.222-2" }, descripcion: "Qué cliente tiene este RUT" },
  ],
  entradaVerificacion: { texto: "ejemplo", limite: 5 },
  timeoutMs: 300_000,
  async ejecutar(ctx, { texto, limite }) {
    const tope = Math.min(limite, ctx.maxFilas);
    const { cl } = await capturarInventario(ctx, { cl: true });
    const todos: ClienteErp[] = [];
    const { incompleto } = await recorrerClientes(cl!, (c) => todos.push(c));
    const calzan = filtrarClientes(todos, texto);
    return {
      clientes: calzan.slice(0, tope).map((c) => ({ codigo: c.codigo, nombre: c.nombre, ...(c.rut ? { rut: c.rut } : {}) })),
      totalCoincidencias: calzan.length,
      truncado: calzan.length > tope,
      carteraIncompleta: incompleto,
    };
  },
});
