# Ficha técnica: consultas GraphQL de Ventas

> **Etapa 2** (`coordinacion/DIRECTIVA-ETAPA2-VENTAS.md`). La entrega 2A (clientes, cotizaciones, pedidos y pedidos en riesgo) usa las consultas de cotizaciones, pedidos, compromisos y clientes de esta ficha; las de guías y documentos de venta son de la entrega 2B. Lo que sigue abierto está en "Lo que NO se sabe".

Las consultas de abajo se tomaron de un extractor privado de solo lectura que las corre **a diario contra una cuenta real** desde octubre de 2026. Esta ficha solo trae la forma: el texto de la consulta, los argumentos y los nombres de campo. **No trae datos**: ni filas, ni conteos, ni identificadores de empresa (`<ID empresa>` es el ID de la empresa en el ERP, que la acción toma de la sesión).

Es la misma regla de `docs/ficha-inventario.md`: cada consulta que use una acción tiene que ser copia exacta de esta ficha (CONTRIBUTING, "nunca adivines la API").

## Pantallas que dan el token

Cada módulo tiene su propia API AppSync y su propio token. Se abre la pantalla y se captura la primera request POST a `appsync-api` cuyo cuerpo pide la operación de apertura.

| Pantalla (menú) | Hash | Operación de apertura |
|---|---|---|
| Ventas › Cotizaciones › Listado de documentos | `#/Ventas/Cotizaciones/ListadoDocumentosBeta` | `getQuotesByCompany` |
| Ventas › Pedidos › Listado de documentos | `#/Ventas/Pedidos/ListadoDocumentosBeta` | `getOrdersByCompany` |
| Ventas › Guía de Despacho › Listado de documentos | `#/Ventas/GuiaDespacho/ListadoDocumentosBeta` | `getDispatchGuidesByPeriod` |
| Ventas › Ventas › Listado de documentos | `#/Ventas/Ventas/ListadoDocumentos` | `getSalesByCompany` |

Los listados antiguos de Pedidos (`#/Ventas/Pedidos/ListadoDocumentos`, REST) se anunciaron disponibles solo hasta el 31-10-2026. No se usan.

## Consultas (texto exacto, solo `query`)

### Cotizaciones (entrega 2A)

**Listado.** Tabla DataTables: pagina con `start`/`length` (el servidor no da más de 100 filas por página) hasta `recordsTotal`. Si `error` trae texto, la consulta falló.
```graphql
query GetQuotesByCompany($input: QueryInput!) { getQuotesByCompany(input: $input) { draw recordsTotal recordsFiltered isSellerUser error data { number emissionDate dueDate client clientId clientCode seller sellerId local closingProbability documentTypeId state hasService hasWorkOrder workOrderId isWorkOrderInvoiced orderId total phoneClient coinId paymentId } } }
```
`input`: `{ draw, start, length, columns, order: [{ column: 2, dir: "desc" }], hasUserListPrivacity: false }`. `columns` lleva, en este orden, `IDNumCot/number`, `Pedido/orderId`, `FecCot/emissionDate`, `ClientId/client`, `IDVendedor/seller`, `ProbCierreCot/closingProbability`, `Estado/state`, `BrutoCot/total` y `actions/actions`. Cada una es `{ name, data, searchable: "", orderable, search: { value: "" } }`, y solo `FecCot` es `orderable: true`.

`state = "P"` es una cotización pendiente. `orderId` es el número de la OV que salió de ella (`total` es bruto).

**Cliente:** `clientId` **no es el código** del cliente: es el RUT pegado al nombre (`<RUT><NOMBRE>`, sin separador). El código del catálogo (`IDCliente` de `getClientes`) viene en `clientCode` (batería real del 2026-12-11). En algunos clientes `clientCode` **también** viene como `<RUT><NOMBRE>` (batería real del 2026-12-15): el filtro compara el RUT exacto con que empieza.

**`total` viene como texto formateado** (batería real del 2026-12-11), no como número: prefijo de moneda (`$` o letras), un espacio y **coma de miles**, por ejemplo `$ 1,234,567`. En 169 cotizaciones de 90 días, ninguna traía decimales, ni las de moneda extranjera; es posible que la tabla redondee esos montos (sin confirmar).

