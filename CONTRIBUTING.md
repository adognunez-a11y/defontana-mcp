# Contribuir a defontana-mcp

*English summary at the end.*

Gracias por ayudar. Este proyecto opera Defontana con Playwright usando la sesión del propio usuario. Dos reglas no se negocian:

1. **Cero datos reales.** Ni en fixtures, ni en tests, ni en capturas, ni en issues o PRs.
2. **Solo lectura por defecto.** Una acción que escribe en el ERP queda oculta salvo `--permitir-escritura` y siempre pide confirmación.

`defontana-mcp` no está afiliado a Defontana.

---

## 1. Preparar el entorno

Requisitos: Node 20 o superior, git y Chromium de Playwright (o Google Chrome instalado).

```bash
git clone https://github.com/adognunez-a11y/defontana-mcp.git defontana-mcp && cd defontana-mcp
npm ci
npx playwright install chromium   # solo si no tienes Google Chrome
npm run build
npm test
npm run demo                      # Defontana simulado + las acciones, con datos ficticios
```

## 2. Scripts

| Script | Qué hace |
|---|---|
| `npm run build` | Compila `src/` → `dist/`, el mock `mock/` → `dist/mock/` y copia `mock/fixtures/` a `dist/mock/fixtures/`. |
| `npm test` | Todos los tests (Vitest): unitarios, anti-fuga, e2e de acciones contra el mock con Playwright headless y el servidor MCP por stdio. **Requiere `npm run build` antes** (el test MCP usa `dist/`). |
| `npm run typecheck` | Chequeo de tipos de `src/`, `mock/` y `test/` sin emitir. |
| `npm run lint` | ESLint. |
| `npm run demo` | `node dist/cli/index.js demo --sin-cliente`: levanta el mock y muestra las tablas de las acciones. |
| `npm run verificar` | `lint` + `build` + `test`, lo mismo que corre el CI. |
| `npm run docs:acciones` | Compila y regenera `docs/acciones.md` desde el registro. **Córrelo después de agregar o cambiar una acción** y versiona el resultado: un test falla si quedó desactualizado. |

Para probar una acción a mano contra el mock (no toca tu cuenta):

```bash
node dist/cli/index.js acciones --entorno mock
node dist/cli/index.js inventario_buscar_productos --entorno mock --texto perno
node dist/cli/index.js inventario_listar_movimientos --entorno mock --desde 2026-09-01 --hasta 2026-09-30 --tipo entrada
node dist/cli/index.js run inventario_buscar_productos --entorno mock --json '{"texto":"perno"}'
```

Cada acción de lectura es un subcomando, y cada campo de su esquema de entrada es un flag con el **mismo nombre** (`--tipo`, `--conStockCero`). `node dist/cli/index.js <accion> --help` lista los flags.

## 3. Datos ficticios y anti-fuga

- La única empresa es **"Comercial Ejemplo SpA", RUT 11.111.111-1**.
- Clientes, proveedores y productos llevan **"Ejemplo"** en el nombre ("Ferretería Ejemplo Los Andes Ltda.", "Perno Ejemplo hexagonal 10 mm").
- RUT de terceros: solo los de la lista permitida de `test/anti-fuga.test.ts` (`22.222.222-2` … `77.777.777-7`).
- Correos: solo `@ejemplo.cl`. URLs: solo `127.0.0.1`, `localhost` o `ejemplo.cl`.
- Montos redondos e inventados. Nada de IDs numéricos largos (10 dígitos o más) ni IDs de API de 26 caracteres.
- **Prohibido** pegar respuestas reales de Defontana, aunque las "anonimices". Los fixtures se escriben a mano desde cero.

`test/anti-fuga.test.ts` recorre `mock/**`, cualquier carpeta `fixtures/` de `test/` y todos los `__snapshots__/`, y falla si encuentra algo fuera de esas reglas. **No agregues excepciones a sus listas**: cambia el fixture.

## 4. Solo lectura por defecto

