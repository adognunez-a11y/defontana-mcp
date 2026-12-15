# Prueba manual con una cuenta real

> *EN summary: checklist for a human to run `defontana-mcp` against their **real** Defontana account: prerequisites, git-ignore checks, `doctor`, `login`, the 5 read-only inventory actions via CLI and via MCP in Claude Code, session reuse, `logout`, timing every step with `time`. Record **only aggregate results** (pass/fail, time, row count). Never write down values, names or RUTs, and never commit screenshots, storageState or logs.*

Esta checklist la sigue **una persona** con **su propia cuenta** de Defontana. El agente o el CI nunca la corren.

> **Importante: en este documento, en el REPORTE, en issues y en PRs se anota SOLO pasó/falló, tiempo y número de filas. No anotes valores, montos, folios, nombres de clientes o productos, correos ni RUT. No versiones capturas, `storageState`, trazas, descargas ni logs de esta prueba.**

Antes de empezar, revisa los Términos de Servicio de Defontana y confirma que automatizar tu propia cuenta está permitido. `defontana-mcp` no está afiliado a Defontana.

---

## 0. Requisitos

- [ ] Node 20 o superior: `node -v`
- [ ] Instalado desde npm: `npm install -g defontana-mcp` (o, desde el código: `npm ci && npm run build` y `alias defontana-mcp="node $PWD/dist/cli/index.js"`).
- [ ] Chromium de Playwright o Google Chrome instalado (`npx -y playwright@1.61.1 install chromium` si falta).
- [ ] Claude Code instalado (`claude --version`) para la parte MCP.
- [ ] Tu correo y contraseña de Defontana a mano. **Los escribes solo en la terminal, nunca en el chat.**
- [ ] El árbol de git está limpio: `git status --short` no muestra nada.

## 1. Verificar que nada sensible pueda terminar en git

Las rutas reales de sesión, trazas y descargas viven **fuera del repo**, en `~/.config/defontana-mcp/` (`defontana-mcp doctor` imprime la ruta exacta en tu sistema). Aun así, verifica que si alguna termina por error dentro del repo, git la ignore:

```bash
git check-ignore -v .env .env.local sesion.json storageState.json storage-state.json \
  .auth/sesion.json trazas/traza.zip descargas/informe.xls descargas/informe.xlsx descargas/informe.csv
```

- [ ] **Cada** ruta aparece en la salida con la regla de `.gitignore` que la cubre. Si alguna no aparece, **detente** y corrige `.gitignore` antes de seguir.
- [ ] La carpeta de sesión no está dentro de ningún repo git (debe fallar con "not a git repository"):
  ```bash
  git -C ~/.config/defontana-mcp rev-parse --show-toplevel
  ```
  (Si la carpeta todavía no existe, repite este paso después del login.)

## 2. Diagnóstico inicial

```bash
time defontana-mcp doctor
```

- [ ] Termina sin error y dice que falta configurar credenciales (o el estado actual).
- [ ] La salida **no** muestra contraseña, cookies ni tokens.
- [ ] Indica modo **solo lectura**.

## 3. Login

```bash
time defontana-mcp login
```

- [ ] Pide el correo y la contraseña **con input oculto**.
- [ ] Guarda en el keychain del sistema (no crea un `.env`, salvo que el keychain falle y lo avise).
- [ ] Prueba la entrada al ERP y termina con código 0 (`echo $?`).
- [ ] Permisos de la sesión: directorio `700` y archivo `600`:
  ```bash
  ls -la ~/.config/defontana-mcp/
  ```

```bash
time defontana-mcp doctor
```

- [ ] Ahora dice **sesión OK**, sin imprimir secretos.

## 3c. Verificación rápida (sin valores)

```bash
time defontana-mcp doctor --verificar-acciones
```

- [ ] Muestra una fila por acción con `esquema`, `filas`, `segundos` y `error` (código genérico). **No** muestra ningún valor, nombre, RUT, monto ni URL.
- [ ] Esa tabla es lo único que se puede pegar en el reporte (ver [`verificar-acciones.md`](verificar-acciones.md)).

## 4. Las 5 acciones por CLI

Usa fechas del mes anterior, un texto de búsqueda que exista en tu inventario y uno o dos códigos de artículo tuyos que tengan OC abiertas. Mira el resultado en pantalla, pero **no lo copies a ningún lado**: anota solo si pasó, el tiempo y el número de filas.