**Detalle de una cotización.** Una por llamada.
```graphql
query GetQuote($input: PricingLoadInput!) { getQuote(input: $input) { type message data { folio gloss details { code name unit count isService comment total } } } }
```
`input`: `{ folio, action: 0, hasUserListPrivacity: false, useInventoryV2: false }`. Lo usa `ventas_listar_cotizaciones` con `conLineas`. En la cuenta probada (2026-12-11), `getQuote` responde en la misma API que el listado, `count` y `total` vienen como número y el `total` de cada línea es **neto**: la suma de las líneas por 1,19 dio el bruto del listado en las 12 cotizaciones revisadas. `comment` y `gloss` son texto libre y la acción no los devuelve.

### Pedidos / órdenes de venta (entrega 2A)

**Listado.** Tabla DataTables con argumentos sueltos (no hay `input`). Pagina con `start`/`length` hasta `recordsFiltered`.
```graphql
query GetOrdersByCompany($draw: Int, $start: Int, $length: Int, $columns: [DataTableColumnInput], $order: [DataTableOrderInput], $search: DataTableSearchInput, $stateGroupFilter: OrderStateGroup, $hasUserListPrivacity: Boolean) { getOrdersByCompany(draw: $draw, start: $start, length: $length, columns: $columns, order: $order, search: $search, stateGroupFilter: $stateGroupFilter, hasUserListPrivacity: $hasUserListPrivacity) { draw recordsTotal recordsFiltered data { number date client userId documentTypeId seller sellerId pricing state oldState local localId billingType total isExpired clientId canEdit expirationDate coinId paymentId daysUntilExpiration daysSinceCreation progressPercent stateGroup stateLabel pending { number documentType documentTypeId total isOrderRS } invoiced { number documentType documentTypeId total isOrderRS } productionOrders { number state } } error } }
```
`columns` lleva, en este orden, `Details`, `Numero`, `FacturaAnticipada`, `FecIngreso`, `IDClienteEmp`, `IDVendedor`, `Cotizacion`, `Estado`, `IDLocal`, `TotalPed` y `OrdenProduccion`, cada una como `{ data, name, searchable, orderable, search: { value, regex: false } }`. El rango de fechas va en la búsqueda de `FecIngreso` como `desde@hasta`.

**Cuidado:** en octubre de 2026 el servidor fallaba con la columna `EstadoInventario` y el campo `inventoryStatus` ("Invalid column name 'EstadoInventario'"). Por eso no se piden. La sonda confirma si sigue igual.

**`total` viene como texto formateado** (batería real del 2026-12-11), con la convención contraria a la de cotizaciones: prefijo de moneda (`$` o `US$`), un espacio, **punto de miles y coma decimal**, por ejemplo `$ 1.234.567` o `US$ 1.234,5678`.

El listado trae **solo el encabezado** de cada OV. `pending` e `invoiced` son documentos (guías o facturas), no líneas de artículo. Las cantidades pendientes de cada artículo salen de otra consulta (ver "Lo que NO se sabe").

**`invoiced[]`** (batería real del 2026-12-15): `number` es el folio; `documentType` el nombre del tipo (`F.VTA AFECTA ELECT.`, `Prestación`) y `documentTypeId` su código (`XFVAELECT`, `P`); `total` es un **número sin formato en texto** (dígitos y punto decimal), no el texto con miles del `total` del pedido. Un pedido "Despachado y Facturado" puede venir con `invoiced` vacío. `ventas_listar_pedidos` lo entrega como `documentos`.

### Guías de despacho (entrega 2B)

