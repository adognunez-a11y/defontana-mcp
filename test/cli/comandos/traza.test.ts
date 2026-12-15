/**
 * Traza de `doctor --verificar-acciones --debug` (ciclo 6, P1; ampliada en el
 * ciclo 7, P2): pasos, red vista, iframes, menú y páginas/marcos. Sin ningún
 * valor.
 *
 * Nota sobre tiempos (ciclo 7, P1): este test corre Playwright real contra el
 * mock, así que no se puede medir con un reloj falso (`vi.useFakeTimers()` no
 * controla las esperas internas del navegador vía CDP). Por eso los criterios
 * de tiempo quedan como humo MUY generoso (para detectar que algo quedó
 * colgado), nunca como criterio principal: lo que se verifica de verdad son
 * invariantes estructurales (qué pasos corrieron, en qué orden, y si quedaron
 * `ok:true`/`ok:false` como corresponde).
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { CREDENCIALES_MOCK } from "../../../mock/credenciales.js";
import { iniciarMock } from "../../../mock/servidor.js";
import { correrVerificacion } from "../../../src/cli/comandos/verificar-acciones.js";
import { RecolectorTraza } from "../../../src/cli/comandos/traza.js";
import { definirAccion, type AccionCualquiera, type Contexto } from "../../../src/nucleo/accion.js";
import { resolverConfiguracion } from "../../../src/nucleo/config.js";
import { PALABRAS_SONDEO } from "../../../src/nucleo/pantallas.js";
import { Limitador } from "../../../src/nucleo/limitador.js";
import { redactarRuta, redactarHost, crearLogger } from "../../../src/nucleo/redaccion.js";
import { Captura } from "../../ayudas/keychain-falso.js";

describe("redactarRuta", () => {
  it("deja los segmentos sin dato (minúsculas, sin dígitos) y reemplaza el resto por :id", () => {
    expect(redactarRuta("/graphql/ventas")).toBe("/graphql/ventas");
    expect(redactarRuta("/sistema/balance.asp")).toBe("/sistema/balance.asp");
    expect(redactarRuta("/")).toBe("/");
  });

  it("una ruta o segmento fuera de la lista (dígitos, mayúsculas, @, IDs largos) se redacta a :id", () => {
    expect(redactarRuta("/appsync/AbCdEfGhIjKlMnOpQrStUvWxYz01")).toBe("/appsync/:id");
    expect(redactarRuta("/clientes/22222222-2")).toBe("/clientes/:id");
    expect(redactarRuta("/x/correo@ejemplo.cl")).toBe("/x/:id");
    expect(redactarRuta("/Ventas/Documentos")).toBe("/:id/:id");
    expect(redactarRuta("/v1/documentos")).toBe("/:id/documentos");
  });
});

describe("redactarHost (reexportado para la traza)", () => {
  it("host desconocido se redacta a <host>", () => {
    expect(redactarHost("127.0.0.1")).toBe("127.0.0.1");
    expect(redactarHost("evil.example.com")).toBe("<host>");
  });
});

const EntradaPrueba = z.object({});
const SalidaPrueba = z.object({ items: z.array(z.unknown()) });

/** Acción de prueba: red sin match (nunca captura la API), con un hash real del proyecto. */
const pruebaRedSinApi: AccionCualquiera = definirAccion({
  nombre: "prueba_red_sin_api",
  titulo: "prueba",
  descripcion: "prueba",
  dominio: "prueba",
  modo: "lectura",
  generacion: "angular-graphql",
  pantalla: "Prueba",
  entrada: EntradaPrueba,
  salida: SalidaPrueba,
  entradaVerificacion: {},
  async ejecutar(ctx) {
    // Filtro imposible: nunca va a capturar nada, para forzar `no_se_capturó_api` rápido
    // (con el tope de verificación, no con los 30 s de producción).
    await ctx.red.capturar("#/ventas/documentos", () => false);
    return { items: [] };
  },
});

/**
 * Acción de prueba: el marco ASP aparece (ruta "/sistema/..." con el criterio estructural del
 * ciclo 10, P1) pero nunca tiene ningún `form` adentro (mock con `aspSinFormulario: true`: la
 * pantalla queda "cargando" para siempre).
 */
const pruebaAspSinFormulario: AccionCualquiera = definirAccion({
  nombre: "prueba_asp_sin_formulario",
  titulo: "prueba",
  descripcion: "prueba",
  dominio: "prueba",
  modo: "lectura",
  generacion: "asp",
  pantalla: "Prueba",
  entrada: EntradaPrueba,
  salida: SalidaPrueba,
  entradaVerificacion: {},
  async ejecutar(ctx) {
    await ctx.asp.abrir("#/contabilidad/balance");
    return { items: [] };
  },
});

let dir: string;
beforeAll(async () => {
  dir = await fsp.mkdtemp(path.join(os.tmpdir(), "defontana-mcp-traza-"));
});
afterAll(async () => {
  await fsp.rm(dir, { recursive: true, force: true });
});

function archivoDeForma(dirConfig: string): string {
  const d = path.join(dirConfig, "verificacion");
  const nombres = fs.readdirSync(d);
  expect(nombres).toHaveLength(1);
  return path.join(d, nombres[0]!);
}

