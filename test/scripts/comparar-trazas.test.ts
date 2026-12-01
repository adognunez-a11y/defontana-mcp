/**
 * `scripts/comparar-trazas.mjs`: comparación de dos JSON ficticios de
 * forma/traza. Todos los datos son inventados (Comercial Ejemplo SpA,
 * RUT 11.111.111-1).
 */
import fs from "node:fs";
import path from "node:path";
import { Writable } from "node:stream";
import { afterAll, describe, expect, it } from "vitest";
import { compararTrazas, main } from "../../scripts/comparar-trazas.mjs";

const DIR_TEMPORAL = fs.mkdtempSync(path.join(import.meta.dirname, ".tmp-comparar-trazas-"));
afterAll(() => fs.rmSync(DIR_TEMPORAL, { recursive: true, force: true }));

const MENU = {
  "Ventas › Documentos (o Compras › Documentos)": true,
  "Inventario › Artículos": true,
  "Contabilidad › Balance": false,
  "Contabilidad › Libros de compra y venta": false,
};

const ESTRUCTURA = {
  etiquetas: { a: 12, button: 3, nav: 1, ul: 0, li: 8, input: 2, select: 1, iframe: 0, canvas: 0, img: 1, form: 0 },
  roles: { menu: 1, menuitem: 3, navigation: 0, button: 0, link: 4, tree: 0, treeitem: 0 },
  appRoot: true,
  shadowHosts: 0,
  selectorEmpresa: true,
  campoContrasena: false,
  scroll: true,
  largoTexto: 1234,
  palabras: {
    Ventas: { total: 4, porEtiqueta: { a: 3, li: 1 }, dentroDeNavOMenu: 2 },
    Documentos: { total: 2, porEtiqueta: { a: 2 }, dentroDeNavOMenu: 2 },
    Inventario: { total: 0, porEtiqueta: {}, dentroDeNavOMenu: 1 },
  },
  // Claves fuera de la lista blanca: la comparación nunca debe imprimirlas.
  div: 999,
  banderaRara: true,
  "RUT 11.111.111-1": { total: 1, dentroDeNavOMenu: 1 },
};

const PAGINAS = [
  {
    url: "https://app.ejemplo.cl/",
    cargado: true,
    marcos: [{ url: "https://app.ejemplo.cl/", cargado: true, menu: MENU, estructura: ESTRUCTURA }],
  },
];

function accionFicticia(extra = {}) {
  return {
    accion: "consultar_ventas",
    esquema: true,
    error: null,
    pasos: [
      { paso: "login", ok: true, ms: 120 },
      { paso: "abrir_pantalla", ok: true, ms: 1000, motivo: "menu_encontrado" },
      { paso: "esperar_app", ok: true, ms: 80, condicion: "sondeo" },
    ],
    red: [
      {
        metodo: "POST",
        url: "https://app.ejemplo.cl/graphql",
        operationName: "Ventas",
        pagina: 0,
        marco: "https://app.ejemplo.cl/",
      },
    ],
    descartadas: { imagen: 1, fuente: 0, estilo: 2, otro: 0 },
    menu: MENU,
    paginas: PAGINAS,
    // Dato ficticio que la comparación NO debe imprimir.
    valorFicticio: "Comercial Ejemplo SpA · RUT 11.111.111-1",
    ...extra,
  };
}