Pagina con `nextToken` y `limit` (máximo 100).
```graphql
query GetDispatchGuidesByPeriod($companyId: String!, $documentTypeId: String, $startDate: AWSDate, $endDate: AWSDate, $status: DispatchGuideStatus, $folio: String, $clientName: String, $sellerName: String, $limit: Int, $nextToken: String, $siiStatus: String, $inventoryStatus: String, $accountingStatus: String, $folioFrom: Float, $folioTo: Float, $totalMin: Float, $totalMax: Float, $shopId: String, $transferFilter: String, $sortBy: String, $sortOrder: String, $hasInvoiceFilter: String, $noBillableFilter: String) { getDispatchGuidesByPeriod(companyId: $companyId, documentTypeId: $documentTypeId, startDate: $startDate, endDate: $endDate, status: $status, folio: $folio, clientName: $clientName, sellerName: $sellerName, limit: $limit, nextToken: $nextToken, siiStatus: $siiStatus, inventoryStatus: $inventoryStatus, accountingStatus: $accountingStatus, folioFrom: $folioFrom, folioTo: $folioTo, totalMin: $totalMin, totalMax: $totalMax, shopId: $shopId, transferFilter: $transferFilter, sortBy: $sortBy, sortOrder: $sortOrder, hasInvoiceFilter: $hasInvoiceFilter, noBillableFilter: $noBillableFilter) { items { companyId documentTypeId folio clientId clientName date emissionDate status total sellerId sellerName orderNumber local localName voucher voucherFolio voucherYear hasVoucher invoiceDocumentTypeId invoiceFolio stockDocumentFolio stockDocumentType stockDocumentYear inventoryStatus hasInvoice isTransferDocument isTransferDispatch isNoBillable siiState { label progress type description } } nextToken total } }
```
Variables mínimas: `{ companyId: <ID empresa>, startDate, endDate, limit, nextToken }`. `orderNumber` une la guía con su OV, y `hasInvoice` / `invoiceFolio` con su factura.

### Documentos de venta (entrega 2B)

**Listado.** Pagina con `nextToken` y `limit` (máximo 100).
```graphql
query GetSalesByCompany($companyId: String!, $dateFrom: AWSDate, $dateTo: AWSDate, $documentTypeId: String, $clientId: String, $limit: Int, $nextToken: String, $inventoryStatus: String, $status: String, $siiStatus: SiiStatusFilter, $hasVoucher: Boolean, $localId: String, $sellerSearch: String, $clientSearch: String, $docSearch: String, $folioFrom: String, $folioTo: String, $totalMin: Float, $totalMax: Float, $transferType: TransferTypeFilter, $sortBy: SaleSortField, $sortOrder: String, $hasNcNdAssociated: Boolean, $paymentStatus: PaymentStatusFilter, $distributionStatus: DistributionStatusFilter) { getSalesByCompany(companyId: $companyId, dateFrom: $dateFrom, dateTo: $dateTo, documentTypeId: $documentTypeId, clientId: $clientId, limit: $limit, nextToken: $nextToken, inventoryStatus: $inventoryStatus, status: $status, siiStatus: $siiStatus, hasVoucher: $hasVoucher, localId: $localId, sellerSearch: $sellerSearch, clientSearch: $clientSearch, docSearch: $docSearch, folioFrom: $folioFrom, folioTo: $folioTo, totalMin: $totalMin, totalMax: $totalMax, transferType: $transferType, sortBy: $sortBy, sortOrder: $sortOrder, hasNcNdAssociated: $hasNcNdAssociated, paymentStatus: $paymentStatus, distributionStatus: $distributionStatus) { items { folio firstFolio lastFolio documentId documentType documentName isDigital isCentralizable modifiesStock isTransferDocument emissionDate dueDate client clientName clientRut clientLegalCode seller sellerName local localName status voucher voucherFolio voucherYear voucherUnique stockDocumentFolio stockDocumentType stockDocumentYear siiState { label description progress type } distributionState { label description progress type } total accountingErrorMessage eCode asociatedDocumentECode pe_SerieAlfa isTicket isExemptLiq isNCCorrectText inventoryStatus billingCoinId gloss hasNcNdAssociated amountDebt documentOrigin } nextToken totalCount } }
```
Variables mínimas: `{ companyId: <ID empresa>, dateFrom, dateTo, sortBy: "DATE", sortOrder: "DESC", limit, nextToken }`. `amountDebt` es la deuda pendiente del documento (base de `ventas_cuentas_por_cobrar`). `total` es bruto.

