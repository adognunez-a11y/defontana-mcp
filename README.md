# defontana-mcp

**Consulta el inventario y las ventas de Defontana desde Claude o Cursor, sin acceso a la API.**
*Query your Defontana inventory and sales from Claude or Cursor, no API access needed.*

[![npm](https://img.shields.io/npm/v/defontana-mcp.svg)](https://www.npmjs.com/package/defontana-mcp) [![Licencia: MIT](https://img.shields.io/badge/licencia-MIT-blue.svg)](LICENSE)

<!-- Grabación de pantalla de una conversación real en Claude Desktop con `defontana-mcp mcp --entorno mock` (empresa ficticia). Solo se recortó la ventana y se aceleró a 1,5×. -->
![Conversación real en Claude Desktop, con datos ficticios: Claude responde cuántos pernos quedan y en qué bodega, qué viene en camino en las órdenes de compra y qué hay que reponer.](docs/media/demo.gif)

> **Proyecto independiente y open source. No está afiliado, patrocinado ni respaldado por Defontana.** "Defontana" es una marca de su respectivo titular y se usa solo para indicar compatibilidad. Usa tus propias credenciales, que nunca salen de tu equipo salvo hacia Defontana.
>
> **Antes de usarlo, revisa los Términos de Servicio de Defontana** y confirma que automatizar tu propia cuenta está permitido en tu contrato. El uso es responsabilidad de cada usuario.

[English version below](#english)

---

## Español

### Sin defontana-mcp / Con defontana-mcp

| Sin defontana-mcp | Con defontana-mcp |
|---|---|
| Abres Inventario, buscas el artículo y revisas bodega por bodega. | Le preguntas a tu agente: *"¿Cuánto stock queda de pernos y en qué bodega?"* y responde con una tabla. |
| Cruzas a mano el stock con las órdenes de compra para saber qué viene en camino y cuándo llega. | *"¿Qué viene en camino de los pernos y cuándo llega?"* |
| Exportas el listado de documentos de inventario y filtras por fecha para ver qué entró y qué salió. | *"¿Qué entró y qué salió de bodega en septiembre?"* |
| Arma a mano qué pedidos no alcanzas a entregar con el stock y lo que viene en camino. | *"¿Qué pedidos dependen de una compra atrasada?"* (experimental) |
| Necesitas acceso a la API oficial (y cada token nuevo invalida los anteriores). | Usa la web, como tú, con tu sesión y en tu equipo. |

### Cómo funciona

`defontana-mcp` es un servidor [MCP](https://modelcontextprotocol.io) y una CLI que corren **en tu equipo**. Abre Defontana con [Playwright](https://playwright.dev) usando tus credenciales locales, navega a ritmo humano y entrega los datos a tu agente como JSON estructurado.

### Empieza en 3 minutos

Pruébalo sin cuenta de Defontana: el modo demo levanta un Defontana **simulado** en tu equipo (127.0.0.1) con datos ficticios. Necesitas Node 20 o superior. Tiempos medidos en macOS.

**1. Instala** (unos segundos)

```bash
npm install -g defontana-mcp
```

Si npm avisa de un script de `fsevents` bloqueado, puedes ignorarlo. ¿Prefieres el código fuente? `git clone https://github.com/adognunez-a11y/defontana-mcp.git` y sigue [CONTRIBUTING](CONTRIBUTING.md).

**2. Navegador** (0 s si tienes Google Chrome; si no, unos 250 MB: de 20 s a unos minutos según tu conexión)

```bash
npx -y playwright@1.61.1 install chromium
```

**3. Mira el demo** (unos 22 s en total)

```bash
defontana-mcp demo --sin-cliente
```

Verás el stock de pernos por bodega, su costo, lo que viene en camino por órdenes de compra, los movimientos de inventario de septiembre 2026 y los pedidos de venta de ese mes que faltan por despachar. Todo es **ficticio**.

**4. Conéctalo a tu agente** (herramientas listadas en 0,2 s; primera respuesta en unos 5 s)

```bash
claude mcp add defontana-demo -- defontana-mcp mcp --entorno mock
```

Luego pídele: *"¿Cuánto stock queda de pernos, cuánto me cuestan y qué viene en camino?"*. Usará `inventario_buscar_productos`, `inventario_consultar_costos` e `inventario_listar_pendientes_recepcion`. O de Ventas: *"¿Qué pedidos de septiembre faltan por despachar y a qué clientes?"*.

| Paso | Tiempo medido |
|---|---|
| Instalar el paquete | unos segundos (~3 s desde un paquete local) |
| Navegador (Chromium) | 0 s con Chrome · ~20 s a varios min si hay que bajarlo |
| Demo completo | ~22 s |
| Agente: herramientas listadas | ~0,2 s |

### Instalación en un comando

Requisitos: Node 20 o superior y una cuenta de Defontana con usuario y contraseña.

**1. Guarda tus credenciales (en tu terminal, nunca en el chat):**

```bash
npx -y defontana-mcp login     # pide correo y contraseña oculta; los guarda en el keychain del sistema
npx -y defontana-mcp doctor    # verifica sesión, permisos y modo solo lectura, sin mostrar secretos
```

**2. Conecta tu cliente MCP:**

<details open>
<summary><b>Claude Code</b></summary>

```bash
claude mcp add defontana -- npx -y defontana-mcp mcp
```
</details>

<details>
<summary><b>Claude Desktop</b></summary>

En `claude_desktop_config.json` (Configuración › Desarrollador › Editar configuración), y luego reinicia la app:

```json
{
  "mcpServers": {
    "defontana": { "command": "npx", "args": ["-y", "defontana-mcp", "mcp"] }
  }
}
```
</details>

<details>
<summary><b>Cursor</b></summary>

En `~/.cursor/mcp.json` (global) o `.cursor/mcp.json` (proyecto):

```json
{
  "mcpServers": {
    "defontana": { "command": "npx", "args": ["-y", "defontana-mcp", "mcp"] }
  }
}
```
</details>

<details>
<summary><b>VS Code</b></summary>

En `.vscode/mcp.json`:

```json
{
  "servers": {
    "defontana": { "type": "stdio", "command": "npx", "args": ["-y", "defontana-mcp", "mcp"] }
  }
}
```
</details>

**3. Primera pregunta sugerida:** *"¿Cuánto stock queda de pernos y en qué bodega?"*

### Modo demo (sin cuenta, datos ficticios)

Pruébalo sin cuenta de Defontana. Levanta un Defontana **simulado** en `127.0.0.1` con datos inventados de "Comercial Ejemplo SpA" (RUT 11.111.111-1) y corre las acciones:

```bash
npx -y defontana-mcp demo          # sin instalar nada más
npm run demo                       # desde el código (= node dist/cli/index.js demo --sin-cliente)
node dist/cli/index.js demo --ver  # igual, mostrando el navegador que recorre el simulado
node dist/cli/index.js demo --grabar ./grabacion  # además graba un .webm del navegador (solo el viewport, 1200×675)
```

`--grabar <dir>` usa `recordVideo` de Playwright: graba solo la página (sin pestañas ni barra de URL) y **solo se permite contra el simulado**; con `--entorno real` el demo se niega y sale con código ≠ 0 sin crear nada.

Corre `inventario_buscar_productos` (búsqueda "perno"), `inventario_consultar_costos` y `inventario_listar_pendientes_recepcion` (de los pernos encontrados) e `inventario_listar_movimientos` (septiembre 2026), y de Ventas `ventas_listar_pedidos` (pedidos de septiembre con algo por despachar), con Playwright contra el simulado y muestra las tablas. Todo lo que se muestra lleva el banner **"DATOS FICTICIOS — modo demo"**. Para conectar tu agente al simulado:

```bash
claude mcp add defontana-demo -- npx -y defontana-mcp mcp --entorno mock
```

### Tools disponibles

Cubre **inventario** (13 tools) y la primera parte de **ventas**, del pedido al despacho (4 tools). Todas son de **solo lectura** de datos. Usan las APIs que la propia web de Defontana llama en Inventario › Listado de Documentos, en Compras › Orden de Compra, en Inventario › Mis Informes y en Ventas › Cotizaciones y Pedidos. La facturación, la cobranza y el análisis de ventas vienen en las versiones siguientes; compras y contabilidad, después.

| Tool | Qué hace | Entrada principal |
|---|---|---|
| `inventario_buscar_productos` | Busca artículos por código (completo o una parte) o parte de la descripción y entrega el stock total y por bodega. | `texto`, `bodega?`, `conStockCero`, `limite` |
| `inventario_consultar_stock` | Foto del stock total y por bodega, de una lista de códigos o de todo el catálogo. Solo bodegas de venta (ver nota). | `codigos?` (hasta 200), `bodega?`, `conStockCero`, `limite`, `despuesDe?` (página siguiente) |
| `inventario_consultar_costos` | Costo vigente y última compra (precio, fecha y documento) de cada artículo. | `codigos` (hasta 200), `fecha?` |
| `inventario_listar_movimientos` | Documentos de inventario (entradas, salidas, traspasos, producción) entre dos fechas. | `desde`, `hasta` (hasta 92 días), `tipo?`, `limite` |
| `inventario_listar_pendientes_recepcion` | Líneas de órdenes de compra por recibir: OC, proveedor, fecha esperada y saldo. | `codigos` (hasta 100), `hasta?`, `incluirSaldoCero`, `limite` |

Además, los **8 informes de Inventario › Mis Informes**, como tabla (las columnas del Excel del ERP). El informe se genera en Defontana y puede tardar varios minutos. Todos aceptan `bodegas?` (salvo Sobre stock y Reposición), `articulos?` o `articuloDesde`/`articuloHasta`, `limite` y `desdeFila` (página siguiente, sin volver a generar el informe). Quitan los subtotales intercalados salvo que pidas `incluirSubtotales`.

> **Stock de bodegas que no son de venta.** Defontana entrega el stock rápido (`inventario_buscar_productos` e `inventario_consultar_stock`) solo de las bodegas disponibles para la venta. Las demás, como una bodega de producción, no suman ahí: esas dos tools las listan en `bodegasNoIncluidas`, y su stock sale con `inventario_informe_inventario`, que ve todas las bodegas.

| Tool | Informe | Entrada principal |
|---|---|---|
| `inventario_informe_documentos` | Documentos: cada movimiento con sus líneas por artículo. | `desde`, `hasta` (hasta 366 días), `estado`, `mostrarNulos`, `excluirCostos`, `orden` |
| `inventario_informe_mayor_auxiliar` | Mayor Auxiliar: saldo anterior, entradas, salidas y saldo por artículo, en cantidad y valor, con el PMP. | `desde`, `hasta` (hasta 366 días), `nivel`, `omitirSinMovimiento` |
| `inventario_informe_inventario` | Inventario: stock por artículo y bodega o lote, valorizado. | `modalidad`, `agrupamiento`, `nivel`, `mostrarStockCero`, `mostrarValorizacion`, `estadoArticulo` |
| `inventario_informe_reposicion` | Reposición por bajo stock, según el saldo actual. | `hasta`, `desde?` |
| `inventario_informe_lotes` | Lotes (variante de lotes de Lotes y series). | `desde?`, `hasta?` |
| `inventario_informe_sobre_stock` | Sobre stock contra el consumo de los últimos meses. | `meses?` |
| `inventario_informe_stock_inmovil` | Stock sin ventas (o compras) en un período. | `desde`, `hasta` (hasta 366 días), `criterio` |
| `inventario_informe_articulos` | Artículos con su stock por bodega y, si se pide, sus costos. | `mostrarStockCero`, `mostrarCostos` |

Reposición solo trae la variante "bajo stock / saldo actual" y Lotes y series solo la de lotes: son las únicas verificadas contra el ERP. Las demás se agregan cuando se verifiquen.

Los resultados se truncan a un máximo de filas y lo indican con `truncado: true`.

#### Ventas: del pedido al despacho

| Tool | Qué hace | Entrada principal |
|---|---|---|
| `ventas_buscar_clientes` | Clientes por código, RUT o parte del nombre: código, nombre y RUT. | `texto`, `limite` |
| `ventas_listar_cotizaciones` | Cotizaciones de un período con estado, cliente, vencimiento, monto y el pedido en que se convirtieron; con `conLineas`, los artículos cotizados en cada una. | `desde?`, `hasta?` (hasta 366 días), `estado`, `cliente?`, `soloVencidas`, `conLineas`, `limite` |
| `ventas_listar_pedidos` | Pedidos (notas de venta) con cliente, estado, monto y las facturas con que salieron y, por línea, lo pedido, despachado, facturado y la fecha de entrega. | `desde?`, `hasta?` (hasta 366 días), `estado`, `cliente?`, `conLineas`, `soloConPendiente`, `limite` |
| `ventas_pedidos_en_riesgo` | **Experimental.** Cruza los pedidos por despachar con el stock de venta y las OC en camino, y dice cuáles están cubiertos, a tiempo, en riesgo o sin cobertura. | `codigos?` (hasta 100), `cliente?`, `soloProblemas`, `alDia?` |

> **Montos de ventas.** Son brutos (con impuestos), como los muestra el listado de Defontana, y van con su moneda. Los totales se separan por moneda: nunca se suman pesos con dólares. Los pedidos anulados quedan fuera salvo que se pidan, y la respuesta dice cuántos excluyó.
>
> **Pedidos en riesgo es experimental.** El reparto lo hace el código con reglas fijas, que van en cada respuesta: prioridad por fecha comprometida, primero el stock de las bodegas de venta y después las OC por fecha de llegada; una OC vencida o sin fecha cuenta como tardía. Todavía no se comparó con un pedido real con despacho pendiente. Si lo usas, revisa los pedidos críticos en Defontana y cuéntanos en un issue si calzó.

Referencia completa de cada tool (parámetros, salida y ejemplos CLI/MCP), generada desde el código: [`docs/acciones.md`](docs/acciones.md).

### Comandos de la CLI

| Comando | Para qué |
|---|---|
| `defontana-mcp mcp [--entorno mock\|real] [--permitir-escritura]` | Arranca el servidor MCP por stdio (por defecto, `real` y solo lectura). |
| `defontana-mcp demo [--ver] [--sin-cliente] [--grabar <dir>]` | Modo demo contra el Defontana simulado (`--ver` muestra el navegador; `--grabar` guarda un video del navegador, solo en mock). |
| `defontana-mcp inventario_buscar_productos --texto perno [--bodega ...] [--conStockCero] [--limite N]` | Ejecuta la acción y escribe el resultado en JSON. Cada acción es un subcomando; sus flags se llaman igual que los campos de entrada (`<acción> --help`). Agrega `--entorno mock` para probar contra el simulado. |
| `defontana-mcp inventario_listar_movimientos --desde 2026-09-01 --hasta 2026-09-30 [--tipo entrada] [--limite N]` | Ídem. |
| `defontana-mcp acciones` · `defontana-mcp run <acción> --json '{...}'` | Lista las acciones · ejecuta una con la entrada en JSON. |
| `defontana-mcp login` | Guarda tus credenciales en el keychain del sistema. |
| `defontana-mcp logout` | Borra las credenciales y la sesión guardada. |
| `defontana-mcp doctor` | Diagnóstico sin imprimir secretos. |
| `defontana-mcp doctor --verificar-acciones [--entorno real\|mock] [--json]` | Corre cada acción de lectura con una entrada mínima (rango corto, límite 5) e informa solo esquema sí/no, n.º de filas, segundos y un código de error. No imprime ningún valor. Instructivo: [`docs/verificar-acciones.md`](docs/verificar-acciones.md). |
| `defontana-mcp instalar claude-desktop [--entorno mock\|real] [--config <ruta>] [--comando-local] [--si]` | Agrega `mcpServers.defontana` a la configuración de Claude Desktop: muestra solo el cambio de esa entrada (del resto del archivo, solo cuántas claves hay), escribe solo si respondes `SI` y antes deja un respaldo `<config>.bak-<fecha>`. Conserva tus otros servidores. `--comando-local` usa `node` + la ruta de este `dist/` (sin pasar por npm); `--si` escribe sin preguntar (uso no interactivo). |

### Seguridad

- **Todo es local.** No hay servidor intermedio ni servicio hosted: tu equipo habla directo con Defontana.
- **Credenciales en el keychain** del sistema (Llavero de macOS, Credential Manager de Windows, libsecret en Linux). Solo si el keychain no está disponible se usa un `.env` local ignorado por git. **La contraseña nunca pasa por el chat**: ninguna tool la acepta como parámetro.
- **Sesión** guardada fuera del repo (`~/.config/defontana-mcp/`), con permisos `0600`. `logout` la borra.
- **Solo lectura por defecto.** Las acciones de escritura no existen para el agente salvo que arranques el servidor con `--permitir-escritura`, y aun así cada escritura pide **confirmación explícita** con un token de un solo uso.
- **Ninguna mutation GraphQL, con una sola excepción: generar informes.** Defontana pide los informes de Mis Informes con mutations (`generarInforme…` y `generarArchivoParteAsync`), que equivalen a apretar "Generar" y el ícono de Excel en la pantalla: crean el informe, no modifican datos. Se permiten solo esas, por su nombre exacto, hacia la API de informes, y nunca combinadas con otra. Cualquier otra mutation se bloquea antes de salir de tu equipo.
- **Ritmo humano:** una acción a la vez y como máximo **1 navegación cada 2 s**. No hay modo más rápido.
- **Logs redactados:** sin contraseñas, cookies, tokens ni RUT. Trazas y capturas apagadas por defecto.
- **No adjuntes** capturas, trazas, logs ni datos reales de tu empresa en issues o PRs.

Detalles y cómo reportar una vulnerabilidad: [SECURITY.md](SECURITY.md).

### Contribuir

Lee [CONTRIBUTING.md](CONTRIBUTING.md) para agregar una acción nueva. Las propuestas de acción van con la plantilla "Nueva acción". Nunca uses datos reales en fixtures, tests ni capturas: solo "Comercial Ejemplo SpA", 11.111.111-1 y correos `@ejemplo.cl`.

Cambios por versión en [CHANGELOG.md](CHANGELOG.md); al participar aceptas el [Código de conducta](CODE_OF_CONDUCT.md).

### Licencia

[MIT](LICENSE) © 2026 Adolfo Nuñez.

---

<a id="english"></a>

## English

> **Independent open-source project. Not affiliated with, sponsored or endorsed by Defontana.** "Defontana" is a trademark of its respective owner, used only to describe compatibility. It uses your own credentials, which never leave your machine except to reach Defontana.
>
> **Review Defontana's Terms of Service before using it** and make sure automating your own account is allowed under your agreement. Each user is responsible for their own use.

### Without defontana-mcp / With defontana-mcp

| Without defontana-mcp | With defontana-mcp |
|---|---|
| Open Inventory, look up the item and check warehouse by warehouse. | Ask your agent: *"How many bolts are left in stock, and in which warehouse?"* and get a table back. |
| Cross-check stock against purchase orders by hand to see what's on the way and when it arrives. | *"What bolts are on the way, and when do they arrive?"* |
| Export the inventory documents list and filter by date to see what came in and went out. | *"What came in and went out of the warehouse in September?"* |
| You need access to the official API (and each new token invalidates the previous ones). | It uses the web app, like you do, with your session, on your machine. |

### How it works

`defontana-mcp` is an [MCP](https://modelcontextprotocol.io) server and CLI that run **on your machine**. It opens Defontana with [Playwright](https://playwright.dev) using your local credentials, navigates at a human pace and returns the data to your agent as structured JSON.

### Get started in 3 minutes

Try it without a Defontana account: demo mode starts a **simulated** Defontana on your machine (127.0.0.1) with fictitious data. You need Node 20 or later. Times measured on macOS.

**1. Install** (a few seconds)

```bash
npm install -g defontana-mcp
```

If npm warns about a blocked `fsevents` install script, you can ignore it. Prefer the source? `git clone https://github.com/adognunez-a11y/defontana-mcp.git` and follow [CONTRIBUTING](CONTRIBUTING.md).

**2. Browser** (0 s if you have Google Chrome; otherwise about 250 MB: 20 s to a few minutes depending on your connection)

```bash
npx -y playwright@1.61.1 install chromium
```

**3. Watch the demo** (about 22 s in total)

```bash
defontana-mcp demo --sin-cliente
```

You'll see bolt stock per warehouse, its cost, what's on the way from purchase orders, the September 2026 inventory movements and that month's sales orders still to be shipped. Everything is **fictitious**.

**4. Connect your agent** (tools listed in 0.2 s; first answer in about 5 s)

```bash
claude mcp add defontana-demo -- defontana-mcp mcp --entorno mock
```

Then ask: *"How many bolts are left, what do they cost and what's on the way?"*. It will call `inventario_buscar_productos`, `inventario_consultar_costos` and `inventario_listar_pendientes_recepcion`. Or from Sales: *"Which September orders are still to be shipped, and to which customers?"*.

| Step | Measured time |
|---|---|
| Install the package | a few seconds (~3 s from a local package) |
| Browser (Chromium) | 0 s with Chrome · ~20 s to several min if it must be downloaded |
| Full demo | ~22 s |
| Agent: tools listed | ~0.2 s |

### One-command install

Requirements: Node 20 or later and a Defontana account with user and password.

**1. Store your credentials (in your terminal, never in the chat):**

```bash
npx -y defontana-mcp login     # asks for email and hidden password; stores them in the OS keychain
npx -y defontana-mcp doctor    # checks session, permissions and read-only mode, without printing secrets
```

**2. Connect your MCP client:**

- **Claude Code:** `claude mcp add defontana -- npx -y defontana-mcp mcp`
- **Claude Desktop** (`claude_desktop_config.json`, then restart the app), **Cursor** (`~/.cursor/mcp.json` or `.cursor/mcp.json`):
  ```json
  { "mcpServers": { "defontana": { "command": "npx", "args": ["-y", "defontana-mcp", "mcp"] } } }
  ```
- **VS Code** (`.vscode/mcp.json`):
  ```json
  { "servers": { "defontana": { "type": "stdio", "command": "npx", "args": ["-y", "defontana-mcp", "mcp"] } } }
  ```

**3. Suggested first question:** *"How many bolts are left in stock, and in which warehouse?"*

### Demo mode (no account, fictitious data)

Try it without a Defontana account. It starts a **simulated** Defontana on `127.0.0.1` with made-up data for "Comercial Ejemplo SpA" (RUT 11.111.111-1) and runs the actions:

```bash
npx -y defontana-mcp demo          # nothing else to install
npm run demo                       # from source (= node dist/cli/index.js demo --sin-cliente)
node dist/cli/index.js demo --ver  # same, showing the browser driving the simulator
node dist/cli/index.js demo --grabar ./recording  # also records a .webm of the browser (viewport only, 1200×675)
```

`--grabar <dir>` uses Playwright's `recordVideo`: it records only the page (no tabs or URL bar) and is **only allowed against the simulator**; with `--entorno real` the demo refuses and exits non-zero without creating anything.

It runs `inventario_buscar_productos` (search "perno", i.e. bolts), `inventario_consultar_costos` and `inventario_listar_pendientes_recepcion` (for the bolts found) and `inventario_listar_movimientos` (September 2026), plus `ventas_listar_pedidos` from Sales (September orders with something left to ship), with Playwright against the simulator and prints the tables.

Everything shown carries the **"DATOS FICTICIOS — modo demo"** (fictitious data) banner. To connect your agent to the simulator:

```bash
claude mcp add defontana-demo -- npx -y defontana-mcp mcp --entorno mock
```

### Available tools

It covers **inventory** (13 tools) and the first part of **sales**, from order to dispatch (4 tools). All are **read-only** with respect to your data. They use the APIs that Defontana's own web app calls in Inventory › Documents list, Purchasing › Purchase orders, Inventory › My Reports and Sales › Quotes and Orders. Invoicing, collections and sales analysis come in the next releases; purchasing and accounting after that.

| Tool | What it does | Main input |
|---|---|---|
| `inventario_buscar_productos` | Searches items by code (full or partial) or part of the description and returns total stock and stock per warehouse. | `texto`, `bodega?`, `conStockCero`, `limite` |
| `inventario_consultar_stock` | Stock snapshot, total and per warehouse, for a list of codes or the whole catalog. Sales warehouses only (see note). | `codigos?` (up to 200), `bodega?`, `conStockCero`, `limite`, `despuesDe?` (next page) |
| `inventario_consultar_costos` | Current unit cost and last purchase (price, date and document) per item. | `codigos` (up to 200), `fecha?` |
| `inventario_listar_movimientos` | Inventory documents (receipts, issues, transfers, production) between two dates. | `desde`, `hasta` (up to 92 days), `tipo?`, `limite` |
| `inventario_listar_pendientes_recepcion` | Purchase-order lines still to be received: PO, supplier, expected date and balance. | `codigos` (up to 100), `hasta?`, `incluirSaldoCero`, `limite` |

Plus the **8 reports of Inventory › My Reports**, returned as a table (the columns of the ERP's Excel file). The report is generated in Defontana and can take a few minutes. All of them accept `bodegas?` (except Over-stock and Replenishment), `articulos?` or `articuloDesde`/`articuloHasta`, `limite` and `desdeFila` (next page, without generating the report again). Interleaved subtotal rows are removed unless you ask for `incluirSubtotales`.

> **Stock in non-sales warehouses.** Defontana returns the fast stock (`inventario_buscar_productos` and `inventario_consultar_stock`) only for warehouses available for sale. Others, such as a production warehouse, are not counted there: those two tools list them in `bodegasNoIncluidas`, and their stock comes from `inventario_informe_inventario`, which sees every warehouse.

| Tool | Report | Main input |
|---|---|---|
| `inventario_informe_documentos` | Documents: every movement with its lines per item. | `desde`, `hasta` (up to 366 days), `estado`, `mostrarNulos`, `excluirCostos`, `orden` |
| `inventario_informe_mayor_auxiliar` | Inventory sub-ledger: opening balance, receipts, issues and closing balance per item, in quantity and value, with the weighted average cost. | `desde`, `hasta` (up to 366 days), `nivel`, `omitirSinMovimiento` |
| `inventario_informe_inventario` | Inventory: stock per item and warehouse or lot, valued. | `modalidad`, `agrupamiento`, `nivel`, `mostrarStockCero`, `mostrarValorizacion`, `estadoArticulo` |
| `inventario_informe_reposicion` | Replenishment for low stock, based on the current balance. | `hasta`, `desde?` |
| `inventario_informe_lotes` | Lots (the lots variant of Lots and serials). | `desde?`, `hasta?` |
| `inventario_informe_sobre_stock` | Over-stock against the consumption of the last months. | `meses?` |
| `inventario_informe_stock_inmovil` | Stock with no sales (or purchases) in a period. | `desde`, `hasta` (up to 366 days), `criterio` |
| `inventario_informe_articulos` | Items with their stock per warehouse and, optionally, their costs. | `mostrarStockCero`, `mostrarCostos` |

Replenishment only includes the "low stock / current balance" variant and Lots and serials only the lots one: those are the only ones verified against the ERP. Others will be added once verified.

Results are capped at a maximum number of rows and flagged with `truncado: true`.

#### Sales: from order to dispatch

| Tool | What it does | Main input |
|---|---|---|
| `ventas_buscar_clientes` | Customers by code, tax ID (RUT) or part of the name: code, name and RUT. | `texto`, `limite` |
| `ventas_listar_cotizaciones` | Quotes in a period with status, customer, expiry, amount and the order they turned into; with `conLineas`, the items quoted in each one. | `desde?`, `hasta?` (up to 366 days), `estado`, `cliente?`, `soloVencidas`, `conLineas`, `limite` |
| `ventas_listar_pedidos` | Sales orders with customer, status, amount and the invoices they shipped with and, per line, what was ordered, dispatched and invoiced, and the delivery date. | `desde?`, `hasta?` (up to 366 days), `estado`, `cliente?`, `conLineas`, `soloConPendiente`, `limite` |
| `ventas_pedidos_en_riesgo` | **Experimental.** Matches orders waiting for dispatch against sales-warehouse stock and incoming purchase orders, and says which are covered, on time, at risk or uncovered. | `codigos?` (up to 100), `cliente?`, `soloProblemas`, `alDia?` |

> **Sales amounts** are gross (tax included), as Defontana's list shows them, and come with their currency. Totals are split by currency, never added across currencies. Cancelled orders are left out unless requested, and the answer says how many were excluded.
>
> **Orders at risk is experimental.** The allocation is done in code with fixed rules, returned with every answer: earliest promised date first, sales-warehouse stock first and then purchase orders by arrival date; an overdue or undated PO counts as late. It has not yet been checked against a real order with pending dispatch. If you use it, double-check critical orders in Defontana and tell us in an issue whether it matched.

Full reference for each tool (parameters, output and CLI/MCP examples), generated from the code: [`docs/acciones.md`](docs/acciones.md) (in Spanish).

### CLI commands

| Command | Purpose |
|---|---|
| `defontana-mcp mcp [--entorno mock\|real] [--permitir-escritura]` | Starts the MCP server over stdio (default: `real`, read-only). |
| `defontana-mcp demo [--ver] [--sin-cliente] [--grabar <dir>]` | Demo mode against the simulated Defontana (`--ver` shows the browser; `--grabar` saves a browser video, mock only). |
| `defontana-mcp inventario_buscar_productos --texto perno [--bodega ...] [--conStockCero] [--limite N]` | Runs the action and prints the result as JSON. Each action is a subcommand; its flags are named after the input fields (`<action> --help`). Add `--entorno mock` to try it against the simulator. |
| `defontana-mcp inventario_listar_movimientos --desde 2026-09-01 --hasta 2026-09-30 [--tipo entrada] [--limite N]` | Same. |
| `defontana-mcp acciones` · `defontana-mcp run <action> --json '{...}'` | Lists actions · runs one with JSON input. |
| `defontana-mcp login` | Stores your credentials in the OS keychain. |
| `defontana-mcp logout` | Deletes stored credentials and session. |
| `defontana-mcp doctor` | Diagnostics without printing secrets. |
| `defontana-mcp doctor --verificar-acciones [--entorno real\|mock] [--json]` | Runs each read-only action with a minimal input (short range, limit 5) and reports only schema yes/no, row count, seconds and an error code. Never prints any value. Instructions: [`docs/verificar-acciones.md`](docs/verificar-acciones.md). |
| `defontana-mcp instalar claude-desktop [--entorno mock\|real] [--config <path>] [--comando-local] [--si]` | Adds `mcpServers.defontana` to the Claude Desktop config: shows only the change to that entry (for the rest of the file, just how many keys there are), writes only if you answer `SI` and first saves a `<config>.bak-<date>` backup. Keeps your other servers. `--comando-local` uses `node` + the path of this `dist/` (without npm); `--si` writes without asking (non-interactive). |

### Security

- **Everything is local.** No intermediate server or hosted service: your machine talks directly to Defontana.
- **Credentials in the OS keychain** (macOS Keychain, Windows Credential Manager, libsecret on Linux). A git-ignored local `.env` is used only if the keychain is unavailable. **Your password never goes through the chat**: no tool accepts it as a parameter.
- **Session** stored outside the repo (`~/.config/defontana-mcp/`), with `0600` permissions. `logout` deletes it.
- **Read-only by default.** Write actions don't exist for the agent unless you start the server with `--permitir-escritura`, and even then each write requires **explicit confirmation** with a single-use token.
- **No GraphQL mutations, with a single exception: generating reports.** Defontana requests the My Reports reports with mutations (`generarInforme…` and `generarArchivoParteAsync`), the equivalent of clicking "Generate" and the Excel icon on screen: they create the report and don't modify data. Only those are allowed, by exact name, towards the reports API, and never combined with another one. Any other mutation is blocked before it leaves your machine.
- **Human pace:** one action at a time and at most **1 navigation every 2 s**. There is no faster mode.
- **Redacted logs:** no passwords, cookies, tokens or RUTs. Traces and screenshots are off by default.
- **Do not attach** screenshots, traces, logs or real company data to issues or PRs.

Details and how to report a vulnerability: [SECURITY.md](SECURITY.md).

### Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) to add a new action. Action proposals use the "Nueva acción" (new action) template. Never use real data in fixtures, tests or screenshots: only "Comercial Ejemplo SpA", 11.111.111-1 and `@ejemplo.cl` emails.

Release notes in [CHANGELOG.md](CHANGELOG.md); by participating you agree to the [Code of Conduct](CODE_OF_CONDUCT.md) (Contributor Covenant 2.1, in Spanish).

### License

[MIT](LICENSE) © 2026 Adolfo Nuñez.