- Las acciones nuevas son `modo: "lectura"` salvo que se haya discutido lo contrario en un issue con la etiqueta `escritura`.
- En lectura, `api.graphql()` **rechaza cualquier `mutation`**. Usa solo `query`.
- Una acción de escritura debe implementar `resumir()`; no aparece sin `--permitir-escritura <nombre>` y no se ejecuta sin el token de confirmación. Ver `src/acciones/prueba.ts` como referencia.
- Respeta el ritmo: no abras navegadores propios, no uses `page.goto` dentro del ERP, no hagas llamadas en paralelo. El núcleo ya aplica 1 navegación cada 2 s y 2 llamadas de API por segundo.
- Toda acción ASP nueva debe registrar cada hash de su pantalla en `CAMPOS_IDENTIDAD_ASP` (`src/nucleo/pantallas.ts`); el test de registro exige una firma de campos reales no vacía.
- Nunca uses `console.log`: usa `ctx.log` (redacta secretos y escribe a stderr).

---

## 5. Agregar una acción (pasos exactos)

> **Regla número uno: nunca adivines la API.** La operación, sus argumentos y los campos que pides tienen que salir de una consulta **ya probada contra el ERP real** y anotada en una ficha técnica sin datos (ejemplos: `docs/ficha-inventario.md` y `docs/ficha-ventas.md`). Si no la tienes, abre primero un issue "Nueva acción" pidiendo que alguien con cuenta la verifique; no escribas la acción sobre una suposición. La primera búsqueda de productos se escribió así: pasaba todos los tests contra el mock y no habría funcionado nunca contra el ERP.
>
> Para inventario y órdenes de compra el mock está en `mock/inventario.ts`: responde con la forma real y **rechaza** argumentos o campos que no existen. Usa las acciones de `src/acciones/inventario/` como plantilla de verdad. El ejemplo de abajo (`inventario_listar_bodegas`) es **ilustrativo**: los nombres de su API son inventados para explicar los pasos, y por eso no está en el producto.

En el ejemplo se agrega `inventario_listar_bodegas`. Reemplaza **dominio**, **nombre**, **archivo** y **operación** por los tuyos y sigue los pasos en orden.

| Pieza | Ejemplo | Regla |
|---|---|---|
| Nombre de la acción | `inventario_listar_bodegas` | `<dominio>_<verbo>_<objeto>`, minúsculas y `_`, debe cumplir `^[a-z]+_[a-z_]+$` |
| Dominio | `inventario` | Uno de `contabilidad`, `ventas`, `compras`, `inventario`, `tesoreria`, `reportes` |
| Archivo | `src/acciones/inventario/listar-bodegas.ts` | `src/acciones/<dominio>/<verbo-objeto en kebab>.ts` |
| Pantalla del mock (hash) | `#/inventario/articulos` | Una de las que existen en `mock/paginas.ts`: `#/ventas/documentos`, `#/compras/documentos`, `#/inventario/articulos` (ver el paso 6b para una nueva) |
| Módulo GraphQL | `inventario` | El que usa esa pantalla: `ventas`, `compras` o `inventario` (URL `POST /graphql/<modulo>`) |
| Operación GraphQL | `ListarBodegas` | `PascalCase`, única dentro del módulo; es el nombre después de `query` |

### Paso 1. Crear la rama

```bash
git checkout -b accion/inventario-listar-bodegas
```

### Paso 2. Crear el archivo de la acción

Crea `src/acciones/inventario/listar-bodegas.ts` con este contenido y adáptalo:

