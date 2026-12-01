#!/usr/bin/env node
/**
 * CLI de defontana-mcp. Comandos: mcp, login, logout, doctor, acciones, run, demo, instalar.
 * Códigos de salida: 0 ok · 1 falló · 2 no se pudo entrar al ERP.
 *
 * DEFONTANA_MCP_VERIFICACION_TMP_DIR (uso interno de los tests): reemplaza la carpeta base
 * donde `doctor --verificar-acciones` crea su temporal de descargas (por defecto `os.tmpdir()`).
 */
import { Command, Option } from "commander";
import {
  APP,
  AVISO_NO_AFILIACION,
  ErrorDeConfiguracion,
  VERSION,
  resolverConfiguracion,
  rutasUsuario,
  type OpcionesCrudas,
} from "../nucleo/config.js";
import { ErrorDeRegistro } from "../nucleo/registro.js";
import { redactarTexto } from "../nucleo/redaccion.js";
import { crearKeychainSistema } from "../sesion/credenciales.js";
import { iniciarServidorStdio } from "../mcp/servidor.js";
import { montar } from "./montaje.js";
import { comandoLogin, comandoLogout } from "./comandos/cuenta.js";
import { comandoDoctor } from "./comandos/doctor.js";
import { correrGrabacion } from "./comandos/comando-grabar.js";
import { correrVerificacion } from "./comandos/verificar-acciones.js";
import { comandoInstalarClaudeDesktop } from "./comandos/instalar.js";
import { BANNER_DEMO, comandoDemo } from "./comandos/demo.js";
import { preguntar, terminalSistema } from "./entrada.js";
import { entradaDesdeFlags, flagsDeAccion, opcionCommander } from "./flags.js";
import { json, tabla } from "./formato.js";
import { acciones } from "../acciones/index.js";

const escribir = (t: string) => process.stdout.write(t + "\n");
const escribirErr = (t: string) => process.stderr.write(t + "\n");

function conOpcionesDeEntorno(c: Command): Command {
  return c
    .addOption(new Option("--entorno <entorno>", "real o mock").choices(["real", "mock"]).default("real"))
    .option("--url-base <url>", "solo con --entorno mock: URL del mock en ejecución (o DEFONTANA_MCP_URL_BASE); en real siempre es el portal oficial")
    .option("--ritmo <ritmo>", "normal o lento (no hay modo más rápido)", "normal")
    .option("--max-filas <n>", "tope de filas por acción", "500")
    .option("--ver", "abre el navegador visible")
    .option("--debug", "logs de depuración (a stderr, siempre redactados)");
}

function conEscritura(c: Command): Command {
  return c.option(
    "--permitir-escritura <acciones>",
    "habilita acciones de escritura de una lista blanca separada por comas (o DEFONTANA_PERMITIR_ESCRITURA)",
  );
}

function configDesde(op: OpcionesCrudas) {
  return resolverConfiguracion(op);
}

async function accionMcp(op: OpcionesCrudas) {
  // stdout es del protocolo: cualquier console.* accidental va a stderr.
  for (const m of ["log", "info", "warn", "debug"] as const) {
    // eslint-disable-next-line no-console -- se redirige, no se usa
    console[m] = (...args: unknown[]) => process.stderr.write(args.map(String).join(" ") + "\n");
  }
  const config = configDesde(op);
  const m = montar(config);
  m.log.info("servidor MCP iniciado", {
    entorno: config.entorno,
    acciones: m.registro.visibles().length,
    escritura: config.permitirEscritura.length > 0,
  });
  await iniciarServidorStdio(m.registro, m.ejecutor, () => m.cerrar());
}

async function accionListar(op: OpcionesCrudas & { json?: boolean }) {
  const m = montar(configDesde(op));
  const filas = m.registro.visibles().map((a) => ({
    nombre: a.nombre,
    modo: a.modo,
    generacion: a.generacion,
    titulo: a.titulo,
  }));
  escribir(op.json ? json(filas) : tabla(filas));
  if (!filas.length) escribirErr("(no hay acciones registradas todavía)");
}

function leerJson(texto: string | undefined): { ok: true; valor: Record<string, unknown> } | { ok: false } {
  if (!texto) return { ok: true, valor: {} };
  try {
    const v: unknown = JSON.parse(texto);
    if (v && typeof v === "object" && !Array.isArray(v)) return { ok: true, valor: v as Record<string, unknown> };
  } catch {
    // cae abajo
  }
  escribirErr("--json debe ser un objeto JSON válido, p. ej. '{\"texto\":\"perno\"}'");
  return { ok: false };
}

