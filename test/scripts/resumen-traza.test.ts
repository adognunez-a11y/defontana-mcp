/**
 * `scripts/resumen-traza.mjs`: resumen del JSON ficticio de forma/traza.
 * Todos los datos son inventados (Comercial Ejemplo SpA, RUT 11.111.111-1).
 */
import fs from "node:fs";
import path from "node:path";
import { Writable } from "node:stream";
import { afterAll, describe, expect, it } from "vitest";
import { main, resumirTraza } from "../../scripts/resumen-traza.mjs";

const DIR_TEMPORAL = fs.mkdtempSync(path.join(import.meta.dirname, ".tmp-resumen-traza-"));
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
};

const PAGINAS = [
  {
    url: "https://app.ejemplo.cl/",
    cargado: true,
    marcos: [
      { url: "https://app.ejemplo.cl/", cargado: true, menu: MENU, estructura: ESTRUCTURA },
      {
        url: "https://app.ejemplo.cl/marco-ejemplo",
        cargado: true,
        menu: { ...MENU, "Contabilidad › Balance": true },
        estructura: { ...ESTRUCTURA, appRoot: false, largoTexto: 0 },
      },
    ],
  },
  { url: "https://app.ejemplo.cl/otra-pestana", cargado: false, marcos: [] },
];