**Detalle de un documento.** Uno por llamada; `folio` es número.
```graphql
query LoadSale($companyId: String!, $documentTypeId: String!, $folio: Int!) { loadSale(companyId: $companyId, documentTypeId: $documentTypeId, folio: $folio) { type message data { documentType { id name code affectsInventory isElectronic } firstFolio client { id name legalCode paymentConditionId priceListId } seller { id name } emissionDate dueDate billingCoinId billingRate gloss status paymentCondition { id name } totals { subTotal taxAmount affectable exempt total } details { line code type name unit count isService isExempt price total orderNumber orderLine priceList } attachedDocuments { documentTypeId documentTypeName folio date reason } creditDebitNoteType paymentPlan { number amount dueDate } } } }
```
Es un subconjunto de la consulta del extractor, que pide más campos (dirección y correo del cliente, exportación, análisis contable). Todos los campos de este subconjunto están en esa consulta. `totals.subTotal` es neto y `details[].orderNumber` / `orderLine` unen cada línea facturada con su OV.

### Pedidos: líneas, compromisos y reserva (entrega 2A, sonda del 2026-12-09)

Firmas confirmadas por introspección en la API de OV. Las dos consultas que usa la entrega 2A piden solo campos que la introspección muestra en el tipo y que la sonda pidió sin error.

**Detalle de un pedido.** Uno por llamada. `name`, `unit`, `price` y `total` de cada línea están en `OrderDetailOutput`; `total` es el de la línea.
```graphql
query GetOrder($orderNumber: Float!) { getOrder(orderNumber: $orderNumber) { type message data { number state reserveStock deliveryStatus creationDate { day month year } expirationDate { day month year } details { line code name unit count price total shippedAmount invoicedAmount stateDetail isService deliveryDate { day month year } } } } }
```

**Compromisos de entrega de un artículo.** Uno por artículo, sin `fechaHasta` (no se sabe aún qué filtra).
```graphql
query Compromisos($articuloId: String!) { getCompromisosEntregaForInventory(articuloId: $articuloId) { fechaEntrega numeroPedido fechaIngreso rutCliente nombreCliente cantidadPedida cantidadDespachada cantidadPendiente } }
```


| Consulta | Devuelve | Para qué |
|---|---|---|
| `getCompromisosEntregaForInventory(articuloId: String!, fechaHasta: String)` | `[CompromisoEntrega!]!`: `fechaEntrega` (String!), `numeroPedido` (Int!), `fechaIngreso` (String!), `rutCliente`, `nombreCliente`, `local`, `vendedor`, `cantidadPedida`, `cantidadDespachada`, `cantidadPendiente` (Float!) | **Base de `ventas_pedidos_en_riesgo`.** Es el espejo de `getOCsPendientesRecepcionForInventory`: una consulta por artículo, con lo pendiente de cada pedido y su fecha de entrega |
| `getOrder(orderNumber: Float!)` | `OrderData { type message data }`. `data.details[]` trae por línea `code`, `count`, `shippedAmount`, `invoicedAmount`, `stateDetail`, `isService` y **`deliveryDate` (`{ day month year }`)**; el encabezado trae `state`, `reserveStock`, `warehouseId`, `deliveryStatus` (`PENDING`, `PARTIAL`, `DELIVERED`), `creationDate` y `expirationDate` | Detalle de un pedido para `ventas_listar_pedidos` |
| `getOrderProductDetail(productId: String!)` | `[OrderProductDetail]`: `orderId`, `createdDate`, `deliveryDate`, `totalAmount`, `dispatchedAmount`, `pendingAmount`, `clientName`, `clientId` | Alternativa a la de compromisos |
| `getProductOrderQuantities(productId: String!)` | `{ productId reserved pendingDelivery pendingApproval }` | Reservado y por entregar de un artículo |
| `getOrderDetailStatus(folio: Float!)` | `{ type message data { amount shippedAmount invoicedAmount shipAmountRemaining invoiceAmountRemaining detail { code quantity linea } sales { tipoDoc number date isCancelled } productionOrders { … } } }` | Avance de un pedido; sin fechas por línea |

Otras firmas de la misma API: `getOrdersByClient(clientId!, dateFrom, dateTo, statusFilter, pageSize, nextToken)` y `getOrdersByPeriod(dateFrom, dateTo, statusFilter, pageSize, nextToken)`, que paginan con `nextToken`, y `getOrderAssociatedDocs(orderNumbers: [Float!]!)`.

