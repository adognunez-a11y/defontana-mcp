/**
 * e2e de `contabilidad_consultar_saldos`: núcleo real + Playwright headless
 * contra la pantalla ASP del mock (iframe, formulario que recuerda la última
 * selección, export .xls-HTML). Datos de `mock/fixtures/contabilidad/consultar-saldos/`.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import accion from "../../ayudas/reserva/contabilidad/consultar-saldos.js";
import { MemoriaAsp, atenderAsp } from "../../../mock/asp.js";
import { datos, montarContraMock } from "../../ayudas/mock.js";

type Cuenta = { cuenta: string; nombre: string; debe: number; haber: number; saldoDeudor: number; saldoAcreedor: number };
type Salida = {
  periodo: { desde: string; hasta: string };
  nivel: string;
  cuentas: Cuenta[];
  totales: { debe: number; haber: number; saldoDeudor: number; saldoAcreedor: number; cuadra: boolean };
  truncado: boolean;
};

const FIXTURE = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, "../../../mock/fixtures/contabilidad/consultar-saldos/balance.json"), "utf8"),
) as {
  cuentas: Array<{ codigo: string; nombre: string }>;
  asientos: Array<{ fecha: string; lineas: Array<{ cuenta: string; debe: number; haber: number }> }>;
};
const ANO = { desde: "2026-01-01", hasta: "2026-09-30" };

let e2e: Awaited<ReturnType<typeof montarContraMock>>;
beforeAll(async () => {
  e2e = await montarContraMock({ conReserva: true });
});
afterAll(async () => {
  await e2e?.cerrar();
});

describe("contabilidad_consultar_saldos (e2e contra el mock)", { timeout: 60_000 }, () => {
  it("(a) resultado normal: todas las cuentas de detalle del período, validadas contra la salida", async () => {
    const d = datos<Salida>(await e2e.ejecutar("contabilidad_consultar_saldos", ANO));
    expect(accion.salida.safeParse(d).success).toBe(true);
    expect(d.nivel).toBe("3");
    expect(d.cuentas.map((c) => c.cuenta)).toEqual(FIXTURE.cuentas.map((c) => c.codigo));
    expect(d.cuentas.find((c) => c.cuenta === "1102")).toEqual({
      cuenta: "1102",
      nombre: "Banco Ejemplo",
      debe: 13_570_000,
      haber: 3_600_000,
      saldoDeudor: 9_970_000,
      saldoAcreedor: 0,
    });
    // Nombres con tilde: el export es latin1 y se decodifica bien.
    expect(d.cuentas.find((c) => c.cuenta === "1104")?.nombre).toBe("IVA Crédito Fiscal Ejemplo");
    expect(d.truncado).toBe(false);
    // La request de export llegó al mock como un POST con accion=exportar.
    expect(e2e.mock()!.estado.asp.some((r) => r.ruta === "/sistema/balance.asp" && r.accion === "exportar")).toBe(true);
  });

  it("(b) filtro de nivel; el filtro `cuenta` se rechaza ANTES de tocar el ERP", async () => {
    const asp = e2e.mock()!.estado.asp;
    const antes = asp.length;
    const rechazo = await e2e.ejecutar("contabilidad_consultar_saldos", { ...ANO, cuenta: "11" });
    expect(rechazo).toMatchObject({ estado: "error", codigo: "entrada_invalida" });
    expect(asp.length).toBe(antes);
    const n1 = datos<Salida>(await e2e.ejecutar("contabilidad_consultar_saldos", { ...ANO, nivel: "1" }));
    expect(n1.cuentas.map((c) => [c.cuenta, c.nombre])).toEqual([
      ["1", "Activo"],
      ["2", "Pasivo"],
      ["3", "Patrimonio"],
      ["4", "Ingresos"],
      ["5", "Gastos"],
    ]);
    expect(n1.totales.cuadra).toBe(true);
  });

  it("el formulario recuerda la selección: la acción vuelve a fijar todos los filtros", async () => {
    // Deja recordado nivel 1; la siguiente llamada (sin filtros) debe traer el nivel 3 completo.
    const antes = datos<Salida>(await e2e.ejecutar("contabilidad_consultar_saldos", { ...ANO, nivel: "1" }));
    expect(antes.cuentas.map((c) => c.cuenta)).toEqual(["1", "2", "3", "4", "5"]);
    const d = datos<Salida>(await e2e.ejecutar("contabilidad_consultar_saldos", ANO));
    expect(d.cuentas).toHaveLength(FIXTURE.cuentas.length);
    expect(d.nivel).toBe("3");
  });

  it("dos llamadas seguidas idénticas: la re-navegación (#/inicio) recrea el iframe y ambas exportan", async () => {
    const asp = e2e.mock()!.estado.asp;
    const antes = asp.length;
    const entrada = { desde: "2026-09-01", hasta: "2026-09-30", nivel: "1" as const };
    const r1 = datos<Salida>(await e2e.ejecutar("contabilidad_consultar_saldos", entrada));
    const r2 = datos<Salida>(await e2e.ejecutar("contabilidad_consultar_saldos", entrada));
    expect(r2).toEqual(r1);
    expect(r1.cuentas.length).toBeGreaterThan(0);
    const nuevas = asp.slice(antes).filter((r) => r.ruta === "/sistema/balance.asp");
    // Cada llamada: un GET del formulario (iframe nuevo) y un POST de export.
    expect(nuevas.map((r) => r.accion)).toEqual([null, "exportar", null, "exportar"]);
    expect(nuevas.every((r) => r.estado === 200)).toBe(true);
  });

  it("(c) resultado vacío: período sin movimientos", async () => {
    const d = datos<Salida>(await e2e.ejecutar("contabilidad_consultar_saldos", { desde: "2025-01-01", hasta: "2025-12-31" }));
    expect(d.cuentas).toEqual([]);
    expect(d.totales).toEqual({ debe: 0, haber: 0, saldoDeudor: 0, saldoAcreedor: 0, cuadra: true });
    expect(d.truncado).toBe(false);
  });

  it("(d) truncado a N filas: los totales siguen siendo del informe completo", async () => {
    const d = datos<Salida>(await e2e.ejecutar("contabilidad_consultar_saldos", { ...ANO, limite: 3 }));
    expect(d.cuentas.map((c) => c.cuenta)).toEqual(["1101", "1102", "1103"]);
    expect(d.truncado).toBe(true);
    expect(d.totales.debe).toBe(33_365_000);
  });

  it("totales: debe = haber, deudor = acreedor, y cuadran con los asientos del fixture", async () => {
    const d = datos<Salida>(await e2e.ejecutar("contabilidad_consultar_saldos", ANO));
    // Cálculo independiente desde el fixture (no desde el mock).
    const esperado = new Map<string, { debe: number; haber: number }>();
    for (const a of FIXTURE.asientos) {
      if (a.fecha < ANO.desde || a.fecha > ANO.hasta) continue;
      expect(a.lineas.reduce((s, l) => s + l.debe - l.haber, 0), `asiento ${a.fecha} no cuadra`).toBe(0);
      for (const l of a.lineas) {
        const e = esperado.get(l.cuenta) ?? { debe: 0, haber: 0 };
        e.debe += l.debe;
        e.haber += l.haber;
        esperado.set(l.cuenta, e);
      }
    }
    const sumaDebe = [...esperado.values()].reduce((s, e) => s + e.debe, 0);
    const sumaHaber = [...esperado.values()].reduce((s, e) => s + e.haber, 0);
    expect(sumaDebe).toBe(sumaHaber);
    expect(d.totales).toMatchObject({ debe: sumaDebe, haber: sumaHaber, cuadra: true });
    expect(d.totales.saldoDeudor).toBe(d.totales.saldoAcreedor);
    expect(d.totales.saldoDeudor).toBe(20_695_000);
    for (const c of d.cuentas) {
      const e = esperado.get(c.cuenta)!;
      expect([c.debe, c.haber]).toEqual([e.debe, e.haber]);
      expect(c.saldoDeudor - c.saldoAcreedor).toBe(e.debe - e.haber);
    }
    expect(d.cuentas.reduce((s, c) => s + c.debe, 0)).toBe(d.cuentas.reduce((s, c) => s + c.haber, 0));
    expect(d.cuentas.reduce((s, c) => s + c.saldoDeudor, 0)).toBe(d.cuentas.reduce((s, c) => s + c.saldoAcreedor, 0));
  });

  it("rechaza un período que cruza de año sin tocar el ERP", async () => {
    const r = await e2e.ejecutar("contabilidad_consultar_saldos", { desde: "2025-12-01", hasta: "2026-01-31" });
    expect(r).toMatchObject({ estado: "error", codigo: "entrada_invalida" });
  });

  it("rechaza fechas que no son meses completos (el formulario pide meses) sin tocar el ERP", async () => {
    const asp = e2e.mock()!.estado.asp;
    const antes = asp.length;
    const medio = await e2e.ejecutar("contabilidad_consultar_saldos", { desde: "2026-01-15", hasta: "2026-09-30" });
    const fin = await e2e.ejecutar("contabilidad_consultar_saldos", { desde: "2026-01-01", hasta: "2026-09-29" });
    expect(medio).toMatchObject({ estado: "error", codigo: "entrada_invalida" });
    expect(fin).toMatchObject({ estado: "error", codigo: "entrada_invalida" });
    expect(asp.length).toBe(antes);
  });

  it("ciclo 11, P1: si faltan campos, el error los nombra TODOS (y no consulta más)", async () => {
    const faltan = await montarContraMock({ conReserva: true, aspSinCampos: ["MesIni", "MesFin"] });
    try {
      const r = await faltan.ejecutar("contabilidad_consultar_saldos", ANO);
      expect(r).toMatchObject({ estado: "error", subcodigo: "asp_campo_faltante" });
      expect(r.estado === "error" && r.mensaje).toContain('"MesIni", "MesFin"');
    } finally {
      await faltan.cerrar();
    }
  });

  it("ciclo 11, P1: con un solo campo faltante el error sigue nombrándolo", async () => {
    const uno = await montarContraMock({ conReserva: true, aspSinCampos: ["encero"] });
    try {
      const r = await uno.ejecutar("contabilidad_consultar_saldos", ANO);
      expect(r).toMatchObject({ estado: "error", subcodigo: "asp_campo_faltante" });
      expect(r.estado === "error" && r.mensaje).toContain('"encero"');
      expect(r.estado === "error" && r.mensaje).not.toContain('"MesIni"');
    } finally {
      await uno.cerrar();
    }
  });

  it(
    "(e) ciclo 10, P1: reconoce el marco ASP por ruta /sistema/<id>/<id> (sin nombre de archivo .asp), " +
      "como mostró la quinta corrida real",
    async () => {
      // El iframe real NUNCA se llama "balance.asp": el criterio de antes de este ciclo (adivinar un
      // regex por nombre de archivo) no podía reconocerlo. El criterio estructural nuevo (ruta
      // reducida que empiece por "/sistema/" + al menos un `form`) no necesita saber el nombre.
      const opaco = await montarContraMock({ conReserva: true, aspRutaOpaca: true });
      try {
        const d = datos<Salida>(await opaco.ejecutar("contabilidad_consultar_saldos", ANO));
        expect(d.cuentas.length).toBeGreaterThan(0);
        expect(d.totales.cuadra).toBe(true);
      } finally {
        await opaco.cerrar();
      }
    },
  );
});

describe("mock ASP: el formulario recuerda la última selección (como el real)", () => {
  it("después de exportar, el GET del formulario vuelve con los valores enviados", () => {
    const memoria = new MemoriaAsp();
    const inicial = atenderAsp("/sistema/balance.asp", "GET", "s1", {}, memoria)!;
    expect(String(inicial.cuerpo)).toContain('<option value="2025" selected>');
    const exp = atenderAsp(
      "/sistema/balance.asp",
      "POST",
      "s1",
      { anofiscal: "2026", MesIni: "Febrero", MesFin: "Febrero", nivel: "2", txtDesde1: "1", accion: "exportar" },
      memoria,
    )!;
    expect(exp.tipo).toMatch(/^application\/vnd\.ms-excel/);
    expect(exp.extra?.["content-disposition"]).toMatch(/attachment; filename=".+\.xls"/);
    const despues = String(atenderAsp("/sistema/balance.asp", "GET", "s1", {}, memoria)!.cuerpo);
    expect(despues).toContain('<option value="2026" selected>');
    expect(despues).toContain('<option value="Febrero" selected>');
    expect(despues).toMatch(/value="2" checked/);
    expect(despues).toContain('name="txtDesde1" size="6" value="1"');
    // Otra sesión no ve la selección de la primera.
    expect(String(atenderAsp("/sistema/balance.asp", "GET", "s2", {}, memoria)!.cuerpo)).toContain('<option value="2025" selected>');
  });
});
