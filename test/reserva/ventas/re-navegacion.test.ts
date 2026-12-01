/**
 * Re-navegación: dos llamadas seguidas a la misma acción abren la MISMA
 * pantalla. El mock se comporta como el ERP real (mismo hash → no hay request),
 * así que `ctx.ir` debe pasar por `#/inicio` para que la pantalla vuelva a
 * cargar y dispare su request GraphQL.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { datos, montarContraMock } from "../../ayudas/mock.js";

type Salida = { documentos: Array<{ folio: number }>; total: { documentos: number } };
const SEPTIEMBRE = { desde: "2026-09-01", hasta: "2026-09-30" };
let e2e: Awaited<ReturnType<typeof montarContraMock>>;

beforeAll(async () => {
  e2e = await montarContraMock({ conReserva: true });
});
afterAll(async () => {
  await e2e?.cerrar();
});

const consultasDocumentos = () =>
  e2e
    .mock()!
    .estado.consultas.filter((c) => c.modulo === "ventas" && c.operacion === "ListarDocumentos" && c.estado === 200).length;

describe("re-navegación a la pantalla ya abierta", { timeout: 60_000 }, () => {
  it("dos llamadas seguidas a ventas_listar_facturas devuelven datos y la pantalla pide la API las dos veces", async () => {
    const r1 = datos<Salida>(await e2e.ejecutar("ventas_listar_facturas", SEPTIEMBRE));
    const tras1 = consultasDocumentos();
    // 1 request de la pantalla al abrirse + 1 de la acción desde Node.
    expect(tras1).toBe(2);

    const r2 = datos<Salida>(await e2e.ejecutar("ventas_listar_facturas", SEPTIEMBRE));
    expect(r1.documentos.length).toBeGreaterThan(0);
    expect(r2.documentos.map((d) => d.folio)).toEqual(r1.documentos.map((d) => d.folio));
    // La segunda llamada volvió a disparar la request de la pantalla (no solo la de Node).
    expect(consultasDocumentos()).toBe(2 * tras1);
    expect(e2e.mock()!.estado.logins).toBe(1);
  });

  it("el mock ya no recarga la pantalla al hacer clic en el link de la pantalla abierta", async () => {
    const erp = await e2e.montaje.sesion.pagina();
    expect(await erp.evaluate(() => location.hash)).toBe("#/ventas/documentos");
    const antes = consultasDocumentos();
    await erp.evaluate(() => (document.querySelector('a[href="#/ventas/documentos"]') as HTMLAnchorElement).click());
    await erp.waitForTimeout(500);
    expect(consultasDocumentos()).toBe(antes);
  });
});