```ts
/**
 * `inventario_listar_bodegas`: lista las bodegas de la empresa. Solo lectura.
 */
import { z } from "zod";
import { definirAccion, type RequestCapturada } from "../../nucleo/accion.js";
import { normalizarTexto } from "../../nucleo/parseo.js";

// Pantalla que se abre para capturar el token de la API del módulo.
const HASH = "#/inventario/articulos";
// Reconoce la request GraphQL que esa pantalla manda al abrirse.
const esApiInventario = (r: RequestCapturada) => /\/graphql\/inventario(\?|$)/.test(r.url);

// Solo `query`: en modo lectura cualquier `mutation` se bloquea.
const CONSULTA = `query ListarBodegas($filtro: String, $limite: Int) {
  getBodegas(filtro: $filtro, limite: $limite) { items { idBodega nombreBodega } total }
}`;

// Forma de la respuesta de la API (si cambia, el error lo dice).
const Respuesta = z.object({
  getBodegas: z.object({
    items: z.array(z.object({ idBodega: z.string(), nombreBodega: z.string() })),
    total: z.number().int(),
  }),
});

export default definirAccion({
  nombre: "inventario_listar_bodegas",
  titulo: "Listar bodegas",
  descripcion:
    "Lista las bodegas de inventario de la empresa. Úsala para saber qué bodegas existen. Solo lectura. " +
    "Devuelve como máximo `limite` bodegas; si hay más, marca `truncado: true`.",
  dominio: "inventario",
  modo: "lectura",
  generacion: "angular-graphql",
  pantalla: "Inventario › Artículos",
  entrada: z.object({
    filtro: z.string().optional().describe("Parte del nombre de la bodega"),
    limite: z.number().int().min(1).max(100).default(20).describe("Máximo de bodegas a devolver (1-100)"),
  }),
  salida: z.object({
    bodegas: z
      .array(z.object({ id: z.string().describe("Código de la bodega"), nombre: z.string().describe("Nombre de la bodega") }))
      .describe("Bodegas encontradas"),
    truncado: z.boolean().describe("true si había más bodegas que el límite"),
  }),
  async ejecutar(ctx, { filtro, limite }) {
    // Nunca devolver más que el tope del servidor (--max-filas).
    const tope = Math.min(limite, ctx.maxFilas);
    const api = await ctx.red.capturar(HASH, esApiInventario);
    // Se pide uno más que el tope para saber si hay que truncar.
    const crudo = await api.graphql(CONSULTA, { filtro: filtro ? normalizarTexto(filtro) : null, limite: tope + 1 });
    const r = Respuesta.safeParse(crudo);
    if (!r.success) throw new Error("La API de bodegas cambió de forma (no coincide con lo esperado).");
    const items = r.data.getBodegas.items;
    return {
      bodegas: items.slice(0, tope).map((b) => ({ id: b.idBodega, nombre: b.nombreBodega })),
      truncado: items.length > tope,
    };
  },
});
```

Reglas del archivo:

- Un solo `export default definirAccion({...})` por archivo. No pongas helpers sueltos en `src/acciones/`: el test del registro exige que **todo** `.ts` de esa carpeta esté importado en el índice. Los helpers compartidos van en `src/nucleo/parseo.ts`.
- Los imports relativos terminan en **`.js`** (es ESM), aunque el archivo sea `.ts`.

Quita los imports de la plantilla que no uses (p. ej. `normalizarTexto` si tu acción no filtra texto): `npm run lint` falla con imports sin uso.

### Paso 2-ASP. Si la pantalla es un informe ASP antiguo (iframe con "Exportar")

No hay API detrás: se usa `ctx.asp` en vez de `ctx.red`. **Plantilla: `test/ayudas/reserva/contabilidad/consultar-saldos.ts`** (cópiala y adáptala; está en reserva, solo contra el mock, hasta la etapa de contabilidad). El patrón es siempre:

```ts
const f = await ctx.asp.abrir("#/contabilidad/balance", { urlFrame: /\/sistema\/balance\.asp/i, listo: "#listo" });
await f.fijar({ fecha_desde: "01/01/2026", fecha_hasta: "30/09/2026", nivel: "3", cuenta: "" }); // TODOS los filtros
const { texto } = await f.exportar();            // .xls que en realidad es HTML
const filas = filasXlsHtml(texto);               // src/nucleo/xls-html.ts (+ montoXls, ubicarCabecera)
```

- El formulario **recuerda la última selección**: pasa a `fijar()` todos los filtros que importan, también los que quedan en su valor por defecto (p. ej. `cuenta: ""`). `fijar()` los verifica y falla si alguno no quedó.
- Ubica las columnas por nombre con `ubicarCabecera()`, no por posición, y haz que la acción **cuadre consigo misma** (sus filas contra la fila de totales del informe) antes de devolver nada.
- Si la acción entrega un archivo al usuario, guárdalo con `ctx.descargas.guardar(ruta, contenido)` (nunca con `fs` directo): escribe con permisos 600 y se niega a escribir dentro de un repo git sin ignorar. Ver `test/ayudas/reserva/reportes/exportar-reporte.ts`.
- En el mock (en lugar del paso 6), tres cambios:
  1. En `mock/asp.ts`, copia la sección `balance` (su `DEF_…`, `formulario…()` y la función `(metodo, campos, recordado) => { r, recordar }`) y reusa `paginaAsp`, `radio`, `select`, `BOTONES`, `scriptFormulario`, `tablaXls` (export mal formado a propósito, con fila de totales), `descargaXls` y `htmlOk`. El formulario necesita `<input type="hidden" id="listo" name="listo" value="1">`. Regístrala en `INFORMES` (p. ej. `"plan.asp": plan`).
  2. En `mock/paginas.ts`, agrega la entrada en el bloque `ASP` (`"#/contabilidad/plan": ["Contabilidad › Plan de cuentas", "/sistema/plan.asp"]`) **y** el link en el menú `<nav>` (`<li><a href="#/contabilidad/plan">Plan de cuentas</a></li>`): el núcleo navega con el menú, no con `goto`.
  3. Fixture en `mock/fixtures/<dominio>/<archivo>/`, igual que el paso 5.
