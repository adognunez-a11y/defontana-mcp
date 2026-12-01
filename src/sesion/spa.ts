/**
 * Navegación por el menú del ERP (hash): clic en el link del menú; si no está,
 * cambia el hash. Nunca `page.goto` a un hash: recarga la aplicación y la manda a Home.
 *
 * Re-navegación: si el hash pedido es el que ya está abierto, el ERP no hace
 * nada (no hay `hashchange` ni request). Por eso se pasa antes por `#/inicio`,
 * para que la pantalla vuelva a cargar y dispare su request.
 *
 * El ritmo (1 navegación cada 2 s) lo aplica `esperarTurno`, que se llama antes
 * de CADA paso (también el paso por `#/inicio`).
 *
 * Opera sobre un `Frame` (nunca sobre la `Page` directamente): desde el ciclo
 * 7, P3, la app real puede vivir en un marco distinto del principal de la
 * pestaña (ver `sesion/navegador.ts`, búsqueda genérica del objetivo). El
 * marco principal de una página sigue siendo un `Frame` como cualquier otro
 * (`Page.mainFrame()`), así que el caso de hoy no cambia.
 *
 * Buscador tolerante (ciclo 9, P4): si el `href` exacto no está en el DOM (el
 * caso de la cuarta corrida real: el menú existe, pero ninguna de las 4
 * pantallas calzaba tal cual), se intenta una coincidencia NORMALIZADA (sin
 * tildes, sin mayúsculas, espacios colapsados) contra las palabras clave de
 * esa pantalla (`PALABRAS_CLAVE_POR_HASH`), acotada al contenedor del menú
 * (mismo criterio que P2: ancestro común de los enlaces con alguna palabra de
 * `PALABRAS_SONDEO`, afinado al componente conocido más cercano).
 *
 * Desambiguación (ciclo 10, P2): la quinta corrida real mostró ventas e
 * inventario con 325 enlaces visibles y NINGÚN `href` útil (todos vacíos): el
 * criterio de "href más corto" del ciclo 9 no puede desempatar ahí. Por cada
 * candidato (máximo 12, los primeros en orden de aparición si hay más) se
 * calcula su CADENA DE ANCESTROS: subiendo desde el candidato hacia el
 * contenedor del menú, en cada nivel se mira el "texto propio inmediato" de
 * ese nivel (sus nodos de texto directos, más los elementos hijos DIRECTOS
 * que no tienen, a su vez, elementos hijos — p. ej. un `<span>` etiqueta — pero
 * nunca el texto agregado de ramas más profundas, para no repetir palabras de
 * hijos/nietos) y se anota qué palabras de `PALABRAS_SONDEO` aparecen ahí. El
 * candidato cuyo antepasado de MENOR profundidad (el más cercano) sea una
 * palabra del grupo pedido (`PALABRA_GRUPO_POR_HASH`) gana; si empatan ahí, el
 * de MENOR profundidad total gana; si sigue empatado, el de `href` con menos
 * segmentos (desempate adicional del ciclo 9, que puede seguir ayudando); si
 * sigue ambiguo, no se hace clic (`motivo: "menu_ambiguo"`, con el diagnóstico
 * de candidatos en `ResultadoIr.candidatos`, solo cuando queda ambiguo). Si el
 * candidato elegido está oculto (plegado), se intenta un único clic en el
 * ancestro con `aria-expanded="false"` que lo contiene antes de rendirse.
 * Todo esto corre DENTRO de `marco.evaluate` (debe ser una función
 * autocontenida: Playwright serializa solo su código fuente, nunca sus
 * imports), así que no puede compartir código con `estructuraDeMarco` de
 * `cli/comandos/traza.ts` aunque el criterio sea el mismo (se documenta en
 * los dos lugares por separado).
 */
import type { Frame } from "playwright";
import {
  COMPONENTES_MENU_CONOCIDOS,
  HASHES_COINCIDENCIA_ESTRICTA,
  PALABRAS_CLAVE_POR_HASH,
  PALABRA_GRUPO_POR_HASH,
  PALABRAS_SONDEO,
  VERBOS_ESCRITURA_MENU,
  CADENA_GRUPOS_ESTRICTA,
  MODULOS_MENU,
} from "../nucleo/pantallas.js";

