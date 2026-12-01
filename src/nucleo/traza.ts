/**
 * Hook opcional para medir pasos de navegación desde `sesion/navegador.ts`,
 * sin acoplarlo a `doctor --verificar-acciones --debug` (ciclo 6, P1).
 *
 * Los pasos que no son observables desde el `Contexto` que recibe una acción
 * son: entrar al ERP (login o reutilización de sesión, desglosado en sus
 * propias etapas desde el ciclo 7, P4) y la navegación por el menú
 * (`Sesion.ir`, que usan tanto `ctx.ir` como, internamente, `sesion/red.ts` y
 * `sesion/asp.ts` sin pasar por `ctx.ir`). Para esos, `sesion/navegador.ts`
 * acepta este `Anotador` opcional; si no se pasa ninguno (el caso normal de
 * MCP/CLI), el comportamiento es idéntico al de hoy. El resto de los pasos
 * (`esperar_api`, `esperar_iframe`, `exportar`) se miden envolviendo el
 * `Contexto` de la acción, sin tocar `sesion/red.ts` ni `sesion/asp.ts` (ver
 * `src/cli/comandos/traza.ts`).
 */

/**
 * Nombre fijo de un paso de la traza. Nunca texto libre.
 *
 * Los primeros cinco son el desglose de "entrar al ERP" (ciclo 7, P4), en el
 * orden en que corre `sesion/navegador.ts` hoy: `login` solo aparece si no
 * había sesión guardada (o venció); el resto siempre.
 */
export type NombrePaso =
  | "login"
  | "abrir_dashboard"
  | "esperar_tarjeta"
  | "abrir_pestana_erp"
  | "esperar_app"
  | "reintentar_menu"
  | "abrir_pantalla"
  | "esperar_api"
  | "esperar_iframe"
  | "exportar";

export interface Anotador {
  /**
   * Mide `fn`: registra el paso con su duración y si terminó (`ok: true`) o
   * lanzó/expiró (`ok: false`); no cambia el resultado ni el error de `fn`.
   */
  paso<T>(nombre: NombrePaso, fn: () => Promise<T>): Promise<T>;
}
