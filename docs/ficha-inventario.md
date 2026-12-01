# Ficha técnica: consultas GraphQL de inventario

Estas son las consultas que usan las acciones de inventario, **verificadas contra una cuenta real de Defontana** antes de escribir el código. La ficha solo trae la forma: texto de la consulta, argumentos y nombres de campo. **No trae ningún dato**: ni filas, ni conteos, ni identificadores de empresa. Tampoco trae el id de la API de órdenes de compra: el producto la reconoce por las operaciones que pide la pantalla, no por su URL.

Toda acción nueva parte de una ficha así (CONTRIBUTING §5, "Regla número uno: nunca adivines la API"). Un test (`test/unit/mock-inventario.test.ts`) exige que cada consulta de las acciones sea copia exacta de esta ficha.

## Pantallas que dan el token

| Pantalla (menú) | Hash | APIs que llama al abrirse |
|---|---|---|
| Inventario › Listado de Documentos | `#/Inventario/Inventario/ListadoDocumentos` | `sls-inventario-cl-prod` (p. ej. `getDocInventarioEmpresa`) y `sls-inventario-bodegas-prod` (`getBodegas`) |
| Compras › Orden de Compra › Mis Documentos | `#/Compras/OrdenCompra/ListadoDocumentosV2` | API de órdenes de compra (`queryOrdenesFiltered`, `getPurchaseConfig`, `getItemTypes`) |

Se hace una captura por API: se filtra la request de esa pantalla por la API (`url` incluye `sls-inventario-cl-prod` o `sls-inventario-bodegas-prod`) y usa su header `authorization`. Las dos APIs de inventario salen de la misma pantalla.

## Consultas (texto exacto, solo `query`)

**Catálogo** (API inventario-cl). Pagina con `nextToken` hasta que viene vacío; **no filtra por texto**. Las acciones cortan a los 20.000 artículos.
```graphql
query Articulos($nextToken: String) { getArticulos(nextToken: $nextToken) { totalRows nextToken items { IDArticulo Descripcion UniMed PrecioVenta } } }
```

**Stock total** (API inventario-bodegas). Máximo 200 artículos por llamada.
```graphql
query Stock($input: GetStockArticulosInput!) { getStockArticulos(input: $input) { items { IDArticulo stock } } }
```
Variables: `{ input: { articulos: [IDArticulo…] } }`.

**Stock por bodega** (API inventario-bodegas). Máximo 200 artículos.
```graphql
query StockBodegas($input: GetStockBodegasArticulosInput!) { getStockBodegasArticulos(input: $input) { items { IDArticulo detailStock stowageWithStock { code name saleAvailable amount } } } }
```
`detailStock` es el total del artículo y `stowageWithStock` es la lista de bodegas con stock (vacía si el artículo no tiene stock).

**Solo bodegas de venta (sonda de la central, 2026-11-30):** `getStockArticulos` y `getStockBodegasArticulos` cuentan **solo las bodegas con `DisponibleVta`**. Una bodega activa que no es de venta (en la cuenta probada, la de producción y otras dos) no aparece ni en `stowageWithStock` ni en `stowageWithoutStock`, ni suma en `detailStock`: un artículo que está solo ahí sale con 0. `saleAvailable` viene como texto ("Disponible para la Venta"), no como booleano. El informe Inventario de Mis Informes sí ve todas las bodegas. `getStockPorBodega` (API inventario-cl, `input: { IDArticulo }`) respondió con error del servidor usando el token de esta pantalla, así que no se usa.

**Bodegas** (API inventario-bodegas). Sin argumentos devuelve las activas e inactivas; también acepta `soloActivas` y `disponiblesVta` (booleanos, opcionales).
```graphql
query { getBodegas { items { IDBodega Descripcion Activa DisponibleVta } } }
```
Las acciones de stock la usan para decir qué bodegas quedan fuera del total (`bodegasNoIncluidas`) y para rechazar con un error claro un filtro por una bodega que no es de venta.

