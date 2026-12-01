/**
 * Escritura de exportes sin TOCTOU (`escribirSinSobrescribir`) y resolución de
 * symlinks (`rutaResuelta`, `fueraDeRepoOIgnorado`). Todo en temporales.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ErrorDestinoOcupado,
  conSufijo,
  escribirSinSobrescribir,
  fueraDeRepoOIgnorado,
  rutaResuelta,
  tieneComponenteOculto,
} from "../../src/sesion/archivos.js";

let tmp: string;
beforeAll(() => {
  // realpath: en macOS os.tmpdir() pasa por el symlink /var → /private/var.
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "defontana-mcp-escritura-")));
});
afterAll(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const carpetaNueva = (nombre: string) => {
  const d = path.join(tmp, nombre);
  fs.mkdirSync(d, { recursive: true });
  return d;
};
const temporalesEn = (dir: string) => fs.readdirSync(dir).filter((n) => n.endsWith(".tmp"));
const errno = (code: string) => Object.assign(new Error(code), { code });

describe("escribirSinSobrescribir", () => {
  it("escribe 0600 en la ruta pedida y no deja el temporal", async () => {
    const dir = carpetaNueva("normal");
    const ruta = await escribirSinSobrescribir(path.join(dir, "a.xls"), Buffer.from("hola"));
    expect(ruta).toBe(path.join(dir, "a.xls"));
    expect(fs.readFileSync(ruta, "utf8")).toBe("hola");
    if (process.platform !== "win32") expect(fs.statSync(ruta).mode & 0o777).toBe(0o600);
    expect(temporalesEn(dir)).toEqual([]);
  });

  it("validarCandidata se llama con cada candidata antes de publicarla; si lanza, no publica nada", async () => {
    const dir = carpetaNueva("candidatas");
    const pedida = path.join(dir, "libro.xls");
    fs.writeFileSync(pedida, "existente");
    const vistas: string[] = [];
    await expect(
      escribirSinSobrescribir(pedida, Buffer.from("nuevo"), {
        validarCandidata: async (c) => {
          vistas.push(c);
          if (c !== pedida) throw new Error("candidata rechazada");
        },
      }),
    ).rejects.toThrow("candidata rechazada");
    expect(vistas).toEqual([pedida, path.join(dir, "libro-1.xls")]);
    expect(fs.readdirSync(dir)).toEqual(["libro.xls"]);
    expect(fs.readFileSync(pedida, "utf8")).toBe("existente");
  });

  it("carrera: si alguien crea el destino justo antes de publicar, no lo pisa y usa el sufijo siguiente", async () => {
    const dir = carpetaNueva("carrera");
    const pedida = path.join(dir, "libro.xls");
    const vistas: string[] = [];
    const ruta = await escribirSinSobrescribir(pedida, Buffer.from("nuevo"), {
      antesDePublicar: (c) => {
        vistas.push(c);
        // El "atacante" gana la carrera solo con el nombre original.
        if (c === pedida) fs.writeFileSync(c, "intruso");
      },
    });
    expect(vistas).toEqual([pedida, path.join(dir, "libro-1.xls")]);
    expect(ruta).toBe(path.join(dir, "libro-1.xls"));
    expect(fs.readFileSync(pedida, "utf8")).toBe("intruso");
    expect(fs.readFileSync(ruta, "utf8")).toBe("nuevo");
    expect(temporalesEn(dir)).toEqual([]);
  });

  it("carrera con un symlink: un enlace creado entretanto (aunque esté colgante) no se sigue ni se pisa", async () => {
    const dir = carpetaNueva("carrera-symlink");
    const victima = path.join(carpetaNueva("victima"), "importante.txt");
    fs.writeFileSync(victima, "no tocar");
    const pedida = path.join(dir, "libro.xls");
    const colgante = path.join(dir, "libro-1.xls");
    const ruta = await escribirSinSobrescribir(pedida, Buffer.from("nuevo"), {
      antesDePublicar: (c) => {
        if (c === pedida) fs.symlinkSync(victima, c);
        if (c === colgante) fs.symlinkSync(path.join(dir, "no-existe"), c);
      },
    });
    expect(ruta).toBe(path.join(dir, "libro-2.xls"));
    expect(fs.readFileSync(victima, "utf8")).toBe("no tocar");
    expect(fs.existsSync(path.join(dir, "no-existe"))).toBe(false);
    expect(temporalesEn(dir)).toEqual([]);
  });

  it("sufijos: archivos existentes -> -1, -2…", async () => {
    const dir = carpetaNueva("sufijos");
    fs.writeFileSync(path.join(dir, "x.xls"), "0");
    fs.writeFileSync(path.join(dir, "x-1.xls"), "1");
    expect(await escribirSinSobrescribir(path.join(dir, "x.xls"), Buffer.from("n"))).toBe(path.join(dir, "x-2.xls"));
    expect(fs.readFileSync(path.join(dir, "x.xls"), "utf8")).toBe("0");
    expect(fs.readFileSync(path.join(dir, "x-1.xls"), "utf8")).toBe("1");
    expect(conSufijo("/a/b.c.xls", 3)).toBe("/a/b.c-3.xls");
  });

  it("FS sin hardlinks: cae a copyFile con COPYFILE_EXCL y tampoco sobrescribe en una carrera", async () => {
    const dir = carpetaNueva("sin-hardlinks");
    const pedida = path.join(dir, "libro.xls");
    let intentosLink = 0;
    const ruta = await escribirSinSobrescribir(pedida, Buffer.from("copiado"), {
      link: async () => {
        intentosLink++;
        throw errno("EPERM");
      },
      antesDePublicar: (c) => {
        if (c === pedida && !fs.existsSync(c)) fs.writeFileSync(c, "intruso");
      },
    });
    expect(intentosLink).toBe(1); // después del primer EPERM ya no se insiste con link
    expect(ruta).toBe(path.join(dir, "libro-1.xls"));
    expect(fs.readFileSync(pedida, "utf8")).toBe("intruso");
    expect(fs.readFileSync(ruta, "utf8")).toBe("copiado");
    if (process.platform !== "win32") expect(fs.statSync(ruta).mode & 0o777).toBe(0o600);
    expect(temporalesEn(dir)).toEqual([]);
  });

  it("limpia el temporal si la validación de la carpeta falla (y no publica nada)", async () => {
    const dir = carpetaNueva("falla-validacion");
    await expect(
      escribirSinSobrescribir(path.join(dir, "a.xls"), Buffer.from("x"), {
        validarCarpeta: async () => {
          throw new Error("carpeta inválida");
        },
      }),
    ).rejects.toThrow("carpeta inválida");
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it("limpia el temporal si link falla con otro error, o si se agotan los sufijos", async () => {
    const dir = carpetaNueva("falla-link");
    await expect(
      escribirSinSobrescribir(path.join(dir, "a.xls"), Buffer.from("x"), {
        link: async () => {
          throw errno("EIO");
        },
      }),
    ).rejects.toThrow("EIO");
    expect(fs.readdirSync(dir)).toEqual([]);

    fs.writeFileSync(path.join(dir, "b.xls"), "0");
    fs.writeFileSync(path.join(dir, "b-1.xls"), "1");
    await expect(escribirSinSobrescribir(path.join(dir, "b.xls"), Buffer.from("x"), { maxIntentos: 2 })).rejects.toBeInstanceOf(
      ErrorDestinoOcupado,
    );
    expect(fs.readdirSync(dir).sort()).toEqual(["b-1.xls", "b.xls"]);
  });
});

describe("rutaResuelta y symlinks", { skip: process.platform === "win32" }, () => {
  it("resuelve el ancestro existente más profundo y conserva lo que falta", async () => {
    const real = carpetaNueva("real-destino");
    const enlace = path.join(tmp, "enlace-a-real");
    fs.symlinkSync(real, enlace);
    expect(await rutaResuelta(path.join(enlace, "nueva", "sub", "a.xls"))).toBe(path.join(real, "nueva", "sub", "a.xls"));
    expect(await rutaResuelta(enlace)).toBe(real);
    // Archivo final existente que es un symlink: se resuelve entero.
    const oculto = path.join(carpetaNueva(".oculta-resuelta"), "rc");
    fs.writeFileSync(oculto, "x");
    const enlaceArchivo = path.join(tmp, "parece-normal.xls");
    fs.symlinkSync(oculto, enlaceArchivo);
    expect(await rutaResuelta(enlaceArchivo)).toBe(oculto);
    expect(tieneComponenteOculto(enlaceArchivo)).toBe(false);
    expect(tieneComponenteOculto(await rutaResuelta(enlaceArchivo))).toBe(true);
  });

  it("fueraDeRepoOIgnorado mira también la ruta resuelta: un symlink a un repo sin ignorar es false", async () => {
    const repo = carpetaNueva("repo-enlazado");
    execFileSync("git", ["init", "-q", repo]);
    const enlace = path.join(tmp, "enlace-a-repo");
    fs.symlinkSync(repo, enlace);
    expect(await fueraDeRepoOIgnorado(path.join(enlace, "informes", "a.xls"))).toBe(false);
    fs.writeFileSync(path.join(repo, ".gitignore"), "informes/\n");
    expect(await fueraDeRepoOIgnorado(path.join(enlace, "informes", "a.xls"))).toBe(true);
    expect(await fueraDeRepoOIgnorado(path.join(enlace, "otra", "a.xls"))).toBe(false);
  });
});
