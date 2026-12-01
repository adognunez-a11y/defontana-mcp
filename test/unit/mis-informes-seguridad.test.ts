/**
 * Mis Informes: la única excepción al bloqueo de mutations, el lector de .xlsx y la descarga del
 * archivo firmado. Cada test falla si la protección se quitara.
 */
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { acotarFilas, empresaDelToken, separarTotales, slugInforme } from "../../src/acciones/inventario/mis-informes.js";
import { esUrlApiInformes, esUrlArchivoInforme } from "../../src/nucleo/informes.js";
import { camposRaizMutation } from "../../src/nucleo/parseo.js";
import { leerXlsx, tablaDesdeFilas } from "../../src/nucleo/xlsx.js";
import { crearHelpersRed, esMutacionDeInforme } from "../../src/sesion/red.js";
import { xlsxDeFilas, zipSinComprimir } from "../../mock/xlsx.js";

const API = "https://sls-inventario-informes-prod.defontana.com/graphql";
const GENERAR = "mutation G($input: InputInformeMayorAuxiliar!) { generarInformeMayorAuxiliar(input: $input) { idOperacion } }";

describe("mutations de Mis Informes: lista cerrada por campo raíz y por API", () => {
  it("permite solo las de generar informe, hacia la API de informes", () => {
    expect(esMutacionDeInforme(GENERAR, API)).toBe(true);
    expect(
      esMutacionDeInforme('mutation A($i: String!) { generarArchivoParteAsync(idOperacion: $i, parte: "part1", formato: "excel", tipoInforme: "X") }', API),
    ).toBe(true);
    // Loopback (el mock) solo con la bandera de `--entorno mock` (H5 de la revisión de 6dc3dd7).
    expect(esMutacionDeInforme(GENERAR, "http://127.0.0.1:4000/graphql/inventario-informes", true)).toBe(true);
    expect(esMutacionDeInforme(GENERAR, "http://127.0.0.1:4000/graphql/inventario-informes")).toBe(false);
  });

  it("la guarda exige además que la acción esté marcada generaEnErp: sin permiso, ni la mutation de informe sale", async () => {
    const GENERAR_URL = "https://sls-inventario-informes-prod.defontana.com/graphql";
    const crear = (permitir: boolean | undefined, pedidas: string[]) =>
      crearHelpersRed({
        sesion: {
          navegador: async () => ({
            on(_ev: string, fn: (r: unknown) => void) {
              fn({ url: () => GENERAR_URL, headers: () => ({ authorization: "token-falso" }), postData: () => null });
            },
            off() {},
          }),
          pagina: async () => ({ waitForTimeout: async () => {} }),
          ir: async () => ({ encontrado: true }),
        } as never,
        limitador: { api: async () => undefined } as never,
        log: {} as never,
        senal: new AbortController().signal,
        permitirMutacionesDeInforme: permitir,
        fetch: (async (url: string) => {
          pedidas.push(url);
          return new Response(JSON.stringify({ data: { ok: true } }));
        }) as never,
      });
    for (const permitir of [undefined, false]) {
      const pedidas: string[] = [];
      const api = await crear(permitir, pedidas).capturar("#/x", () => true, { esperaMs: 10 });
      await expect(api.graphql(GENERAR)).rejects.toMatchObject({ subcodigo: "mutation_bloqueada" });
      expect(pedidas).toEqual([]);
    }
    const pedidas: string[] = [];
    const api = await crear(true, pedidas).capturar("#/x", () => true, { esperaMs: 10 });
    await api.graphql(GENERAR);
    expect(pedidas).toEqual([GENERAR_URL]);
    // Aun con permiso, otra raíz sigue bloqueada.
    await expect(api.graphql("mutation { borrarArticulo(id: 1) { ok } }")).rejects.toMatchObject({ subcodigo: "mutation_bloqueada" });
  });

  it("rechaza otras raíces, alias que disfrazan otra, varias operaciones, fragmentos y otros hosts", () => {
    for (const q of [
      "mutation { borrarArticulo(id: 1) { ok } }",
      "mutation { generarInformeMayorAuxiliar(input: {}) { idOperacion } borrarArticulo(id: 1) { ok } }",
      "mutation { generarInformeMayorAuxiliar: borrarArticulo(id: 1) { ok } }",
      "mutation A { generarInformeDocumentos(input: {}) { idOperacion } } mutation B { borrarArticulo(id: 1) }",
      "mutation { ...F } fragment F on Mutation { borrarArticulo(id: 1) }",
      "mutation @x { generarInformeDocumentos(input: {}) { idOperacion } }",
      "query { generarInformeDocumentos }",
      "mutation { generarInformeDocumentos(input: {}) { idOperacion } , }} mutation { borrarArticulo }",
    ]) {
      expect(esMutacionDeInforme(q, API), q).toBe(false);
    }
    for (const url of [
      "https://sls-inventario-cl-prod.defontana.com/graphql",
      "https://sls-inventario-informes-prod.defontana.com.evil.example/graphql",
      "http://sls-inventario-informes-prod.defontana.com/graphql",
      "https://sls-inventario-informes-prod.defontana.com:8443/graphql",
      "http://10.0.0.1/graphql/inventario-informes",
    ]) {
      expect(esUrlApiInformes(url), url).toBe(false);
      expect(esMutacionDeInforme(GENERAR, url), url).toBe(false);
    }
  });

  it("camposRaizMutation lee alias, argumentos y selecciones; nombres en strings o comentarios no cuentan", () => {
    expect(camposRaizMutation('mutation { a: generarInformeArticulo(input: { x: "}" }) { b } # borrarTodo\n }')).toEqual(["generarInformeArticulo"]);
    expect(camposRaizMutation('mutation { generarInformeArticulo(input: { x: "borrarTodo(" }) { b } }')).toEqual(["generarInformeArticulo"]);
    expect(camposRaizMutation("mutation { }")).toBeNull();
    expect(camposRaizMutation("mutation { a(b: 1 { c } }")).toBeNull();
  });

});