> Cada acción es un subcomando y sus flags se llaman igual que los campos de entrada (`defontana-mcp <acción> --help` los lista). Las listas (`codigos`) se pasan con `--json`. La salida es JSON; mira `truncado` y el largo de `articulos` / `costos` / `movimientos` / `lineas`. Por defecto usan `--entorno real`.

```bash
time defontana-mcp inventario_buscar_productos --texto <codigo-exacto>
time defontana-mcp inventario_buscar_productos --texto <texto-parcial>
time defontana-mcp inventario_consultar_stock --bodega "<nombre-de-una-bodega>"
time defontana-mcp inventario_consultar_costos --json '{"codigos":["<codigo-1>","<codigo-2>"]}'
time defontana-mcp inventario_listar_movimientos --desde 2026-09-01 --hasta 2026-09-30
time defontana-mcp inventario_listar_pendientes_recepcion --json '{"codigos":["<codigo-con-oc-abierta>"]}'
```

- [ ] `inventario_buscar_productos` con código exacto: encuentra el artículo; la suma de stock por bodega coincide con la pantalla.
- [ ] `inventario_buscar_productos` con texto parcial: devuelve varias filas o `truncado: true` si superan el límite.
- [ ] `inventario_consultar_stock` con bodega: la **cantidad** de artículos con stock coincide con lo que muestra Defontana para esa bodega.
- [ ] `inventario_consultar_costos`: el costo vigente coincide con la ficha del artículo en Defontana.
- [ ] `inventario_listar_movimientos`: la **cantidad** de documentos coincide con Inventario › Listado de Documentos para el mismo rango.
- [ ] `inventario_listar_pendientes_recepcion`: el saldo por recibir coincide con la OC en Defontana.
- [ ] Entre navegaciones se nota un ritmo humano (no más de 1 cada 2 s).

### 4-Ventas. Las 4 acciones de la entrega 2A

Usa una parte del nombre de un cliente tuyo y fechas de un mes con cotizaciones y pedidos. Igual que arriba: mira el resultado, **no lo copies**; anota solo si pasó, el tiempo y el número de filas.

```bash
time defontana-mcp ventas_buscar_clientes --texto "<parte-del-nombre>"
time defontana-mcp ventas_listar_cotizaciones --desde 2026-09-01 --hasta 2026-09-30
time defontana-mcp ventas_listar_pedidos --desde 2026-09-01 --hasta 2026-09-30 --estado todos
time defontana-mcp ventas_pedidos_en_riesgo
```

- [ ] `ventas_buscar_clientes`: encuentra al cliente; con su RUT exacto devuelve solo ese.
- [ ] `ventas_listar_cotizaciones`: la **cantidad** coincide con Ventas › Cotizaciones › Listado de Documentos para el mismo rango; los estados y el pedido asociado calzan en dos cotizaciones.
- [ ] `ventas_listar_pedidos`: la **cantidad** coincide con Ventas › Pedidos › Listado de Documentos; en un pedido con despacho parcial, lo despachado por línea coincide con Defontana. Anota si `fechaPorDefecto` sale `true` en todos.
- [ ] `ventas_pedidos_en_riesgo` (experimental): si hay algún pedido con despacho pendiente, revisa en Defontana uno `en_riesgo` o `sin_cobertura`: el stock de venta y la OC que lo cubre tienen que calzar. Si no hay ninguno, la respuesta lo dice en `advertencias`.

## 5. Las acciones por MCP en Claude Code

```bash
claude mcp add defontana-prueba -- node /ruta/a/defontana-mcp/dist/cli/index.js mcp --entorno real
claude mcp list            # debe mostrar defontana-prueba conectado
```

En Claude Code, pregunta (cronometra desde que envías hasta que ves la respuesta):

1. *"¿Cuánto stock queda de `<texto-parcial>` y en qué bodega?"*
2. *"¿Cuánto me cuestan y qué viene en camino de esos artículos?"*
3. *"¿Qué entró y qué salió de bodega el mes pasado?"*