**Costos** (API inventario-cl). Máximo 200 artículos; `fecha` (`AAAA-MM-DD`) es opcional.
```graphql
query Costos($input: GetCostosArticulosInput!) { getCostosArticulos(input: $input) { items { IDArticulo descripcion costoVigente precioUltimaCompra fechaUltimaCompra tipoDocCompra folioCompra tipoDocRef folioDocRef } } }
```
Variables: `{ input: { articulos: [...], fecha? } }`.

**Último costo** (API inventario-cl). Un artículo por llamada; todavía sin acción (ver el issue inicial 0).
```graphql
query UltimoCosto($input: UltimoCostoArticuloInput!) { getUltimoCostoArticulo(input: $input) { found data { IDArticulo AnoFiscal IDTipoDoc Folio Fecha CostoVigente Saldo } } }
```

**Documentos de inventario (movimientos)** (API inventario-cl). La petición tiene la forma de una tabla DataTables: el rango de fechas va como `desde@hasta` en la búsqueda de la columna `DateSearch` (la única con `searchable: "true"`). Pagina de a 500 con `start`/`length`.
```graphql
query DocsInv($request: QueryInventoryInput!) { getDocInventarioEmpresa(request: $request) { recordsTotal recordsFiltered error data { folio correlative date documentTypeId documentTypeName originStowageId destinationStowageId bodegaOrigin bodegaDestination total mainCoin tipoMov statusDoc fiscalYear referenceType referenceFolio afectaCosto origin } } }
```
`request`: `{ draw: 1, start, length, columns, order: [{ column: 2, dir: "desc" }] }`. `columns` lleva, en este orden, las columnas `DocumentTypeName/documentTypeName`, `Folio/folio`, `DateSearch/date` (con la búsqueda), `OriginStowageId/originStowageId`, `DestinationStowageId/destinationStowageId`, `StatusDoc/statusDoc`, `TipoMov/tipoMov`, `Consistent/consistent`, `Total/total` y `OriginMov/origin`. Cada una es `{ name, data, searchable, orderable: false, search: { value } }`. Si `error` viene con texto, la consulta falló.

**OC pendientes de recepción** (API de órdenes de compra). Una consulta por artículo (no hay forma de pedirlas todas juntas), paginando de a 200; la acción acepta como máximo 100 artículos.
```graphql
query Pendientes($articuloId: String!, $fechaHasta: String, $start: Int, $limit: Int, $incluirSaldoCero: Boolean) { getOCsPendientesRecepcionForInventory(articuloId: $articuloId, fechaHasta: $fechaHasta, start: $start, limit: $limit, incluirSaldoCero: $incluirSaldoCero) { total items { fechaRecepcionEsperada serie numeroOC rutProveedor nombreProveedor nombreArticulo unidadMedida cantidadOrdenada cantidadRecibida cantidadDevuelta saldoPorRecibir } } }
```

## Lo que NO se sabe (se confirma con `doctor --verificar-acciones` en una cuenta real)

- Los **tipos** exactos de varios campos: si `folio`, `serie` y `numeroOC` vienen como número o como texto, y si `saleAvailable` es booleano o número (en la cuenta probada es texto). Las acciones aceptan cualquiera de esas formas.
- El formato de `date` y de `fechaUltimaCompra` (otra consulta de costos devuelve fechas UTC con hora). Las acciones se quedan con `AAAA-MM-DD`.
- El tamaño de página de `getArticulos`, que lo decide el servidor.

## Inventario › Mis Informes (los 8 informes)

**Pantalla:** Inventario › Mis Informes, hash `#/Inventario/Inventario/MisInformes`. Al abrirse llama a la API `sls-inventario-informes-prod` (`getOperacionesInformes`); de ahí sale el token. El esquema de esa API (introspección) y una sonda de solo lectura en una cuenta real (2026-11) confirmaron todo lo que sigue. La ficha trae solo la forma; ningún dato, id de operación ni id de empresa.