- Usa valores no vacíos en los radios (p. ej. `"todos"` en vez de `""`).
- Pon `generacion: "asp"` en `definirAccion`. `ejemplos` y `entradaVerificacion` son opcionales (ver saldos); `entradaVerificacion` hace que `doctor --verificar-acciones` la incluya.
- El test e2e es igual al del paso 7. Para comprobar que el export llegó al mock: `e2e.mock()!.estado.asp.some((r) => r.ruta === "/sistema/<informe>.asp" && r.accion === "exportar")`.

### Paso 3. Esquemas de entrada y salida

- `entrada` es **siempre** un `z.object({...})`, con `.describe("...")` en **cada** campo: el LLM lee esas descripciones.
- Los campos opcionales usan `.optional()`; los que tienen valor por defecto, `.default(...)`. Los campos sin ninguno de los dos son obligatorios.
- **Nombres prohibidos** para campos de entrada (chocan con flags de la CLI o con la confirmación): `entorno`, `urlBase`, `ritmo`, `maxFilas`, `ver`, `debug`, `permitirEscritura`, `json`, `si`, `help`, `version`, `confirmacion`.
- Para que el campo sea un flag de la CLI usa `z.string()`, `z.number()`, `z.boolean()` o `z.enum([...])`. Otros tipos (arreglos, objetos) solo se pueden pasar con `--json`.
- Formatos: fechas `AAAA-MM-DD` (usa `Fecha` de `src/nucleo/parseo.ts`, que es un esquema zod: `desde: Fecha.describe("Fecha inicial (AAAA-MM-DD)")`), montos en CLP enteros (`number`), RUT normalizados `12345678-9` (usa `normalizarRut`).
- `salida` es un `z.object` que **siempre** incluye `truncado: z.boolean()`. Si la acción devuelve filas, inclúyelas como arreglo; si devuelve un agregado (conteo, total), devuelve el valor y `truncado: false`. El ejecutor valida lo que devuelve `ejecutar` contra `salida`.

### Paso 4. Registrar la acción en el índice

En `src/acciones/index.ts` agrega el import y la entrada en el arreglo:

```ts
import listarBodegas from "./inventario/listar-bodegas.js";

export const acciones: AccionCualquiera[] = [buscarProductos, consultarStock, /* … */ listarBodegas];
```

Con eso la acción aparece sola en `tools/list` del servidor MCP, en `defontana-mcp acciones` y como subcomando `defontana-mcp inventario_listar_bodegas`.

### Paso 5. Escribir el fixture (datos ficticios, a mano)

Crea `mock/fixtures/<dominio>/<archivo>/<algo>.json`. En el ejemplo, `mock/fixtures/inventario/listar-bodegas/bodegas.json`:

```json
{
  "_nota": "Bodegas FICTICIAS de Comercial Ejemplo SpA (11.111.111-1), escritas a mano.",
  "bodegas": [
    { "idBodega": "BOD-01", "nombreBodega": "Bodega Central" },
    { "idBodega": "BOD-02", "nombreBodega": "Bodega Norte" },
    { "idBodega": "BOD-03", "nombreBodega": "Bodega Ejemplo Sur" }
  ]
}
```

Crea siempre un fixture propio para tu acción, aunque exista uno parecido: así editar el tuyo no cambia los tests de otra acción. Pon suficientes filas para probar el truncado (al menos 3) y algún valor que el filtro deje fuera. Sigue las reglas de la sección 3.

### Paso 6. Conectar el mock (resolver GraphQL)

En `mock/graphql.ts`:

