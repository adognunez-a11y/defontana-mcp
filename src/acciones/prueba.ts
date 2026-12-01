/**
 * Acciones de PRUEBA. No tocan Defontana ni el navegador.
 * Solo se registran con `--entorno mock` y `DEFONTANA_MCP_ACCIONES_PRUEBA=1`
 * (lo verifica `resolverConfiguracion`). Sirven para probar el núcleo, el
 * modo solo lectura y la confirmación de escrituras (§5.4, §5.5).
 */
import { z } from "zod";
import { definirAccion, type AccionCualquiera } from "../nucleo/accion.js";

/** Estado en memoria de la escritura de prueba, para verificar que no se ejecuta sin token. */
export const estadoPrueba = { notas: [] as string[] };

export const pruebaEco = definirAccion({
  nombre: "prueba_eco",
  titulo: "Eco de prueba",
  descripcion: "Acción de prueba de solo lectura: devuelve el texto recibido. No toca Defontana.",
  dominio: "prueba",
  modo: "lectura",
  generacion: "rest-serverless",
  pantalla: "(ninguna)",
  entrada: z.object({
    texto: z.string().min(1).max(200).describe("Texto a devolver"),
    veces: z.number().int().min(1).max(5).default(1).describe("Cuántas veces repetirlo"),
  }),
  salida: z.object({ eco: z.array(z.string()), truncado: z.boolean() }),
  async ejecutar(_ctx, { texto, veces }) {
    return { eco: Array.from({ length: veces }, () => texto), truncado: false };
  },
});

export const pruebaEscribirNota = definirAccion({
  nombre: "prueba_escribir_nota",
  titulo: "Escribir nota de prueba",
  descripcion:
    "Acción de ESCRITURA de prueba: agrega una nota en memoria del proceso. Requiere confirmación. No toca Defontana.",
  dominio: "prueba",
  modo: "escritura",
  generacion: "rest-serverless",
  pantalla: "(ninguna)",
  entrada: z.object({ nota: z.string().min(1).max(200).describe("Texto de la nota") }),
  salida: z.object({ guardada: z.boolean(), total: z.number().int() }),
  async resumir(_ctx, { nota }) {
    return {
      operacion: `Agregar la nota de prueba "${nota}"`,
      efectos: ["Agrega una nota en la memoria del proceso de prueba"],
      reversible: true,
    };
  },
  async ejecutar(_ctx, { nota }) {
    estadoPrueba.notas.push(nota);
    return { guardada: true, total: estadoPrueba.notas.length };
  },
});

export const accionesDePrueba: AccionCualquiera[] = [pruebaEco, pruebaEscribirNota];
