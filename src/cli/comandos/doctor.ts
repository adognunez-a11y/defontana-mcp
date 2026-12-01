/**
 * `doctor`: estado del entorno, SIN imprimir secretos (ni correo, ni contraseña,
 * ni cookies). Devuelve 1 si hay un problema que impide operar con seguridad.
 */
import fs from "node:fs/promises";
import path from "node:path";
import type { Writable } from "node:stream";
import type { Configuracion } from "../../nucleo/config.js";
import { leerCredenciales, gitIgnoraSistema, type AlmacenSecretos } from "../../sesion/credenciales.js";
import { dentroDeRepoGit, permisos } from "../../sesion/archivos.js";
import { COMANDO_INSTALAR_CHROMIUM } from "../../sesion/navegador.js";

export interface EstadoNavegador {
  ok: boolean;
  detalle: string;
}

export interface DepsDoctor {
  config: Configuracion;
  keychain: () => Promise<AlmacenSecretos>;
  salida: Writable;
  versionNode?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  verificarNavegador?: () => Promise<EstadoNavegador>;
  gitIgnora?: (archivo: string) => Promise<boolean | null>;
  dentroDeRepo?: (dir: string) => Promise<boolean>;
  accionesVisibles?: number;
}

export async function verificarNavegadorSistema(): Promise<EstadoNavegador> {
  try {
    const pw = await import("playwright");
    const ruta = pw.chromium.executablePath();
    try {
      await fs.access(ruta);
      return { ok: true, detalle: "Chromium de Playwright instalado" };
    } catch {
      return { ok: false, detalle: `falta Chromium: corre \`${COMANDO_INSTALAR_CHROMIUM}\` (o instala Google Chrome)` };
    }
  } catch {
    return { ok: false, detalle: "no se pudo cargar playwright" };
  }
}

type Marca = "ok" | "--" | "!!";

export async function comandoDoctor(deps: DepsDoctor): Promise<number> {
  const { config } = deps;
  const lineas: Array<[Marca, string]> = [];
  let fallas = 0;
  const marcar = (m: Marca, texto: string) => {
    if (m === "!!") fallas++;
    lineas.push([m, texto]);
  };

  const vNode = deps.versionNode ?? process.versions.node;
  const mayor = Number(vNode.split(".")[0]);
  marcar(mayor >= 20 ? "ok" : "!!", `Node ${vNode}${mayor >= 20 ? "" : " (se necesita 20 o superior)"}`);

  const nav = await (deps.verificarNavegador ?? verificarNavegadorSistema)();
  marcar(nav.ok ? "ok" : "!!", `Navegador: ${nav.detalle}`);

  marcar("ok", `Entorno: ${config.entorno}${config.urlBase ? ` (${config.urlBase})` : " (mock local al primer uso)"}`);

  if (config.entorno === "real") {
    const cred = await leerCredenciales({
      keychain: deps.keychain,
      archivoFallback: config.rutas.envFallback,
      env: deps.env,
      cwd: deps.cwd,
      gitIgnora: deps.gitIgnora,
    });
    marcar(
      cred ? "ok" : "--",
      cred ? `Credenciales: sí (${cred.origen})` : "Credenciales: no (ejecuta `defontana-mcp login`)",
    );
  } else {
    marcar("ok", "Credenciales: las del mock (ficticias)");
  }

  const dir = await permisos(config.rutas.dir, 0o700);
  marcar(
    !dir.existe ? "--" : dir.ok ? "ok" : "!!",
    `Directorio de configuración: ${config.rutas.dir}${dir.existe ? ` (permisos ${dir.modo ?? "ACL"})` : " (aún no existe)"}`,
  );
  if (await (deps.dentroDeRepo ?? dentroDeRepoGit)(config.rutas.dir)) {
    marcar("!!", "El directorio de configuración está dentro de un repo git");
  }

  const archivoSesion = config.rutas.sesion(config.entorno);
  const ses = await permisos(archivoSesion, 0o600);
  marcar(
    !ses.existe ? "--" : ses.ok ? "ok" : "!!",
    ses.existe
      ? `Sesión guardada: sí (permisos ${ses.modo ?? "ACL"}${ses.ok ? "" : ", deberían ser 600"})`
      : "Sesión guardada: no",
  );

  const archivoCred = await permisos(config.rutas.envFallback, 0o600);
  if (archivoCred.existe) {
    marcar(archivoCred.ok ? "--" : "!!", `Archivo de credenciales (fallback): sí (permisos ${archivoCred.modo ?? "ACL"})`);
  }

  const envCwd = path.join(deps.cwd ?? process.cwd(), ".env");
  let hayEnv = false;
  try {
    await fs.access(envCwd);
    hayEnv = true;
  } catch {
    // no hay .env
  }
  if (!hayEnv) marcar("ok", ".env en el directorio actual: no hay");
  else {
    const ignora = await (deps.gitIgnora ?? gitIgnoraSistema)(envCwd);
    if (ignora === null) marcar("ok", ".env en el directorio actual: sí (fuera de un repo git)");
    else if (ignora) marcar("ok", ".env en el directorio actual: sí, ignorado por git");
    else marcar("!!", ".env en el directorio actual: NO está ignorado por git (no se leerá; agrégalo a .gitignore)");
  }

  const escritura = config.permitirEscritura.length
    ? `escritura permitida para: ${config.permitirEscritura.join(", ")}`
    : "solo lectura";
  marcar(config.permitirEscritura.length ? "--" : "ok", `Modo: ${escritura}`);
  if (deps.accionesVisibles !== undefined) marcar("ok", `Acciones disponibles: ${deps.accionesVisibles}`);

  deps.salida.write(lineas.map(([m, t]) => `[${m}] ${t}`).join("\n") + "\n");
  deps.salida.write(fallas ? `\n${fallas} problema(s) a revisar.\n` : "\nTodo en orden.\n");
  return fallas ? 1 : 0;
}