async function accionRun(nombre: string, op: OpcionesCrudas & { json?: string; si?: boolean }) {
  const j = leerJson(op.json);
  if (!j.ok) return 1;
  return ejecutarAccion(nombre, j.valor, op);
}

async function ejecutarAccion(nombre: string, entrada: Record<string, unknown>, op: OpcionesCrudas & { si?: boolean }) {
  const config = configDesde(op);
  if (op.si && !config.permitirEscritura.length) {
    escribirErr("--si solo se acepta junto con --permitir-escritura");
    return 1;
  }
  const m = montar(config);
  try {
    let r = await m.ejecutor.ejecutar(nombre, entrada);
    if (r.estado === "requiere_confirmacion") {
      escribirErr(`Operación: ${r.resumen.operacion}`);
      for (const e of r.resumen.efectos) escribirErr(`  - ${e}`);
      escribirErr(`Reversible: ${r.resumen.reversible ? "sí" : "no"}`);
      const ok = op.si || (await preguntar(terminalSistema(), "¿Confirmas? (escribe SI): ")) === "SI";
      if (!ok) {
        escribirErr("Cancelado: no se ejecutó nada.");
        return 1;
      }
      r = await m.ejecutor.ejecutar(nombre, { ...entrada, confirmacion: r.token });
    }
    if (r.estado === "error") {
      escribirErr(`${r.codigo}: ${r.mensaje}`);
      return r.codigo === "no_se_pudo_entrar" || r.codigo === "sin_credenciales" ? 2 : 1;
    }
    escribir(json(r.estado === "ok" ? r.datos : r));
    return 0;
  } finally {
    await m.cerrar();
  }
}