describe("archivo firmado: origen y tamaño", () => {
  it("solo S3 por https o el mock en loopback bajo /s3/", () => {
    expect(esUrlArchivoInforme("https://bucket-ejemplo.s3.amazonaws.com/a/b.xlsx?X-Amz-Signature=1")).toBe(true);
    expect(esUrlArchivoInforme("https://bucket-ejemplo.s3.us-east-1.amazonaws.com/a/b.xlsx")).toBe(true);
    expect(esUrlArchivoInforme("https://s3.us-east-1.amazonaws.com/bucket/a.xlsx")).toBe(true);
    expect(esUrlArchivoInforme("http://127.0.0.1:4000/s3/a/b.xlsx", true)).toBe(true);
    for (const url of [
      // Loopback sin la bandera del mock, y servicios de AWS que no son S3 (H4, H5).
      "http://127.0.0.1:4000/s3/a/b.xlsx",
      "https://sts.amazonaws.com/?Action=GetCallerIdentity",
      "https://abc.execute-api.us-east-1.amazonaws.com/prod/x",
      "https://ec2.us-east-1.amazonaws.com/",
      "http://bucket.s3.amazonaws.com/a.xlsx",
      "https://amazonaws.com.evil.example/a.xlsx",
      "https://evil.example/s3/a.xlsx",
      "https://user@bucket.s3.amazonaws.com/a.xlsx",
      "https://bucket.s3.amazonaws.com:444/a.xlsx",
      "http://127.0.0.1:4000/otra/a.xlsx",
      "file:///etc/passwd",
    ]) {
      expect(esUrlArchivoInforme(url), url).toBe(false);
    }
  });

  it("descargarArchivo: rechaza otro origen sin pedirlo, 403/404 es 'todavía no', y corta archivos enormes", async () => {
    const pedidas: string[] = [];
    const respuesta = { actual: new Response("x", { status: 200 }) };
    const red = crearHelpersRed({
      sesion: {} as never,
      limitador: { api: async () => undefined } as never,
      log: {} as never,
      senal: new AbortController().signal,
      loopbackPermitido: true,
      fetch: (async (url: string, init: RequestInit) => {
        pedidas.push(url);
        expect(init.redirect).toBe("error");
        expect((init.headers as Record<string, string> | undefined)?.["authorization"]).toBeUndefined();
        return respuesta.actual;
      }) as never,
    });
    await expect(red.descargarArchivo("https://evil.example/a.xlsx")).rejects.toMatchObject({ subcodigo: "respuesta_api_inesperada" });
    expect(pedidas).toEqual([]);
    respuesta.actual = new Response("no", { status: 403 });
    expect(await red.descargarArchivo("http://127.0.0.1:1/s3/a.xlsx")).toBeNull();
    respuesta.actual = new Response("abcdef", { status: 200 });
    await expect(red.descargarArchivo("http://127.0.0.1:1/s3/a.xlsx", { maxBytes: 3 })).rejects.toMatchObject({ subcodigo: "respuesta_api_inesperada" });
    // Sin content-length (chunked): corta al pasar el tope, sin leer el resto (H3).
    let leidos = 0;
    const flujo = new ReadableStream<Uint8Array>({
      pull(c) {
        leidos += 1024;
        c.enqueue(new Uint8Array(1024));
        if (leidos > 10 * 1024 * 1024) c.close();
      },
    });
    respuesta.actual = new Response(flujo, { status: 200 });
    await expect(red.descargarArchivo("http://127.0.0.1:1/s3/a.xlsx", { maxBytes: 4096 })).rejects.toMatchObject({ subcodigo: "respuesta_api_inesperada" });
    expect(leidos).toBeLessThan(64 * 1024);
  });
});