describe("traza en --debug: pasos, red, iframes, menú y páginas, sin valores", { timeout: 90_000 }, () => {
  it("las dos técnicas (red y asp) fallan, y la traza queda bien formada (invariantes estructurales, no de reloj)", async () => {
    const dirConfig = path.join(dir, "velocidad");
    const config = { ...resolverConfiguracion({ entorno: "mock" }, { DEFONTANA_MCP_DIR: dirConfig }), debug: true };
    const salida = new Captura();
    const stderr = new Captura();
    const inicio = Date.now();
    const codigo = await correrVerificacion(config, {
      salida: salida as never,
      stderr: stderr as never,
      json: true,
      acciones: [pruebaRedSinApi, pruebaAspSinFormulario],
      arrancadorMock: () => iniciarMock({ aspSinFormulario: true }),
      credencialesMock: async () => CREDENCIALES_MOCK,
    });
    const totalMs = Date.now() - inicio;
    expect(codigo).toBe(1);
    // Humo MUY generoso (detecta que algo quedó colgado), no el criterio principal: no se puede
    // medir esto con un reloj falso porque corre Playwright real (ver nota de arriba del archivo).
    expect(totalMs).toBeLessThan(80_000);

    const filas = JSON.parse(salida.texto) as Array<{ accion: string; segundos: number; error: string }>;
    for (const f of filas) {
      expect(typeof f.segundos).toBe("number");
      expect(f.segundos).toBeGreaterThanOrEqual(0);
    }
    expect(filas.map((f) => [f.accion, f.error]).sort()).toEqual(
      [
        ["prueba_red_sin_api", "no_se_capturo_api"],
        ["prueba_asp_sin_formulario", "asp_sin_formulario"],
      ].sort(),
    );

    const archivo = archivoDeForma(dirConfig);
    const doc = JSON.parse(fs.readFileSync(archivo, "utf8")) as {
      acciones: Array<{
        accion: string;
        pasos: Array<{ paso: string; ok: boolean; ms: number; motivo?: string }>;
        red: Array<{ metodo: string; url: string; operationName?: string; pagina?: number; marco?: string }>;
        iframes: Array<{ url: string }>;
        menu: Record<string, boolean>;
        paginas: Array<{ url: string; cargado: boolean; marcos: Array<{ url: string; cargado: boolean; menu: Record<string, boolean> }> }>;
      }>;
    };
    const porAccion = Object.fromEntries(doc.acciones.map((a) => [a.accion, a]));

    // --- prueba_red_sin_api: los pasos de entrar al ERP y abrir_pantalla terminaron (en ese orden
    // relativo), esperar_api expiró (ok:false). Invariante estructural, no de tiempo de reloj.
    const red = porAccion.prueba_red_sin_api!;
    const nombresPasos = red.pasos.map((p) => p.paso);
    expect(nombresPasos).toContain("abrir_dashboard");
    expect(nombresPasos).toContain("esperar_tarjeta");
    expect(nombresPasos).toContain("abrir_pestana_erp");
    expect(nombresPasos).toContain("esperar_app");
    expect(nombresPasos).toContain("abrir_pantalla");
    expect(nombresPasos).toContain("esperar_api");
    // El desglose de "entrar al ERP" corre antes que la navegación por el menú de la acción.
    expect(nombresPasos.indexOf("esperar_app")).toBeLessThan(nombresPasos.indexOf("abrir_pantalla"));
    const esperarApi = red.pasos.find((p) => p.paso === "esperar_api")!;
    expect(esperarApi.ok).toBe(false);
    for (const p of red.pasos) expect(typeof p.ms).toBe("number");
    // El menú real SÍ tiene el link de la pantalla: abrir_pantalla queda ok:true, sin motivo.
    const abrirPantallaRed = red.pasos.find((p) => p.paso === "abrir_pantalla")!;
    expect(abrirPantallaRed.ok).toBe(true);
    expect(abrirPantallaRed.motivo).toBeUndefined();
    // La pantalla sí hizo su propia request GraphQL al abrirse: queda en `red`, redactada.
    expect(red.red.length).toBeGreaterThan(0);
    expect(red.red.length).toBeLessThanOrEqual(30);
    for (const r of red.red) {
      expect(r.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[a-z0-9/._-]*$/);
      expect(typeof r.metodo).toBe("string");
      if (r.pagina !== undefined) expect(typeof r.pagina).toBe("number");
      if (r.marco !== undefined) expect(r.marco).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[a-z0-9/._-]*$|^<url>$/);
    }
    expect(red.red.some((r) => r.url.includes("/graphql/ventas"))).toBe(true);
    // Las pantallas conocidas están en el menú (es el mismo menú siempre, sin importar dónde falló).
    expect(Object.values(red.menu).every((v) => v === true)).toBe(true);
    expect(Object.keys(red.menu).sort()).toEqual(
      [
        "Compras › Orden de Compra › Mis Documentos",
        "Contabilidad › Balance",
        "Contabilidad › Libros de compra y venta",
        "Inventario › Artículos",
        "Inventario › Listado de Documentos",
        "Inventario › Mis Informes",
        "Ventas › Cotizaciones › Listado de Documentos",
        "Ventas › Documentos (o Compras › Documentos)",
        "Ventas › Pedidos › Listado de Documentos",
      ].sort(),
    );

    // --- `paginas` (ciclo 7, P2): al menos una pestaña, con al menos un marco (el principal), que
    // también tiene las 4 pantallas conocidas en su propio menú (es la misma página de siempre).
    expect(red.paginas.length).toBeGreaterThan(0);
    const paginaErp = red.paginas.find((p) => p.url.includes("/erp"))!;
    expect(paginaErp).toBeDefined();
    expect(typeof paginaErp.cargado).toBe("boolean");
    expect(paginaErp.marcos.length).toBeGreaterThan(0);
    const marcoPrincipal = paginaErp.marcos[0]!;
    expect(Object.keys(marcoPrincipal.menu).sort()).toEqual(Object.keys(red.menu).sort());
    expect(Object.values(marcoPrincipal.menu).every((v) => v === true)).toBe(true);

    // --- prueba_asp_sin_formulario: esperar_iframe expiró, pero el iframe SÍ estaba presente
    // (solo no tenía el selector "listo"): la traza lo muestra, redactado.
    const asp = porAccion.prueba_asp_sin_formulario!;
    const esperarIframe = asp.pasos.find((p) => p.paso === "esperar_iframe")!;
    expect(esperarIframe.ok).toBe(false);
    expect(asp.iframes.length).toBeGreaterThan(0);
    expect(asp.iframes.some((f) => f.url.includes("/sistema/balance.asp"))).toBe(true);
    // Nunca query string del iframe (el mock le agrega `?t=...`).
    for (const f of asp.iframes) expect(f.url).not.toContain("?");

    // Ningún valor de los fixtures en ningún lado (archivo completo), ni texto libre de la página.
    const textoCompleto = JSON.stringify(doc);
    for (const v of ["Ejemplo", "11.111.111-1", "22.222.222-2", "$", "Banco", "balance.asp?", "Prueba"]) {
      if (v === "Prueba") continue; // "Prueba" es el `titulo`/`pantalla` de estas acciones de prueba, no un dato del ERP.
      expect(textoCompleto).not.toContain(v);
    }
  });

  it(
    "variante iframe (ciclo 7, P3/P2): la página 'shell' no tiene menú, pero su iframe sí, y la traza lo muestra por marco",
    async () => {
      const dirConfig = path.join(dir, "paginas-marcos-iframe");
      const config = { ...resolverConfiguracion({ entorno: "mock" }, { DEFONTANA_MCP_DIR: dirConfig }), debug: true };
      const { default: buscarProductos } = await import("../../ayudas/reserva/inventario/hipotesis-articulos.js");
      const salida = new Captura();
      const codigo = await correrVerificacion(config, {
        salida: salida as never,
        json: true,
        acciones: [{ ...buscarProductos, entradaVerificacion: { texto: "perno", limite: 5 } }],
        arrancadorMock: () => iniciarMock({ modoApertura: "iframe" }),
        credencialesMock: async () => CREDENCIALES_MOCK,
      });
      expect(codigo).toBe(0);
      const archivo = archivoDeForma(dirConfig);
      const doc = JSON.parse(fs.readFileSync(archivo, "utf8")) as {
        acciones: Array<{
          accion: string;
          paginas: Array<{ url: string; cargado: boolean; marcos: Array<{ url: string; cargado: boolean; menu: Record<string, boolean> }> }>;
        }>;
      };
      const entrada = doc.acciones.find((a) => a.accion === "inventario_hipotesis_articulos")!;
      expect(entrada.paginas.length).toBeGreaterThan(0);
      const shell = entrada.paginas.find((p) => p.url.includes("/erp-shell"))!;
      expect(shell).toBeDefined();
      // La "shell" tiene (al menos) dos marcos: el principal (sin ningún link del menú) y el
      // iframe con la app real (con el link de "Inventario › Artículos").
      expect(shell.marcos.length).toBeGreaterThanOrEqual(2);
      const marcoShell = shell.marcos.find((m) => m.url.includes("/erp-shell"))!;
      expect(marcoShell).toBeDefined();
      expect(Object.values(marcoShell.menu).every((v) => v === false)).toBe(true);
      const marcoApp = shell.marcos.find((m) => m.url.includes("/erp") && !m.url.includes("/erp-shell"))!;
      expect(marcoApp).toBeDefined();
      expect(marcoApp.menu["Inventario › Artículos"]).toBe(true);

      // Ningún valor, ni en `paginas` ni en el resto del documento.
      const textoCompleto = JSON.stringify(doc);
      for (const v of ["Ejemplo", "11.111.111-1", "22.222.222-2"]) expect(textoCompleto).not.toContain(v);
    },
  );

  it("un recurso de imagen/fuente/estilo nunca aparece en `red`, y nunca hay más de 30 entradas", async () => {
    // Cobertura directa del tope y del filtro por tipo de recurso con una acción real (inventario),
    // que sí captura bien: la traza queda con pasos ok y, como mucho, 30 requests, ninguna de imagen.
    const dirConfig = path.join(dir, "tope-red");
    const config = { ...resolverConfiguracion({ entorno: "mock" }, { DEFONTANA_MCP_DIR: dirConfig }), debug: true };
    const { default: buscarProductos } = await import("../../ayudas/reserva/inventario/hipotesis-articulos.js");
    const salida = new Captura();
    const codigo = await correrVerificacion(config, {
      salida: salida as never,
      json: true,
      acciones: [{ ...buscarProductos, entradaVerificacion: { texto: "perno", limite: 5 } }],
      arrancadorMock: () => iniciarMock(),
      credencialesMock: async () => CREDENCIALES_MOCK,
    });
    expect(codigo).toBe(0);
    const archivo = archivoDeForma(dirConfig);
    const doc = JSON.parse(fs.readFileSync(archivo, "utf8")) as {
      acciones: Array<{ accion: string; red: Array<{ metodo: string; url: string }> }>;
    };
    const entrada = doc.acciones.find((a) => a.accion === "inventario_hipotesis_articulos")!;
    expect(entrada.red.length).toBeLessThanOrEqual(30);
    expect(entrada.red.length).toBeGreaterThan(0);
    for (const r of entrada.red) {
      expect(r.url).not.toMatch(/\.(png|jpe?g|svg|gif|woff2?|ttf|css)(\?|$)/i);
    }
    // `descartadas` (ciclo 8, P1): siempre presente, con los cuatro contadores (nunca negativos).
    const conDescartadas = doc.acciones.find((a) => a.accion === "inventario_hipotesis_articulos") as unknown as {
      descartadas: { imagen: number; fuente: number; estilo: number; otro: number };
    };
    for (const n of Object.values(conDescartadas.descartadas)) {
      expect(typeof n).toBe("number");
      expect(n).toBeGreaterThanOrEqual(0);
    }
  });

  it("`pagina` de cada request refleja el orden REAL de las pestañas del contexto, no el de llegada (ciclo 8, P1)", async () => {
    // El dashboard (pestaña 1 de hoy, índice 0 tras cerrarse la de login) se queda abierto; el ERP
    // abre en una pestaña NUEVA (índice 1). Antes de este ciclo, el índice se asignaba por orden de
    // LLEGADA de la primera request de cada página: como la pestaña de login (que ya se cerró) había
    // sido la primera en mandar requests, el dashboard y el ERP terminaban con índices corridos en 1
    // (dashboard: 1, erp: 2) en vez de los reales (dashboard: 0, erp: 1).
    const dirConfig = path.join(dir, "indice-pagina-real");
    const config = { ...resolverConfiguracion({ entorno: "mock" }, { DEFONTANA_MCP_DIR: dirConfig }), debug: true };
    const { default: buscarProductos } = await import("../../ayudas/reserva/inventario/hipotesis-articulos.js");
    const salida = new Captura();
    const codigo = await correrVerificacion(config, {
      salida: salida as never,
      json: true,
      acciones: [{ ...buscarProductos, entradaVerificacion: { texto: "perno", limite: 5 } }],
      arrancadorMock: () => iniciarMock({ modoApertura: "pestana" }),
      credencialesMock: async () => CREDENCIALES_MOCK,
    });
    expect(codigo).toBe(0);
    const archivo = archivoDeForma(dirConfig);
    const doc = JSON.parse(fs.readFileSync(archivo, "utf8")) as {
      acciones: Array<{ accion: string; red: Array<{ url: string; pagina?: number }> }>;
    };
    const entrada = doc.acciones.find((a) => a.accion === "inventario_hipotesis_articulos")!;
    const graphql = entrada.red.filter((r) => r.url.includes("/graphql/inventario"));
    expect(graphql.length).toBeGreaterThan(0);
    // La request GraphQL la manda la SPA del ERP: su pestaña es la segunda que queda abierta
    // (índice 1 en `paginas[]`/`ctx.pages()`), nunca 0 (el dashboard) ni ningún otro valor.
    for (const r of graphql) expect(r.pagina).toBe(1);
  });

  it("`estructura` por marco (ciclo 8, P2; ampliada en el ciclo 9, P2): solo números, booleanos, rutas reducidas y las claves fijas de las listas blancas", async () => {
    const dirConfig = path.join(dir, "estructura-por-marco");
    const config = { ...resolverConfiguracion({ entorno: "mock" }, { DEFONTANA_MCP_DIR: dirConfig }), debug: true };
    const { default: buscarProductos } = await import("../../ayudas/reserva/inventario/hipotesis-articulos.js");
    const salida = new Captura();
    const codigo = await correrVerificacion(config, {
      salida: salida as never,
      json: true,
      acciones: [{ ...buscarProductos, entradaVerificacion: { texto: "perno", limite: 5 } }],
      arrancadorMock: () => iniciarMock({ modoApertura: "pestana" }),
      credencialesMock: async () => CREDENCIALES_MOCK,
    });
    expect(codigo).toBe(0);
    const archivo = archivoDeForma(dirConfig);
    const doc = JSON.parse(fs.readFileSync(archivo, "utf8")) as {
      acciones: Array<{
        accion: string;
        paginas: Array<{
          url: string;
          marcos: Array<{
            url: string;
            estructura?: {
              etiquetas: Record<string, number>;
              roles: Record<string, number>;
              appRoot: boolean;
              shadowHosts: number;
              selectorEmpresa: boolean;
              campoContrasena: boolean;
              scroll: boolean;
              largoTexto: number;
              palabras: Record<string, { total: number; visibles: number; ocultos: number; porEtiqueta: Record<string, number>; dentroDeNavOMenu: number }>;
              contenedorMenu: {
                encontrado: boolean;
                componente?: string;
                rol?: string;
                desconocido: boolean;
                totalEnlaces: number;
                enlacesVisibles: number;
                enlacesOcultos: number;
                acordeonExpandido: number;
                acordeonColapsado: number;
                conAtributoHidden: number;
                profundidadMaxima: number;
                enlacesPorNivel: number[];
              };
              hrefs: string[];
            };
          }>;
        }>;
      }>;
    };
    const entrada = doc.acciones.find((a) => a.accion === "inventario_hipotesis_articulos")!;
    const paginaErp = entrada.paginas.find((p) => p.url.includes("/erp"))!;
    const marcoErp = paginaErp.marcos[0]!;
    expect(marcoErp.estructura).toBeDefined();
    const est = marcoErp.estructura!;
    expect(Object.keys(est.etiquetas).sort()).toEqual(
      ["a", "button", "nav", "ul", "li", "input", "select", "iframe", "canvas", "img", "form"].sort(),
    );
    expect(Object.keys(est.roles).sort()).toEqual(
      ["menu", "menuitem", "navigation", "button", "link", "tree", "treeitem"].sort(),
    );
    for (const n of Object.values(est.etiquetas)) expect(typeof n).toBe("number");
    for (const n of Object.values(est.roles)) expect(typeof n).toBe("number");
    expect(typeof est.appRoot).toBe("boolean");
    expect(typeof est.shadowHosts).toBe("number");
    expect(typeof est.selectorEmpresa).toBe("boolean");
    expect(typeof est.campoContrasena).toBe("boolean");
    expect(typeof est.scroll).toBe("boolean");
    expect(typeof est.largoTexto).toBe("number");
    // Las claves de `palabras` son EXACTAMENTE `PALABRAS_SONDEO` (ciclo 9, P2: 27 palabras, no un
    // literal aparte que pueda desincronizarse de la lista blanca real).
    expect(Object.keys(est.palabras).sort()).toEqual([...PALABRAS_SONDEO].sort());
    for (const p of Object.values(est.palabras)) {
      expect(typeof p.total).toBe("number");
      expect(typeof p.visibles).toBe("number");
      expect(typeof p.ocultos).toBe("number");
      expect(p.total).toBe(p.visibles + p.ocultos);
      expect(typeof p.dentroDeNavOMenu).toBe("number");
      for (const n of Object.values(p.porEtiqueta)) expect(typeof n).toBe("number");
    }
    // El menú real de hoy (fuera de "colapsado"/"angular") sí tiene "Inventario" visible en la
    // pestaña ERP, y está dentro del `<nav>` (nunca texto libre: solo el conteo).
    expect(est.palabras["Inventario"]!.total).toBeGreaterThan(0);
    expect(est.palabras["Inventario"]!.visibles).toBeGreaterThan(0);
    expect(est.palabras["Inventario"]!.dentroDeNavOMenu).toBeGreaterThan(0);

    // --- Contenedor del menú (ciclo 9, P2): el menú clásico del mock vive en un `<nav>`, que no es
    // ninguno de `COMPONENTES_MENU_CONOCIDOS` ni tiene un rol ARIA de `ROLES_CONTEO`: el contenedor
    // queda "desconocido" (nunca su nombre de etiqueta real, solo la bandera).
    const cm = est.contenedorMenu;
    expect(cm.encontrado).toBe(true);
    expect(cm.desconocido).toBe(true);
    expect(cm.componente).toBeUndefined();
    expect(cm.rol).toBeUndefined();
    expect(cm.totalEnlaces).toBeGreaterThan(0);
    expect(cm.enlacesVisibles + cm.enlacesOcultos).toBe(cm.totalEnlaces);
    expect(typeof cm.acordeonExpandido).toBe("number");
    expect(typeof cm.acordeonColapsado).toBe("number");
    expect(typeof cm.conAtributoHidden).toBe("number");
    expect(typeof cm.profundidadMaxima).toBe("number");
    expect(cm.enlacesPorNivel.every((n) => typeof n === "number")).toBe(true);
    expect(cm.enlacesPorNivel.reduce((s, n) => s + n, 0)).toBe(cm.totalEnlaces);

    // --- Rutas del menú (ciclo 9, P2): las 4 pantallas conocidas, reducidas, sin repetidos.
    expect(est.hrefs.length).toBeGreaterThan(0);
    expect(est.hrefs.length).toBeLessThanOrEqual(120);
    expect(new Set(est.hrefs).size).toBe(est.hrefs.length);
    expect(est.hrefs).toContain("/inventario/:id");
    expect(est.hrefs).toContain("/ventas/:id");
    for (const h of est.hrefs) expect(h.startsWith("/")).toBe(true);

    // Nunca aparece texto libre de los fixtures ni de las palabras mismas como VALOR (solo como clave fija).
    const textoCompleto = JSON.stringify(doc);
    for (const v of ["Ejemplo", "11.111.111-1", "22.222.222-2"]) expect(textoCompleto).not.toContain(v);
  });

  it("`asp` por acción (ciclo 10, P1): foto del marco ASP encontrado, solo números y claves fijas", async () => {
    const dirConfig = path.join(dir, "marco-asp");
    const config = { ...resolverConfiguracion({ entorno: "mock" }, { DEFONTANA_MCP_DIR: dirConfig }), debug: true };
    const { default: consultarSaldos } = await import("../../ayudas/reserva/contabilidad/consultar-saldos.js");
    const salida = new Captura();
    const codigo = await correrVerificacion(config, {
      salida: salida as never,
      json: true,
      acciones: [consultarSaldos],
      arrancadorMock: () => iniciarMock(),
      credencialesMock: async () => CREDENCIALES_MOCK,
    });
    expect(codigo).toBe(0);
    const archivo = archivoDeForma(dirConfig);
    const doc = JSON.parse(fs.readFileSync(archivo, "utf8")) as {
      acciones: Array<{
        accion: string;
        asp: Array<{
          etiquetas: Record<string, number>;
          inputPorTipo: Record<string, number>;
          otros: number;
          camposConocidos: Record<string, number>;
        }>;
      }>;
    };
    const entrada = doc.acciones.find((a) => a.accion === "contabilidad_consultar_saldos")!;
    expect(entrada.asp.length).toBeGreaterThan(0);
    const foto = entrada.asp[0]!;
    expect(Object.keys(foto.etiquetas).sort()).toEqual(["form", "select", "table", "button"].sort());
    expect(foto.etiquetas.form).toBeGreaterThan(0);
    expect(Object.keys(foto.inputPorTipo).sort()).toEqual(["text", "hidden", "submit", "checkbox", "radio", "date"].sort());
    for (const n of Object.values(foto.inputPorTipo)) expect(typeof n).toBe("number");
    expect(typeof foto.otros).toBe("number");
    // La lista cerrada de `coordinacion/ciclo10-asp.md`: solo conteos, nunca valores.
    expect(Object.keys(foto.camposConocidos).sort()).toEqual(
      ["anofiscal", "MesIni", "MesFin", "MesInicio", "DiaInicio", "MesHasta", "DiaHasta", "nivel", "ano", "mes", "encero", "exportar"].sort(),
    );
    for (const n of Object.values(foto.camposConocidos)) expect(typeof n).toBe("number");
    // El informe de Balance usa "nivel" (un radio) y nada más de la lista cerrada.
    expect(foto.camposConocidos.nivel).toBeGreaterThan(0);

    const textoCompleto = JSON.stringify(doc);
    for (const v of ["Ejemplo", "11.111.111-1", "22.222.222-2"]) expect(textoCompleto).not.toContain(v);
  });

  it("`asp` (ciclo 11, P4): foto antes y después de exportar, botón presente y dos criterios candidatos para la tabla", async () => {
    const dirConfig = path.join(dir, "marco-asp-p4");
    const config = { ...resolverConfiguracion({ entorno: "mock" }, { DEFONTANA_MCP_DIR: dirConfig }), debug: true };
    const { default: consultarSaldos } = await import("../../ayudas/reserva/contabilidad/consultar-saldos.js");
    const salida = new Captura();
    const codigo = await correrVerificacion(config, {
      salida: salida as never,
      json: true,
      acciones: [consultarSaldos],
      arrancadorMock: () => iniciarMock({ aspConTabla: true }),
      credencialesMock: async () => CREDENCIALES_MOCK,
    });
    expect(codigo).toBe(0);
    const doc = JSON.parse(fs.readFileSync(archivoDeForma(dirConfig), "utf8")) as {
      acciones: Array<{
        accion: string;
        asp: Array<{
          momento: string;
          botonExportar: boolean;
          tablas: number;
          candidatos: Array<{ criterio: string; filas: number; columnas: number }>;
          nombresCampo: string[];
          palabras: Record<string, number>;
        }>;
      }>;
    };
    const asp = doc.acciones.find((a) => a.accion === "contabilidad_consultar_saldos")!.asp;
    expect(asp.map((f) => f.momento)).toEqual(["antes_de_consultar", "despues_de_consultar"]);
    for (const foto of asp) {
      expect(foto.botonExportar).toBe(true);
      // Ciclo 12, P1b: nombres de campo reales (identificadores, tope 60) y conteo de palabras de la lista cerrada.
      expect(foto.nombresCampo).toEqual(expect.arrayContaining(["anofiscal", "MesIni", "MesFin", "nivel"]));
      expect(foto.nombresCampo.length).toBeLessThanOrEqual(60);
      expect(foto.palabras.Balance).toBeGreaterThan(0);
      expect(foto.tablas).toBe(2);
      // Dos criterios fijos, sin deduplicar: la tabla de más filas (4 filas, 3 columnas) y la primera bajo el formulario (2 filas, 2 columnas).
      expect(foto.candidatos).toEqual([
        { criterio: "mas_filas", filas: 4, columnas: 3 },
        { criterio: "primera_bajo_formulario", filas: 2, columnas: 2 },
      ]);
    }
    // Solo conteos y claves fijas: ni el texto de las celdas de prueba aparece en la traza.
    const textoCompleto = JSON.stringify(doc);
    for (const v of ["Ejemplo", "Dato", "Otro"]) expect(textoCompleto).not.toContain(v);
  });

  it("`asp` (ciclo 11, P4): sin tablas en el marco, `candidatos` vacío (Balance/Libros exportan por descarga)", async () => {
    const dirConfig = path.join(dir, "marco-asp-p4-sin-tablas");
    const config = { ...resolverConfiguracion({ entorno: "mock" }, { DEFONTANA_MCP_DIR: dirConfig }), debug: true };
    const { default: consultarSaldos } = await import("../../ayudas/reserva/contabilidad/consultar-saldos.js");
    const salida = new Captura();
    await correrVerificacion(config, {
      salida: salida as never,
      json: true,
      acciones: [consultarSaldos],
      arrancadorMock: () => iniciarMock(),
      credencialesMock: async () => CREDENCIALES_MOCK,
    });
    const doc = JSON.parse(fs.readFileSync(archivoDeForma(dirConfig), "utf8")) as {
      acciones: Array<{ accion: string; asp: Array<{ tablas: number; candidatos: unknown[] }> }>;
    };
    const asp = doc.acciones.find((a) => a.accion === "contabilidad_consultar_saldos")!.asp;
    expect(asp.length).toBe(2);
    for (const foto of asp) {
      expect(foto.tablas).toBe(0);
      expect(foto.candidatos).toEqual([]);
    }
  });

  it("`etapas` (ciclo 12, P2): éxito completo de una acción ASP contra el mock, 7 etapas ok", async () => {
    const dirConfig = path.join(dir, "etapas-ok");
    const config = { ...resolverConfiguracion({ entorno: "mock" }, { DEFONTANA_MCP_DIR: dirConfig }), debug: true };
    const { default: consultarSaldos } = await import("../../ayudas/reserva/contabilidad/consultar-saldos.js");
    const salida = new Captura();
    await correrVerificacion(config, {
      salida: salida as never,
      json: true,
      acciones: [consultarSaldos],
      arrancadorMock: () => iniciarMock(),
      credencialesMock: async () => CREDENCIALES_MOCK,
    });
    const doc = JSON.parse(fs.readFileSync(archivoDeForma(dirConfig), "utf8")) as {
      acciones: Array<{ accion: string; etapas?: Array<{ etapa: string; ok: boolean }> }>;
    };
    const etapas = doc.acciones.find((a) => a.accion === "contabilidad_consultar_saldos")!.etapas!;
    expect(etapas.map((e) => e.etapa)).toEqual([
      "pantalla_abierta",
      "formulario_encontrado",
      "campos_llenados",
      "consulta_enviada",
      "resultado_visible",
      "tabla_leida",
      "esquema_valido",
    ]);
    expect(etapas.every((e) => e.ok)).toBe(true);
  });

  it("`etapas` (ciclo 12, P2): con un campo faltante, falla `campos_llenados` y no hay etapas posteriores", async () => {
    // "encero" no es parte de CAMPOS_IDENTIDAD_ASP (ciclo 12, cx/marco): el marco se sigue
    // encontrando por su firma de identidad, y recién `fijar()` falla al verificar este otro campo.
    const dirConfig = path.join(dir, "etapas-campo-faltante");
    const config = { ...resolverConfiguracion({ entorno: "mock" }, { DEFONTANA_MCP_DIR: dirConfig }), debug: true };
    const { default: consultarSaldos } = await import("../../ayudas/reserva/contabilidad/consultar-saldos.js");
    const salida = new Captura();
    await correrVerificacion(config, {
      salida: salida as never,
      json: true,
      acciones: [consultarSaldos],
      arrancadorMock: () => iniciarMock({ aspSinCampos: ["encero"] }),
      credencialesMock: async () => CREDENCIALES_MOCK,
    });
    const doc = JSON.parse(fs.readFileSync(archivoDeForma(dirConfig), "utf8")) as {
      acciones: Array<{ accion: string; etapas?: Array<{ etapa: string; ok: boolean; motivo?: string }> }>;
    };
    const etapas = doc.acciones.find((a) => a.accion === "contabilidad_consultar_saldos")!.etapas!;
    expect(etapas.at(-1)).toEqual({ etapa: "campos_llenados", ok: false, motivo: "asp_campo_faltante" });
    expect(etapas.map((e) => e.etapa)).not.toContain("consulta_enviada");
  });

  it("`etapas` (ciclo 12, cx/marco): si ningún marco tiene la firma de identidad, falla `formulario_encontrado`", async () => {
    // "MesIni" SÍ es parte de CAMPOS_IDENTIDAD_ASP: ahora el marco nunca se acepta como el correcto,
    // así que el fallo ocurre dentro de `ctx.asp.abrir` (paso `esperar_iframe`), antes de `fijar()`.
    const dirConfig = path.join(dir, "etapas-sin-identidad");
    const config = { ...resolverConfiguracion({ entorno: "mock" }, { DEFONTANA_MCP_DIR: dirConfig }), debug: true };
    const { default: consultarSaldos } = await import("../../ayudas/reserva/contabilidad/consultar-saldos.js");
    const salida = new Captura();
    await correrVerificacion(config, {
      salida: salida as never,
      json: true,
      acciones: [consultarSaldos],
      arrancadorMock: () => iniciarMock({ aspSinCampos: ["MesIni"] }),
      credencialesMock: async () => CREDENCIALES_MOCK,
    });
    const doc = JSON.parse(fs.readFileSync(archivoDeForma(dirConfig), "utf8")) as {
      acciones: Array<{ accion: string; etapas?: Array<{ etapa: string; ok: boolean; motivo?: string }> }>;
    };
    const etapas = doc.acciones.find((a) => a.accion === "contabilidad_consultar_saldos")!.etapas!;
    expect(etapas.at(-1)).toEqual({ etapa: "formulario_encontrado", ok: false, ms: expect.any(Number), motivo: "asp_campo_faltante" });
    expect(etapas.map((e) => e.etapa)).not.toContain("campos_llenados");
  });

  it("condición `sidenav` (ciclo 9, P3): sin ningún href exacto, `esperar_app` encuentra el objetivo por `app-sidenav` y nunca corre `reintentar_menu`", async () => {
    const dirConfig = path.join(dir, "condicion-sidenav");
    const config = { ...resolverConfiguracion({ entorno: "mock" }, { DEFONTANA_MCP_DIR: dirConfig }), debug: true };
    const { default: buscarProductos } = await import("../../ayudas/reserva/inventario/hipotesis-articulos.js");
    const salida = new Captura();
    const codigo = await correrVerificacion(config, {
      salida: salida as never,
      json: true,
      acciones: [{ ...buscarProductos, entradaVerificacion: { texto: "perno", limite: 5 } }],
      // La variante "angular" (ciclo 9, P4) usa href reales distintos de `HASHES_MENU_CONOCIDOS`:
      // `primerMarcoConMenu` nunca encuentra nada, así que la única condición real posible (fuera de
      // "tiempo") es "sidenav".
      arrancadorMock: () => iniciarMock({ modoApertura: "angular" }),
      credencialesMock: async () => CREDENCIALES_MOCK,
    });
    expect(codigo).toBe(0);
    const archivo = archivoDeForma(dirConfig);
    const doc = JSON.parse(fs.readFileSync(archivo, "utf8")) as {
      acciones: Array<{ accion: string; pasos: Array<{ paso: string; ok: boolean; condicion?: string }> }>;
    };
    const entrada = doc.acciones.find((a) => a.accion === "inventario_hipotesis_articulos")!;
    const esperarApp = entrada.pasos.find((p) => p.paso === "esperar_app")!;
    expect(esperarApp.ok).toBe(true);
    expect(esperarApp.condicion).toBe("sidenav");
    // Como `esperar_app` ya encontró el objetivo (condición distinta de "tiempo"), `reintentar_menu`
    // nunca corre (ver `Sesion.esperarApp`).
    expect(entrada.pasos.some((p) => p.paso === "reintentar_menu")).toBe(false);
  });
});