**Flujo (el mismo que la pantalla):**

1. `mutation Generar($input: <Tipo>!) { <campo>(input: $input) { idOperacion estado tipoInforme } }`. Devuelve `estado: "PENDIENTE"` y `tipoInforme` en mayúsculas (p. ej. `"MAYOR AUXILIAR"`).
2. `query Operaciones { getOperacionesInformes { idOperacion tipoInforme estado error } }` hasta que la operación quede en `COMPLETADO`. `url` y `s3Key` vuelven siempre `null`.
3. `mutation Archivo($idOperacion: String!, $tipoInforme: String!) { generarArchivoParteAsync(idOperacion: $idOperacion, parte: "part1", formato: "excel", tipoInforme: $tipoInforme) }`. Devuelve solo el id de la operación. La pantalla recibe la URL por WebSocket.
4. El archivo queda en S3 en `<empresa>/<tipo-informe>/<idOperacion>/excel_completo.xlsx`, donde `<tipo-informe>` es `tipoInforme` en minúsculas con guiones, salvo dos: `LOTES Y SERIES` guarda en `lotes-series` y `ARTICULOS` en `articulo`. `query Presigned($s3Key: String!) { getPresignedUrl(s3Key: $s3Key) }` firma esa clave. Sin el prefijo de la empresa, la URL firmada responde 403.
5. La empresa viene en el claim `company` del token JWT que usa la pantalla. El producto la lee de ahí y nunca la escribe en el código.

Las dos mutations (`generarInforme…` y `generarArchivoParteAsync`) crean el informe y su archivo, como los botones de la pantalla. No modifican datos. Son la única excepción al bloqueo de mutations (`src/nucleo/informes.ts`).

**Inputs (del esquema):**

| Campo | Tipo del input | Obligatorios | Opcionales que usa el producto |
|---|---|---|---|
| `generarInformeMayorAuxiliar` | `InputInformeMayorAuxiliar` | `filtroBodega`, `filtroArticulo`, `fechaDesde`, `fechaHasta`, `nivelPresentacion` (`RESUMIDO`\|`DETALLADO`) | `omitirSinMovimiento` |
| `generarInformeDocumentos` | `InputInformeDocumentos` | `filtroBodega`, `filtroArticulo`, `fechaDesde`, `fechaHasta` | `estadoMovimiento` (`TODOS`\|`PENDIENTES`\|`APROBADOS`), `mostrarNulos`, `excluirCostos`, `orden` (`FECHA`\|`DOCUMENTO`) |
| `generarInformeInventario` | `InputInformeInventario` | `modalidad` (`SALDO_INVENTARIO`\|`TOMA_INVENTARIO`), `filtroBodega`, `filtroArticulo`, `agrupamiento` (`BODEGA`\|`LOTES`), `nivelPresentacion` | `mostrarStockCero`, `estadoArticulo` (`TODOS`\|`ACTIVOS`\|`INACTIVOS`), `mostrarValorizacion` |
| `generarInformeArticulo` | `InputInformeArticulo` | `filtroBodega`, `filtroArticulo` | `mostrarStockCero`, `mostrarCostos` |
| `generarInformeStockInmovil` | `InputInformeStockInmovil` | `filtroBodega`, `filtroArticulo`, `fechaDesde`, `fechaHasta`, `criterioMovimiento` (`VENTAS`\|`COMPRAS`) | — |
| `generarInformeSobreStock` | `InputInformeSobreStock` | `filtroArticulo` | `periodoMeses` |
| `generarInformeReposicion` | `InputInformeReposicion` | `filtroArticulo`, `tipoReposicion` (texto), `fechaHasta` | `criterioReposicion` (texto), `fechaDesde` |
| `generarInformeLotesSeries` | `InputInformeLotesSeries` | `filtroBodega`, `filtroArticulo`, `tipoLoteSerie` (texto) | `fechaDesde`, `fechaHasta` |

