/**
 * Protocolo MCP con un cliente REAL del SDK por stdio contra el entrypoint
 * compilado (`dist/cli/index.js mcp --entorno mock`). Requiere `npm run build`.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { acciones } from "../../src/acciones/index.js";

const RAIZ = path.resolve(import.meta.dirname, "../..");
const CLI = path.join(RAIZ, "dist/cli/index.js");
/** La v1.1 publica inventario y la entrega 2A de Ventas: estas deben aparecer como tools. */
const ESPERADAS_P3 = ["inventario_buscar_productos", "ventas_buscar_clientes", "ventas_listar_cotizaciones", "ventas_listar_pedidos", "ventas_pedidos_en_riesgo"];
/** En reserva (hipótesis viejas o fuera de la entrega): no deben aparecer. */
const EN_RESERVA = ["ventas_listar_facturas", "contabilidad_consultar_saldos", "reportes_exportar_reporte"];

let dirConfig: string;

async function conectar(args: string[], env: Record<string, string> = {}) {
  const transporte = new StdioClientTransport({
    command: process.execPath,
    args: [CLI, "mcp", "--entorno", "mock", ...args],
    env: { ...(process.env as Record<string, string>), DEFONTANA_MCP_DIR: dirConfig, ...env },
    stderr: "pipe",
  });
  let stderr = "";
  transporte.stderr?.on("data", (d) => (stderr += d.toString()));
  const client = new Client({ name: "test-defontana-mcp", version: "0.0.0" });
  const errores: Error[] = [];
  client.onerror = (e) => errores.push(e);
  await client.connect(transporte);
  return { client, errores, stderr: () => stderr };
}

beforeAll(() => {
  if (!fs.existsSync(CLI)) throw new Error("Falta dist/cli/index.js: corre `npm run build` antes de `npm test`.");
  dirConfig = fs.mkdtempSync(path.join(os.tmpdir(), "defontana-mcp-mcp-"));
});
afterAll(() => fs.rmSync(dirConfig, { recursive: true, force: true }));