/** `Contexto` mínimo sin navegador: alcanza para `RecolectorTraza.paso`/`envolver` sin Playwright. */
function ctxSinNavegador(): Contexto {
  const sinNavegador = () => Promise.reject(new Error("sin navegador en este test"));
  return {
    entorno: "mock",
    urlBase: async () => "http://127.0.0.1:1",
    pagina: sinNavegador,
    navegador: sinNavegador,
    ir: sinNavegador,
    red: { capturar: sinNavegador, escucharRespuesta: sinNavegador, descargarArchivo: sinNavegador },
    asp: { abrir: sinNavegador },
    descargas: { dir: "/no-existe/descargas", guardar: sinNavegador, validar: sinNavegador },
    limitador: new Limitador(),
    log: crearLogger({ nivel: "error" }),
    senal: new AbortController().signal,
    maxFilas: 500,
  };
}

describe("RecolectorTraza.paso: motivo de abrir_pantalla sin link del menú (ciclo 7, P2)", () => {
  it("si ir() no encontró el link (encontrado:false), el paso queda ok:false con motivo menu_no_encontrado", async () => {
    const traza = new RecolectorTraza();
    const accionFalsa: AccionCualquiera = definirAccion({
      nombre: "prueba_motivo_sin_menu",
      titulo: "prueba",
      descripcion: "prueba",
      dominio: "prueba",
      modo: "lectura",
      generacion: "angular-graphql",
      pantalla: "Prueba",
      entrada: EntradaPrueba,
      salida: SalidaPrueba,
      async ejecutar() {
        // Simula lo que `sesion/navegador.ts` le pasa a `anotador.paso("abrir_pantalla", ...)`
        // cuando `irSpa` no encontró el link del menú (ver `sesion/spa.ts`, `ResultadoIr`).
        await traza.paso("abrir_pantalla", async () => ({ encontrado: false }));
        return { items: [] };
      },
    });
    await traza.envolver(accionFalsa).ejecutar(ctxSinNavegador(), {});
    const entrada = traza.porAccion.get("prueba_motivo_sin_menu")!;
    const paso = entrada.pasos.find((p) => p.paso === "abrir_pantalla")!;
    expect(paso.ok).toBe(false);
    expect(paso.motivo).toBe("menu_no_encontrado");
  });

  it("si ir() encontró varios candidatos igual de buenos (motivo: menu_ambiguo), el paso queda ok:false con ese motivo (ciclo 9, P4)", async () => {
    const traza = new RecolectorTraza();
    const accionFalsa: AccionCualquiera = definirAccion({
      nombre: "prueba_motivo_ambiguo",
      titulo: "prueba",
      descripcion: "prueba",
      dominio: "prueba",
      modo: "lectura",
      generacion: "angular-graphql",
      pantalla: "Prueba",
      entrada: EntradaPrueba,
      salida: SalidaPrueba,
      async ejecutar() {
        // Simula lo que `sesion/spa.ts` devuelve cuando varios enlaces calzan igual de bien para la
        // misma pantalla y no se hizo clic en ninguno (ver `ResultadoIr.motivo`).
        await traza.paso("abrir_pantalla", async () => ({ encontrado: false, motivo: "menu_ambiguo" }));
        return { items: [] };
      },
    });
    await traza.envolver(accionFalsa).ejecutar(ctxSinNavegador(), {});
    const entrada = traza.porAccion.get("prueba_motivo_ambiguo")!;
    const paso = entrada.pasos.find((p) => p.paso === "abrir_pantalla")!;
    expect(paso.ok).toBe(false);
    expect(paso.motivo).toBe("menu_ambiguo");
  });

  it("si ir() devuelve candidatos (ciclo 10, P2), el paso los conserva tal cual (nunca texto libre fuera de PALABRAS_SONDEO)", async () => {
    const traza = new RecolectorTraza();
    const accionFalsa: AccionCualquiera = definirAccion({
      nombre: "prueba_candidatos",
      titulo: "prueba",
      descripcion: "prueba",
      dominio: "prueba",
      modo: "lectura",
      generacion: "angular-graphql",
      pantalla: "Prueba",
      entrada: EntradaPrueba,
      salida: SalidaPrueba,
      async ejecutar() {
        await traza.paso("abrir_pantalla", async () => ({
          encontrado: false,
          motivo: "menu_ambiguo",
          candidatos: [
            { cadena: ["Documentos", "Ventas"], profundidad: 2, posicion: 0 },
            { cadena: ["Documentos", "Ventas"], profundidad: 3, posicion: 1 },
          ],
        }));
        return { items: [] };
      },
    });
    await traza.envolver(accionFalsa).ejecutar(ctxSinNavegador(), {});
    const entrada = traza.porAccion.get("prueba_candidatos")!;
    const paso = entrada.pasos.find((p) => p.paso === "abrir_pantalla")!;
    expect(paso.motivo).toBe("menu_ambiguo");
    expect(paso.candidatos).toEqual([
      { cadena: ["Documentos", "Ventas"], profundidad: 2, posicion: 0 },
      { cadena: ["Documentos", "Ventas"], profundidad: 3, posicion: 1 },
    ]);
  });

  it("si ir() sí encontró el link (encontrado:true), el paso queda ok:true, sin motivo", async () => {
    const traza = new RecolectorTraza();
    const accionFalsa: AccionCualquiera = definirAccion({
      nombre: "prueba_motivo_con_menu",
      titulo: "prueba",
      descripcion: "prueba",
      dominio: "prueba",
      modo: "lectura",
      generacion: "angular-graphql",
      pantalla: "Prueba",
      entrada: EntradaPrueba,
      salida: SalidaPrueba,
      async ejecutar() {
        await traza.paso("abrir_pantalla", async () => ({ encontrado: true }));
        return { items: [] };
      },
    });
    await traza.envolver(accionFalsa).ejecutar(ctxSinNavegador(), {});
    const entrada = traza.porAccion.get("prueba_motivo_con_menu")!;
    const paso = entrada.pasos.find((p) => p.paso === "abrir_pantalla")!;
    expect(paso.ok).toBe(true);
    expect(paso.motivo).toBeUndefined();
  });

  it("un paso distinto de abrir_pantalla nunca recibe `motivo`, cualquiera sea la forma de lo resuelto", async () => {
    const traza = new RecolectorTraza();
    const accionFalsa: AccionCualquiera = definirAccion({
      nombre: "prueba_motivo_otro_paso",
      titulo: "prueba",
      descripcion: "prueba",
      dominio: "prueba",
      modo: "lectura",
      generacion: "angular-graphql",
      pantalla: "Prueba",
      entrada: EntradaPrueba,
      salida: SalidaPrueba,
      async ejecutar() {
        await traza.paso("esperar_app", async () => ({ encontrado: false }));
        return { items: [] };
      },
    });
    await traza.envolver(accionFalsa).ejecutar(ctxSinNavegador(), {});
    const entrada = traza.porAccion.get("prueba_motivo_otro_paso")!;
    const paso = entrada.pasos.find((p) => p.paso === "esperar_app")!;
    expect(paso.ok).toBe(true);
    expect(paso.motivo).toBeUndefined();
  });
});
