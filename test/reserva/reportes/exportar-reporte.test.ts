/**
 * e2e de `reportes_exportar_reporte`: núcleo real + Playwright headless contra
 * la pantalla ASP de libros del mock. Datos de `mock/fixtures/reportes/exportar-reporte/`.
 * Todo se escribe en directorios temporales (DEFONTANA_MCP_DIR temporal y repos git
 * creados aquí), nunca en la config real ni en este repo.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import accion from "../../ayudas/reserva/reportes/exportar-reporte.js";
import { filasXlsHtml } from "../../../src/nucleo/xls-html.js";
import { fueraDeRepoOIgnorado } from "../../../src/sesion/archivos.js";
import { datos, montarContraMock } from "../../ayudas/mock.js";

type Salida = { ruta: string; filas: number; truncado: boolean };

const FIXTURE = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, "../../../mock/fixtures/reportes/exportar-reporte/libros.json"), "utf8"),
) as { documentos: Array<{ libro: string; fecha: string; folio: number }> };
const enFixture = (libro: string, mes: string) => FIXTURE.documentos.filter((d) => d.libro === libro && d.fecha.startsWith(mes)).length;

/** Filas de datos del archivo (las que tienen folio numérico en la 2.ª columna). */
const filasDelArchivo = (ruta: string) =>
  filasXlsHtml(fs.readFileSync(ruta, "latin1")).filter((f) => /^\d+$/.test(f[1] ?? "")).length;

