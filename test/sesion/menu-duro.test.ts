import { afterEach, describe, expect, it, vi } from "vitest";
import { codigoGenerico } from "../../src/cli/comandos/verificar-acciones.js";
import { crearHelpersRed } from "../../src/sesion/red.js";
import { datos, montarContraMock } from "../ayudas/mock.js";

const VENTAS = { tipo: "venta", desde: "2026-09-01", hasta: "2026-09-30", limite: 5 };

describe("menú de 325 enlaces sin href (C13)", { timeout: 60_000 }, () => {
  let e2e: Awaited<ReturnType<typeof montarContraMock>>;
  afterEach(async () => {
    vi.restoreAllMocks();
    await e2e?.cerrar();
  });

  async function preparar(empate = false) {
    const opciones = { modoApertura: "angular" as const, menuDuro: true, menuAngularEmpate: empate, conReserva: true };
    e2e = await montarContraMock(opciones);
  }

  async function comprobarMenu() {
    const pagina = await e2e.montaje.sesion.pagina();
    const enlaces = pagina.locator("app-sidenav a");
    expect(await enlaces.count()).toBe(325);
    expect(await pagina.locator("app-sidenav a[href]").count()).toBe(0);
    expect(await enlaces.evaluateAll((els) => els.every((el) => el.getBoundingClientRect().width > 0))).toBe(true);
    return pagina;
  }

  it("ventas e inventario eligen su grupo y el candidato menos anidado", async () => {
    await preparar();
    const ventas = datos<{ documentos: unknown[] }>(await e2e.ejecutar("ventas_listar_facturas", VENTAS));
    await comprobarMenu();
    expect(ventas.documentos.length).toBeGreaterThan(0);
    const inventario = datos<{ articulos: unknown[] }>(await e2e.ejecutar("inventario_hipotesis_articulos", { texto: "perno" }));
    await comprobarMenu();
    expect(inventario.articulos.length).toBeGreaterThan(0);
    const operaciones = e2e.mock()!.estado.consultas.map((r) => r.operacion);
    expect(operaciones).toContain("ListarDocumentos");
    expect(operaciones).toContain("BuscarArticulos");
  });

  it.each([
    ["ventas_listar_facturas", VENTAS, "#/ventas/documentos"],
    ["inventario_hipotesis_articulos", { texto: "perno" }, "#/inventario/articulos"],
  ])("%s con empate conserva menu_ambiguo sin esperar una API ni incluir texto de candidatos", async (accion, entrada, hash) => {
    await preparar(true);
    const r = await e2e.ejecutar(accion, entrada);
    const pagina = await comprobarMenu();
    expect(r).toMatchObject({ estado: "error", codigo: "fallo", subcodigo: "menu_ambiguo" });
    if (r.estado !== "error") throw new Error("se esperaba error");
    expect(codigoGenerico(r)).toBe("menu_ambiguo");
    expect(r.mensaje).toBe(`no se encontró el link del menú para abrir la pantalla ${hash}`);
    expect(e2e.mock()!.estado.consultas).toEqual([]);
    expect(new URL(pagina.url()).hash).toBe("#/inicio");
  });

  it("inventario sin API coincidente informa no_se_capturo_api y retira el listener", async () => {
    await preparar();
    datos(await e2e.ejecutar("ventas_listar_facturas", VENTAS));
    const pagina = await comprobarMenu();
    const contexto = await e2e.montaje.sesion.navegador();
    const escuchar = vi.spyOn(contexto, "on");
    const retirar = vi.spyOn(contexto, "off");
    // Filtro deliberadamente sin coincidencia: no se inventa una API real.
    vi.spyOn(pagina, "waitForTimeout").mockResolvedValue(undefined);
    const red = crearHelpersRed({
      sesion: e2e.montaje.sesion, limitador: e2e.montaje.limitador,
      log: e2e.montaje.log, senal: new AbortController().signal,
    });
    const error = await red.capturar("#/inventario/articulos", () => false, { esperaMs: 250 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    if (!(error instanceof Error)) throw new Error("se esperaba error de captura");
    expect(error.message).toBe("no se capturó la API de la pantalla #/inventario/articulos");
    expect(codigoGenerico({ estado: "error", accion: "inventario_hipotesis_articulos", codigo: "fallo", mensaje: error.message })).toBe("no_se_capturo_api");
    // Un reintento (la pantalla se abre de nuevo); cada intento retira su listener.
    expect(escuchar).toHaveBeenCalledTimes(2);
    expect(retirar).toHaveBeenCalledTimes(2);
    expect(retirar).toHaveBeenCalledWith("request", escuchar.mock.calls[0]![1]);
    expect(retirar).toHaveBeenCalledWith("request", escuchar.mock.calls[1]![1]);
  });

});
