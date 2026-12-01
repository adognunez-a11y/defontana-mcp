/**
 * `login` y `logout`. Funciones con dependencias inyectables para poder
 * probarlas con un keychain simulado (nunca el keychain real en tests).
 */
import fs from "node:fs/promises";
import { redactarTexto } from "../../nucleo/redaccion.js";
import type { Writable } from "node:stream";
import {
  borrarCredenciales,
  guardarCredenciales,
  type AlmacenSecretos,
  type Credenciales,
} from "../../sesion/credenciales.js";
import { preguntar, preguntarSecreto, type Terminal } from "../entrada.js";

export interface DepsCuenta {
  keychain: () => Promise<AlmacenSecretos>;
  archivoFallback: string;
  /** storageState de la cuenta real (se borra en login y logout). */
  archivoSesion: string;
  terminal: Terminal;
  /** Mensajes para la persona (stdout en CLI). */
  salida: Writable;
  /** Prueba la entrada al ERP con las credenciales recién guardadas. */
  probar?: (c: Credenciales) => Promise<void>;
}

export interface OpcionesLogin {
  correo?: string;
  probar?: boolean;
}

export async function comandoLogin(op: OpcionesLogin, deps: DepsCuenta): Promise<number> {
  const t = deps.terminal;
  const correo = (op.correo ?? (await preguntar(t, "Correo de Defontana: "))).trim();
  const contrasena = await preguntarSecreto(t, "Contraseña (no se muestra): ");
  const c = { correo, contrasena };
  let r;
  try {
    r = await guardarCredenciales(c, deps);
  } catch (e) {
    deps.salida.write(`No se guardaron las credenciales: ${e instanceof Error ? e.message : "error"}\n`);
    return 1;
  }
  if (r.donde === "keychain") deps.salida.write("Credenciales guardadas en el keychain del sistema (servicio defontana-mcp).\n");
  else deps.salida.write(`Aviso: ${r.aviso}\nCredenciales guardadas en ${deps.archivoFallback}\n`);
  // Credenciales nuevas: la sesión anterior ya no corresponde.
  await fs.rm(deps.archivoSesion, { force: true });
  if (op.probar !== false && deps.probar) {
    deps.salida.write("Probando la entrada al ERP...\n");
    try {
      await deps.probar(c);
      deps.salida.write("Entrada al ERP OK. Sesión guardada.\n");
    } catch (e) {
      deps.salida.write(`No se pudo entrar al ERP: ${e instanceof Error ? redactarTexto(e.message) : "error"}\n`);
      return 2;
    }
  }
  return 0;
}

export async function comandoLogout(deps: Omit<DepsCuenta, "terminal" | "probar">): Promise<number> {
  const r = await borrarCredenciales(deps);
  let sesion = false;
  try {
    await fs.access(deps.archivoSesion);
    sesion = true;
  } catch {
    // no había sesión
  }
  await fs.rm(deps.archivoSesion, { force: true });
  deps.salida.write(
    [
      `Keychain: ${r.keychain ? "credenciales borradas" : "no había credenciales"}`,
      `Archivo de credenciales: ${r.archivo ? "borrado" : "no existía"}`,
      `Sesión guardada: ${sesion ? "borrada" : "no existía"}`,
    ].join("\n") + "\n",
  );
  return 0;
}
