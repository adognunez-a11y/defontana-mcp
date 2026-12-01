/** Reutiliza los detectores existentes; nunca imprime el texto que disparó una regla. */
import { redactar, redactarTexto } from "../../nucleo/redaccion.js";
import especificaciones from "./patrones-secretos.json" with { type: "json" };
import type { RegistroGrabacion } from "./grabar.js";

export type DocumentoGrabacion = ReturnType<RegistroGrabacion["documento"]>;
export class ErrorPatronGrabacion extends Error {
  constructor(regla: string, paso: string) {
    super(`No se escribió: patrón ${regla} en ${paso}. Repite la grabación.`);
  }
}

/** CLAVES_SECRETAS y PATRONES se aplican mediante su API pública, sin duplicarlos. */
function revisar(valor: unknown, paso: string): void {
  if (typeof valor === "string") {
    const control = redactar({ [valor]: "control" }) as Record<string, unknown>;
    if (control[valor] !== "control") throw new ErrorPatronGrabacion("clave_secreta", paso);
    if (redactarTexto(valor) !== valor) throw new ErrorPatronGrabacion("redaccion", paso);
  } else if (Array.isArray(valor)) {
    for (const v of valor) revisar(v, paso);
  } else if (valor && typeof valor === "object") {
    for (const [k, v] of Object.entries(valor)) { revisar(k, paso); revisar(v, paso); }
  }
  const texto = JSON.stringify(valor);
  for (const { regla, fuente, flags } of especificaciones) {
    if (texto !== undefined && new RegExp(fuente, flags).test(texto)) throw new ErrorPatronGrabacion(regla, paso);
  }
}

export function validarGrabacion(doc: DocumentoGrabacion): void {
  doc.pasos.forEach((p, i) => revisar(p, `pasos[${i}]`));
  doc.red.forEach((r, i) => revisar(r, `red[${i}]`));
  doc.marcos.forEach((m, i) => revisar(m, `marcos[${i}]`));
  revisar(doc, "documento");
}