1. Agrega la función que lee el fixture y aplica los filtros y el límite que manda tu acción:

   ```ts
   function listarBodegas(v: Variables) {
     const { bodegas } = leerFixture<{ bodegas: Array<{ idBodega: string; nombreBodega: string }> }>(
       "inventario/listar-bodegas/bodegas.json",
     );
     const filtro = normalizarTexto(typeof v.filtro === "string" ? v.filtro : "");
     const limite = Math.min(Math.max(Number(v.limite ?? 50) || 50, 1), 1000);
     const todas = bodegas.filter((b) => !filtro || normalizarTexto(b.nombreBodega).includes(filtro));
     return { getBodegas: { items: todas.slice(0, limite), total: todas.length } };
   }
   ```

   La forma que devuelve (`{ getBodegas: { items, total } }`) debe ser exactamente la que espera el esquema `Respuesta` de tu acción.

2. Regístrala en el objeto `resolvers`, en el **módulo** de tu pantalla y con el **nombre de la operación** de tu `query`:

   ```ts
   inventario: { BuscarArticulos: buscarArticulos, StockArticulos: stockArticulos, ListarBodegas: listarBodegas },
   ```

El mock responde por `operationName`; si no lo encuentra, devuelve un error GraphQL "Operación desconocida".

**Paso 6b (solo si tu acción necesita una pantalla nueva del mock).** En `mock/paginas.ts`, dentro de `paginaErp`:
- agrega el link del menú, p. ej. `<li>Tesorería<ul><li><a href="#/tesoreria/bancos">Bancos</a></li></ul></li>`;
- agrega la pantalla en `PANTALLAS`, haciendo que al abrirse llame a la API con `gql("<modulo>", "<Operacion>", "<query>", {...})` (copia la de `"#/inventario/articulos"`). Sin esa llamada `ctx.red.capturar` no tiene qué capturar y la acción falla por timeout;
- agrega los resolvers de esa operación en `mock/graphql.ts` (paso 6) bajo el módulo nuevo.

### Paso 7. Escribir el test e2e

Crea `test/acciones/<dominio>/<archivo>.test.ts`. En el ejemplo, `test/acciones/inventario/listar-bodegas.test.ts`:

```ts
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import accion from "../../../src/acciones/inventario/listar-bodegas.js";
import { datos, montarContraMock } from "../../ayudas/mock.js";

type Salida = { bodegas: Array<{ id: string; nombre: string }>; truncado: boolean };

let e2e: Awaited<ReturnType<typeof montarContraMock>>;
beforeAll(async () => {
  e2e = await montarContraMock();
});
afterAll(async () => {
  await e2e?.cerrar();
});

describe("inventario_listar_bodegas (e2e contra el mock)", { timeout: 60_000 }, () => {
  it("(a) resultado normal", async () => {
    const d = datos<Salida>(await e2e.ejecutar("inventario_listar_bodegas", {}));
    expect(accion.salida.safeParse(d).success).toBe(true);
    expect(d.bodegas.map((b) => b.id)).toEqual(["BOD-01", "BOD-02", "BOD-03"]);
    expect(d.truncado).toBe(false);
  });

  it("(b) filtro aplicado", async () => {
    const d = datos<Salida>(await e2e.ejecutar("inventario_listar_bodegas", { filtro: "norte" }));
    expect(d.bodegas.map((b) => b.id)).toEqual(["BOD-02"]);
  });

  it("(c) resultado vacío", async () => {
    const d = datos<Salida>(await e2e.ejecutar("inventario_listar_bodegas", { filtro: "no-existe" }));
    expect(d).toEqual({ bodegas: [], truncado: false });
  });

  it("(d) truncado a N filas", async () => {
    const d = datos<Salida>(await e2e.ejecutar("inventario_listar_bodegas", { limite: 2 }));
    expect(d.bodegas).toHaveLength(2);
    expect(d.truncado).toBe(true);
  });
});
```

Notas:
- `montarContraMock()` arma el núcleo real con Playwright headless contra el mock en un puerto libre y con la configuración en un directorio temporal. No toca tu cuenta.
- Cada llamada navega la SPA y el núcleo espera 2 s entre navegaciones: cada caso tarda unos segundos. Por eso el `{ timeout: 60_000 }`.
- `datos()` falla con el error completo si la acción no devolvió `ok`: léelo, suele decir qué campo no calza.
- No hace falta tocar `test/mcp/servidor.test.ts`: comprueba que `tools/list` exponga exactamente las acciones de lectura del índice (y que sigan estando las del MVP).