- [ ] `/mcp` muestra solo las 5 tools de inventario, todas de lectura (ninguna de escritura).
- [ ] Claude llama a `inventario_buscar_productos` y responde. La cantidad coincide con el paso 4.
- [ ] Claude llama a `inventario_consultar_costos` e `inventario_listar_pendientes_recepcion` con los códigos encontrados.
- [ ] Claude llama a `inventario_listar_movimientos`. La cantidad coincide con el paso 4.
- [ ] En ningún momento el agente pide la contraseña.

**No compartas esta conversación** ni la pegues en issues: contiene datos reales.

## 6. Reutilización de sesión (segunda corrida sin login)

Cierra todo y vuelve a correr una acción:

```bash
time defontana-mcp inventario_buscar_productos --texto <codigo-exacto>
```

- [ ] **No** hace login de nuevo (los logs de stderr indican que se usó la sesión guardada).
- [ ] Tarda menos que la primera corrida del paso 4.
- [ ] Opcional: con la sesión vencida (borra a mano la cookie en `~/.config/defontana-mcp/`), hace **un** re-login automático y sigue.

## 7. Revisión de logs (sin guardarlos)

Si corriste con `--debug`, revisa en pantalla la salida de stderr buscando tu correo completo, tu RUT o algo como `eyJ` (JWT). No guardes la salida en un archivo dentro del repo.

- [ ] No aparecen la contraseña, cookies, tokens, RUT ni el correo en claro.

## 8. Logout y limpieza

```bash
time defontana-mcp logout
defontana-mcp doctor
claude mcp remove defontana-prueba
git status --short
```

- [ ] `logout` borra la entrada del keychain y el `storageState`.
- [ ] `doctor` vuelve a decir que no hay credenciales ni sesión.
- [ ] `git status --short` sigue **vacío**: no apareció ningún archivo nuevo en el repo.
- [ ] Borraste capturas, trazas o descargas que hayas hecho fuera del repo.

---

## Tabla de resultados

> **Anota SOLO pasó/falló, tiempo (de `time`, columna `real`) y número de filas. NO anotes valores, montos, folios, nombres, correos ni RUT. NO versiones capturas, `storageState`, trazas ni logs.**

Fecha: ____________ · Sistema operativo: ____________ · Node: ____________

| # | Paso | Pasó / Falló | Tiempo (s) | N.º de filas | Tipo de error (si falló, sin valores) |
|---|---|---|---|---|---|
| 1 | `git check-ignore -v` cubre todas las rutas | | — | — | |
| 2 | `doctor` inicial | | | — | |
| 3 | `login` | | | — | |
| 3b | `doctor` dice sesión OK | | | — | |
| 3c | `doctor --verificar-acciones` (pega su tabla aparte) | | | | |
| 4a | CLI `inventario_buscar_productos` (código exacto) | | | | |
| 4b | CLI `inventario_buscar_productos` (texto parcial) | | | | |
| 4c | CLI `inventario_consultar_stock` (una bodega) | | | | |
| 4d | CLI `inventario_consultar_costos` | | | | |
| 4e | CLI `inventario_listar_movimientos` | | | | |
| 4f | CLI `inventario_listar_pendientes_recepcion` | | | | |
| 4g | CLI `ventas_buscar_clientes` | Pasó (2026-12-11) | 18,3 | 2 | |
| 4h | CLI `ventas_listar_cotizaciones` | Pasó (2026-12-11) | 21,3 (un mes); 22,7 (90 días) | 54; 169 | Antes falló: `total` llega como texto formateado (corregido) |
| 4i | CLI `ventas_listar_pedidos` | Pasó (2026-12-11) | 42,1 (un mes); 86,4 (90 días) | 35; 100 (límite) | Antes falló: `total` llega como texto formateado (corregido) |
| 4j | CLI `ventas_pedidos_en_riesgo` (experimental) | Pasó (2026-12-11) | 20,4 | 0 (no hay pedidos en curso con despacho pendiente) | |
| 5a | MCP stock y bodegas en Claude Code | | | | |
| 5b | MCP costos y en camino en Claude Code | | | | |
| 5c | MCP movimientos en Claude Code | | | | |
| 6 | Segunda corrida sin login | | | | |
| 7 | Logs sin secretos | | — | — | |
| 8 | `logout` y `git status` limpio | | | — | |
| | **Tiempo total** (del paso 2 al 8) | | | — | |