describe("lector de .xlsx", () => {
  it("lee el xlsx del mock: texto, números, booleanos y entidades", () => {
    const filas = leerXlsx(xlsxDeFilas([["Código", "Nombre <&> \"x\""], ["A-1", 1.5], [null, true]]));
    expect(filas).toEqual([["Código", 'Nombre <&> "x"'], ["A-1", 1.5], [null, true]]);
  });

  it("strings compartidos y deflate", () => {
    const hoja = '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row></sheetData></worksheet>';
    const ss = "<sst><si><t>Uno</t></si><si><r><t>Do</t></r><r><t>s</t></r><rPh><t>x</t></rPh></si></sst>";
    const zip = zipDeflate([
      ["xl/worksheets/sheet1.xml", hoja],
      ["xl/sharedStrings.xml", ss],
    ]);
    expect(leerXlsx(zip)).toEqual([["Uno", null, "Dos"]]);
  });

  it("recorta el nombre de las columnas repetidas aunque grupo y nombre sean enormes", () => {
    const largo = "G".repeat(8000);
    const hoja = `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${largo}</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>${largo}</t></is></c><c r="B2" t="inlineStr"><is><t>${largo}</t></is></c></row><row r="3"><c r="A3"><v>1</v></c><c r="B3"><v>2</v></c></row></sheetData></worksheet>`;
    const t = tablaDesdeFilas(leerXlsx(zipDeflate([["xl/worksheets/sheet1.xml", hoja]])));
    expect(t.columnas.length).toBeGreaterThan(0);
    expect(new Set(t.columnas).size).toBe(t.columnas.length);
    for (const c of t.columnas) expect(c.length).toBeLessThanOrEqual(260);
    // Ejercita el recorte de verdad: sin él, el nombre mediría 8000 o más.
    expect(Math.max(...t.columnas.map((c) => c.length))).toBeGreaterThan(200);
  });

  it("nunca deja dos columnas con la misma clave: ni repetidas, ni X_2 real contra X_2 generado, ni nombres largos recortados", () => {
    const casos: string[][] = [
      ["X", "X", "X_2"],
      ["A", "A", "A", "A_2", "A_3"],
      [`${"F".repeat(253)}`, ...Array(9).fill("F".repeat(253)), "F".repeat(253) + "_10" + "z".repeat(40)],
      ["Q".repeat(400) + "a", "Q".repeat(400) + "b"],
    ];
    for (const enc of casos) {
      const datos = enc.map((_, i) => i + 1);
      const t = tablaDesdeFilas([enc, datos]);
      expect(new Set(t.columnas).size, enc.join("|").slice(0, 30)).toBe(enc.length);
      expect(Object.keys(t.filas[0]!).length).toBe(enc.length);
      expect(Object.values(t.filas[0]!)).toEqual(datos);
    }
  });

  it("recorta el grupo a 128 para que el nombre repetido sobreviva", () => {
    const t = tablaDesdeFilas([["G".repeat(300), null], ["Saldo", "Saldo"], [1, 2]]);
    expect(t.columnas).toHaveLength(2);
    expect(t.columnas[0]!.endsWith(" · Saldo")).toBe(true);
    expect(t.columnas[1]!.endsWith(" · Saldo_2")).toBe(true);
    expect(t.columnas[0]!.length).toBeLessThan(140);
  });

  it("recorta el texto de cada celda: un string compartido enorme referenciado muchas veces no amplifica la salida", () => {
    const filas = Array.from({ length: 50 }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}" t="s"><v>0</v></c><c r="B${i + 1}" t="s"><v>0</v></c></row>`).join("");
    const hoja = `<worksheet><sheetData>${filas}</sheetData></worksheet>`;
    const ss = `<sst><si><t>${"x".repeat(1_000_000)}</t></si></sst>`;
    const salida = leerXlsx(zipDeflate([["xl/worksheets/sheet1.xml", hoja], ["xl/sharedStrings.xml", ss]]));
    expect(salida).toHaveLength(50);
    for (const f of salida) for (const c of f) expect((c as string).length).toBe(8192);
  });

  it("el recorte no parte un par sustituto", () => {
    const ss = `<sst><si><t>${"x".repeat(8191)}😀${"y".repeat(100)}</t></si></sst>`;
    const hoja = '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row></sheetData></worksheet>';
    const [[celda]] = leerXlsx(zipDeflate([["xl/worksheets/sheet1.xml", hoja], ["xl/sharedStrings.xml", ss]])) as [[string]];
    expect(celda.length).toBe(8191);
    expect(/[\uD800-\uDBFF]$/.test(celda)).toBe(false);
  });

  it("rechaza lo que no es zip, archivos enormes (zip bomb) y rutas de hoja con '..'", () => {
    expect(() => leerXlsx(Buffer.from("hola"))).toThrow(/no es un archivo/);
    const bomba = zipDeflate([["xl/worksheets/sheet1.xml", "<worksheet>" + " ".repeat(5_000_000) + "</worksheet>"]], 300 * 1024 * 1024);
    expect(() => leerXlsx(bomba)).toThrow(/demasiado grande/);
    const rels = '<Relationships><Relationship Id="rId1" Target="../../etc/passwd"/></Relationships>';
    const libro = '<workbook><sheets><sheet r:id="rId1"/></sheets></workbook>';
    const conRuta = zipSinComprimir([
      ["xl/workbook.xml", libro],
      ["xl/_rels/workbook.xml.rels", rels],
      ["xl/worksheets/sheet1.xml", '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>ok</t></is></c></row></sheetData></worksheet>'],
    ]);
    expect(leerXlsx(conRuta)).toEqual([["ok"]]);
  });

  it("revisión de 6dc3dd7: celdas densas (una celda lejana por fila) y etiquetas sin cierre fallan rápido", () => {
    // H1: 300 mil filas con una celda en la columna 499 serían 150 millones de celdas densas.
    const filasLejanas = '<row><c r="SE1" t="b"><v>1</v></c></row>'.repeat(300_000);
    const lejanas = zipDeflate([["xl/worksheets/sheet1.xml", `<worksheet><sheetData>${filasLejanas}</sheetData></worksheet>`]]);
    expect(() => leerXlsx(lejanas)).toThrow(/demasiadas celdas|fuera de rango/);
    // H2: etiquetas sin cierre; antes, tiempo cuadrático. Ahora falla de inmediato.
    const sinCierre = zipDeflate([["xl/worksheets/sheet1.xml", "<worksheet>" + "<row a>".repeat(200_000) + "</worksheet>"]]);
    const t0 = Date.now();
    expect(() => leerXlsx(sinCierre)).toThrow(/sin cierre/);
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it("un encabezado __proto__ es una columna más, sin tocar el prototipo de la fila", () => {
    const t = tablaDesdeFilas([["Código", "__proto__", "constructor"], ["A", null, "x"]]);
    expect(t.columnas).toEqual(["Código", "__proto__", "constructor"]);
    const fila = t.filas[0]!;
    expect(Object.getPrototypeOf(fila)).toBe(Object.prototype);
    expect(Object.keys(fila)).toEqual(["Código", "__proto__", "constructor"]);
    expect(JSON.stringify(fila)).toBe('{"Código":"A","__proto__":null,"constructor":"x"}');
  });

  it("tablaDesdeFilas: salta el membrete, nombra columnas repetidas por su grupo y descarta filas vacías", () => {
    const t = tablaDesdeFilas([
      ["Informe (ficticio)"],
      ["Empresa:", "Comercial Ejemplo SpA"],
      [],
      [null, "Cantidad", null, "Valor"],
      ["Código", "Saldo", "Entrada", "Saldo"],
      ["A-1", 1, 2, 3],
      [null, null, null, null],
      ["A-2", 4, 5, 6],
    ]);
    expect(t.columnas).toEqual(["Código", "Cantidad · Saldo", "Entrada", "Valor · Saldo"]);
    expect(t.filas).toEqual([
      { Código: "A-1", "Cantidad · Saldo": 1, Entrada: 2, "Valor · Saldo": 3 },
      { Código: "A-2", "Cantidad · Saldo": 4, Entrada: 5, "Valor · Saldo": 6 },
    ]);
  });
});

describe("empresa del token y clave del archivo", () => {
  const jwt = (o: unknown) => `x.${Buffer.from(JSON.stringify(o)).toString("base64url")}.y`;
  it("toma solo un `company` numérico", () => {
    expect(empresaDelToken(jwt({ company: "123" }))).toBe("123");
    expect(empresaDelToken("Bearer " + jwt({ company: "456" }))).toBe("456");
    for (const t of [jwt({ company: "../otra" }), jwt({ company: "1/2" }), jwt({}), "no-es-jwt", undefined]) {
      expect(() => empresaDelToken(t)).toThrow(/no trae la empresa/);
    }
  });
  it("slug como la app: minúsculas y guiones", () => {
    expect(slugInforme(" MAYOR  AUXILIAR ")).toBe("mayor-auxiliar");
    // Las dos carpetas que no siguen la regla (vistas en la pantalla real).
    expect(slugInforme("LOTES Y SERIES")).toBe("lotes-series");
    expect(slugInforme("ARTICULOS")).toBe("articulo");
    expect(slugInforme("constructor")).toBe("constructor");
  });
});

/** ZIP con deflate (entradas reales comprimidas) para probar el lector. */
function zipDeflate(entradas: Array<[string, string]>, declarado?: number): Buffer {
  const comprimidas = entradas.map(([n, c]) => [n, deflateRawSync(Buffer.from(c)), Buffer.byteLength(c)] as const);
  const base = zipSinComprimir(comprimidas.map(([n, d]) => [n, d]));
  // Marcar método 8 y el tamaño descomprimido en los encabezados locales y centrales.
  let p = 0;
  for (const [n, d, largo] of comprimidas) {
    base.writeUInt16LE(8, p + 8);
    base.writeUInt32LE(declarado ?? largo, p + 22);
    p += 30 + Buffer.byteLength(n) + d.length;
  }
  for (const [n, , largo] of comprimidas) {
    base.writeUInt16LE(8, p + 10);
    base.writeUInt32LE(declarado ?? largo, p + 24);
    p += 46 + Buffer.byteLength(n);
  }
  return base;
}

describe("acotarFilas: presupuesto de la salida", () => {
  it("corta al pasar el presupuesto, mide con la serialización real y siempre deja la primera fila", () => {
    const fila = (n: number) => ({ A: "x".repeat(n) });
    const r = acotarFilas([fila(400), fila(400), fila(400)], ["A"], [], 1000);
    expect(r.filas).toHaveLength(2);
    expect(r.sinPresupuesto).toBe(true);
    expect(acotarFilas([fila(5000)], ["A"], [], 1000)).toMatchObject({ sinPresupuesto: false });
    // Un carácter de control se escapa a seis (\u0001): el costo lo cuenta.
    expect(acotarFilas([{ A: "\u0001".repeat(200) }, { A: "\u0001".repeat(200) }], ["A"], [], 1500)).toMatchObject({ sinPresupuesto: true });
    // Los nombres de columna y los totales también gastan presupuesto.
    expect(acotarFilas([fila(10), fila(10)], ["C".repeat(990)], [], 1000)).toMatchObject({ sinPresupuesto: true });
    expect(acotarFilas([fila(10), fila(10)], ["A"], [{ A: "t".repeat(990) }], 1000)).toMatchObject({ sinPresupuesto: true });
  });
});

describe("separarTotales", () => {
  const cols = ["Código", "Descripción", "Saldo"];
  it("saca solo las filas de total del final", () => {
    const filas = [
      { Código: "A", Descripción: "x", Saldo: 1 },
      { Código: "Total", Descripción: null, Saldo: 1 },
      { Código: "B", Descripción: "y", Saldo: 2 },
      { Código: "TOTAL GENERAL", Descripción: "", Saldo: 3 },
    ];
    const r = separarTotales(filas, cols);
    expect(r.datos).toHaveLength(3); // el subtotal de en medio se queda
    expect(r.totales).toEqual([filas[3]]);
  });
  it("acota las filas de total: miles de 'Total' al final no se saltan maxFilas", () => {
    const filas = [{ Código: "A", Descripción: "x", Saldo: 1 }, ...Array.from({ length: 5000 }, () => ({ Código: "Total", Descripción: null, Saldo: 1 }))];
    const r = separarTotales(filas, cols);
    expect(r.datos).toHaveLength(1);
    expect(r.totales).toHaveLength(10);
    expect(r.totalesDescartados).toBe(4990);
    // Se conservan los ÚLTIMOS (el "Total general" suele ir al final).
    const conGeneral = [...filas.slice(0, 5000), { Código: "Total general", Descripción: null, Saldo: 99 }];
    expect(separarTotales(conGeneral, cols).totales.at(-1)).toEqual({ Código: "Total general", Descripción: null, Saldo: 99 });
  });

  it("no confunde datos que empiezan con 'Total' pero traen texto", () => {
    const filas = [{ Código: "Totalizador", Descripción: "artículo", Saldo: 5 }, { Código: "Total", Descripción: "con texto", Saldo: 5 }];
    expect(separarTotales(filas, cols).totales).toEqual([]);
  });
  it("un código que empieza con TOTAL al final, sin descripción, sigue siendo dato", () => {
    for (const c of ["TOTAL-01", "Total 5L", "Totalizador", "Total bodega"]) {
      expect(separarTotales([{ Código: c, Descripción: null, Saldo: 5 }], cols).totales, c).toEqual([]);
    }
    expect(separarTotales([{ Código: " Totales: ", Descripción: null, Saldo: 5 }], cols).totales).toHaveLength(1);
  });
});