function trazaFicticia(acciones = [accionFicticia()]) {
  return {
    herramienta: "defontana-mcp doctor --verificar-acciones --debug",
    formato: 1,
    entorno: "prueba",
    nota: "Comercial Ejemplo SpA · RUT 11.111.111-1",
    // Copia profunda: cada corrida debe poder mutarse sin tocar la otra.
    acciones: clonar(acciones),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- fixtures de prueba, forma variable a propósito
const clonar = (valor: any): any => JSON.parse(JSON.stringify(valor));

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- fixtures de prueba, forma variable a propósito
function comparar(anterior: any, nuevo: any): string {
  return compararTrazas(JSON.stringify(anterior), JSON.stringify(nuevo));
}

function capturar() {
  let salida = "";
  let errores = "";
  const out = new Writable({
    write(chunk, _enc, cb) {
      salida += chunk.toString();
      cb();
    },
  });
  const err = new Writable({
    write(chunk, _enc, cb) {
      errores += chunk.toString();
      cb();
    },
  });
  return { out, err, leer: () => salida, leerErrores: () => errores };
}

describe("comparación de trazas", () => {
  it("imprime Sin cambios cuando los dos JSON son iguales", () => {
    expect(comparar(trazaFicticia(), trazaFicticia())).toBe("Sin cambios\n");
  });

  it("muestra una acción que pasa de error a ok y de esquema false a true", () => {
    const anterior = trazaFicticia([
      accionFicticia({ esquema: false, error: "no_se_capturo_api" }),
    ]);
    const nuevo = trazaFicticia();

    const salida = comparar(anterior, nuevo);
    expect(salida).toContain("consultar_ventas: error no_se_capturo_api→ok | esquema false→true");
    expect(salida).not.toContain("Comercial Ejemplo SpA");
    expect(salida).not.toContain("11.111.111-1");
  });

  it("muestra una pantalla del menú que pasa de false a true en su marco", () => {
    const anterior = trazaFicticia();
    const nuevo = trazaFicticia();
    nuevo.acciones[0].paginas[0].marcos[0].menu["Contabilidad › Balance"] = true;

    const salida = comparar(anterior, nuevo);
    expect(salida).toContain("Menú:");
    expect(salida).toContain(
      "p0/m0 https://app.ejemplo.cl/ | Contabilidad › Balance false→true",
    );
    expect(salida).toContain("(1 acción)");
  });

  it("muestra pasos que cambian de estado, motivo, condición y duración >50%", () => {
    const anterior = trazaFicticia();
    const nuevo = trazaFicticia();
    const marcos = nuevo.acciones[0];
    marcos.pasos[0].ms = 130; // +8%: no debe aparecer
    marcos.pasos[1] = { paso: "abrir_pantalla", ok: false, ms: 1600, motivo: "menu_no_encontrado" };
    marcos.pasos[2] = { paso: "esperar_app", ok: true, ms: 200, condicion: "tiempo" };

    const salida = comparar(anterior, nuevo);
    expect(salida).not.toContain("login: ms");
    expect(salida).toContain("abrir_pantalla: ok→FALLO | motivo menu_encontrado→menu_no_encontrado | ms 1000→1600 (+60%)");
    expect(salida).toContain("esperar_app: condicion sondeo→tiempo | ms 80→200 (+150%)");
  });

  it("muestra los conteos de red y descartadas que cambiaron", () => {
    const anterior = trazaFicticia();
    const nuevo = trazaFicticia();
    nuevo.acciones[0].red.push({
      metodo: "GET",
      url: "https://app.ejemplo.cl/otra",
      operationName: null,
      pagina: 0,
      marco: "https://app.ejemplo.cl/",
    });
    nuevo.acciones[0].descartadas = { imagen: 2, fuente: 0, estilo: 0, otro: 3 };

    const salida = comparar(anterior, nuevo);
    expect(salida).toContain("consultar_ventas: red 1→2 | descartadas imagen 1→2 | descartadas estilo 2→0 | descartadas otro 0→3");
  });

  it("muestra solo etiquetas, banderas y palabras de la lista blanca", () => {
    const anterior = trazaFicticia();
    const nuevo = trazaFicticia();
    const estructura = nuevo.acciones[0].paginas[0].marcos[0].estructura;
    estructura.etiquetas.a = 13;
    estructura.etiquetas.div = 1000; // fuera de la lista blanca
    estructura.appRoot = false;
    estructura.shadowHosts = 2;
    estructura.largoTexto = 0;
    estructura.palabras.Ventas = { total: 5, porEtiqueta: { a: 4 }, dentroDeNavOMenu: 3 };
    estructura.banderaRara = false; // fuera de la lista blanca
    estructura["RUT 11.111.111-1"] = { total: 9, dentroDeNavOMenu: 9 }; // fuera de la lista blanca

    const salida = comparar(anterior, nuevo);
    expect(salida).toContain("Estructura:");
    expect(salida).toContain("etiquetas a 12→13");
    expect(salida).toContain("appRoot sí→no");
    expect(salida).toContain("shadowHosts 0→2");
    expect(salida).toContain("largoTexto 1234→0");
    expect(salida).toContain("palabras Ventas 4/2→5/3");
    expect(salida).not.toContain("div 999→1000");
    expect(salida).not.toContain("banderaRara");
    expect(salida).not.toContain("11.111.111-1");
  });

  it("sale con código 1 y sin mostrar el contenido si un archivo no sirve", () => {
    const invalido = path.join(DIR_TEMPORAL, "invalido.json");
    fs.writeFileSync(invalido, "{ esto no es json", "utf8");
    const valido = path.join(DIR_TEMPORAL, "valido.json");
    fs.writeFileSync(valido, JSON.stringify(trazaFicticia()), "utf8");

    const a = capturar();
    expect(main([valido, invalido], a.out, a.err)).toBe(1);
    expect(a.leer()).toBe("");
    expect(a.leerErrores()).toContain("el archivo nuevo no es JSON válido");
    expect(a.leerErrores()).toContain(invalido);
    expect(a.leerErrores()).not.toContain("esto no es json");

    const sinAcciones = path.join(DIR_TEMPORAL, "sin-acciones.json");
    fs.writeFileSync(sinAcciones, JSON.stringify({ herramienta: "x", acciones: "no-es-lista" }), "utf8");
    const b = capturar();
    expect(main([valido, sinAcciones], b.out, b.err)).toBe(1);
    expect(b.leer()).toBe("");
    expect(b.leerErrores()).toContain('"acciones"');
  });

  it("deja la salida bajo 2500 caracteres", () => {
    const anterior = trazaFicticia([
      accionFicticia(),
      accionFicticia({ accion: "consultar_compras", esquema: false, error: "no_se_capturo_api" }),
    ]);
    const nuevo = clonar(anterior);
    nuevo.acciones[0].error = "salida_invalida";
    nuevo.acciones[0].esquema = false;
    nuevo.acciones[1].error = null;
    nuevo.acciones[1].esquema = true;
    nuevo.acciones[0].pasos[1] = { paso: "abrir_pantalla", ok: false, ms: 1500, motivo: "menu_no_encontrado" };
    nuevo.acciones[0].descartadas = { imagen: 2, fuente: 0, estilo: 0, otro: 0 };
    nuevo.acciones[0].paginas[0].marcos[0].menu["Contabilidad › Balance"] = true;
    nuevo.acciones[0].paginas[0].marcos[0].estructura.palabras.Ventas = {
      total: 9,
      dentroDeNavOMenu: 7,
    };

    const salida = comparar(anterior, nuevo);
    expect(salida.length).toBeLessThan(2500);
  });
});
