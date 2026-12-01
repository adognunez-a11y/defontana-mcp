/**
 * Servidor MCP por stdio: registra cada acción visible como tool.
 * stdout queda reservado a JSON-RPC; todo log va a stderr.
 */
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { AccionCualquiera } from "../nucleo/accion.js";
import type { Registro } from "../nucleo/registro.js";
import type { Ejecutor, Resultado } from "../nucleo/ejecutor.js";
import { APP, VERSION } from "../nucleo/config.js";

const CAMPO_CONFIRMACION = z
  .string()
  .optional()
  .describe(
    "Token de confirmación devuelto por una llamada previa con estado requiere_confirmacion. Solo enviarlo después de que el usuario aceptó el resumen.",
  );

export function aJsonSchema(esquema: z.ZodType, io: "input" | "output"): Record<string, unknown> {
  const js = z.toJSONSchema(esquema, { target: "draft-7", io, unrepresentable: "any" }) as Record<string, unknown>;
  delete js.$schema;
  return js;
}

export function definicionTool(a: AccionCualquiera): Tool {
  const entrada =
    a.modo === "escritura" ? (a.entrada as z.ZodObject).extend({ confirmacion: CAMPO_CONFIRMACION }) : a.entrada;
  const tool: Tool = {
    name: a.nombre,
    title: a.titulo,
    description: a.descripcion + (a.modo === "escritura" ? " [ESCRITURA: requiere confirmación explícita del usuario]" : ""),
    inputSchema: aJsonSchema(entrada, "input") as Tool["inputSchema"],
    annotations: {
      title: a.titulo,
      // Generar un informe no modifica datos, pero crea una operación en el ERP: no es "solo lectura"
      // para el cliente, y repetirla crea otra.
      readOnlyHint: a.modo === "lectura" && !a.generaEnErp,
      destructiveHint: a.modo === "escritura",
      ...(a.generaEnErp ? { idempotentHint: false } : {}),
      openWorldHint: true,
    },
  };
  // Solo lectura declara outputSchema: la escritura puede responder requiere_confirmacion.
  if (a.modo === "lectura") {
    const salida = aJsonSchema(a.salida, "output");
    if (salida.type === "object") tool.outputSchema = salida as Tool["outputSchema"];
  }
  return tool;
}

export function aResultadoMcp(r: Resultado) {
  if (r.estado === "error") {
    return { isError: true, content: [{ type: "text" as const, text: `${r.codigo}: ${r.mensaje}` }] };
  }
  if (r.estado === "requiere_confirmacion") {
    const { estado, resumen, token, expiraEn, instrucciones } = r;
    const estructurado = { estado, resumen, token, expiraEn, instrucciones };
    return {
      content: [{ type: "text" as const, text: JSON.stringify(estructurado, null, 2) }],
      structuredContent: estructurado,
    };
  }
  const datos = r.datos;
  const esObjeto = datos !== null && typeof datos === "object" && !Array.isArray(datos);
  return {
    content: [{ type: "text" as const, text: JSON.stringify(datos, null, 2) }],
    ...(esObjeto ? { structuredContent: datos as Record<string, unknown> } : {}),
  };
}

export function crearServidorMcp(registro: Registro, ejecutor: Ejecutor): Server {
  const servidor = new Server(
    { name: APP, version: VERSION },
    {
      capabilities: { tools: {} },
      instructions:
        "Herramientas para consultar Defontana con la sesión local del usuario. " +
        "Las acciones son de solo lectura salvo que el usuario habilite escrituras; " +
        "una escritura siempre devuelve primero un resumen que el usuario debe aceptar. " +
        "Si falta sesión, pide al usuario ejecutar `defontana-mcp login` en su terminal: nunca pidas la contraseña.",
    },
  );
  const tools = registro.visibles().map(definicionTool);
  servidor.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
  servidor.setRequestHandler(CallToolRequestSchema, async (req, extra) => {
    const r = await ejecutor.ejecutar(req.params.name, req.params.arguments ?? {}, { senal: extra.signal });
    return aResultadoMcp(r);
  });
  return servidor;
}

export async function iniciarServidorStdio(registro: Registro, ejecutor: Ejecutor, alCerrar: () => Promise<void>) {
  const servidor = crearServidorMcp(registro, ejecutor);
  const transporte = new StdioServerTransport();
  let cerrando = false;
  const cerrar = async () => {
    if (cerrando) return;
    cerrando = true;
    await alCerrar().catch(() => undefined);
    await servidor.close().catch(() => undefined);
    process.exit(0);
  };
  servidor.onclose = () => void cerrar();
  process.stdin.on("end", () => void cerrar());
  process.on("SIGINT", () => void cerrar());
  process.on("SIGTERM", () => void cerrar());
  await servidor.connect(transporte);
}