let e2e: Awaited<ReturnType<typeof montarContraMock>>;
let tmp: string;
beforeAll(async () => {
  e2e = await montarContraMock({ conReserva: true });
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "defontana-mcp-export-"));
});
afterAll(async () => {
  await e2e?.cerrar();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

function repoGitTemporal(): string {
  const dir = fs.mkdtempSync(path.join(tmp, "repo-"));
  execFileSync("git", ["init", "-q", dir]);
  return dir;
}

describe("reportes_exportar_reporte (e2e contra el mock)", { timeout: 60_000 }, () => {
  it("(a) resultado normal: guarda el libro de ventas en la carpeta de descargas de la config", async () => {
    const d = datos<Salida>(await e2e.ejecutar("reportes_exportar_reporte", { tipo: "libro_ventas", periodo: "2026-09" }));
    expect(accion.salida.safeParse(d).success).toBe(true);
    const descargas = e2e.montaje.config.rutas.descargas;
    expect(descargas.startsWith(os.tmpdir()) || descargas.startsWith(fs.realpathSync(os.tmpdir()))).toBe(true);
    expect(d).toEqual({ ruta: path.join(descargas, "libro-ventas-2026-09.xls"), filas: 4, truncado: false });
    expect(fs.existsSync(d.ruta)).toBe(true);
    expect(filasDelArchivo(d.ruta)).toBe(d.filas);
    expect(d.filas).toBe(enFixture("ventas", "2026-09"));
    // Es el .xls original (HTML) y queda privado.
    expect(fs.readFileSync(d.ruta, "latin1")).toMatch(/<table/i);
    if (process.platform !== "win32") {
      expect(fs.statSync(d.ruta).mode & 0o777).toBe(0o600);
      expect(fs.statSync(descargas).mode & 0o777).toBe(0o700);
    }
    // No devuelve el contenido.
    expect(Object.keys(d).sort()).toEqual(["filas", "ruta", "truncado"]);
  });

  it(
    "(a.1) ciclo 10, P1: reconoce el marco ASP por ruta /sistema/<id>/<id> (sin nombre de archivo " +
      ".asp), como mostró la quinta corrida real",
    async () => {
      const opaco = await montarContraMock({ conReserva: true, aspRutaOpaca: true });
      try {
        const d = datos<Salida>(await opaco.ejecutar("reportes_exportar_reporte", { tipo: "libro_ventas", periodo: "2026-09" }));
        expect(d.filas).toBe(enFixture("ventas", "2026-09"));
        expect(fs.existsSync(d.ruta)).toBe(true);
      } finally {
        await opaco.cerrar();
      }
    },
  );

  it("(b) filtro aplicado: libro de compras (y el formulario no arrastra el libro anterior)", async () => {
    const d = datos<Salida>(await e2e.ejecutar("reportes_exportar_reporte", { tipo: "libro_compras", periodo: "2026-09" }));
    expect(path.basename(d.ruta)).toBe("libro-compras-2026-09.xls");
    expect(d.filas).toBe(3);
    expect(d.filas).toBe(enFixture("compras", "2026-09"));
    expect(filasDelArchivo(d.ruta)).toBe(3);
    expect(fs.readFileSync(d.ruta, "latin1")).toContain("LIBRO DE COMPRAS");
  });

  it("ciclo 11, P2: si al formulario de Libros le faltan campos, el error los nombra TODOS", async () => {
    const faltan = await montarContraMock({ conReserva: true, aspSinCampos: ["localT", "documT"] });
    try {
      const r = await faltan.ejecutar("reportes_exportar_reporte", { tipo: "libro_ventas", periodo: "2026-09" });
      expect(r).toMatchObject({ estado: "error", subcodigo: "asp_campo_faltante" });
      expect(r.estado === "error" && r.mensaje).toContain('"localT", "documT"');
    } finally {
      await faltan.cerrar();
    }
  });

  it("ciclo 12, P3: cada tipo llega a SU pantalla de menú (WCE=V ventas, WCE=C compras), no a una sola", async () => {
    const llegadas = (): Array<string | null> =>
      e2e.mock()!.estado.asp.filter((x) => x.ruta === "/sistema/libros.asp" && x.accion === null).map((x) => x.wce);
    await e2e.ejecutar("reportes_exportar_reporte", { tipo: "libro_ventas", periodo: "2026-09" });
    expect(llegadas().at(-1)).toBe("V");
    await e2e.ejecutar("reportes_exportar_reporte", { tipo: "libro_compras", periodo: "2026-09" });
    expect(llegadas().at(-1)).toBe("C");
  });

  it("(c) resultado vacío: mes sin documentos, el archivo existe con 0 filas", async () => {
    const d = datos<Salida>(await e2e.ejecutar("reportes_exportar_reporte", { tipo: "libro_ventas", periodo: "2026-01" }));
    expect(d.filas).toBe(0);
    expect(d.truncado).toBe(false);
    expect(fs.existsSync(d.ruta)).toBe(true);
    expect(filasDelArchivo(d.ruta)).toBe(0);
  });

  it("(d) límite: con un tope de filas del servidor bajo, el archivo sigue completo y truncado es false", async () => {
    const chico = await montarContraMock({ conReserva: true, maxFilas: 2 });
    try {
      const d = datos<Salida>(await chico.ejecutar("reportes_exportar_reporte", { tipo: "libro_ventas", periodo: "2026-09" }));
      expect(d.filas).toBe(4);
      expect(d.truncado).toBe(false);
      expect(filasDelArchivo(d.ruta)).toBe(4);
    } finally {
      await chico.cerrar();
    }
  });

  it("destino: carpeta o archivo fuera de un repo", async () => {
    const carpeta = path.join(tmp, "mis-informes");
    fs.mkdirSync(carpeta);
    const d1 = datos<Salida>(await e2e.ejecutar("reportes_exportar_reporte", { tipo: "libro_ventas", periodo: "2026-08", destino: carpeta }));
    expect(d1).toEqual({ ruta: path.join(carpeta, "libro-ventas-2026-08.xls"), filas: 2, truncado: false });
    expect(filasDelArchivo(d1.ruta)).toBe(2);
    const archivo = path.join(tmp, "nueva", "subcarpeta", "ventas-agosto.xls");
    const d2 = datos<Salida>(await e2e.ejecutar("reportes_exportar_reporte", { tipo: "libro_ventas", periodo: "2026-08", destino: archivo }));
    expect(d2.ruta).toBe(archivo);
    expect(fs.existsSync(archivo)).toBe(true);
  });

  it("se niega a escribir dentro de un repo git si la ruta no está ignorada", async () => {
    const repo = repoGitTemporal();
    const destino = path.join(repo, "informes", "libro.xls");
    const r = await e2e.ejecutar("reportes_exportar_reporte", { tipo: "libro_ventas", periodo: "2026-09", destino });
    expect(r).toMatchObject({ estado: "error", codigo: "entrada_invalida" });
    expect(r.estado === "error" && r.mensaje).toMatch(/repositorio git/);
    expect(fs.existsSync(destino)).toBe(false);
    expect(fs.existsSync(path.join(repo, "informes"))).toBe(false);
  });

  it("sí escribe dentro de un repo git si git ignora la ruta", async () => {
    const repo = repoGitTemporal();
    fs.writeFileSync(path.join(repo, ".gitignore"), "informes/\n");
    const destino = path.join(repo, "informes", "libro.xls");
    const d = datos<Salida>(await e2e.ejecutar("reportes_exportar_reporte", { tipo: "libro_ventas", periodo: "2026-09", destino }));
    expect(d.ruta).toBe(destino);
    expect(filasDelArchivo(destino)).toBe(4);
  });

  it("con un .gitignore que ignora exactamente el nombre base, el sufijo -1 (no ignorado) se rechaza", async () => {
    const repo = repoGitTemporal();
    fs.writeFileSync(path.join(repo, ".gitignore"), "/informes/libro.xls\n");
    const destino = path.join(repo, "informes", "libro.xls");
    const d = datos<Salida>(await e2e.ejecutar("reportes_exportar_reporte", { tipo: "libro_ventas", periodo: "2026-09", destino }));
    expect(d.ruta).toBe(destino);
    // El nombre base ya existe: el siguiente candidato sería libro-1.xls, que git NO ignora.
    expect(await fueraDeRepoOIgnorado(path.join(repo, "informes", "libro-1.xls"))).toBe(false);
    const r = await e2e.ejecutar("reportes_exportar_reporte", { tipo: "libro_ventas", periodo: "2026-09", destino });
    expect(r).toMatchObject({ estado: "error", codigo: "entrada_invalida" });
    expect(r.estado === "error" && r.mensaje).toMatch(/repositorio git/);
    // Nada nuevo en la carpeta: ni libro-1.xls ni el temporal.
    expect(fs.readdirSync(path.join(repo, "informes"))).toEqual(["libro.xls"]);
  });

  it("rechaza un destino relativo sin tocar el ERP", async () => {
    const r = await e2e.ejecutar("reportes_exportar_reporte", { tipo: "libro_ventas", periodo: "2026-09", destino: "informes/x.xls" });
    expect(r).toMatchObject({ estado: "error", codigo: "entrada_invalida" });
  });

  it("nunca sobrescribe: un archivo existente queda intacto y el nuevo lleva sufijo", async () => {
    const archivo = path.join(tmp, "existente.xls");
    fs.writeFileSync(archivo, "original");
    const d = datos<Salida>(await e2e.ejecutar("reportes_exportar_reporte", { tipo: "libro_ventas", periodo: "2026-09", destino: archivo }));
    expect(d.ruta).toBe(path.join(tmp, "existente-1.xls"));
    expect(fs.readFileSync(archivo, "utf8")).toBe("original");
    expect(filasDelArchivo(d.ruta)).toBe(4);
  });

  it("rechaza destinos ocultos o sin extensión .xls/.html (p. ej. ~/.zshrc)", async () => {
    for (const destino of ["~/.zshrc", path.join(tmp, ".oculta", "libro.xls"), path.join(tmp, "sin-extension")]) {
      const r = await e2e.ejecutar("reportes_exportar_reporte", { tipo: "libro_ventas", periodo: "2026-09", destino });
      expect(r).toMatchObject({ estado: "error", codigo: "entrada_invalida" });
    }
    expect(fs.existsSync(path.join(tmp, ".oculta"))).toBe(false);
    expect(fs.existsSync(path.join(tmp, "sin-extension"))).toBe(false);
  });
});

describe("reportes_exportar_reporte: symlinks en el destino", { timeout: 60_000, skip: process.platform === "win32" }, () => {
  const exportar = (destino: string) =>
    e2e.ejecutar("reportes_exportar_reporte", { tipo: "libro_ventas", periodo: "2026-09", destino });

  it("rechaza un symlink (de aspecto normal) que apunta a una carpeta oculta", async () => {
    const oculta = path.join(tmp, ".config-falsa");
    fs.mkdirSync(oculta);
    const enlace = path.join(tmp, "informes-enlazados");
    fs.symlinkSync(oculta, enlace);
    for (const destino of [enlace, path.join(enlace, "libro.xls"), path.join(enlace, "sub", "libro.xls")]) {
      const r = await exportar(destino);
      expect(r).toMatchObject({ estado: "error", codigo: "entrada_invalida" });
      expect(r.estado === "error" && r.mensaje).toMatch(/ocult/);
    }
    expect(fs.readdirSync(oculta)).toEqual([]);
  });

  it("rechaza un archivo destino existente que es un symlink a un archivo oculto (y no lo toca)", async () => {
    const rc = path.join(tmp, ".rc-falso");
    fs.writeFileSync(rc, "original");
    const enlace = path.join(tmp, "parece-libro.xls");
    fs.symlinkSync(rc, enlace);
    const r = await exportar(enlace);
    expect(r).toMatchObject({ estado: "error", codigo: "entrada_invalida" });
    expect(fs.readFileSync(rc, "utf8")).toBe("original");
  });

  it("rechaza un symlink que apunta a un repo git sin ignorar (y no crea nada dentro)", async () => {
    const repo = repoGitTemporal();
    const enlace = path.join(tmp, `enlace-repo-${path.basename(repo)}`);
    fs.symlinkSync(repo, enlace);
    const r = await exportar(path.join(enlace, "informes", "libro.xls"));
    expect(r).toMatchObject({ estado: "error", codigo: "entrada_invalida" });
    expect(r.estado === "error" && r.mensaje).toMatch(/repositorio git/);
    const r2 = await exportar(enlace);
    expect(r2).toMatchObject({ estado: "error", codigo: "entrada_invalida" });
    expect(fs.readdirSync(repo)).toEqual([".git"]);
  });

  it("acepta un symlink a una carpeta normal fuera de repo: el archivo queda en la carpeta real", async () => {
    const real = fs.mkdtempSync(path.join(tmp, "carpeta-real-"));
    const enlace = path.join(tmp, `enlace-normal-${path.basename(real)}`);
    fs.symlinkSync(real, enlace);
    const d = datos<Salida>(await exportar(enlace));
    expect(d).toEqual({ ruta: path.join(enlace, "libro-ventas-2026-09.xls"), filas: 4, truncado: false });
    expect(fs.readdirSync(real)).toEqual(["libro-ventas-2026-09.xls"]);
    expect(filasDelArchivo(path.join(real, "libro-ventas-2026-09.xls"))).toBe(4);
    // Una segunda exportación no pisa la primera.
    const d2 = datos<Salida>(await exportar(enlace));
    expect(d2.ruta).toBe(path.join(enlace, "libro-ventas-2026-09-1.xls"));
    expect(fs.readdirSync(real).sort()).toEqual(["libro-ventas-2026-09-1.xls", "libro-ventas-2026-09.xls"]);
  });
});

describe("fueraDeRepoOIgnorado (guardia de escritura)", () => {
  it("fuera de repo: true; dentro sin ignorar: false; ignorado (aunque no exista aún): true", async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "defontana-mcp-guardia-"));
    try {
      expect(await fueraDeRepoOIgnorado(path.join(base, "a", "b.xls"))).toBe(true);
      execFileSync("git", ["init", "-q", base]);
      expect(await fueraDeRepoOIgnorado(path.join(base, "a", "b.xls"))).toBe(false);
      expect(await fueraDeRepoOIgnorado(path.join(base, "b.xls"))).toBe(false);
      fs.writeFileSync(path.join(base, ".gitignore"), "*.xls\nsalida/\n");
      expect(await fueraDeRepoOIgnorado(path.join(base, "a", "b.xls"))).toBe(true);
      expect(await fueraDeRepoOIgnorado(path.join(base, "salida", "x", "y.html"))).toBe(true);
      expect(await fueraDeRepoOIgnorado(path.join(base, "otra", "y.html"))).toBe(false);
      expect(await fueraDeRepoOIgnorado(path.join(base, ".git", "x.xls"))).toBe(false);
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });
});