function accionFicticia(nombre: string, extra: Record<string, unknown> = {}) {
  return {
    accion: nombre,
    esquema: true,
    error: null,
    salida: { tipo: "object", campos: { total: "number" } },
    apis: [{ url: "https://app.ejemplo.cl/graphql", forma: { tipo: "object", campos: { total: "number" } } }],
    asp: [],
    pasos: [
      { paso: "login", ok: true, ms: 120 },
      { paso: "abrir_pantalla", ok: false, ms: 15000, motivo: "menu_no_encontrado" },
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
    iframes: [],
    menu: MENU,
    paginas: PAGINAS,
    descartadas: { imagen: 1, fuente: 0, estilo: 2, otro: 0 },
    // Dato ficticio que el resumen NO debe imprimir.
    valorFicticio: "Comercial Ejemplo SpA · RUT 11.111.111-1",
    ...extra,
  };
}

function trazaFicticia() {
  return {
    herramienta: "defontana-mcp doctor --verificar-acciones --debug",
    formato: 1,
    entorno: "prueba",
    nota: "Comercial Ejemplo SpA · RUT 11.111.111-1",
    acciones: [
      accionFicticia("consultar_ventas"),
      accionFicticia("consultar_compras", {
        esquema: false,
        error: "no_se_capturo_api",
        pasos: [
          { paso: "abrir_dashboard", ok: true, ms: 50 },
          { paso: "esperar_api", ok: false, ms: 10000 },
        ],
      }),
    ],
  };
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

describe("resumen de la traza", () => {
  it("resume el formato histórico con una advertencia explícita", () => {
    const salida = resumirTraza(JSON.stringify(trazaFicticia()));

    expect(salida.startsWith("Histórico: diagnóstico con texto libre; no es un filtro de privacidad.\n")).toBe(true);
    expect(salida).toContain("consultar_ventas | error: ok | esquema: true");
    expect(salida).toContain("consultar_compras | error: no_se_capturo_api | esquema: false");
    expect(salida).toContain("abrir_pantalla:FALLO:15000 motivo=menu_no_encontrado");
    expect(salida).toContain("esperar_app:ok:80 condicion=sondeo");
    expect(salida).toContain("red: 1 | descartadas: imagen=1 fuente=0 estilo=2 otro=0");
    expect(salida).toContain("https://app.ejemplo.cl/marco-ejemplo");
    expect(salida).toContain("menu=Ventas › Documentos (o Compras › Documentos), Inventario › Artículos");
    expect(salida).toContain("a=12 button=3 nav=1 li=8 input=2 select=1 img=1");
    expect(salida).toContain("appRoot=sí shadowHosts=0 selectorEmpresa=sí campoContrasena=no scroll=sí largoTexto=1234");
    expect(salida).toContain("Documentos=2/2 Ventas=4/2");
    expect(salida).not.toContain("Inventario=0");
    // Nada fuera de las claves listadas (ni el dato ficticio del fixture).
    expect(salida).not.toContain("Comercial Ejemplo SpA");
    expect(salida).not.toContain("11.111.111-1");
    expect(salida).not.toContain("porEtiqueta");
  });

  it("documenta que los campos históricos con texto libre se conservan", () => {
    const marcador = "diagnostico_libre";
    const salida = resumirTraza(JSON.stringify({ acciones: [{ accion: marcador, error: marcador, pasos: [{ paso: marcador, motivo: marcador }] }] }));

    expect(salida).toContain("Histórico: diagnóstico con texto libre; no es un filtro de privacidad.");
    expect(salida).toContain(marcador);
  });

  it("despacha familias y versiones sin aceptar mezclas ni formatos incompletos", () => {
    const historico = (extra: Record<string, unknown> = {}) => JSON.stringify({ acciones: [], ...extra });
    const grabacion = (extra: Record<string, unknown> = {}) => JSON.stringify({ formato: 1, pasos: [], marcos: [], red: [], ...extra });

    expect(resumirTraza(historico())).toContain("Histórico: diagnóstico con texto libre");
    expect(resumirTraza(historico({ formato: 1 }))).toContain("Histórico: diagnóstico con texto libre");
    for (const formato of [2, "1", null]) {
      expect(() => resumirTraza(historico({ formato }))).toThrow("versión histórica no admitida");
    }

    expect(resumirTraza(grabacion({ campoExtra: "marcadorejemplo" }))).not.toContain("marcadorejemplo");
    for (const formato of [2, "1", null]) {
      expect(() => resumirTraza(grabacion({ formato }))).toThrow("formato de grabación inválido");
    }
    expect(() => resumirTraza(JSON.stringify({ pasos: [], marcos: [], red: [] }))).toThrow("formato de grabación inválido");
    expect(() => resumirTraza(JSON.stringify({ formato: 1 }))).toThrow("formato de grabación inválido");
    for (const clave of ["pasos", "marcos", "red"]) {
      const incompleto: Record<string, unknown> = { formato: 1, pasos: [], marcos: [], red: [] };
      delete incompleto[clave];
      expect(() => resumirTraza(JSON.stringify(incompleto))).toThrow("formato de grabación inválido");
      expect(() => resumirTraza(JSON.stringify({ ...incompleto, [clave]: null }))).toThrow("formato de grabación inválido");
    }

    for (const [clave, valor] of [["pasos", null], ["marcos", "x"], ["red", false]] as const) {
      expect(() => resumirTraza(JSON.stringify({ acciones: [], [clave]: valor }))).toThrow("formatos mezclados");
    }
    expect(() => resumirTraza(JSON.stringify({}))).toThrow('el archivo no tiene una lista "acciones"');
    for (const raiz of [null, 1, "texto", []]) {
      expect(() => resumirTraza(JSON.stringify(raiz))).toThrow("el formato no está admitido");
    }
  });

  it("ciclo 12, P2: imprime las etapas ASP en su bloque, marcando la que falló con su motivo", () => {
    const contenido = JSON.stringify({
      acciones: [
        accionFicticia("contabilidad_consultar_saldos", {
          etapas: [
            { etapa: "pantalla_abierta", ok: true, ms: 5 },
            { etapa: "formulario_encontrado", ok: true, ms: 5 },
            { etapa: "campos_llenados", ok: false, motivo: "asp_campo_faltante" },
          ],
        }),
        accionFicticia("inventario_buscar_productos"),
      ],
      paginas: PAGINAS,
    });
    const resumen = resumirTraza(contenido);
    expect(resumen).toContain("Etapas ASP:");
    expect(resumen).toContain("- contabilidad_consultar_saldos: pantalla_abierta:ok formulario_encontrado:ok campos_llenados:FALLO motivo=asp_campo_faltante");
    // Sin `etapas` la acción no aparece en el bloque.
    expect(resumen).not.toContain("- inventario_buscar_productos: pantalla_abierta");
  });

  it("no repite paginas/estructura cuando son iguales en todas las acciones", () => {
    const salida = resumirTraza(JSON.stringify(trazaFicticia()));

    expect(salida.match(/\(igual en las 2 acciones\)/g)).toHaveLength(2);
    expect(salida.match(/marco-ejemplo/g)).toHaveLength(1);
    expect(salida.match(/largoTexto=1234/g)).toHaveLength(1);
  });

  it("muestra (sin <bloque>) y sigue cuando falta un bloque", () => {
    const salida = resumirTraza(
      JSON.stringify({ acciones: [{ accion: "solo_accion", esquema: null, error: null }] }),
    );

    expect(salida).toContain("esquema: null");
    expect(salida).toContain("(sin pasos)");
    expect(salida).toContain("red: (sin red)");
    expect(salida).toContain("descartadas: (sin descartadas)");
    expect(salida).toContain("(sin paginas)");
    expect(salida).toContain("(sin estructura)");
  });

  it("sale con código 1 si el JSON no es válido o no trae acciones", () => {
    const invalido = path.join(DIR_TEMPORAL, "invalido.json");
    fs.writeFileSync(invalido, "{ esto no es json", "utf8");
    const a = capturar();
    expect(main([invalido], a.out, a.err)).toBe(1);
    expect(a.leer()).toBe("");
    expect(a.leerErrores()).toBe("[resumen-traza] el archivo no es JSON válido\n");
    expect(a.leerErrores()).not.toContain("esto no es json");

    const sinAcciones = path.join(DIR_TEMPORAL, "sin-acciones.json");
    fs.writeFileSync(sinAcciones, JSON.stringify({ herramienta: "x", acciones: "no-es-lista" }), "utf8");
    const b = capturar();
    expect(main([sinAcciones], b.out, b.err)).toBe(1);
    expect(b.leer()).toBe("");
    expect(b.leerErrores()).toBe('[resumen-traza] el archivo no tiene una lista "acciones"\n');

    const conBOM = path.join(DIR_TEMPORAL, "bom.json");
    fs.writeFileSync(conBOM, `\uFEFF${JSON.stringify({ formato: 1, pasos: [], marcos: [], red: [] })}`, "utf8");
    const c = capturar();
    expect(main([conBOM], c.out, c.err)).toBe(1);
    expect(c.leer()).toBe("");
    expect(c.leerErrores()).toBe("[resumen-traza] el archivo no es JSON válido\n");
  });

  it("mantiene stdout y stderr exactos para uso sin ruta", () => {
    const salida = capturar();
    expect(main([], salida.out, salida.err)).toBe(2);
    expect(salida.leer()).toBe("");
    expect(salida.leerErrores()).toBe("uso: node scripts/resumen-traza.mjs <ruta-al-json>\n");
  });

  it("reduce excepciones no reconocidas a un error fijo sin salida parcial", () => {
    const archivo = path.join(DIR_TEMPORAL, "excepcion.json");
    fs.writeFileSync(archivo, JSON.stringify({ acciones: [] }), "utf8");
    const salida = capturar();
    const resumidorHostil = () => {
      throw new Error("/ruta/marcadorejemplo\nstack marcadorejemplo");
    };
    const mainConResumidor = main as unknown as (
      argv: string[],
      out: Writable,
      err: Writable,
      resumidor: (contenido: string) => string,
    ) => number;

    expect(mainConResumidor([archivo], salida.out, salida.err, resumidorHostil)).toBe(1);
    expect(salida.leer()).toBe("");
    expect(salida.leerErrores()).toBe("[resumen-traza] archivo inválido\n");
    expect(salida.leerErrores()).not.toContain("marcadorejemplo");
  });

  it("admite exactamente 256 KiB de salida y rechaza el byte siguiente sin salida parcial", () => {
    const limite = 256 * 1024;
    const base = resumirTraza(JSON.stringify({ acciones: [{ error: "x" }] }));
    const longitud = limite - Buffer.byteLength(base, "utf8") + 1;
    const exacto = resumirTraza(JSON.stringify({ acciones: [{ error: "x".repeat(longitud) }] }));
    expect(Buffer.byteLength(exacto, "utf8")).toBe(limite);

    const excesivo = path.join(DIR_TEMPORAL, "resumen-excesivo.json");
    fs.writeFileSync(excesivo, JSON.stringify({ acciones: [{ error: "x".repeat(longitud + 1) }] }), "utf8");
    const salida = capturar();
    expect(main([excesivo], salida.out, salida.err)).toBe(1);
    expect(salida.leer()).toBe("");
    expect(salida.leerErrores()).toBe("[resumen-traza] el resumen supera 256 KiB\n");
  });

  it("falla cerrado ante formato de grabación inválido con canales exactos", () => {
    const archivo = path.join(DIR_TEMPORAL, "formato-invalido.json");
    fs.writeFileSync(archivo, JSON.stringify({ formato: 1, pasos: [], marcos: [], red: null }), "utf8");
    const salida = capturar();
    expect(main([archivo], salida.out, salida.err)).toBe(1);
    expect(salida.leer()).toBe("");
    expect(salida.leerErrores()).toBe("[resumen-traza] formato de grabación inválido\n");
  });
});