**Grupos de estado** (`stateGroupFilter`, enum `OrderStateGroup`): `pending_approval`, `ready_for_action`, `in_progress`, `completed` y `cancelled`. Los pedidos con algo pendiente están en `ready_for_action` e `in_progress`. `state` es un código corto (por ejemplo `DEX`, "Despachado y en Facturación") y `stateLabel` es su texto.

**`EstadoInventario` volvió a funcionar** (2026-12-09): la columna y el campo `inventoryStatus` ya no dan error. Igual no se piden mientras no hagan falta.

**Tipos:** en `getOrdersByCompany`, `number` y `total` vienen como **texto**; en `getOrder` y `getCompromisosEntregaForInventory` el número de pedido viene como número.

### Cotizaciones: estados

`state` toma los valores `P`, `A` y `R`. `P` es pendiente; `A` y `R` se interpretan como aceptada y rechazada (las aceptadas traen `orderId`). `QueryRow` también trae `daysUntilExpiration`, `daysSinceCreation` y `rejectionReason`.

### Clientes (API inventario-cl)

```graphql
query Clientes($nextToken: String) { getClientes(nextToken: $nextToken) { totalRows nextToken items { IDCliente Nombre CodLegal } } }
```
Pagina con `nextToken`, igual que `getArticulos`, y no filtra por texto. `CodLegal` es el RUT. No trae condición de pago ni vendedor; esos datos vienen en `getOrder` (`data.client`).

## Lo que NO se sabe

Segunda corrida de la sonda (2026-12-09, `--rapido`) en la cuenta probada:
- **Todos los pedidos en curso estaban despachados por completo** y esperando factura (`state` `DEX`, `stateDetail` `DE` en cada línea). No había ninguna línea con cantidad pendiente de despacho, así que **no se pudo comparar** `getCompromisosEntregaForInventory` con `getOrder` sobre un caso real.
- **`reserveStock` vino `false`** en todos los pedidos. En esa cuenta las OV no reservan stock, así que no se puede saber si `getStockArticulos` descuenta lo reservado. Una acción tiene que funcionar en los dos casos y decir cuál aplica.
- **`deliveryDate` de cada línea venía igual al día de creación** del pedido, y el vencimiento de la OV, 30 días después. Parece el valor por defecto del ERP, no una fecha comprometida cargada a mano.

Queda abierto, hasta tener un pedido con despacho pendiente (en esta cuenta o en la de un tester):
1. Si `fechaEntrega` de los compromisos es la `deliveryDate` de la línea, y si viene con hora.
2. Si `cantidadPendiente` calza con `count − shippedAmount`, y qué filtra `fechaHasta`.
3. Si `getStockArticulos` descuenta lo `reserved` cuando el pedido reserva stock.

También queda abierto si el listado de cotizaciones redondea los montos en moneda extranjera (ver Cotizaciones); el detalle de una cotización los traería exactos.

La sonda (`mapeo/sonda-ventas-2a.js --rapido` en la central) detecta sola los pedidos con despacho pendiente; basta volver a correrla cuando exista uno.

### Pantallas en el menú

Sonda del menú de la central (2026-12-09), sin valores:
- Bajo Ventas › Cotizaciones, Ventas › Pedidos, Ventas › Prestaciones y Ventas › Guía de Despacho hay **dos** enlaces "Listado de Documentos": el antiguo (`…/ListadoDocumentos`, con el aviso "Disponible hasta: 15-12-2026") y el nuevo (`…/ListadoDocumentosBeta`). Las acciones usan solo los nuevos.
- Los enlaces nuevos tienen su **`href` exacto** y la marca **"Nuevo" dentro del enlace** (`<p class="nuevo">`). El buscador del menú les hace clic por el `href` exacto, como a "Mis Documentos" de OC, que tiene la misma marca. Por texto nunca los elegiría: "nuevo" es palabra de escritura.
- La cadena de grupos es la esperada: "Pedidos" (o "Cotizaciones") dentro de "Ventas".

Formatos que todavía no se vieron con datos: `date` y `expirationDate` de `getOrdersByCompany` y `emissionDate`/`dueDate` de `getQuotesByCompany`. Las acciones aceptan `AAAA-MM-DD` (con o sin hora) y `DD-MM-AAAA`, y no inventan una fecha si llega otra cosa.
