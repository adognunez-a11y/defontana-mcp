# Changelog

Todos los cambios relevantes de este proyecto se documentan en este archivo.

El formato se basa en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y el proyecto sigue [Versionado Semántico](https://semver.org/lang/es/).

## [Sin publicar]

## [1.1.0] - 2026-12-16

Primera entrega de Ventas: cotizaciones, pedidos y clientes, de solo lectura.

### Añadido

- **4 acciones de Ventas, de solo lectura de datos**, con las APIs que la web de Defontana llama en Ventas › Cotizaciones y Ventas › Pedidos (forma en [`docs/ficha-ventas.md`](docs/ficha-ventas.md)):
  - `ventas_buscar_clientes`: clientes por código, RUT (con o sin puntos) o parte del nombre.
  - `ventas_listar_cotizaciones`: cotizaciones de un período, con estado, vencimiento, monto y pedido asociado; resumen por estado y totales por moneda.
  - `ventas_listar_pedidos`: pedidos de venta con cliente, estado y monto, y por línea lo pedido, despachado, facturado, lo pendiente y la fecha de entrega (`fechaPorDefecto` cuando es el mismo día del pedido). Los anulados quedan fuera salvo que se pidan.
  - `ventas_pedidos_en_riesgo` (**experimental**, issue #1): cruza los pedidos por despachar con el stock de venta y las OC en camino. El reparto va en código, con reglas fijas que se devuelven en cada respuesta.
- Los montos de ventas se informan brutos y con su moneda; los totales se separan por moneda.
- Si el cliente pedido calza con varios, las acciones devuelven los candidatos y no eligen.
- Nunca un "nada pendiente" falso: si el ERP no entrega el detalle de un pedido, `ventas_listar_pedidos` lo devuelve con `lineasNoDisponibles` (y cuenta `pedidosSinLineas`) y `ventas_pedidos_en_riesgo` avisa o, si no llegó ninguno, da error. Los pedidos sin fecha comprometida a los que les falta algo entran en `soloProblemas`, y una fecha de entrega en formato desconocido genera una advertencia.
- `ventas_listar_cotizaciones` solo deja de paginar antes de tiempo si el servidor respetó el orden por fecha; las cotizaciones sin fecha legible no se incluyen y se cuentan en `filasSinFecha`.
- Los montos de los listados de cotizaciones y pedidos se leen del texto que muestra cada tabla, con su convención de miles y decimales (coma de miles en cotizaciones, punto de miles y coma decimal en pedidos). Un formato distinto da error en vez de un monto mal leído.
- Si una API cambia de forma, el error dice qué campo no calzó, qué tipo llegó y el patrón del texto (`$ 9.9,dd`), nunca el valor.
- Los listados nuevos de Ventas se abren solo por su enlace exacto del menú, nunca por texto (al lado está el listado antiguo con el mismo nombre).
- `ventas_listar_cotizaciones` con `conLineas`: los artículos de cada cotización (código, descripción, cantidad y total neto de la línea), para preguntas como "¿qué le he cotizado a tal cliente?". Una consulta por cotización, hasta 200.
- El filtro por `cliente` de `ventas_listar_cotizaciones` compara el código del cliente y, cuando la fila trae el RUT pegado al nombre, el RUT exacto (nunca un prefijo).
- `ventas_listar_pedidos` devuelve en `documentos` las facturas y prestaciones con que salió cada pedido (folio, tipo y total), para cruzarlas con las cuentas por cobrar y responder "¿qué de lo vendido está pagado?".

### Corregido

- `instalar claude-desktop` mostraba en el diff **todo** el archivo de configuración de Claude Desktop, que también guarda el estado interno de la app (sesiones, cuentas, datos opacos). Solo se ocultaban las claves con nombre de secreto. Ahora muestra solo el cambio de `mcpServers.defontana` (de la entrada anterior, solo `command` y `args`; lo demás como `***`), los nombres de los otros servidores (hasta 20, con los caracteres invisibles escapados) y cuántas claves más hay, sin ningún valor. Si alguna vez pegaste esa salida en algún lado, revisa qué contenía.

### Notas

- **Verificado en una sola cuenta real** (la del autor), por CLI, el 2026-12-11: las 4 acciones de Ventas responden con la forma esperada. `conLineas` de cotizaciones, el filtro por cliente y `documentos` de pedidos se corrieron en esa cuenta el 2026-12-14 y el 2026-12-15, al agregarlos. `ventas_pedidos_en_riesgo` no tuvo un caso real (no había pedidos con despacho pendiente): queda **experimental**.
- El modo demo muestra también los pedidos de venta ficticios con algo por despachar.

## [1.0.0] - 2026-11-30

Primera versión publicada.

### Añadido

- **13 acciones de inventario, de solo lectura de datos**, disponibles como tool MCP y como subcomando de la CLI (referencia en [`docs/acciones.md`](docs/acciones.md)). Usan las mismas APIs que la web de Defontana llama en Inventario › Listado de Documentos, Compras › Orden de Compra e Inventario › Mis Informes:
  - `inventario_buscar_productos`: artículos por código (completo o una parte) o descripción, con stock total y por bodega.
  - `inventario_consultar_stock`: stock de una lista de códigos o de todo el catálogo, filtrable por bodega, con páginas (`despuesDe` / `siguiente`) y `totalFilas`. Como lo entrega Defontana, este stock y el de `inventario_buscar_productos` es solo de las bodegas de venta: las demás (p. ej. producción) van en `bodegasNoIncluidas`, y filtrar por una de ellas da un error que indica usar `inventario_informe_inventario`. Con `codigos`, `sinStockDeVenta` lista los pedidos sin stock de venta (pueden no existir o estar solo en esas bodegas).
  - `inventario_consultar_costos`: costo vigente y última compra.
  - `inventario_listar_movimientos`: documentos de inventario entre dos fechas.
  - `inventario_listar_pendientes_recepcion`: líneas de órdenes de compra por recibir.
  - Los 8 informes de Inventario › Mis Informes, como tabla: `inventario_informe_documentos`, `_mayor_auxiliar`, `_inventario`, `_reposicion` (bajo stock / saldo actual), `_lotes` (variante de lotes), `_sobre_stock`, `_stock_inmovil` y `_articulos`. La fila "Total" con que el ERP cierra algunos informes va aparte, en `totales`, y no cuenta en `totalFilas`. Se paginan con `desdeFila` / `siguienteFila` sin volver a generar el informe, y los subtotales intercalados ("Total Artículo …", con la unidad en su columna) se quitan salvo `incluirSubtotales`. Las bodegas se piden por código o nombre (también una parte, sin tildes) y una que no existe da error. En `_stock_inmovil` el filtro de artículo se aplica también en el MCP, porque el ERP lo ignora. Los informes e `inventario_consultar_stock` informan `limiteAplicado`, el tope real del servidor (`--max-filas`, 500 por omisión).
- Si la API de una pantalla no llega a tiempo, la pantalla se abre una vez más antes de dar error.
- Las fechas de entrada se validan contra el calendario (`2026-02-30` da error) y los errores de validación salen en español.
- **Servidor MCP por stdio** (`defontana-mcp mcp`), con `inputSchema` y `outputSchema` derivados de los esquemas zod de cada acción.
- **CLI** (`defontana-mcp <acción> --flags`, `run <acción> --json`, `acciones`, `login`, `logout`).
- **Modo demo** con un Defontana simulado y datos ficticios (`defontana-mcp demo`, `--entorno mock`), sin cuenta ni credenciales; `demo --grabar` guarda un video del navegador, solo en mock.
- **Diagnóstico**: `doctor`, sin imprimir secretos, y `doctor --verificar-acciones`, que informa solo esquema sí/no, número de filas, segundos y código de error, sin ningún valor. Con `--debug` guarda en tu equipo la forma de las respuestas y de cada Excel de informe (patrón de celdas), nunca sus valores.
- **`instalar claude-desktop`**: agrega el servidor a la configuración de Claude Desktop, con diff, confirmación y respaldo previo.
- Registro explícito de acciones y guía para agregar una nueva (incluidas pantallas ASP antiguas) en [CONTRIBUTING.md](CONTRIBUTING.md), con `docs/acciones.md` generado desde el registro (`npm run docs:acciones`).

### Seguridad

- **Solo lectura por defecto**: las acciones de escritura no existen para el agente salvo que se habiliten una por una con `--permitir-escritura`.
- **Ninguna mutation GraphQL salvo generar informes**: solo `generarInforme…` y `generarArchivoParteAsync`, por campo raíz exacto, hacia la API de informes y nunca combinadas con otra (`src/nucleo/informes.ts`). Crean el informe como el botón "Generar"; no modifican datos. Las 8 tools de informes no se anuncian como `readOnlyHint`, para que el cliente MCP pueda pedir aprobación. Además, el código solo deja pasar esas mutations a las acciones marcadas `generaEnErp`; el texto de cada celda del Excel se recorta a 8192 caracteres y las filas de total se acotan a 10 (si sobran, `truncado: true`) y el nombre de cada columna se recorta a 256 caracteres y la salida serializada de un informe tiene un presupuesto de 3 millones de caracteres para las filas (si se agota, `truncado: true`). La primera fila y las filas de total siempre se devuelven: con un Excel hostil el techo real es de unos 34 millones de caracteres compactos.
- **Credenciales solo hacia el portal oficial**: en `--entorno real` la URL base solo puede ser `https://portal.defontana.com`; `--url-base` y `DEFONTANA_MCP_URL_BASE` quedan para el simulado.
- **Excel leído en memoria**, con un lector propio sin dependencias y con topes contra archivos maliciosos (tamaño, entradas, celdas). La v1.0 no escribe archivos en disco.
- **Login que no insiste**: con credenciales rechazadas por el portal no se reintenta en el mismo proceso, y la verificación se detiene en el primer login fallido, para no bloquear la cuenta.
- **Confirmación explícita** de cada escritura, con resumen previo y token de un solo uso.
- **Límite de ritmo**: una acción a la vez y como máximo una navegación cada 2 s, también contra el simulado.
- **Credenciales en el keychain** del sistema; `.env` local ignorado por git solo como respaldo. La contraseña nunca pasa por el chat ni por parámetros de las tools.
- Sesión fuera del repo con permisos `0600`, logs redactados (sin contraseñas, cookies, tokens ni RUT) y exportes que nunca se escriben dentro de un repositorio git sin ignorar ni en rutas ocultas.
- Test anti-fuga que impide fixtures con datos que parezcan reales, y escaneo de secretos en el CI.

### Notas

- **Verificado en una sola cuenta real de Defontana** (la del autor): las 13 acciones responden con la forma esperada en `doctor --verificar-acciones` (2026-11-12). La verificación usa entradas cortas y códigos ficticios, así que no prueba el contenido de los datos ni otras configuraciones de empresa; se buscan personas que la corran en su cuenta.
- Proyecto independiente: no es un producto oficial de Defontana ni está afiliado a ella.

[Sin publicar]: https://github.com/adognunez-a11y/defontana-mcp/compare/v1.1.0...HEAD
[1.1.0]: https://github.com/adognunez-a11y/defontana-mcp/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/adognunez-a11y/defontana-mcp/releases/tag/v1.0.0