describe("servidor MCP por stdio", () => {
  it("tools/list sin acciones de prueba expone exactamente el registro real", async () => {
    const { client, errores } = await conectar([]);
    try {
      const { tools } = await client.listTools();
      const nombres = tools.map((t) => t.name).sort();
      expect(nombres).toEqual(acciones.filter((a) => a.modo === "lectura").map((a) => a.nombre).sort());
      // Las acciones del MVP deben estar siempre; una acción nueva no obliga a tocar este test.
      expect(nombres).toEqual(expect.arrayContaining(ESPERADAS_P3));
      for (const n of EN_RESERVA) expect(nombres).not.toContain(n);
      expect(nombres.every((n) => n.startsWith("inventario_") || n.startsWith("ventas_"))).toBe(true);
      for (const t of tools) {
        expect(t.description).toBeTruthy();
        expect(t.inputSchema.type).toBe("object");
      }
      expect(errores).toEqual([]);
    } finally {
      await client.close();
    }
  });

  it("tools/list expone las acciones de P3 y tools/call las ejecuta contra el mock (structuredContent)", async () => {
    const { client, errores } = await conectar([]);
    try {
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(ESPERADAS_P3));
      const inv = tools.find((t) => t.name === "inventario_buscar_productos")!;
      expect(inv.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
      // Los 8 informes generan una operación en el ERP: no se anuncian como solo lectura.
      const informes = tools.filter((t) => t.name.startsWith("inventario_informe_"));
      expect(informes).toHaveLength(8);
      for (const t of informes) {
        expect(t.annotations, t.name).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: false });
      }
      for (const t of tools.filter((x) => !x.name.startsWith("inventario_informe_"))) {
        expect(t.annotations?.readOnlyHint, t.name).toBe(true);
      }
      expect(inv.inputSchema).toMatchObject({
        type: "object",
        properties: { texto: { type: "string" }, conStockCero: { type: "boolean" }, limite: { type: "integer" } },
      });
      expect(inv.inputSchema.required).toEqual(["texto"]);
      expect(inv.outputSchema).toMatchObject({ type: "object" });

      const r = await client.callTool({ name: "inventario_buscar_productos", arguments: { texto: "perno", limite: 1 } });
      expect(r.isError).toBeFalsy();
      expect(r.structuredContent).toMatchObject({ articulos: [{ codigo: "ART-0001", stockTotal: 120 }], truncado: true });

      const fuera = await client.callTool({
        name: "ventas_listar_facturas",
        arguments: { tipo: "venta", desde: "2026-09-01", hasta: "2026-09-30" },
      });
      expect(fuera.isError).toBe(true);
      expect(errores).toEqual([]);
    } finally {
      await client.close();
    }
  }, 60_000);

  it("tools/list tiene nombre, descripción y JSON Schema; la escritura no aparece sin --permitir-escritura", async () => {
    const { client, errores, stderr } = await conectar([], { DEFONTANA_MCP_ACCIONES_PRUEBA: "1" });
    try {
      const { tools } = await client.listTools();
      const nombres = tools.map((t) => t.name);
      expect(nombres).toContain("prueba_eco");
      expect(nombres).not.toContain("prueba_escribir_nota");
      const eco = tools.find((t) => t.name === "prueba_eco")!;
      expect(eco.description).toMatch(/solo lectura/i);
      expect(eco.inputSchema).toMatchObject({
        type: "object",
        properties: { texto: { type: "string" }, veces: { type: "integer" } },
        required: ["texto"],
      });
      expect(eco.inputSchema).not.toHaveProperty("$schema");
      expect(eco.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
      expect(eco.outputSchema).toMatchObject({ type: "object" });

      const r = await client.callTool({ name: "prueba_eco", arguments: { texto: "hola", veces: 2 } });
      expect(r.isError).toBeFalsy();
      expect(r.structuredContent).toEqual({ eco: ["hola", "hola"], truncado: false });

      const inv = await client.callTool({ name: "prueba_eco", arguments: { texto: "" } });
      expect(inv.isError).toBe(true);

      const oculta = await client.callTool({ name: "prueba_escribir_nota", arguments: { nota: "x" } });
      expect(oculta.isError).toBe(true);
      expect(JSON.stringify(oculta.content)).toContain("no_existe");

      // stdout solo tuvo JSON-RPC: el cliente no reportó líneas inválidas; los logs fueron a stderr.
      expect(errores).toEqual([]);
      expect(stderr()).toContain("[defontana-mcp]");
    } finally {
      await client.close();
    }
  });

  it("con --permitir-escritura devuelve requiere_confirmacion y solo ejecuta con el token, una vez", async () => {
    const { client, errores } = await conectar(["--permitir-escritura", "prueba_escribir_nota"], {
      DEFONTANA_MCP_ACCIONES_PRUEBA: "1",
    });
    try {
      const { tools } = await client.listTools();
      const esc = tools.find((t) => t.name === "prueba_escribir_nota");
      expect(esc).toBeDefined();
      expect(esc!.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
      expect(esc!.inputSchema.properties).toHaveProperty("confirmacion");

      const r1 = await client.callTool({ name: "prueba_escribir_nota", arguments: { nota: "Nota Ejemplo" } });
      expect(r1.isError).toBeFalsy();
      const s1 = r1.structuredContent as { estado: string; token: string; resumen: { operacion: string }; expiraEn: string };
      expect(s1.estado).toBe("requiere_confirmacion");
      expect(s1.resumen.operacion).toContain("Nota Ejemplo");
      expect(s1.token).toMatch(/^cf_/);
      expect(s1.expiraEn).toBe("5 min");

      const falso = await client.callTool({
        name: "prueba_escribir_nota",
        arguments: { nota: "Nota Ejemplo", confirmacion: "cf_falso.token" },
      });
      expect(falso.isError).toBe(true);

      const otro = await client.callTool({
        name: "prueba_escribir_nota",
        arguments: { nota: "Otra nota", confirmacion: s1.token },
      });
      expect(otro.isError).toBe(true);

      const r2 = await client.callTool({
        name: "prueba_escribir_nota",
        arguments: { nota: "Nota Ejemplo", confirmacion: s1.token },
      });
      expect(r2.isError).toBeFalsy();
      // total 1: ninguna de las llamadas anteriores escribió.
      expect(r2.structuredContent).toEqual({ guardada: true, total: 1 });

      const r3 = await client.callTool({
        name: "prueba_escribir_nota",
        arguments: { nota: "Nota Ejemplo", confirmacion: s1.token },
      });
      expect(r3.isError).toBe(true);
      expect(JSON.stringify(r3.content)).toContain("confirmacion_invalida");
      expect(errores).toEqual([]);
    } finally {
      await client.close();
    }
  });
});
