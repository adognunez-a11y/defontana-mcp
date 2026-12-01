/**
 * Lectura interactiva desde la terminal. Los prompts van a stderr para no
 * ensuciar stdout. La contraseña se lee con eco apagado; sin TTY (tests,
 * pipes) se lee la primera línea de stdin.
 */
import type { Readable, Writable } from "node:stream";
import readline from "node:readline";

export interface Terminal {
  entrada: Readable & { isTTY?: boolean; setRawMode?: (modo: boolean) => unknown };
  salida: Writable;
}

export const terminalSistema = (): Terminal => ({ entrada: process.stdin, salida: process.stderr });

interface Lector {
  buf: string;
  fin: boolean;
  esperando: Array<() => void>;
}
const lectores = new WeakMap<Readable, Lector>();

function lector(entrada: Readable): Lector {
  let l = lectores.get(entrada);
  if (l) return l;
  const nuevo: Lector = { buf: "", fin: false, esperando: [] };
  const avisar = () => nuevo.esperando.splice(0).forEach((f) => f());
  entrada.on("data", (d: Buffer | string) => {
    nuevo.buf += d.toString();
    avisar();
  });
  entrada.once("end", () => {
    nuevo.fin = true;
    avisar();
  });
  entrada.once("error", () => {
    nuevo.fin = true;
    avisar();
  });
  lectores.set(entrada, nuevo);
  l = nuevo;
  return l;
}

/**
 * Lee una línea de un stream no interactivo (sin TTY). Conserva lo que sobra
 * para la siguiente lectura (p. ej. correo y contraseña en dos líneas de stdin).
 */
export async function leerLinea(entrada: Readable): Promise<string> {
  const l = lector(entrada);
  for (;;) {
    const i = l.buf.indexOf("\n");
    if (i >= 0) {
      const linea = l.buf.slice(0, i);
      l.buf = l.buf.slice(i + 1);
      entrada.pause();
      return linea.replace(/\r$/, "");
    }
    if (l.fin) {
      const linea = l.buf;
      l.buf = "";
      return linea.replace(/\r$/, "");
    }
    await new Promise<void>((r) => {
      l.esperando.push(r);
      entrada.resume();
    });
  }
}

export async function preguntar(t: Terminal, pregunta: string): Promise<string> {
  if (!t.entrada.isTTY) {
    t.salida.write(pregunta);
    const v = await leerLinea(t.entrada);
    t.salida.write("\n");
    return v.trim();
  }
  const rl = readline.createInterface({ input: t.entrada, output: t.salida, terminal: true });
  try {
    return (await new Promise<string>((r) => rl.question(pregunta, r))).trim();
  } finally {
    rl.close();
  }
}

/** Input oculto: no hace eco de lo que se escribe. */
export async function preguntarSecreto(t: Terminal, pregunta: string): Promise<string> {
  t.salida.write(pregunta);
  if (!t.entrada.isTTY || !t.entrada.setRawMode) {
    const v = await leerLinea(t.entrada);
    t.salida.write("\n");
    return v;
  }
  const entrada = t.entrada;
  return new Promise((resolve, reject) => {
    let valor = "";
    entrada.setRawMode!(true);
    entrada.resume();
    const fin = (err?: Error) => {
      entrada.setRawMode!(false);
      entrada.pause();
      entrada.off("data", alDato);
      t.salida.write("\n");
      if (err) reject(err);
      else resolve(valor);
    };
    const alDato = (d: Buffer | string) => {
      for (const ch of d.toString("utf8")) {
        if (ch === "\r" || ch === "\n" || ch === "\u0004") return fin();
        if (ch === "\u0003") return fin(new Error("cancelado"));
        if (ch === "\u007f" || ch === "\b") valor = valor.slice(0, -1);
        else if (ch >= " ") valor += ch;
      }
    };
    entrada.on("data", alDato);
  });
}
