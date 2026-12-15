<!-- Generado por `npm run docs:acciones` — no editar a mano. -->

# Acciones de defontana-mcp

> Generado por `npm run docs:acciones` — no editar a mano. La fuente es el registro (`src/acciones/index.ts`) y los esquemas zod de cada acción.

Cada acción es a la vez una tool MCP y un subcomando de la CLI, con la misma entrada y la misma salida.
Las de escritura no aparecen salvo que el servidor arranque con `--permitir-escritura <nombre>`.

| Acción | Título | Dominio | Modo |
|---|---|---|---|
| [`inventario_buscar_productos`](#inventario_buscar_productos) | Buscar productos y stock | inventario | lectura |
| [`inventario_consultar_costos`](#inventario_consultar_costos) | Consultar costos | inventario | lectura |
| [`inventario_consultar_stock`](#inventario_consultar_stock) | Consultar stock | inventario | lectura |
| [`inventario_informe_articulos`](#inventario_informe_articulos) | Informe de artículos | inventario | lectura |
| [`inventario_informe_documentos`](#inventario_informe_documentos) | Informe de documentos de inventario | inventario | lectura |
| [`inventario_informe_inventario`](#inventario_informe_inventario) | Informe de inventario (stock valorizado) | inventario | lectura |
| [`inventario_informe_lotes`](#inventario_informe_lotes) | Informe de lotes | inventario | lectura |
| [`inventario_informe_mayor_auxiliar`](#inventario_informe_mayor_auxiliar) | Informe Mayor Auxiliar de inventario | inventario | lectura |
| [`inventario_informe_reposicion`](#inventario_informe_reposicion) | Informe de reposición (bajo stock) | inventario | lectura |
| [`inventario_informe_sobre_stock`](#inventario_informe_sobre_stock) | Informe de sobre stock | inventario | lectura |
| [`inventario_informe_stock_inmovil`](#inventario_informe_stock_inmovil) | Informe de stock inmóvil | inventario | lectura |
| [`inventario_listar_movimientos`](#inventario_listar_movimientos) | Listar movimientos de inventario | inventario | lectura |
| [`inventario_listar_pendientes_recepcion`](#inventario_listar_pendientes_recepcion) | Listar OC pendientes de recepción | inventario | lectura |
| [`ventas_buscar_clientes`](#ventas_buscar_clientes) | Buscar clientes | ventas | lectura |
| [`ventas_listar_cotizaciones`](#ventas_listar_cotizaciones) | Listar cotizaciones | ventas | lectura |
| [`ventas_listar_pedidos`](#ventas_listar_pedidos) | Listar pedidos de venta | ventas | lectura |
| [`ventas_pedidos_en_riesgo`](#ventas_pedidos_en_riesgo) | Pedidos en riesgo de no cumplirse (experimental) | ventas | lectura |

## `inventario_buscar_productos`

**Buscar productos y stock**

Busca artículos por código (completo o una parte) o por parte de la descripción y devuelve el stock total y por bodega. Úsala para preguntas como "¿cuánto stock queda de pernos y en qué bodega?". Solo lectura. Recorre el catálogo completo del ERP (puede tardar en catálogos grandes). Por defecto omite artículos sin stock. Devuelve como máximo `limite` artículos; si hay más, marca `truncado: true`. Para el costo usa inventario_consultar_costos. El stock es solo el de las bodegas disponibles para la venta: así lo entrega Defontana en esta consulta. Las bodegas que no cuentan (p. ej. producción) van en `bodegasNoIncluidas`; para su stock usa inventario_informe_inventario.

| | |
|---|---|
| Dominio | inventario |
| Modo | lectura |
| Generación | angular-graphql |
| Pantalla | Inventario › Listado de Documentos |

### Entrada

| Parámetro | Tipo | Requerido | Descripción | Default / valores |
|---|---|---|---|---|
| `texto` | string | sí | Código (completo o una parte) o parte de la descripción (mínimo 2 caracteres) | largo 2–100 |
| `bodega` | string | no | Nombre o código de una bodega para ver solo su stock | largo 1–100 |
| `conStockCero` | boolean | no | Incluir artículos sin stock | default `false` |
| `limite` | integer | no | Máximo de artículos a devolver (1-100) | default `20`; 1–100 |

### Salida

| Campo | Tipo | Siempre presente | Descripción |
|---|---|---|---|
| `articulos` | array<object> | sí | Artículos encontrados: primero el de código exacto (si hay), luego el resto en el orden del catálogo |
| `truncado` | boolean | sí | true si había más artículos que el límite o no se recorrió todo el catálogo |
| `bodegasNoIncluidas` | array<object> | sí | Bodegas activas que NO están en estos totales (no son de venta, p. ej. producción). Para su stock: inventario_informe_inventario |

### Ejemplo

Stock de pernos en todas las bodegas.

CLI (agrega `--entorno mock` para probar contra el Defontana simulado):

```bash
defontana-mcp inventario_buscar_productos --texto perno
defontana-mcp run inventario_buscar_productos --json '{"texto":"perno"}'
```

MCP (`tools/call`):

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "inventario_buscar_productos",
    "arguments": {
      "texto": "perno"
    }
  }
}
```

## `inventario_consultar_costos`

**Consultar costos**

Costo unitario vigente y última compra (precio, fecha y documento) de hasta 200 artículos. Úsala para "¿cuánto me cuesta el perno?" o para valorizar stock. Con `fecha`, el costo a esa fecha. Solo lectura. Los artículos para los que el ERP no devuelve costo no aparecen en `costos` y van en `sinCosto`.

| | |
|---|---|
| Dominio | inventario |
| Modo | lectura |
| Generación | angular-graphql |
| Pantalla | Inventario › Listado de Documentos |

### Entrada

| Parámetro | Tipo | Requerido | Descripción | Default / valores |
|---|---|---|---|---|
| `codigos` | array<string> | sí | Códigos de artículo (1 a 200) | — |
| `fecha` | string | no | Costo a esta fecha (AAAA-MM-DD). Por defecto, el vigente | patrón `^\d{4}-(0[1-9]\|1[0-2])-(0[1-9]\|[12]\d\|3[01])$` |

### Salida

| Campo | Tipo | Siempre presente | Descripción |
|---|---|---|---|
| `costos` | array<object> | sí | Una fila por artículo encontrado |
| `sinCosto` | array<string> | sí | Códigos pedidos sin costo en el ERP: puede que no existan o que existan sin costo registrado (pueden tener stock) |
| `truncado` | boolean | sí | Siempre false: la entrada ya limita a 200 artículos |

### Ejemplo

Costo y última compra de un artículo.

CLI (agrega `--entorno mock` para probar contra el Defontana simulado):

```bash
defontana-mcp run inventario_consultar_costos --json '{"codigos":["ART-0001"]}'
```

MCP (`tools/call`):

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "inventario_consultar_costos",
    "arguments": {
      "codigos": [
        "ART-0001"
      ]
    }
  }
}
```

## `inventario_consultar_stock`

**Consultar stock**

Foto del stock total y por bodega. Con `codigos` (hasta 200) consulta solo esos artículos; sin `codigos` recorre TODO el catálogo (lento en catálogos grandes; usa `limite`). Úsala para "¿qué tengo en la Bodega Norte?" o para cruzar stock con ventas o compras. Solo lectura. Por defecto omite artículos sin stock. Devuelve como máximo `limiteAplicado` filas por llamada; si hay más, marca `truncado: true` y trae `siguiente`: pásalo como `despuesDe` para la página siguiente. `totalFilas` dice cuántas hay en total. El stock es solo el de las bodegas disponibles para la venta: así lo entrega Defontana en esta consulta. Las bodegas que no cuentan (p. ej. producción) van en `bodegasNoIncluidas`; para su stock usa inventario_informe_inventario.

| | |
|---|---|
| Dominio | inventario |
| Modo | lectura |
| Generación | angular-graphql |
| Pantalla | Inventario › Listado de Documentos |

### Entrada

| Parámetro | Tipo | Requerido | Descripción | Default / valores |
|---|---|---|---|---|
| `codigos` | array<string> | no | Códigos de artículo (1 a 200). Sin esto, todo el catálogo | — |
| `bodega` | string | no | Nombre o código de una bodega para ver solo su stock | largo 1–100 |
| `conStockCero` | boolean | no | Incluir artículos sin stock | default `false` |
| `limite` | integer | no | Máximo de filas a devolver (1-5000). El servidor puede tener un tope menor (`--max-filas`, 500 por omisión): mira `limiteAplicado` | default `500`; 1–5000 |
| `despuesDe` | string | no | Para paginar: el `siguiente` de la respuesta anterior. Devuelve las filas que vienen después de ese artículo | patrón `^[\w.\-/' ]{1,40}$` |

### Salida

| Campo | Tipo | Siempre presente | Descripción |
|---|---|---|---|
| `articulos` | array<object> | sí | Una fila por artículo |
| `totalStock` | number | sí | Suma del stock de las filas de ESTA página (no del total si hay `siguiente`) |
| `totalFilas` | number | sí | Filas que cumplen los filtros en todo lo recorrido (no solo en esta página) |
| `limiteAplicado` | number | sí | Filas por página que se aplicaron: el menor entre `limite` y el tope del servidor |
| `siguiente` | string \| null | sí | Pásalo como `despuesDe` para la página siguiente; null si no quedan filas |
| `truncado` | boolean | sí | true si quedan filas (ver `siguiente`) o no se recorrió todo el catálogo |
| `bodegasNoIncluidas` | array<object> | sí | Bodegas activas que NO están en estos totales (no son de venta, p. ej. producción). Para su stock: inventario_informe_inventario |
| `sinStockDeVenta` | array<string> | sí | Solo con `codigos`: los pedidos sin stock en las bodegas de venta. Pueden no existir en el ERP o tener stock solo en `bodegasNoIncluidas`: no digas que no hay stock sin revisarlos con inventario_informe_inventario |

### Ejemplo

Todo lo que hay en la Bodega Norte.

CLI (agrega `--entorno mock` para probar contra el Defontana simulado):

```bash
defontana-mcp inventario_consultar_stock --bodega 'Bodega Norte'
defontana-mcp run inventario_consultar_stock --json '{"bodega":"Bodega Norte"}'
```

MCP (`tools/call`):

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "inventario_consultar_stock",
    "arguments": {
      "bodega": "Bodega Norte"
    }
  }
}
```

## `inventario_informe_articulos`

**Informe de artículos**

Informe Artículo: ficha de los artículos con su stock por bodega y, si se pide, sus costos. Úsala para un listado completo del maestro de artículos. Genera el informe en Defontana, como apretar "Generar" en Inventario › Mis Informes (no modifica datos), espera a que esté listo y lee su Excel: puede tardar varios minutos. Devuelve las columnas tal como las nombra el ERP.

| | |
|---|---|
| Dominio | inventario |
| Modo | lectura |
| Generación | angular-graphql |
| Pantalla | Inventario › Mis Informes |

### Entrada

| Parámetro | Tipo | Requerido | Descripción | Default / valores |
|---|---|---|---|---|
| `mostrarStockCero` | boolean | no | Incluir artículos con stock cero | default `false` |
| `mostrarCostos` | boolean | no | Incluir costos | default `false` |
| `bodegas` | array<string> | no | Bodegas por código o nombre (sin esto: todas). Incluye las que no son de venta, como producción; una bodega que no existe da error | — |
| `articulos` | array<string> | no | Códigos de artículo (sin esto: todos) | — |
| `articuloDesde` | string | no | Rango de códigos: desde (va con articuloHasta) | patrón `^[\w.\-/' ]{1,40}$` |
| `articuloHasta` | string | no | Rango de códigos: hasta (va con articuloDesde) | patrón `^[\w.\-/' ]{1,40}$` |
| `limite` | integer | no | Máximo de filas a devolver (1-5000). El servidor puede tener un tope menor (`--max-filas`, 500 por omisión): mira `limiteAplicado` | default `500`; 1–5000 |
| `desdeFila` | integer | no | Primera fila a devolver (0 = la primera). Para la página siguiente usa el `siguienteFila` de la respuesta anterior: se lee el mismo informe, sin generarlo de nuevo | default `0`; 0–500000 |
| `incluirSubtotales` | boolean | no | Incluir las filas de subtotal que el ERP intercala (p. ej. "Total Artículo …"). Por omisión se quitan y se cuentan en `subtotalesOmitidos` | default `false` |

### Salida

| Campo | Tipo | Siempre presente | Descripción |
|---|---|---|---|
| `filas` | array<object> | sí | Filas del informe, con las columnas del Excel del ERP |
| `columnas` | array<string> | sí | Columnas en el orden del informe |
| `totales` | array<object> | sí | Filas de total que el ERP pone al final del informe (p. ej. "Total"), aparte de `filas` para no sumarlas dos veces |
| `totalFilas` | number | sí | Filas de datos del informe completo (sin las de total ni los subtotales omitidos) |
| `desdeFila` | number | sí | Posición (0 = primera) de la primera fila devuelta |
| `siguienteFila` | number \| null | sí | Pasa este número como `desdeFila` para la página siguiente; null si no quedan filas |
| `limiteAplicado` | number | sí | Filas por página que se aplicaron: el menor entre `limite` y el tope del servidor |
| `subtotalesOmitidos` | number | sí | Filas de subtotal intercaladas que se quitaron del informe COMPLETO, no solo de esta página (0 si `incluirSubtotales`) |
| `truncado` | boolean | sí | true si la salida no trae todo: quedan filas (ver `siguienteFila`), se agotó el presupuesto de tamaño de la respuesta o sobraron filas de total |
| `informe` | string | sí | Tipo de informe según el ERP |

### Ejemplo

Todos los artículos con costos.

CLI (agrega `--entorno mock` para probar contra el Defontana simulado):

```bash
defontana-mcp inventario_informe_articulos --mostrarCostos
defontana-mcp run inventario_informe_articulos --json '{"mostrarCostos":true}'
```

MCP (`tools/call`):

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "inventario_informe_articulos",
    "arguments": {
      "mostrarCostos": true
    }
  }
}
```

## `inventario_informe_documentos`

**Informe de documentos de inventario**

Informe Documentos de inventario: cada movimiento (entradas, salidas, traspasos, ajustes) con sus líneas por artículo, entre dos fechas. Úsala para "¿a qué costo salió cada salida de este artículo?". Rango máximo: 366 días. Genera el informe en Defontana, como apretar "Generar" en Inventario › Mis Informes (no modifica datos), espera a que esté listo y lee su Excel: puede tardar varios minutos. Devuelve las columnas tal como las nombra el ERP.

| | |
|---|---|
| Dominio | inventario |
| Modo | lectura |
| Generación | angular-graphql |
| Pantalla | Inventario › Mis Informes |

### Entrada

| Parámetro | Tipo | Requerido | Descripción | Default / valores |
|---|---|---|---|---|
| `desde` | string | sí | Fecha inicial (AAAA-MM-DD) | patrón `^\d{4}-(0[1-9]\|1[0-2])-(0[1-9]\|[12]\d\|3[01])$` |
| `hasta` | string | sí | Fecha final (AAAA-MM-DD), máximo 366 días después | patrón `^\d{4}-(0[1-9]\|1[0-2])-(0[1-9]\|[12]\d\|3[01])$` |
| `estado` | string | no | Estado de los movimientos | default `TODOS`; uno de `TODOS`, `PENDIENTES`, `APROBADOS` |
| `mostrarNulos` | boolean | no | Incluir documentos nulos | default `false` |
| `excluirCostos` | boolean | no | Excluir los costos del informe | default `false` |
| `orden` | string | no | Orden del informe | default `FECHA`; uno de `FECHA`, `DOCUMENTO` |
| `bodegas` | array<string> | no | Bodegas por código o nombre (sin esto: todas). Incluye las que no son de venta, como producción; una bodega que no existe da error | — |
| `articulos` | array<string> | no | Códigos de artículo (sin esto: todos) | — |
| `articuloDesde` | string | no | Rango de códigos: desde (va con articuloHasta) | patrón `^[\w.\-/' ]{1,40}$` |
| `articuloHasta` | string | no | Rango de códigos: hasta (va con articuloDesde) | patrón `^[\w.\-/' ]{1,40}$` |
| `limite` | integer | no | Máximo de filas a devolver (1-5000). El servidor puede tener un tope menor (`--max-filas`, 500 por omisión): mira `limiteAplicado` | default `500`; 1–5000 |
| `desdeFila` | integer | no | Primera fila a devolver (0 = la primera). Para la página siguiente usa el `siguienteFila` de la respuesta anterior: se lee el mismo informe, sin generarlo de nuevo | default `0`; 0–500000 |
| `incluirSubtotales` | boolean | no | Incluir las filas de subtotal que el ERP intercala (p. ej. "Total Artículo …"). Por omisión se quitan y se cuentan en `subtotalesOmitidos` | default `false` |

### Salida

| Campo | Tipo | Siempre presente | Descripción |
|---|---|---|---|
| `filas` | array<object> | sí | Filas del informe, con las columnas del Excel del ERP |
| `columnas` | array<string> | sí | Columnas en el orden del informe |
| `totales` | array<object> | sí | Filas de total que el ERP pone al final del informe (p. ej. "Total"), aparte de `filas` para no sumarlas dos veces |
| `totalFilas` | number | sí | Filas de datos del informe completo (sin las de total ni los subtotales omitidos) |
| `desdeFila` | number | sí | Posición (0 = primera) de la primera fila devuelta |
| `siguienteFila` | number \| null | sí | Pasa este número como `desdeFila` para la página siguiente; null si no quedan filas |
| `limiteAplicado` | number | sí | Filas por página que se aplicaron: el menor entre `limite` y el tope del servidor |
| `subtotalesOmitidos` | number | sí | Filas de subtotal intercaladas que se quitaron del informe COMPLETO, no solo de esta página (0 si `incluirSubtotales`) |
| `truncado` | boolean | sí | true si la salida no trae todo: quedan filas (ver `siguienteFila`), se agotó el presupuesto de tamaño de la respuesta o sobraron filas de total |
| `informe` | string | sí | Tipo de informe según el ERP |

### Ejemplo

Movimientos de un artículo en septiembre.

CLI (agrega `--entorno mock` para probar contra el Defontana simulado):

```bash
defontana-mcp run inventario_informe_documentos --json '{"desde":"2026-09-01","hasta":"2026-09-30","articulos":["ART-0001"]}'
```

MCP (`tools/call`):

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "inventario_informe_documentos",
    "arguments": {
      "desde": "2026-09-01",
      "hasta": "2026-09-30",
      "articulos": [
        "ART-0001"
      ]
    }
  }
}
```

## `inventario_informe_inventario`

**Informe de inventario (stock valorizado)**

Informe Inventario: stock por artículo (y bodega o lote), valorizado si se pide. Úsala para "¿cuánto inventario tengo y cuánto vale?". Para un artículo puntual es más rápida inventario_consultar_stock. Genera el informe en Defontana, como apretar "Generar" en Inventario › Mis Informes (no modifica datos), espera a que esté listo y lee su Excel: puede tardar varios minutos. Devuelve las columnas tal como las nombra el ERP.

| | |
|---|---|
| Dominio | inventario |
| Modo | lectura |
| Generación | angular-graphql |
| Pantalla | Inventario › Mis Informes |

### Entrada

| Parámetro | Tipo | Requerido | Descripción | Default / valores |
|---|---|---|---|---|
| `modalidad` | string | no | Saldo de inventario o planilla de toma | default `SALDO_INVENTARIO`; uno de `SALDO_INVENTARIO`, `TOMA_INVENTARIO` |
| `agrupamiento` | string | no | Agrupar por bodega o por lotes | default `BODEGA`; uno de `BODEGA`, `LOTES` |
| `nivel` | string | no | RESUMIDO o DETALLADO | default `RESUMIDO`; uno de `RESUMIDO`, `DETALLADO` |
| `mostrarStockCero` | boolean | no | Incluir artículos con stock cero | default `false` |
| `mostrarValorizacion` | boolean | no | Incluir la valorización | default `true` |
| `estadoArticulo` | string | no | Artículos activos, inactivos o todos | default `TODOS`; uno de `TODOS`, `ACTIVOS`, `INACTIVOS` |
| `bodegas` | array<string> | no | Bodegas por código o nombre (sin esto: todas). Incluye las que no son de venta, como producción; una bodega que no existe da error | — |
| `articulos` | array<string> | no | Códigos de artículo (sin esto: todos) | — |
| `articuloDesde` | string | no | Rango de códigos: desde (va con articuloHasta) | patrón `^[\w.\-/' ]{1,40}$` |
| `articuloHasta` | string | no | Rango de códigos: hasta (va con articuloDesde) | patrón `^[\w.\-/' ]{1,40}$` |
| `limite` | integer | no | Máximo de filas a devolver (1-5000). El servidor puede tener un tope menor (`--max-filas`, 500 por omisión): mira `limiteAplicado` | default `500`; 1–5000 |
| `desdeFila` | integer | no | Primera fila a devolver (0 = la primera). Para la página siguiente usa el `siguienteFila` de la respuesta anterior: se lee el mismo informe, sin generarlo de nuevo | default `0`; 0–500000 |
| `incluirSubtotales` | boolean | no | Incluir las filas de subtotal que el ERP intercala (p. ej. "Total Artículo …"). Por omisión se quitan y se cuentan en `subtotalesOmitidos` | default `false` |

### Salida

| Campo | Tipo | Siempre presente | Descripción |
|---|---|---|---|
| `filas` | array<object> | sí | Filas del informe, con las columnas del Excel del ERP |
| `columnas` | array<string> | sí | Columnas en el orden del informe |
| `totales` | array<object> | sí | Filas de total que el ERP pone al final del informe (p. ej. "Total"), aparte de `filas` para no sumarlas dos veces |
| `totalFilas` | number | sí | Filas de datos del informe completo (sin las de total ni los subtotales omitidos) |
| `desdeFila` | number | sí | Posición (0 = primera) de la primera fila devuelta |
| `siguienteFila` | number \| null | sí | Pasa este número como `desdeFila` para la página siguiente; null si no quedan filas |
| `limiteAplicado` | number | sí | Filas por página que se aplicaron: el menor entre `limite` y el tope del servidor |
| `subtotalesOmitidos` | number | sí | Filas de subtotal intercaladas que se quitaron del informe COMPLETO, no solo de esta página (0 si `incluirSubtotales`) |
| `truncado` | boolean | sí | true si la salida no trae todo: quedan filas (ver `siguienteFila`), se agotó el presupuesto de tamaño de la respuesta o sobraron filas de total |
| `informe` | string | sí | Tipo de informe según el ERP |

### Ejemplo

Inventario valorizado de todas las bodegas.

CLI (agrega `--entorno mock` para probar contra el Defontana simulado):

```bash
defontana-mcp inventario_informe_inventario --mostrarValorizacion
defontana-mcp run inventario_informe_inventario --json '{"mostrarValorizacion":true}'
```

MCP (`tools/call`):

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "inventario_informe_inventario",
    "arguments": {
      "mostrarValorizacion": true
    }
  }
}
```

## `inventario_informe_lotes`

**Informe de lotes**

Informe Lotes y series, en su variante de lotes: stock y movimientos por lote. Úsala para "¿qué lotes tengo de este artículo?". La variante de series todavía no está verificada contra el ERP. Genera el informe en Defontana, como apretar "Generar" en Inventario › Mis Informes (no modifica datos), espera a que esté listo y lee su Excel: puede tardar varios minutos. Devuelve las columnas tal como las nombra el ERP.

| | |
|---|---|
| Dominio | inventario |
| Modo | lectura |
| Generación | angular-graphql |
| Pantalla | Inventario › Mis Informes |

### Entrada

| Parámetro | Tipo | Requerido | Descripción | Default / valores |
|---|---|---|---|---|
| `desde` | string | no | Fecha inicial (AAAA-MM-DD), opcional | patrón `^\d{4}-(0[1-9]\|1[0-2])-(0[1-9]\|[12]\d\|3[01])$` |
| `hasta` | string | no | Fecha final (AAAA-MM-DD), opcional | patrón `^\d{4}-(0[1-9]\|1[0-2])-(0[1-9]\|[12]\d\|3[01])$` |
| `bodegas` | array<string> | no | Bodegas por código o nombre (sin esto: todas). Incluye las que no son de venta, como producción; una bodega que no existe da error | — |
| `articulos` | array<string> | no | Códigos de artículo (sin esto: todos) | — |
| `articuloDesde` | string | no | Rango de códigos: desde (va con articuloHasta) | patrón `^[\w.\-/' ]{1,40}$` |
| `articuloHasta` | string | no | Rango de códigos: hasta (va con articuloDesde) | patrón `^[\w.\-/' ]{1,40}$` |
| `limite` | integer | no | Máximo de filas a devolver (1-5000). El servidor puede tener un tope menor (`--max-filas`, 500 por omisión): mira `limiteAplicado` | default `500`; 1–5000 |
| `desdeFila` | integer | no | Primera fila a devolver (0 = la primera). Para la página siguiente usa el `siguienteFila` de la respuesta anterior: se lee el mismo informe, sin generarlo de nuevo | default `0`; 0–500000 |
| `incluirSubtotales` | boolean | no | Incluir las filas de subtotal que el ERP intercala (p. ej. "Total Artículo …"). Por omisión se quitan y se cuentan en `subtotalesOmitidos` | default `false` |

### Salida

| Campo | Tipo | Siempre presente | Descripción |
|---|---|---|---|
| `filas` | array<object> | sí | Filas del informe, con las columnas del Excel del ERP |
| `columnas` | array<string> | sí | Columnas en el orden del informe |
| `totales` | array<object> | sí | Filas de total que el ERP pone al final del informe (p. ej. "Total"), aparte de `filas` para no sumarlas dos veces |
| `totalFilas` | number | sí | Filas de datos del informe completo (sin las de total ni los subtotales omitidos) |
| `desdeFila` | number | sí | Posición (0 = primera) de la primera fila devuelta |
| `siguienteFila` | number \| null | sí | Pasa este número como `desdeFila` para la página siguiente; null si no quedan filas |
| `limiteAplicado` | number | sí | Filas por página que se aplicaron: el menor entre `limite` y el tope del servidor |
| `subtotalesOmitidos` | number | sí | Filas de subtotal intercaladas que se quitaron del informe COMPLETO, no solo de esta página (0 si `incluirSubtotales`) |
| `truncado` | boolean | sí | true si la salida no trae todo: quedan filas (ver `siguienteFila`), se agotó el presupuesto de tamaño de la respuesta o sobraron filas de total |
| `informe` | string | sí | Tipo de informe según el ERP |

### Ejemplo

Lotes de un artículo.

CLI (agrega `--entorno mock` para probar contra el Defontana simulado):

```bash
defontana-mcp run inventario_informe_lotes --json '{"articulos":["ART-0001"]}'
```

MCP (`tools/call`):

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "inventario_informe_lotes",
    "arguments": {
      "articulos": [
        "ART-0001"
      ]
    }
  }
}
```

## `inventario_informe_mayor_auxiliar`

**Informe Mayor Auxiliar de inventario**

Mayor Auxiliar de inventario: por artículo, saldo anterior, entradas, salidas y saldo del período, en cantidad y en valor, con el costo unitario (PMP). Úsala para "¿cuánto salió de cada artículo en el trimestre y a qué costo?". Rango máximo: 366 días. Genera el informe en Defontana, como apretar "Generar" en Inventario › Mis Informes (no modifica datos), espera a que esté listo y lee su Excel: puede tardar varios minutos. Devuelve las columnas tal como las nombra el ERP.

| | |
|---|---|
| Dominio | inventario |
| Modo | lectura |
| Generación | angular-graphql |
| Pantalla | Inventario › Mis Informes |

### Entrada

| Parámetro | Tipo | Requerido | Descripción | Default / valores |
|---|---|---|---|---|
| `desde` | string | sí | Fecha inicial (AAAA-MM-DD) | patrón `^\d{4}-(0[1-9]\|1[0-2])-(0[1-9]\|[12]\d\|3[01])$` |
| `hasta` | string | sí | Fecha final (AAAA-MM-DD), máximo 366 días después | patrón `^\d{4}-(0[1-9]\|1[0-2])-(0[1-9]\|[12]\d\|3[01])$` |
| `nivel` | string | no | RESUMIDO (un total por artículo) o DETALLADO | default `RESUMIDO`; uno de `RESUMIDO`, `DETALLADO` |
| `omitirSinMovimiento` | boolean | no | Omitir artículos sin movimiento en el período | default `false` |
| `bodegas` | array<string> | no | Bodegas por código o nombre (sin esto: todas). Incluye las que no son de venta, como producción; una bodega que no existe da error | — |
| `articulos` | array<string> | no | Códigos de artículo (sin esto: todos) | — |
| `articuloDesde` | string | no | Rango de códigos: desde (va con articuloHasta) | patrón `^[\w.\-/' ]{1,40}$` |
| `articuloHasta` | string | no | Rango de códigos: hasta (va con articuloDesde) | patrón `^[\w.\-/' ]{1,40}$` |
| `limite` | integer | no | Máximo de filas a devolver (1-5000). El servidor puede tener un tope menor (`--max-filas`, 500 por omisión): mira `limiteAplicado` | default `500`; 1–5000 |
| `desdeFila` | integer | no | Primera fila a devolver (0 = la primera). Para la página siguiente usa el `siguienteFila` de la respuesta anterior: se lee el mismo informe, sin generarlo de nuevo | default `0`; 0–500000 |
| `incluirSubtotales` | boolean | no | Incluir las filas de subtotal que el ERP intercala (p. ej. "Total Artículo …"). Por omisión se quitan y se cuentan en `subtotalesOmitidos` | default `false` |

### Salida

| Campo | Tipo | Siempre presente | Descripción |
|---|---|---|---|
| `filas` | array<object> | sí | Filas del informe, con las columnas del Excel del ERP |
| `columnas` | array<string> | sí | Columnas en el orden del informe |
| `totales` | array<object> | sí | Filas de total que el ERP pone al final del informe (p. ej. "Total"), aparte de `filas` para no sumarlas dos veces |
| `totalFilas` | number | sí | Filas de datos del informe completo (sin las de total ni los subtotales omitidos) |
| `desdeFila` | number | sí | Posición (0 = primera) de la primera fila devuelta |
| `siguienteFila` | number \| null | sí | Pasa este número como `desdeFila` para la página siguiente; null si no quedan filas |
| `limiteAplicado` | number | sí | Filas por página que se aplicaron: el menor entre `limite` y el tope del servidor |
| `subtotalesOmitidos` | number | sí | Filas de subtotal intercaladas que se quitaron del informe COMPLETO, no solo de esta página (0 si `incluirSubtotales`) |
| `truncado` | boolean | sí | true si la salida no trae todo: quedan filas (ver `siguienteFila`), se agotó el presupuesto de tamaño de la respuesta o sobraron filas de total |
| `informe` | string | sí | Tipo de informe según el ERP |

### Ejemplo

Mayor Auxiliar del tercer trimestre.

CLI (agrega `--entorno mock` para probar contra el Defontana simulado):

```bash
defontana-mcp inventario_informe_mayor_auxiliar --desde 2026-07-01 --hasta 2026-09-30
defontana-mcp run inventario_informe_mayor_auxiliar --json '{"desde":"2026-07-01","hasta":"2026-09-30"}'
```

MCP (`tools/call`):

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "inventario_informe_mayor_auxiliar",
    "arguments": {
      "desde": "2026-07-01",
      "hasta": "2026-09-30"
    }
  }
}
```

## `inventario_informe_reposicion`

**Informe de reposición (bajo stock)**

Informe Reposición por bajo stock, según el saldo actual: qué artículos hay que reponer. Úsala para "¿qué tengo que comprar?". Es la única variante verificada contra el ERP (bajo stock, saldo actual). Genera el informe en Defontana, como apretar "Generar" en Inventario › Mis Informes (no modifica datos), espera a que esté listo y lee su Excel: puede tardar varios minutos. Devuelve las columnas tal como las nombra el ERP.

| | |
|---|---|
| Dominio | inventario |
| Modo | lectura |
| Generación | angular-graphql |
| Pantalla | Inventario › Mis Informes |

### Entrada

| Parámetro | Tipo | Requerido | Descripción | Default / valores |
|---|---|---|---|---|
| `hasta` | string | sí | Fecha de corte (AAAA-MM-DD) | patrón `^\d{4}-(0[1-9]\|1[0-2])-(0[1-9]\|[12]\d\|3[01])$` |
| `desde` | string | no | Fecha inicial (AAAA-MM-DD), opcional | patrón `^\d{4}-(0[1-9]\|1[0-2])-(0[1-9]\|[12]\d\|3[01])$` |
| `articulos` | array<string> | no | Códigos de artículo (sin esto: todos) | — |
| `articuloDesde` | string | no | Rango de códigos: desde (va con articuloHasta) | patrón `^[\w.\-/' ]{1,40}$` |
| `articuloHasta` | string | no | Rango de códigos: hasta (va con articuloDesde) | patrón `^[\w.\-/' ]{1,40}$` |
| `limite` | integer | no | Máximo de filas a devolver (1-5000). El servidor puede tener un tope menor (`--max-filas`, 500 por omisión): mira `limiteAplicado` | default `500`; 1–5000 |
| `desdeFila` | integer | no | Primera fila a devolver (0 = la primera). Para la página siguiente usa el `siguienteFila` de la respuesta anterior: se lee el mismo informe, sin generarlo de nuevo | default `0`; 0–500000 |
| `incluirSubtotales` | boolean | no | Incluir las filas de subtotal que el ERP intercala (p. ej. "Total Artículo …"). Por omisión se quitan y se cuentan en `subtotalesOmitidos` | default `false` |

### Salida

| Campo | Tipo | Siempre presente | Descripción |
|---|---|---|---|
| `filas` | array<object> | sí | Filas del informe, con las columnas del Excel del ERP |
| `columnas` | array<string> | sí | Columnas en el orden del informe |
| `totales` | array<object> | sí | Filas de total que el ERP pone al final del informe (p. ej. "Total"), aparte de `filas` para no sumarlas dos veces |
| `totalFilas` | number | sí | Filas de datos del informe completo (sin las de total ni los subtotales omitidos) |
| `desdeFila` | number | sí | Posición (0 = primera) de la primera fila devuelta |
| `siguienteFila` | number \| null | sí | Pasa este número como `desdeFila` para la página siguiente; null si no quedan filas |
| `limiteAplicado` | number | sí | Filas por página que se aplicaron: el menor entre `limite` y el tope del servidor |
| `subtotalesOmitidos` | number | sí | Filas de subtotal intercaladas que se quitaron del informe COMPLETO, no solo de esta página (0 si `incluirSubtotales`) |
| `truncado` | boolean | sí | true si la salida no trae todo: quedan filas (ver `siguienteFila`), se agotó el presupuesto de tamaño de la respuesta o sobraron filas de total |
| `informe` | string | sí | Tipo de informe según el ERP |

### Ejemplo

Qué reponer al cierre de septiembre.

CLI (agrega `--entorno mock` para probar contra el Defontana simulado):

```bash
defontana-mcp inventario_informe_reposicion --hasta 2026-09-30
defontana-mcp run inventario_informe_reposicion --json '{"hasta":"2026-09-30"}'
```

MCP (`tools/call`):

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "inventario_informe_reposicion",
    "arguments": {
      "hasta": "2026-09-30"
    }
  }
}
```

## `inventario_informe_sobre_stock`

**Informe de sobre stock**

Informe Sobre Stock: artículos con más stock que su consumo de los últimos meses. Úsala para "¿de qué tengo de más?". Genera el informe en Defontana, como apretar "Generar" en Inventario › Mis Informes (no modifica datos), espera a que esté listo y lee su Excel: puede tardar varios minutos. Devuelve las columnas tal como las nombra el ERP.

| | |
|---|---|
| Dominio | inventario |
| Modo | lectura |
| Generación | angular-graphql |
| Pantalla | Inventario › Mis Informes |

### Entrada

| Parámetro | Tipo | Requerido | Descripción | Default / valores |
|---|---|---|---|---|
| `meses` | integer | no | Meses de consumo a considerar (si no, el valor del ERP) | 1–36 |
| `articulos` | array<string> | no | Códigos de artículo (sin esto: todos) | — |
| `articuloDesde` | string | no | Rango de códigos: desde (va con articuloHasta) | patrón `^[\w.\-/' ]{1,40}$` |
| `articuloHasta` | string | no | Rango de códigos: hasta (va con articuloDesde) | patrón `^[\w.\-/' ]{1,40}$` |
| `limite` | integer | no | Máximo de filas a devolver (1-5000). El servidor puede tener un tope menor (`--max-filas`, 500 por omisión): mira `limiteAplicado` | default `500`; 1–5000 |
| `desdeFila` | integer | no | Primera fila a devolver (0 = la primera). Para la página siguiente usa el `siguienteFila` de la respuesta anterior: se lee el mismo informe, sin generarlo de nuevo | default `0`; 0–500000 |
| `incluirSubtotales` | boolean | no | Incluir las filas de subtotal que el ERP intercala (p. ej. "Total Artículo …"). Por omisión se quitan y se cuentan en `subtotalesOmitidos` | default `false` |

### Salida

| Campo | Tipo | Siempre presente | Descripción |
|---|---|---|---|
| `filas` | array<object> | sí | Filas del informe, con las columnas del Excel del ERP |
| `columnas` | array<string> | sí | Columnas en el orden del informe |
| `totales` | array<object> | sí | Filas de total que el ERP pone al final del informe (p. ej. "Total"), aparte de `filas` para no sumarlas dos veces |
| `totalFilas` | number | sí | Filas de datos del informe completo (sin las de total ni los subtotales omitidos) |
| `desdeFila` | number | sí | Posición (0 = primera) de la primera fila devuelta |
| `siguienteFila` | number \| null | sí | Pasa este número como `desdeFila` para la página siguiente; null si no quedan filas |
| `limiteAplicado` | number | sí | Filas por página que se aplicaron: el menor entre `limite` y el tope del servidor |
| `subtotalesOmitidos` | number | sí | Filas de subtotal intercaladas que se quitaron del informe COMPLETO, no solo de esta página (0 si `incluirSubtotales`) |
| `truncado` | boolean | sí | true si la salida no trae todo: quedan filas (ver `siguienteFila`), se agotó el presupuesto de tamaño de la respuesta o sobraron filas de total |
| `informe` | string | sí | Tipo de informe según el ERP |

### Ejemplo

Sobre stock contra el consumo de seis meses.

CLI (agrega `--entorno mock` para probar contra el Defontana simulado):

```bash
defontana-mcp inventario_informe_sobre_stock --meses 6
defontana-mcp run inventario_informe_sobre_stock --json '{"meses":6}'
```

MCP (`tools/call`):

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "inventario_informe_sobre_stock",
    "arguments": {
      "meses": 6
    }
  }
}
```

## `inventario_informe_stock_inmovil`

**Informe de stock inmóvil**

Informe Stock Inmóvil: artículos que no tuvieron ventas (o compras) en un período, con su stock (el ERP también lista los que tienen stock 0). Úsala para "¿qué tengo parado en bodega desde enero?". Rango máximo: 366 días. El ERP calcula este stock a su manera y en algunos artículos no coincide con el informe de inventario: para cuánto stock hay, usa inventario_informe_inventario. Genera el informe en Defontana, como apretar "Generar" en Inventario › Mis Informes (no modifica datos), espera a que esté listo y lee su Excel: puede tardar varios minutos. Devuelve las columnas tal como las nombra el ERP.

| | |
|---|---|
| Dominio | inventario |
| Modo | lectura |
| Generación | angular-graphql |
| Pantalla | Inventario › Mis Informes |

### Entrada

| Parámetro | Tipo | Requerido | Descripción | Default / valores |
|---|---|---|---|---|
| `desde` | string | sí | Fecha inicial (AAAA-MM-DD) | patrón `^\d{4}-(0[1-9]\|1[0-2])-(0[1-9]\|[12]\d\|3[01])$` |
| `hasta` | string | sí | Fecha final (AAAA-MM-DD), máximo 366 días después | patrón `^\d{4}-(0[1-9]\|1[0-2])-(0[1-9]\|[12]\d\|3[01])$` |
| `criterio` | string | no | Inmóvil por falta de ventas o de compras | default `VENTAS`; uno de `VENTAS`, `COMPRAS` |
| `bodegas` | array<string> | no | Bodegas por código o nombre (sin esto: todas). Incluye las que no son de venta, como producción; una bodega que no existe da error | — |
| `articulos` | array<string> | no | Códigos de artículo (sin esto: todos) | — |
| `articuloDesde` | string | no | Rango de códigos: desde (va con articuloHasta) | patrón `^[\w.\-/' ]{1,40}$` |
| `articuloHasta` | string | no | Rango de códigos: hasta (va con articuloDesde) | patrón `^[\w.\-/' ]{1,40}$` |
| `limite` | integer | no | Máximo de filas a devolver (1-5000). El servidor puede tener un tope menor (`--max-filas`, 500 por omisión): mira `limiteAplicado` | default `500`; 1–5000 |
| `desdeFila` | integer | no | Primera fila a devolver (0 = la primera). Para la página siguiente usa el `siguienteFila` de la respuesta anterior: se lee el mismo informe, sin generarlo de nuevo | default `0`; 0–500000 |
| `incluirSubtotales` | boolean | no | Incluir las filas de subtotal que el ERP intercala (p. ej. "Total Artículo …"). Por omisión se quitan y se cuentan en `subtotalesOmitidos` | default `false` |

### Salida

| Campo | Tipo | Siempre presente | Descripción |
|---|---|---|---|
| `filas` | array<object> | sí | Filas del informe, con las columnas del Excel del ERP |
| `columnas` | array<string> | sí | Columnas en el orden del informe |
| `totales` | array<object> | sí | Filas de total que el ERP pone al final del informe (p. ej. "Total"), aparte de `filas` para no sumarlas dos veces |
| `totalFilas` | number | sí | Filas de datos del informe completo (sin las de total ni los subtotales omitidos) |
| `desdeFila` | number | sí | Posición (0 = primera) de la primera fila devuelta |
| `siguienteFila` | number \| null | sí | Pasa este número como `desdeFila` para la página siguiente; null si no quedan filas |
| `limiteAplicado` | number | sí | Filas por página que se aplicaron: el menor entre `limite` y el tope del servidor |
| `subtotalesOmitidos` | number | sí | Filas de subtotal intercaladas que se quitaron del informe COMPLETO, no solo de esta página (0 si `incluirSubtotales`) |
| `truncado` | boolean | sí | true si la salida no trae todo: quedan filas (ver `siguienteFila`), se agotó el presupuesto de tamaño de la respuesta o sobraron filas de total |
| `informe` | string | sí | Tipo de informe según el ERP |

### Ejemplo

Lo que no se vendió en lo que va del año.

CLI (agrega `--entorno mock` para probar contra el Defontana simulado):

```bash
defontana-mcp inventario_informe_stock_inmovil --desde 2026-01-01 --hasta 2026-09-30
defontana-mcp run inventario_informe_stock_inmovil --json '{"desde":"2026-01-01","hasta":"2026-09-30"}'
```

MCP (`tools/call`):

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "inventario_informe_stock_inmovil",
    "arguments": {
      "desde": "2026-01-01",
      "hasta": "2026-09-30"
    }
  }
}
```

## `inventario_listar_movimientos`

**Listar movimientos de inventario**

Documentos de inventario (partes de entrada, guías, traspasos, consumos de producción, ajustes) entre dos fechas, de más nuevo a más antiguo. Rango máximo: 92 días. Úsala para "¿qué entró a bodega en septiembre?". Con `tipo` filtra por el nombre del tipo de documento (parte del texto). Solo lectura. Si hay más documentos que el límite, marca `truncado: true`.

| | |
|---|---|
| Dominio | inventario |
| Modo | lectura |
| Generación | angular-graphql |
| Pantalla | Inventario › Listado de Documentos |

### Entrada

| Parámetro | Tipo | Requerido | Descripción | Default / valores |
|---|---|---|---|---|
| `desde` | string | sí | Fecha inicial (AAAA-MM-DD), inclusive | patrón `^\d{4}-(0[1-9]\|1[0-2])-(0[1-9]\|[12]\d\|3[01])$` |
| `hasta` | string | sí | Fecha final (AAAA-MM-DD), inclusive; máximo 92 días después de desde | patrón `^\d{4}-(0[1-9]\|1[0-2])-(0[1-9]\|[12]\d\|3[01])$` |
| `tipo` | string | no | Parte del nombre del tipo de documento, p. ej. 'entrada' o 'traspaso' | largo 2–60 |
| `limite` | integer | no | Máximo de documentos a devolver (1-5000) | default `500`; 1–5000 |

### Salida

| Campo | Tipo | Siempre presente | Descripción |
|---|---|---|---|
| `movimientos` | array<object> | sí | Un documento por fila, de más nuevo a más antiguo |
| `total` | number | sí | Documentos que informa el ERP para el rango (antes de filtrar por tipo) |
| `truncado` | boolean | sí | true si había más documentos que el límite |

### Ejemplo

Partes de entrada de septiembre.

CLI (agrega `--entorno mock` para probar contra el Defontana simulado):

```bash
defontana-mcp inventario_listar_movimientos --desde 2026-09-01 --hasta 2026-09-30 --tipo entrada
defontana-mcp run inventario_listar_movimientos --json '{"desde":"2026-09-01","hasta":"2026-09-30","tipo":"entrada"}'
```

MCP (`tools/call`):

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "inventario_listar_movimientos",
    "arguments": {
      "desde": "2026-09-01",
      "hasta": "2026-09-30",
      "tipo": "entrada"
    }
  }
}
```

## `inventario_listar_pendientes_recepcion`

**Listar OC pendientes de recepción**

Líneas de órdenes de compra que faltan por recibir, de hasta 100 artículos: OC, proveedor, fecha esperada y saldo. Úsala para "¿qué viene en camino de los pernos y cuándo llega?". El ERP no permite pedir todos los pendientes de una vez: hace una consulta por artículo (puede tardar con muchos códigos). Solo lectura. Por defecto omite líneas con saldo cero.

| | |
|---|---|
| Dominio | inventario |
| Modo | lectura |
| Generación | angular-graphql |
| Pantalla | Compras › Orden de Compra › Mis Documentos |

### Entrada

| Parámetro | Tipo | Requerido | Descripción | Default / valores |
|---|---|---|---|---|
| `codigos` | array<string> | sí | Códigos de artículo (1 a 100) | — |
| `hasta` | string | no | Solo líneas con recepción esperada hasta esta fecha (AAAA-MM-DD) | patrón `^\d{4}-(0[1-9]\|1[0-2])-(0[1-9]\|[12]\d\|3[01])$` |
| `incluirSaldoCero` | boolean | no | Incluir líneas ya recibidas por completo | default `false` |
| `limite` | integer | no | Máximo de líneas a devolver (1-5000) | default `500`; 1–5000 |

### Salida

| Campo | Tipo | Siempre presente | Descripción |
|---|---|---|---|
| `lineas` | array<object> | sí | Una fila por línea de OC pendiente, agrupadas por artículo en el orden pedido |
| `totalPorRecibir` | number | sí | Suma del saldo por recibir de las líneas devueltas |
| `truncado` | boolean | sí | true si había más líneas que el límite |

### Ejemplo

Qué viene en camino de dos artículos.

CLI (agrega `--entorno mock` para probar contra el Defontana simulado):

```bash
defontana-mcp run inventario_listar_pendientes_recepcion --json '{"codigos":["ART-0001","ART-0004"]}'
```

MCP (`tools/call`):

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "inventario_listar_pendientes_recepcion",
    "arguments": {
      "codigos": [
        "ART-0001",
        "ART-0004"
      ]
    }
  }
}
```

## `ventas_buscar_clientes`

**Buscar clientes**

Busca clientes por código, RUT o parte del nombre (sin importar tildes ni mayúsculas) y devuelve código, nombre y RUT. Úsala para "¿cuál es el código de la ferretería Los Andes?" o para saber qué cliente es un RUT. Si el texto es un código o un RUT exacto devuelve solo ese cliente; si no, todos los nombres que contienen todas las palabras. El ERP no filtra clientes por texto: recorre la cartera completa (puede tardar con muchos clientes). Solo lectura.

| | |
|---|---|
| Dominio | ventas |
| Modo | lectura |
| Generación | angular-graphql |
| Pantalla | Inventario › Listado de Documentos |

### Entrada

| Parámetro | Tipo | Requerido | Descripción | Default / valores |
|---|---|---|---|---|
| `texto` | string | sí | Código, RUT o parte del nombre del cliente (sin importar tildes ni mayúsculas) | largo 2–100 |
| `limite` | integer | no | Máximo de clientes a devolver (1-200) | default `20`; 1–200 |

### Salida

| Campo | Tipo | Siempre presente | Descripción |
|---|---|---|---|
| `clientes` | array<object> | sí | Clientes que calzan, en el orden del ERP |
| `totalCoincidencias` | number | sí | Cuántos clientes calzan en total (puede ser más que los devueltos) |
| `truncado` | boolean | sí | true si había más coincidencias que el límite |
| `carteraIncompleta` | boolean | sí | true si la cartera tenía más de 20000 clientes y no se leyó entera: puede faltar alguno |

### Ejemplo

Clientes cuyo nombre contiene "los andes".

CLI (agrega `--entorno mock` para probar contra el Defontana simulado):

```bash
defontana-mcp ventas_buscar_clientes --texto 'los andes'
defontana-mcp run ventas_buscar_clientes --json '{"texto":"los andes"}'
```

MCP (`tools/call`):

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "ventas_buscar_clientes",
    "arguments": {
      "texto": "los andes"
    }
  }
}
```

## `ventas_listar_cotizaciones`

**Listar cotizaciones**

Cotizaciones emitidas en un período (por defecto, los últimos 90 días), con estado (pendiente, aceptada, rechazada), cliente, vendedor, vencimiento, monto y el pedido en que se convirtieron. Filtra por estado, cliente (código, RUT o nombre) y solo vencidas. Con `conLineas` trae también los artículos cotizados en cada una (una consulta por cotización; hasta 200). Úsala para "¿qué cotizaciones siguen abiertas?", "¿cuáles vencen esta semana?", "¿cuántas se convirtieron en pedido?" o "¿qué artículos le he cotizado a tal cliente?". Los montos son BRUTOS (con impuestos), tal como los muestra el listado del ERP, y van en su moneda (`moneda`): los totales se separan por moneda, nunca se suman monedas distintas. Solo lectura.

| | |
|---|---|
| Dominio | ventas |
| Modo | lectura |
| Generación | angular-graphql |
| Pantalla | Ventas › Cotizaciones › Listado de Documentos |

### Entrada

| Parámetro | Tipo | Requerido | Descripción | Default / valores |
|---|---|---|---|---|
| `desde` | string | no | Desde esta fecha de emisión (AAAA-MM-DD). Por defecto, 90 días antes de `hasta` | patrón `^\d{4}-(0[1-9]\|1[0-2])-(0[1-9]\|[12]\d\|3[01])$` |
| `hasta` | string | no | Hasta esta fecha de emisión (AAAA-MM-DD). Por defecto, hoy | patrón `^\d{4}-(0[1-9]\|1[0-2])-(0[1-9]\|[12]\d\|3[01])$` |
| `estado` | string | no | Filtra por estado | default `todas`; uno de `todas`, `pendientes`, `aceptadas`, `rechazadas` |
| `cliente` | string | no | Código, RUT o parte del nombre del cliente (sin importar tildes ni mayúsculas) | largo 2–100 |
| `soloVencidas` | boolean | no | Solo cotizaciones pendientes cuyo vencimiento ya pasó | default `false` |
| `conLineas` | boolean | no | Traer los artículos de cada cotización devuelta (una consulta por cotización; hasta 200) | default `false` |
| `limite` | integer | no | Máximo de cotizaciones a devolver (1-2000) | default `200`; 1–2000 |

### Salida

| Campo | Tipo | Siempre presente | Descripción |
|---|---|---|---|
| `desde` | string | sí | Inicio del período consultado |
| `hasta` | string | sí | Fin del período consultado |
| `cotizaciones` | array<object> | sí | De la más nueva a la más vieja |
| `resumen` | object | sí | Conteos sobre TODAS las cotizaciones del período que pasan los filtros (no solo las devueltas) |
| `totalesPorMoneda` | array<object> | sí | Suma de montos BRUTOS por moneda (nunca se suman monedas distintas), sobre todas las que pasan los filtros |
| `totalFilas` | number | sí | Cotizaciones que pasan los filtros |
| `limiteAplicado` | boolean | sí | true si había más que el límite (o, con `conLineas`, más de 200) y se devolvieron solo las primeras |
| `periodoIncompleto` | boolean | sí | true si se alcanzó el tope de páginas antes de llegar a `desde`: pueden faltar las más viejas |
| `filasSinFecha` | number | sí | Cotizaciones sin fecha de emisión legible: no se pueden ubicar en el período y no se incluyen |
| `cotizacionesSinLineas` | number | no | Con `conLineas`: cotizaciones cuyo detalle no entregó el ERP (`lineasNoDisponibles`) |
| `candidatosCliente` | array<object> | no | Si `cliente` calzó con varios clientes: los candidatos. No se listó nada; repite con el código |

### Ejemplo

Cotizaciones abiertas de los últimos 90 días.

CLI (agrega `--entorno mock` para probar contra el Defontana simulado):

```bash
defontana-mcp ventas_listar_cotizaciones --estado pendientes
defontana-mcp run ventas_listar_cotizaciones --json '{"estado":"pendientes"}'
```

MCP (`tools/call`):

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "ventas_listar_cotizaciones",
    "arguments": {
      "estado": "pendientes"
    }
  }
}
```

## `ventas_listar_pedidos`

**Listar pedidos de venta**

Pedidos de venta (notas de venta u OV) de un período (por defecto, los últimos 12 meses), con cliente, vendedor, estado, monto y los documentos (facturas, prestaciones) que los facturaron; con `conLineas` (por defecto) trae cada línea con lo pedido, despachado, facturado, lo que falta despachar y facturar, y la fecha de entrega. Por defecto solo los pedidos en curso (aprobados o con despacho parcial); `estado` elige otros. Los anulados no se incluyen salvo que se pidan. Úsala para "¿qué pedidos faltan por despachar?", "¿qué le debo entregar a tal cliente?" o "¿con qué factura salió tal pedido?". Para saber si el stock y las compras alcanzan para cumplirlos, usa ventas_pedidos_en_riesgo. Los montos son BRUTOS (con impuestos), tal como los muestra el listado del ERP, y van en su moneda (`moneda`): los totales se separan por moneda, nunca se suman monedas distintas. Solo lectura.

| | |
|---|---|
| Dominio | ventas |
| Modo | lectura |
| Generación | angular-graphql |
| Pantalla | Ventas › Pedidos › Listado de Documentos |

### Entrada

| Parámetro | Tipo | Requerido | Descripción | Default / valores |
|---|---|---|---|---|
| `desde` | string | no | Desde esta fecha del pedido (AAAA-MM-DD). Por defecto, 12 meses antes de `hasta` | patrón `^\d{4}-(0[1-9]\|1[0-2])-(0[1-9]\|[12]\d\|3[01])$` |
| `hasta` | string | no | Hasta esta fecha del pedido (AAAA-MM-DD). Por defecto, hoy | patrón `^\d{4}-(0[1-9]\|1[0-2])-(0[1-9]\|[12]\d\|3[01])$` |
| `estado` | string | no | en_curso: aprobados o con despacho parcial; por_aprobar; completados; anulados; todos (sin anulados, salvo incluirAnulados) | default `en_curso`; uno de `en_curso`, `por_aprobar`, `completados`, `anulados`, `todos` |
| `incluirAnulados` | boolean | no | Con estado "todos", incluir también los anulados | default `false` |
| `cliente` | string | no | Código, RUT o parte del nombre del cliente (sin importar tildes ni mayúsculas) | largo 2–100 |
| `conLineas` | boolean | no | Traer las líneas de cada pedido (una consulta por pedido; hasta 200) | default `true` |
| `soloConPendiente` | boolean | no | Solo pedidos con algo por despachar (requiere conLineas) | default `false` |
| `limite` | integer | no | Máximo de pedidos a devolver (1-2000) | default `100`; 1–2000 |

### Salida

| Campo | Tipo | Siempre presente | Descripción |
|---|---|---|---|
| `desde` | string | sí | — |
| `hasta` | string | sí | — |
| `pedidos` | array<object> | sí | Del más nuevo al más viejo |
| `totalesPorMoneda` | array<object> | sí | Suma de montos BRUTOS por moneda de los pedidos devueltos (nunca se suman monedas distintas) |
| `totalFilas` | number | sí | Pedidos que pasan los filtros |
| `limiteAplicado` | boolean | sí | true si había más pedidos que el límite (o que el tope de pedidos con líneas) |
| `anuladosExcluidos` | number | sí | Cuántos pedidos anulados del período se dejaron fuera |
| `periodoIncompleto` | boolean | sí | true si se alcanzó el tope de páginas: pueden faltar pedidos |
| `pedidosSinLineas` | number | sí | Pedidos cuyo detalle no entregó el ERP (`lineasNoDisponibles`). Con `soloConPendiente` igual se devuelven, marcados |
| `candidatosCliente` | array<object> | no | Si `cliente` calzó con varios: los candidatos; no se listó nada |

### Ejemplo

Pedidos en curso de los últimos 12 meses, con sus líneas.

CLI (agrega `--entorno mock` para probar contra el Defontana simulado):

```bash
defontana-mcp ventas_listar_pedidos
defontana-mcp run ventas_listar_pedidos --json '{}'
```

MCP (`tools/call`):

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "ventas_listar_pedidos",
    "arguments": {}
  }
}
```

## `ventas_pedidos_en_riesgo`

**Pedidos en riesgo de no cumplirse (experimental)**

EXPERIMENTAL. Cruza los pedidos con despacho pendiente con el stock de las bodegas de venta y las OC en camino, artículo por artículo, y dice de cada pedido si está cubierto por stock, cubierto a tiempo por OC, en riesgo (la OC llega después de la fecha comprometida, está vencida o no tiene fecha) o sin cobertura. Úsala para "¿qué pedidos dependen de una compra atrasada?" o "¿qué no voy a poder entregar a tiempo?". El reparto lo hace el código con reglas fijas (van en `reglas`): no lo rehagas. Sin `codigos`, revisa los artículos de los pedidos en curso (hasta 100). Hace varias consultas por artículo: puede tardar. Experimental: todavía no se comparó con un caso real; avisa al usuario y que verifique en Defontana los pedidos críticos. El stock es solo el de las bodegas disponibles para la venta: así lo entrega Defontana en esta consulta. Las bodegas que no cuentan (p. ej. producción) van en `bodegasNoIncluidas`; para su stock usa inventario_informe_inventario. Solo lectura.

| | |
|---|---|
| Dominio | ventas |
| Modo | lectura |
| Generación | angular-graphql |
| Pantalla | Ventas › Pedidos › Listado de Documentos |

### Entrada

| Parámetro | Tipo | Requerido | Descripción | Default / valores |
|---|---|---|---|---|
| `codigos` | array<string> | no | Artículos a revisar (1 a 100). Sin esto, los de los pedidos en curso | — |
| `cliente` | string | no | Mostrar solo los pedidos de este cliente (RUT o parte del nombre; el código de cliente no sirve aquí). El reparto igual considera a todos los clientes | largo 2–100 |
| `soloProblemas` | boolean | no | Solo pedidos en_riesgo o sin_cobertura, y los sin_fecha a los que les falta algo (faltante > 0) | default `false` |
| `alDia` | string | no | Fecha de corte (AAAA-MM-DD) para juzgar OC vencidas y fechas pasadas. Por defecto, hoy | patrón `^\d{4}-(0[1-9]\|1[0-2])-(0[1-9]\|[12]\d\|3[01])$` |
| `limite` | integer | no | Máximo de filas a devolver (1-2000) | default `300`; 1–2000 |

### Salida

| Campo | Tipo | Siempre presente | Descripción |
|---|---|---|---|
| `experimental` | boolean | sí | — |
| `alDia` | string | sí | — |
| `reglas` | string | sí | Cómo se repartió el stock y las OC |
| `advertencias` | array<string> | sí | Lo que el usuario tiene que saber antes de confiar en el resultado |
| `pedidos` | array<object> | sí | Una fila por pedido y artículo, ordenadas por estado (lo más grave primero) y fecha comprometida |
| `resumen` | object | sí | Filas por estado, antes de `soloProblemas` y del límite |
| `articulosRevisados` | number | sí | — |
| `bodegasNoIncluidas` | array<object> | sí | Bodegas activas que NO están en estos totales (no son de venta, p. ej. producción). Para su stock: inventario_informe_inventario |
| `limiteAplicado` | boolean | sí | true si quedaron artículos o pedidos sin revisar, o filas sin devolver |

### Ejemplo

Todos los pedidos en curso, con su cobertura.

CLI (agrega `--entorno mock` para probar contra el Defontana simulado):

```bash
defontana-mcp ventas_pedidos_en_riesgo
defontana-mcp run ventas_pedidos_en_riesgo --json '{}'
```

MCP (`tools/call`):

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "ventas_pedidos_en_riesgo",
    "arguments": {}
  }
}
```