export const HASH_INICIO = "#/inicio";

/**
 * Si encontró el link del menú (lo clickea) o no (cambia el hash como
 * respaldo). `motivo` (ciclo 9, P4) solo se llena con `"menu_ambiguo"`: varios
 * candidatos calzaron igual de bien para la misma pantalla y no se hizo clic
 * en ninguno; cualquier otro caso de `encontrado: false` sigue sin `motivo`
 * (la traza de `--debug` lo anota como `menu_no_encontrado`, el de siempre).
 */
export interface ResultadoIr {
  encontrado: boolean;
  motivo?: "menu_ambiguo";
  /**
   * Diagnóstico de los candidatos (ciclo 10, P2), SOLO presente cuando `motivo` es `"menu_ambiguo"`
   * (nunca en el caso de éxito: no cambia el contrato de siempre). Máximo 12, en orden de aparición
   * en el DOM. `cadena`: palabras de `PALABRAS_SONDEO` encontradas subiendo desde el candidato hacia
   * el contenedor del menú (ver más abajo); `profundidad`: cuántos niveles se subieron hasta el
   * contenedor; `posicion`: índice del candidato en ese orden. Nunca texto libre: cada palabra de
   * `cadena` es, siempre, un elemento de la lista blanca `PALABRAS_SONDEO`.
   */
  candidatos?: Array<{ cadena: string[]; profundidad: number; posicion: number }>;
}

interface ArgsAbrir {
  hash: string;
  palabrasClave: readonly string[];
  palabrasGrupo: readonly string[];
  palabrasSondeo: readonly string[];
  componentes: readonly string[];
  /** Etapa 1: texto del enlace igual a la palabra clave y grupo obligatorio. */
  estricto: boolean;
  /** Modo estricto: grupos exigidos, de afuera hacia adentro (`CADENA_GRUPOS_ESTRICTA`). */
  cadenaEstricta: readonly string[];
  modulos: readonly string[];
  verbosEscritura: readonly string[];
}