export function crearPrograma(): Command {
  const p = new Command();
  p.name(APP)
    .version(VERSION)
    .description(`Servidor MCP y CLI para operar Defontana en modo agente.\n${AVISO_NO_AFILIACION}`)
    .addHelpText("after", `\nAviso: ${AVISO_NO_AFILIACION}\nRevisa los términos de servicio de Defontana antes de automatizar tu cuenta.`)
    .showHelpAfterError();

  conEscritura(conOpcionesDeEntorno(p.command("mcp").description("inicia el servidor MCP por stdio"))).action(
    (op) => accionMcp(op),
  );

  conEscritura(conOpcionesDeEntorno(p.command("acciones").description("lista las acciones disponibles")))
    .option("--json", "salida JSON")
    .action((op) => accionListar(op));

  conEscritura(conOpcionesDeEntorno(p.command("run").description("ejecuta una acción")))
    .argument("<nombre>", "nombre de la acción (ver `acciones`)")
    .option("--json <entrada>", "entrada de la acción en JSON", "{}")
    .option("--si", "confirma escrituras sin preguntar (solo con --permitir-escritura)")
    .action(async (nombre, op) => {
      process.exitCode = await accionRun(nombre, op);
    });

  p.command("login")
    .description("guarda tus credenciales de Defontana en el keychain del sistema")
    .option("--correo <correo>", "correo de la cuenta (si no, se pregunta)")
    .option("--no-probar", "no probar la entrada al ERP después de guardar")
    .option("--ver", "abre el navegador visible al probar")
    .action(async (op: { correo?: string; probar: boolean; ver?: boolean }) => {
      const rutas = rutasUsuario();
      process.exitCode = await comandoLogin(
        { correo: op.correo, probar: op.probar },
        {
          keychain: crearKeychainSistema,
          archivoFallback: rutas.envFallback,
          archivoSesion: rutas.sesion("real"),
          terminal: terminalSistema(),
          salida: process.stdout,
          probar: async () => {
            const m = montar(resolverConfiguracion({ entorno: "real", ver: op.ver }));
            try {
              await m.sesion.pagina();
            } finally {
              await m.cerrar();
            }
          },
        },
      );
    });

  p.command("logout")
    .description("borra las credenciales del keychain y la sesión guardada")
    .action(async () => {
      const rutas = rutasUsuario();
      process.exitCode = await comandoLogout({
        keychain: crearKeychainSistema,
        archivoFallback: rutas.envFallback,
        archivoSesion: rutas.sesion("real"),
        salida: process.stdout,
      });
    });

  conEscritura(conOpcionesDeEntorno(p.command("doctor").description("revisa el entorno sin mostrar secretos")))
    .option(
      "--verificar-acciones",
      "corre cada acción de lectura con una entrada mínima e informa solo esquema sí/no, filas, segundos y código de error (ningún valor)",
    )
    .addOption(new Option("--grabar", "observa navegación manual en navegador visible y guarda JSON sin valores; nunca video").conflicts(["verificarAcciones", "json", "accion", "debug", "permitirEscritura", "grabarManual"]))
    .addOption(new Option("--grabar-manual", "observa navegación humana desde una ventana vacía sin cargar sesión").conflicts(["grabar", "verificarAcciones", "json", "accion", "debug", "permitirEscritura"]))
    .option("--json", "con --verificar-acciones: salida JSON")
    .option("--accion <nombre>", "con --verificar-acciones: corre solo esa acción (nombre no verificable → error, sin abrir navegador)")
    .action(async (op: OpcionesCrudas & { verificarAcciones?: boolean; grabar?: boolean; grabarManual?: boolean; json?: boolean; accion?: string }) => {
      const config = configDesde(op);
      if (op.grabar || op.grabarManual) {
        process.exitCode = await correrGrabacion(config, { salida: process.stdout, errores: process.stderr, manual: op.grabarManual });
        return;
      }
      if (op.verificarAcciones) {
        process.exitCode = await correrVerificacion(config, {
          salida: process.stdout,
          json: op.json,
          accion: op.accion,
          keychain: crearKeychainSistema,
          // Solo para los tests: evita que el temporal de la verificación compita con
          // otros procesos que crean/borran carpetas en el os.tmpdir() global del sistema.
          tmpDir: process.env.DEFONTANA_MCP_VERIFICACION_TMP_DIR,
        });
        return;
      }
      const m = montar(config);
      process.exitCode = await comandoDoctor({
        config,
        keychain: crearKeychainSistema,
        salida: process.stdout,
        accionesVisibles: m.registro.visibles().length,
      });
    });

  const instalar = p.command("instalar").description("conecta defontana-mcp a un cliente MCP");
  instalar
    .command("claude-desktop")
    .description("agrega mcpServers.defontana a la configuración de Claude Desktop (muestra el diff y pide SI)")
    .option("--config <ruta>", "ruta de claude_desktop_config.json (por defecto, la de tu sistema)")
    .addOption(new Option("--entorno <entorno>", "real o mock (mock: Defontana simulado)").choices(["real", "mock"]).default("real"))
    .option("--comando-local", "usa node + la ruta absoluta de este dist/cli/index.js en vez de npx (paquete no publicado)")
    .option("--si", "escribe sin preguntar (uso no interactivo; igual hace el respaldo)")
    .action(async (op: { config?: string; entorno?: "real" | "mock"; comandoLocal?: boolean; si?: boolean }) => {
      process.exitCode = await comandoInstalarClaudeDesktop(op, {
        terminal: terminalSistema(),
        salida: process.stdout,
        errores: process.stderr,
      });
    });

  p.command("demo")
    .description(`modo demo: levanta un Defontana simulado, corre las acciones y muestra tablas (${BANNER_DEMO})`)
    .option("--sin-cliente", "solo las tablas por CLI, sin las instrucciones para conectar un agente")
    .option("--ver", "abre el navegador visible para ver a Playwright navegar el simulado")
    .option("--grabar <dir>", "graba en <dir> un video .webm del navegador (solo el viewport, 1200×675); solo con --entorno mock")
    .addOption(new Option("--entorno <entorno>", "el demo solo acepta mock (Defontana simulado)").choices(["real", "mock"]).default("mock"))
    .action(async (op: { sinCliente?: boolean; ver?: boolean; grabar?: string; entorno?: string }) => {
      process.exitCode = await comandoDemo(op, { salida: process.stdout, errores: process.stderr });
    });

  // Cada acción de lectura es también un subcomando, con flags derivados de su esquema zod.
  for (const a of acciones.filter((x) => x.modo === "lectura")) {
    const flags = flagsDeAccion(a);
    const c = conOpcionesDeEntorno(
      p.command(a.nombre).summary(`${a.titulo} (solo lectura)`).description(`${a.titulo} (solo lectura). ${a.descripcion}`),
    );
    for (const f of flags) c.addOption(opcionCommander(f));
    c.option("--json <entrada>", "entrada completa en JSON (los flags sueltos tienen prioridad)").action(
      async (op: OpcionesCrudas & { json?: string } & Record<string, unknown>) => {
        const j = leerJson(op.json);
        if (!j.ok) {
          process.exitCode = 1;
          return;
        }
        process.exitCode = await ejecutarAccion(a.nombre, entradaDesdeFlags(flags, op, j.valor), op);
      },
    );
  }

  return p;
}

crearPrograma()
  .parseAsync(process.argv)
  .catch((e: unknown) => {
    if (e instanceof ErrorDeConfiguracion || e instanceof ErrorDeRegistro) {
      escribirErr(`Error: ${e.message}`);
      process.exitCode = 1;
      return;
    }
    escribirErr(`Error inesperado: ${redactarTexto(e instanceof Error ? e.message : String(e))}`);
    process.exitCode = 1;
  });