`filtroBodega`: `{ tipo: TODAS | SELECCION, codigos }`. `filtroArticulo`: `{ tipo: TODOS | RANGO | SELECCION | CATEGORIA, codigos, desde, hasta, categoria, categoriaDescripcion }`. Las fechas son `AWSDate` (`AAAA-MM-DD`).

**Textos sin enum, capturados de la pantalla real:** `tipoReposicion: "BAJO_STOCK"`, `criterioReposicion: "SALDO_ACTUAL"` y `tipoLoteSerie: "LOTES"` (la pantalla manda `modo: null`). Solo esas variantes están en el producto. Las otras opciones de la pantalla, como series u otros criterios de reposición, se agregan cuando se capturen.

**Lo que NO se sabe todavía:** las columnas exactas de cada Excel. Por eso el producto no fija columnas: lee la primera hoja, detecta la fila de encabezados y devuelve las columnas tal como las nombra el ERP (`src/nucleo/xlsx.ts`). La URL firmada es de S3 de AWS (visto en la pantalla real); el producto acepta solo S3 de AWS por https (`*.amazonaws.com`).

**Reconfirmado con la sonda del 2026-11-13 (cuenta real, sin valores):** el Mayor Auxiliar de un artículo inexistente pasa de `PENDIENTE` a `COMPLETADO` con 0 filas y sin `s3Key` ni `url` en la operación (60 s de espera); `generarArchivoParteAsync` devuelve un texto que contiene el id de operación pero no es la clave armada a mano, y `getPresignedUrl` sobre la clave armada (`<empresa>/<carpeta>/<id>/excel_completo.xlsx`) responde 200 con el tipo MIME de xlsx, mientras que sin el prefijo de la empresa responde 403. Las pantallas de Reposición y Lotes y series mandan exactamente `tipoReposicion: "BAJO_STOCK"`, `criterioReposicion: "SALDO_ACTUAL"` y `tipoLoteSerie: "LOTES"` con `modo: null`, `lotes: null` y `serieDesde`/`serieHasta: null`; los filtros de artículo y bodega van como `{tipo: TODOS|TODAS, codigos: null, ...}`. No hay variantes nuevas por agregar.

**Fila de total (confirmado en la cuenta real con `--debug`, sin valores):** Mayor Auxiliar, Reposición y Stock inmóvil terminan con una fila cuyo primer texto es solo "Total" (o "Totales", "Total general") y el resto, celdas vacías o números (patrones `T------000`, `T-------0--0--0`, `T----0`), aunque no haya datos. El producto la devuelve aparte, en `totales`, y no la cuenta en `totalFilas`. **Subtotales intercalados (confirmado en la cuenta real, 2026-11-30):** el informe Inventario cierra cada artículo con una fila "Total Artículo <código>:". Forma: Código Artículo, Categoría y Bodega vacías; texto en Descripción y en Unidad (la unidad, p. ej. "UN"); números en Saldo y Valorización. El producto quita una fila cuando su primera celda con algo empieza con "Total" seguido de más texto y las demás celdas con algo son números, salvo a lo más un texto corto sin espacios (la unidad); la cuenta en `subtotalesOmitidos` (`incluirSubtotales: true` las deja). **Total con nombre:** Reposición cierra con "Total Reposición"; el producto acepta como total final "Total <nombre del informe>", además de "Total", "Totales" y "Total general". **Filtro de artículo en Stock inmóvil:** en la cuenta real el ERP ignora `filtroArticulo` en `generarInformeStockInmovil` (devuelve todas las filas) y lista artículos con stock 0; el producto filtra las filas por código y recalcula los números de la fila de total. **Bodegas:** el ERP devuelve 0 filas, sin error, para un código de bodega que no existe; el producto valida las bodegas con `getBodegas` antes de generar.