async function abrir(marco: Frame, hash: string): Promise<ResultadoIr> {
  const palabrasClave = PALABRAS_CLAVE_POR_HASH[hash] ?? [];
  const palabrasGrupo = PALABRA_GRUPO_POR_HASH[hash] ?? [];
  return marco.evaluate(
    (args: ArgsAbrir): ResultadoIr => {
      const { hash: h, palabrasClave: clave, palabrasGrupo: grupo2, palabrasSondeo, componentes, estricto, cadenaEstricta, modulos, verbosEscritura } =
        args;

      function normalizar(s: string): string {
        return s
          .normalize("NFD")
          .replace(/[̀-ͯ]/g, "")
          // Invisibles de formato (guion suave, ancho cero, marcas bidi, BOM…, \p{Cf}) se quitan:
          // "Cre\u200Bar" es "crear" (H3; N5 de la revisión de ca1c367). Los de control, espacio.
          .replace(/\p{Cf}/gu, "")
          .replace(/\p{Cc}/gu, " ")
          .toLowerCase()
          .replace(/\s+/g, " ")
          .trim();
      }
      /** Elementos de icono (ligaduras como `description`): su texto no es parte de la etiqueta. */
      const ICONOS = "mat-icon, i, svg, .material-icons";
      /**
       * Texto de `el` con sus nodos de texto unidos por espacios (hallazgo N3: `textContent` pega
       * "<span>Crear</span><span>Artículos</span>" en una sola palabra). Con `sinIconos`, omite el
       * texto dentro de iconos (hallazgo N4).
       */
      function textoUnido(el: Element, sinIconos: boolean): string {
        const partes: string[] = [];
        const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = w.nextNode(); n; n = w.nextNode()) {
          const icono = sinIconos ? n.parentElement?.closest(ICONOS) : null;
          if (icono && el.contains(icono)) continue;
          partes.push(n.textContent ?? "");
        }
        return partes.join(" ");
      }
      /**
       * Encabezado del grupo `cur`, visto desde su hijo `prev` (la rama que lleva al enlace): el texto
       * directo de `cur` (`<li>Compras<ul>…`) o, si no tiene, su primer hijo elemento cuando es de
       * otra etiqueta que `prev` y no contiene al enlace (`<div><span>Compras</span><div>…`). Nunca el
       * texto de un hermano del propio enlace, ni el de un ítem hermano de la misma etiqueta
       * (hallazgo N2: menús planos o un `<span>Inventario</span>` junto al enlace de Ventas).
       */
      function encabezado(cur: Element, prev: Element, enlace: Element): string | null {
        if (prev === enlace) return null;
        // Texto directo de `cur` ANTES de la rama (`<li>Compras<ul>…`).
        let directo = "";
        for (const n of Array.from(cur.childNodes)) {
          if (n === prev) break;
          if (n.nodeType === Node.TEXT_NODE) directo += n.textContent ?? "";
        }
        if (normalizar(directo)) return normalizar(directo);
        // Si no, el hermano anterior MÁS CERCANO de la rama que tenga texto (hallazgo H2: en un menú
        // plano con subencabezados, `<h3>Inventario</h3>…<h3>Ventas</h3><div>enlace</div>`, manda
        // "Ventas", no el primero). Tiene que ser de otra etiqueta que la rama (no un ítem hermano).
        for (let h = prev.previousElementSibling; h; h = h.previousElementSibling) {
          const t = normalizar(textoUnido(h, true));
          if (!t) continue;
          return h.tagName === prev.tagName ? null : t;
        }
        return null;
      }
      /** Encabezados de grupo desde el enlace hacia afuera (el más cercano primero), normalizados. */
      function gruposDe(enlace: Element): string[] {
        const grupos: string[] = [];
        let prev: Element = enlace;
        let cur: Element | null = enlace.parentElement;
        while (cur && grupos.length < 10) {
          const e = encabezado(cur, prev, enlace);
          if (e) grupos.push(e);
          prev = cur;
          cur = cur.parentElement;
        }
        return grupos;
      }
      function visible(el: Element): boolean {
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return false;
        const s = getComputedStyle(el);
        return s.display !== "none" && s.visibility !== "hidden";
      }
      /** Mismo criterio de P2 (`estructuraDeMarco`): ancestro común de los enlaces con alguna palabra de la lista blanca. */
      function contenedorMenu(): Element {
        const anclas = Array.from(document.querySelectorAll("a")).filter((a) =>
          palabrasSondeo.some((p) => (a.textContent ?? "").includes(p)),
        );
        if (anclas.length === 0) return document.body;
        let ancestro: Element = anclas[0]!;
        for (let i = 1; i < anclas.length; i++) {
          while (!ancestro.contains(anclas[i]!)) {
            const padre: Element | null = ancestro.parentElement;
            if (!padre) return document.body;
            ancestro = padre;
          }
        }
        let actual: Element | null = ancestro;
        let saltos = 0;
        while (actual && saltos < 40) {
          if (componentes.includes(actual.tagName.toLowerCase())) return actual;
          actual = actual.parentElement;
          saltos++;
        }
        return ancestro;
      }

      // 1) Camino de siempre: el `href` exacto está en el DOM.
      const exacto = document.querySelector(`a[href="${CSS.escape(h)}"]`) as HTMLAnchorElement | null;
      if (exacto) {
        exacto.click();
        return { encontrado: true };
      }
      // Sin palabras clave para este hash: no es una de las 4 pantallas conocidas de P4 (o no hay
      // datos para derivarlas); respaldo de siempre, sin coincidencia difusa.
      if (clave.length === 0) {
        location.hash = h;
        return { encontrado: false };
      }

      // 2) Coincidencia normalizada dentro del contenedor del menú. Nunca un enlace con un verbo de
      // escritura (palabra completa). En modo estricto, el texto completo tiene que ser la frase.
      const contenedor = contenedorMenu();
      const verbos = verbosEscritura.map(normalizar);
      const palabras = (texto: string) => texto.split(/[^a-z0-9ñ]+/).filter(Boolean);
      const conVerbo = (texto: string) => texto.includes("+") || palabras(texto).some((w) => verbos.includes(w));
      /** La frase `p` aparece en `texto` como palabras completas ("Mayor" no calza en "Mayorización", H3). */
      const contieneFrase = (texto: string, p: string) => ` ${palabras(texto).join(" ")} `.includes(` ${palabras(normalizar(p)).join(" ")} `);
      let candidatos = Array.from(contenedor.querySelectorAll("a")).filter((a) => {
        if (conVerbo(normalizar(textoUnido(a, false)))) return false;
        const texto = normalizar(textoUnido(a, true));
        return clave.some((p) => (estricto ? texto === normalizar(p) : contieneFrase(texto, p)));
      });
      if (candidatos.length === 0) {
        location.hash = h;
        return { encontrado: false };
      }

        /** Texto propio INMEDIATO de `el`: sus nodos de texto directos, más los hijos elemento
         * DIRECTOS sin hijos elemento propios (p. ej. un `<span>` etiqueta). Nunca el agregado de
         * ramas más profundas (así un hijo/nieto con la misma palabra no se cuenta dos veces en
         * niveles distintos). */
        function textoPropioInmediato(el: Element): string {
          let t = "";
          for (const n of Array.from(el.childNodes)) {
            if (n.nodeType === Node.TEXT_NODE) t += n.textContent ?? "";
            else if (n.nodeType === Node.ELEMENT_NODE && (n as Element).children.length === 0) {
              t += (n as Element).textContent ?? "";
            }
          }
          return t;
        }

        interface InfoCandidato {
          a: HTMLAnchorElement;
          posicion: number;
          cadena: string[];
          profundidad: number;
          /** Nivel (profundidad) del antepasado de menor profundidad cuya palabra está en `grupo2`; -1 si ninguno. */
          profundidadGrupo: number;
        }
        function infoDe(a: HTMLAnchorElement, posicion: number): InfoCandidato {
          const cadena: string[] = [];
          let profundidadGrupo = -1;
          let cur: Element | null = a;
          let nivel = 0;
          while (cur && cur !== contenedor) {
            const texto = textoPropioInmediato(cur);
            for (const p of palabrasSondeo) {
              if (texto.includes(p) && !cadena.includes(p)) cadena.push(p);
            }
            // Las palabras de grupo cuentan aunque no estén en `PALABRAS_SONDEO` (etapa 1, hallazgo 2:
            // "Orden de Compra"). `cadena` sigue siendo solo de la lista de sondeo (diagnóstico).
            // En modo estricto, el propio enlace (nivel 0) no cuenta: el grupo tiene que ser un ancestro.
            if (profundidadGrupo === -1 && (nivel > 0 || !estricto) && grupo2.some((g) => texto.includes(g))) profundidadGrupo = nivel;
            cur = cur.parentElement;
            nivel++;
          }
          return { a, posicion, cadena, profundidad: nivel, profundidadGrupo };
        }

      // Modo estricto: la cadena exacta de grupos es obligatoria también con un solo candidato
      // (hallazgos N1 y N2): los encabezados más cercanos al enlace, en orden, por igualdad.
      if (estricto) {
        const esperada = [...cadenaEstricta].reverse().map(normalizar);
        candidatos = candidatos.filter((a) => {
          const grupos = gruposDe(a);
          if (esperada.length === 0 || !esperada.every((g, i) => grupos[i] === g)) return false;
          // Por fuera de la cadena, NINGÚN encabezado puede ser otro módulo (H2; N4 de la revisión de
          // ca1c367: "Ventas › Otros › Inventario" tampoco sirve).
          const mods = modulos.map(normalizar);
          return !grupos.slice(esperada.length).some((g) => mods.includes(g));
        });
        if (candidatos.length === 0) {
          location.hash = h;
          return { encontrado: false };
        }
      }

      // 3) Si hay varios, desambiguar por la CADENA DE ANCESTROS (ciclo 10, P2): nunca por `href`
      // como criterio principal (la quinta corrida real mostró 325 enlaces sin ningún `href` útil).
      if (candidatos.length > 1) {
        // Cota de costo (ciclo 10, P2): como mucho los primeros 12, en orden de aparición en el DOM.
        const limitados = candidatos.slice(0, 12);
        const conInfo = limitados.map((a, i) => infoDe(a, i));

        // Primero, el antepasado de menor profundidad que sea del grupo correcto.
        const conGrupo = conInfo.filter((c) => c.profundidadGrupo !== -1);
        let elegibles = conGrupo;
        if (conGrupo.length > 0) {
          const minProfGrupo = Math.min(...conGrupo.map((c) => c.profundidadGrupo));
          elegibles = conGrupo.filter((c) => c.profundidadGrupo === minProfGrupo);
        } else {
          elegibles = conInfo;
        }
        // Empate: el de menor profundidad total.
        if (elegibles.length > 1) {
          const minProf = Math.min(...elegibles.map((c) => c.profundidad));
          elegibles = elegibles.filter((c) => c.profundidad === minProf);
        }
        // Sigue empatado: desempate adicional del ciclo 9 (`href` con menos segmentos), si todavía ayuda.
        if (elegibles.length > 1) {
          let minimo = Infinity;
          for (const c of elegibles) {
            const segmentos = (c.a.getAttribute("href") ?? "").split("/").length;
            if (segmentos < minimo) minimo = segmentos;
          }
          elegibles = elegibles.filter((c) => (c.a.getAttribute("href") ?? "").split("/").length === minimo);
        }

        if (elegibles.length === 1) {
          candidatos = [elegibles[0]!.a];
        } else {
          // Sigue ambiguo: no se hace clic en nada. Diagnóstico de los candidatos (nunca texto libre:
          // `cadena` son solo palabras de `PALABRAS_SONDEO`).
          return {
            encontrado: false,
            motivo: "menu_ambiguo",
            candidatos: conInfo.map((c) => ({ cadena: c.cadena, profundidad: c.profundidad, posicion: c.posicion })),
          };
        }
      }

      const objetivo = candidatos[0]!;
      if (!visible(objetivo)) {
        // 6) El único candidato está oculto (grupo plegado): un único clic en el ancestro con
        // `aria-expanded="false"` que lo contiene, y se reevalúa.
        let cur: Element | null = objetivo.parentElement;
        let saltos = 0;
        while (cur && saltos < 15) {
          if (cur.getAttribute("aria-expanded") === "false") {
            (cur as HTMLElement).click();
            break;
          }
          cur = cur.parentElement;
          saltos++;
        }
        if (!visible(objetivo)) {
          location.hash = h;
          return { encontrado: false };
        }
      }
      objetivo.click();
      return { encontrado: true };
    },
    {
      hash,
      palabrasClave,
      palabrasGrupo,
      palabrasSondeo: PALABRAS_SONDEO,
      componentes: COMPONENTES_MENU_CONOCIDOS,
      estricto: HASHES_COINCIDENCIA_ESTRICTA.includes(hash),
      cadenaEstricta: CADENA_GRUPOS_ESTRICTA[hash] ?? [],
      modulos: MODULOS_MENU,
      verbosEscritura: VERBOS_ESCRITURA_MENU,
    },
  );
}

export async function ir(
  marco: Frame,
  hash: string,
  esperarTurno: () => Promise<void> = async () => undefined,
): Promise<ResultadoIr> {
  if (!hash.startsWith("#/")) throw new Error(`hash inválido: debe empezar con "#/"`);
  const actual = await marco.evaluate(() => location.hash);
  if (actual === hash && hash !== HASH_INICIO) {
    await esperarTurno();
    await abrir(marco, HASH_INICIO);
  }
  await esperarTurno();
  return abrir(marco, hash);
}
