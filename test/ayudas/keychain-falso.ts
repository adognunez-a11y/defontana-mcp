/** Keychain SIMULADO para tests. Nunca se usa el keychain real del sistema. */
import type { AlmacenSecretos } from "../../src/sesion/credenciales.js";

export function keychainFalso(opciones: { falla?: boolean } = {}) {
  const datos = new Map<string, string>();
  const llave = (s: string, c: string) => `${s}\u0000${c}`;
  const comprobar = () => {
    if (opciones.falla) throw new Error("keychain no disponible (simulado)");
  };
  const almacen: AlmacenSecretos = {
    async guardar(s, c, v) {
      comprobar();
      datos.set(llave(s, c), v);
    },
    async leer(s, c) {
      comprobar();
      return datos.get(llave(s, c)) ?? null;
    },
    async borrar(s, c) {
      comprobar();
      return datos.delete(llave(s, c));
    },
  };
  return { almacen, datos, fabrica: async () => almacen };
}

export class Captura {
  texto = "";
  write(t: string | Uint8Array) {
    this.texto += t.toString();
    return true;
  }
}