Si tu acción no puede truncar (p. ej. un conteo), el caso (d) comprueba que `truncado` sea `false` con el rango más amplio.

### Paso 8. Correr todo

```bash
npm run build        # obligatorio antes de npm test
npm test
npm run lint
npm run typecheck
npm run docs:acciones   # regenera docs/acciones.md; versiónalo
npm run secretos
node dist/cli/index.js inventario_listar_bodegas --entorno mock --filtro norte   # prueba a mano
```

Todo debe terminar con código 0. Si falla:

| Error | Causa probable |
|---|---|
| `falta registrar ./<dominio>/<archivo>.js en src/acciones/index.ts` | Paso 4 incompleto, o el import no termina en `.js` |
| `Operación desconocida en <modulo>: <Operacion>` | El nombre después de `query` no coincide con la clave en `resolvers` (paso 6), o está en otro módulo |
| `no se capturó la API de la pantalla #/...` | El hash no existe en `mock/paginas.ts` o la pantalla no llama a la API al abrirse (paso 6b), o el filtro de `capturar` no reconoce la URL |
| `salida_invalida` | Lo que devuelve `ejecutar` no calza con `salida` |
| `La API ... cambió de forma` | El resolver del mock no devuelve la forma de `Respuesta` |
| `anti-fuga ... posibles datos reales` | Un fixture rompe las reglas de la sección 3 |
| `el campo "x" choca con una opción de la CLI` | Usaste un nombre prohibido del paso 3 |

### Paso 9. (Opcional) Probar contra tu cuenta real

`node dist/cli/index.js inventario_listar_bodegas --entorno real --ver`. La forma real de la API puede diferir del mock: ajusta la acción, **no** copies la respuesta real a los fixtures. En el PR marca "probado contra Defontana real" e informa **solo** pasó/falló, tiempo y número de filas.

### Paso 10. Abrir el PR

Usa la plantilla del PR y completa su checklist (sin datos reales, lectura por defecto, tests e2e con los 4 casos).

## 6. Secretos: `npm run secretos` y hook opcional de pre-commit

`npm run secretos` (o `node scripts/secretos.mjs`) busca secretos en los archivos versionados:

- Si tienes [gitleaks](https://github.com/gitleaks/gitleaks) en el PATH, lo corre (`gitleaks detect --no-banner --redact`) y respeta su código de salida.
- Si no lo tienes, avisa en stderr ("gitleaks no está instalado; corriendo el grep de patrones").
- En los dos casos corre además su propio grep de patrones:
  - claves privadas y tokens de AWS, GitHub, npm, `sk-…`, Slack y JWT;
  - `password`/`contraseña` con un valor literal;
  - archivos que nunca deben versionarse: `.env` (se permiten `.env.example`, `.env.sample` y `.env.template`), `auth.json`, `*storage*state*.json` y claves `.pem`, `.p12` o `id_rsa`.
- Sale con un código distinto de 0 si encuentra algo. Muestra `archivo:línea` y la regla, pero **nunca el valor completo**: lo enmascara, por ejemplo `eyJh…[41 caracteres]`.

Modos:

| Comando | Qué revisa |
|---|---|
| `node scripts/secretos.mjs` | archivos versionados (`git ls-files`), con su contenido actual en disco |
| `node scripts/secretos.mjs --staged` | lo que está en el índice (lo que va a entrar al commit) |
| `node scripts/secretos.mjs --historial` | todo el historial (`git log -p --all`; con gitleaks, `--log-opts=--all`) |
| `--sin-gitleaks` | fuerza solo el grep, aunque gitleaks esté instalado (lo usa el CI) |

**Excepciones.** El marcador `secretos:permitido` solo vale como **comentario al final de la línea** (`// secretos:permitido` o `# secretos:permitido`, con el valor antes del comentario) y solo en archivos bajo `test/` o `mock/`; en cualquier otro lugar (incluido `src/`) se ignora y el hallazgo se reporta. Las credenciales de prueba del mock viven en `mock/credenciales.ts`, no en `src/`. Cada corrida lista en stderr las líneas marcadas aceptadas e ignoradas (sin valores); un `.md` que solo cita el marcador en prosa, como esta misma frase, no cuenta como "ignorada". Úsalo solo para valores de prueba que son evidentemente falsos en tests o en el mock, como el JWT de juguete de `test/unit/redaccion.test.ts` o las credenciales `demo-ejemplo` del mock. **Nunca lo uses para silenciar un secreto real**: sácalo, rótalo y reescribe el commit si ya entró. En `--historial`, los commits viejos no tienen el marcador, así que solo se aceptan los valores exactos que hoy están en una línea marcada **y en una ruta** (`test/` o `mock/`) que admite el marcador: el mismo valor marcado en el pasado bajo otra ruta (p. ej. `src/`) se sigue reportando. No hay otras excepciones.

**Hook de pre-commit (opcional, no se instala solo).** `scripts/pre-commit` corre `node scripts/secretos.mjs --staged` antes de cada commit. Se instala de una de estas dos formas:

```bash
# solo este hook
cp scripts/pre-commit .git/hooks/pre-commit && chmod +x .git/hooks/pre-commit
# o usar los hooks versionados de scripts/ (afecta a todos los hooks del repo)
git config core.hooksPath scripts
```

Para saltarlo en un commit puntual usa `git commit --no-verify`, y para desinstalarlo, `rm .git/hooks/pre-commit` o `git config --unset core.hooksPath`. El CI corre igual gitleaks y `node scripts/secretos.mjs --sin-gitleaks`, también con `--historial`. Saltarte el hook no te salta el CI.

---

## English summary

- **Setup:** Node 20+, `npm ci`, `npx playwright install chromium` (unless Google Chrome is installed), `npm run build`, `npm test`, `npm run demo`. `npm test` requires a prior `npm run build`.
- **Fake data only:** the only company is "Comercial Ejemplo SpA" (RUT 11.111.111-1); third parties and products contain "Ejemplo"; RUTs from the allow-list in `test/anti-fuga.test.ts`; emails only `@ejemplo.cl`; never paste real Defontana responses. `test/anti-fuga.test.ts` scans `mock/**`, `test/**/fixtures/` and every `__snapshots__/`.
- **Read-only by default:** `api.graphql()` blocks mutations; write actions need `resumir()`, `--permitir-escritura` and a confirmation token. Use `ctx.log`, never `console.log`; never open your own browser or call `page.goto` inside the ERP.
- **Never guess the API:** the operation, its arguments and fields must come from a query already tested against the real ERP and written down in a data-free spec sheet (e.g. `docs/ficha-inventario.md`, `docs/ficha-ventas.md`). For inventory, purchase orders and sales the mock (`mock/inventario.ts`, `mock/ventas.ts`) returns the real shape and rejects unknown arguments or fields.
- **Adding an action:** (1) branch; (2) create `src/acciones/<domain>/<kebab-name>.ts` with one `export default definirAccion({...})`; (2-ASP) for a legacy ASP report in an iframe, copy `test/ayudas/reserva/contabilidad/consultar-saldos.ts` (in reserve, mock only): `ctx.asp.abrir()` → `fijar()` with ALL filters (the form remembers the last selection) → `exportar()` → `filasXlsHtml()`, save user files only via `ctx.descargas.guardar()`, and add the mock screen in `mock/asp.ts` (register it in `INFORMES`) + the `ASP` block **and** a menu link in `mock/paginas.ts`; (3) zod `entrada` (`z.object`, `.describe()` on every field, no reserved names) and `salida` (rows + `truncado`); (4) register it in `src/acciones/index.ts` (import ending in `.js`); (5) hand-written fixture in `mock/fixtures/<domain>/<name>/`; (6) resolver in `mock/graphql.ts` under the screen's module and the query's `operationName` (6b: new screen in `mock/paginas.ts` if needed); (7) e2e test in `test/acciones/<domain>/<name>.test.ts` with `montarContraMock()` covering normal, filter, empty and truncated cases; (8) `npm run build && npm test && npm run lint && npm run typecheck && npm run docs:acciones && npm run secretos`; (9) optional real-account check reporting only pass/fail, time and row count; (10) open the PR with the template.
- **Secrets:** `npm run secretos` runs gitleaks if installed (otherwise it warns) plus a built-in pattern grep over tracked files (`--staged`, `--historial`); findings show `file:line` with masked values; `// secretos:permitido` marks obviously fake test values; optional hook: `cp scripts/pre-commit .git/hooks/pre-commit && chmod +x .git/hooks/pre-commit` (skip with `git commit --no-verify`).
