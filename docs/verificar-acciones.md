1. `git clone https://github.com/adognunez-a11y/defontana-mcp.git defontana-mcp && cd defontana-mcp && npm ci && npm run build`
2. `node dist/cli/index.js login`
3. `node dist/cli/index.js doctor --verificar-acciones`
- Pega en el reporte SOLO la tabla del paso 3 (accion, esquema, filas, segundos, error): no trae valores, y no agregues capturas, logs ni nada más.

En la v1.0 se verifican las 13 acciones de inventario. `inventario_consultar_costos`, `inventario_listar_pendientes_recepcion` y los 8 `inventario_informe_*` se verifican con un código de artículo ficticio (`ART-0001`): en tu cuenta lo esperable es **0 filas con esquema "sí"**. Eso confirma que la pantalla abrió, que se capturó la API y que la respuesta tiene la forma esperada. En los informes, además, que el ERP generó el informe y que su Excel se pudo bajar y leer. Cada informe genera de verdad un informe (vacío) en tu cuenta de Defontana, como si apretaras "Generar" en Mis Informes; no modifica datos. Por eso la verificación completa puede tardar varios minutos. Para ver filas de verdad, córrelas a mano con un código tuyo (`node dist/cli/index.js inventario_consultar_costos --json '{"codigos":["<tu código>"]}'` o con `run`) y reporta solo si respondió, cuántas filas trajo y en cuánto tiempo.

Para correr una sola acción (útil al depurar una pantalla): `node dist/cli/index.js doctor --verificar-acciones --accion <nombre>`. Si el nombre no es verificable, sale con código 1, lista las acciones válidas y no abre el navegador.

## Si algo falla: --debug

Si la tabla muestra un error, vuelve a correr el paso 3 con `--debug`:

```bash
node dist/cli/index.js doctor --verificar-acciones --debug
```

La tabla de stdout es la misma y es lo único que se pega de ahí. Además pasa esto:

- **stderr** muestra solo eventos: un mensaje fijo, el nombre de la acción, el código de error y algunos conteos. No muestra mensajes de error crudos, URLs, montos, duraciones ni bytes.
- **Se guarda un archivo** con la *forma* de las respuestas y la *traza de navegación* en `~/.config/defontana-mcp/verificacion/<fecha>.json`. En Windows queda en `%APPDATA%\defontana-mcp\verificacion\`, y si definiste `DEFONTANA_MCP_DIR`, en `$DEFONTANA_MCP_DIR/verificacion/`. La carpeta queda con permisos 0700 y el archivo con 0600. Siempre queda fuera del repo: si la carpeta de configuración cae dentro de un repositorio git sin ignorar, no se guarda nada y se avisa. La ruta se muestra al final, en stderr.
- Cada acción que falla por un timeout de navegación (`no_se_capturo_api`, `asp_sin_formulario`, etc.) termina en 15 s o menos; las acciones de consulta fallando no deberían tardar más de 1 minuto y medio en total (no se acortó el ritmo del limitador: 1 navegación cada 2 s sigue igual, solo el tope de espera de cada paso).

El archivo guarda solo nombres de campo, tipos, largos y pasos, **nunca valores**, por acción:

- si validó el esquema, el código de error y la forma de lo que devolvió (también si no calzó con el esquema), con nombres de campo y tipos (`string`, `number`, `boolean`, `null`); para cada arreglo, su largo y la forma del primer elemento (`salida`, `esquema`, `error`);
- cada API capturada (`apis`): la URL reducida a origen y ruta (sin query ni hash) y la forma del JSON;
- cada pantalla ASP (`asp`): la URL del iframe reducida igual y, si se exportó, cuántas filas y columnas tenía la tabla;
- cada Excel de informe de Mis Informes (`archivos`): cuántas filas tiene la hoja, en qué fila quedó el encabezado y el **patrón** de las 3 primeras y 3 últimas filas de datos: una letra por celda (`T` texto, `N` número distinto de 0, `0` cero, `B` booleano, `-` vacía) y las marcas `texto-total` o `texto-sin-datos` si algún texto de la fila lo parece. Sirve para saber si una fila es un total o un aviso sin ver su contenido. Ojo: los conteos de filas y la letra `0` frente a `N` sí dicen algo del negocio (cuántas filas tiene un informe, qué saldos están en cero); antes de pegar el archivo en un lugar público, borra `archivos` o redondea los conteos;
- **`asp`** (distinto del anterior; traza de navegación, ciclo 10, P1): si la acción abrió un marco ASP legado, una foto de ese marco con `etiquetas` (conteo de `form`/`select`/`table`/`button`), `inputPorTipo` (conteo de `input` por tipo — `text`, `hidden`, `submit`, `checkbox`, `radio`, `date` — más `otros` para cualquier otro tipo), y `camposConocidos` (conteo, por cada nombre de una lista cerrada de campos de formularios de informes, de cuántos campos con ese `name` hay — nunca su valor). El marco ASP se reconoce por su ruta reducida (empieza con `/sistema/`) y por tener al menos un `form`, nunca por el nombre de un archivo `.asp` adivinado;
- **`etapas`** (ciclo 12, P2; solo en acciones que intentaron abrir un marco ASP): las etapas en orden, `pantalla_abierta`, `formulario_encontrado`, `campos_llenados`, `consulta_enviada`, `resultado_visible`, `tabla_leida` y `esquema_valido`, cada una con `ok` y, si falló, un `motivo` fijo (un código de error, nunca texto libre). Se deriva de los pasos ya medidos y del código final, sin instrumentar nada nuevo: la primera etapa que falla corta la lista. `resultado_visible` significa que la descarga del informe llegó: en el ERP, el resultado de Balance y Libros es un archivo descargado, no una tabla en pantalla. `scripts/resumen-traza.mjs` muestra estas etapas en un bloque `Etapas ASP:`.
  Ciclo 11, P4 (sondeo de solo lectura): cada foto lleva `momento` (`antes_de_consultar`, tras abrir el formulario, o `despues_de_consultar`, solo si la exportación terminó bien), `botonExportar` (si hay un botón de exportar, por nombre, valor o texto exacto; nunca se pulsa), `tablas` (conteo de `<table>` en el marco) y `candidatos`: como mucho dos criterios fijos para ubicar una tabla de resultados, `mas_filas` y `primera_bajo_formulario`, cada uno con `filas` y `columnas` (solo conteos). Sin tablas, `candidatos` va vacío. La bandera de si el esquema de la acción es válido no está aquí: la traza no conoce el esquema.
- **`pasos`**: la traza de navegación de esa acción, un paso por cada etapa con nombre fijo (`login` solo si no había sesión guardada, `abrir_dashboard`, `esperar_tarjeta`, `abrir_pestana_erp`, `esperar_app`, `reintentar_menu` solo si `esperar_app` no encontró el menú a la primera, `abrir_pantalla`, `esperar_api`, `esperar_iframe`, `exportar`), si terminó (`ok: true`) o expiró/falló (`ok: false`), cuántos ms tardó y, en `abrir_pantalla`, un motivo fijo adicional (`menu_no_encontrado`) si solo cambió el hash sin encontrar el link. Es lo primero que hay que mirar para saber EN QUÉ PASO se quedó cada acción;
- `esperar_app` y `reintentar_menu` llevan además `condicion`, con uno de cuatro valores fijos: `selector_menu` (el link exacto de alguna pantalla conocida ya estaba en algún marco), `sidenav` (no estaba ese link exacto, pero algún componente Angular conocido del menú — p. ej. `app-sidenav` — ya tenía al menos un enlace adentro: la app está lista aunque el buscador tolerante de P4 decida después), `sondeo` (ninguno de los dos anteriores, pero apareció tras `reintentar_menu`: un clic en un botón "menú" colapsado y/o esperar a que apareciera alguna palabra de la lista blanca de abajo), o `tiempo` (se agotó el presupuesto sin encontrar nada — el total de `esperar_app` + `reintentar_menu` nunca pasa de 30 s). En `abrir_pantalla`, además de `menu_no_encontrado`, puede aparecer el motivo `menu_ambiguo` (ciclo 10, P2): había más de un enlace candidato igual de bueno para esa pantalla (sin `href` que los distinga) y no se hizo clic en ninguno. Cuando pasa esto, `abrir_pantalla` trae además `candidatos`: por cada candidato que no se pudo desempatar (máximo 12), su **cadena de ancestros** (lista de palabras de la lista blanca que calzaron camino hacia el contenedor del menú, nunca el texto real), su profundidad y su posición — sirve para fijar a mano la ruta correcta sin adivinar. Ciclo 10, P3: si `abrir_pantalla` falla (`menu_no_encontrado` o `menu_ambiguo`), la acción corta ahí mismo (≤ 3 s) en vez de seguir esperando una API o un iframe que ya se sabe que no va a llegar;
- **`red`**: hasta 30 requests vistas en la red mientras se esperaba (nunca imágenes, fuentes ni estilos), con método, origen+ruta reducidos, qué página/marco la originó y `operationName` si el cuerpo es GraphQL (sin cabeceras ni cuerpos). No se restringe por host: cualquier origen cuenta, solo se descartan imágenes/fuentes/estilos y lo que no sea http(s);
- **`descartadas`**: cuántas requests se vieron pero no entraron en `red`, por motivo fijo: `imagen`, `fuente`, `estilo` u `otro` (protocolo distinto de http/https). Sin tope: son solo números;
- **`iframes`**: las URLs (reducidas) de los iframes presentes en la página cuando terminó la acción — si viene vacío en una acción ASP que falló con `asp_sin_formulario`, es que ni siquiera se montó ningún iframe (no un problema del selector `listo`);
- **`menu`**: sí/no por cada una de las pantallas conocidas de este proyecto (las de la v1.0 son Inventario › Listado de Documentos y Compras › Orden de Compra › Mis Documentos; las demás quedan de las acciones en reserva), según si su link apareció en el menú del ERP, en el marco donde finalmente se operó. Nunca texto libre de la página, títulos ni nombres;
- **`paginas`**: cuántas pestañas tenía el navegador y, para cada una, su URL reducida, si terminó de cargar, y para cada uno de sus marcos (el principal y cada iframe, en cualquier profundidad): URL reducida, si cargó, el mismo sí/no del menú evaluado dentro de ESE marco en particular, y (si se pudo medir) `estructura`. Sirve para ver en cuál pestaña/marco apareció (o no apareció) el menú real;
- **`paginas[].marcos[].estructura`**: una foto de qué hay en ese marco, solo con números, booleanos, rutas reducidas y claves de listas blancas fijas, nunca texto de la página: `etiquetas` (conteo de elementos por etiqueta HTML — `a`, `button`, `nav`, `ul`, `li`, `input`, `select`, `iframe`, `canvas`, `img`, `form`); `roles` (conteo por rol ARIA — `menu`, `menuitem`, `navigation`, `button`, `link`, `tree`, `treeitem`); `appRoot` (sí/no, hay una etiqueta `app-root` o que empiece con `app-`); `shadowHosts` (cuántos elementos tienen shadow DOM, nunca su contenido); `selectorEmpresa` (sí/no, hay un `<select>` o un `role="listbox"/"combobox"` visible); `campoContrasena` (sí/no, hay un campo de contraseña visible — señal de que volvió al login); `scroll` (sí/no); `largoTexto` (cuántos caracteres tiene el texto visible del `body`, nunca el texto); `palabras`, con una clave por cada palabra de una lista fija de 27 términos del dominio ERP (`Ventas`, `Compras`, `Contabilidad`, `Inventario`, `Documentos`/`Documento`, `Artículos`/`Artículo`, `Productos`/`Producto`, `Facturas`/`Factura`, `Balance`/`Balances`, `Libro`/`Libros`, `Mayor`, `Saldo`/`Saldos`, `Informe`/`Informes`, `Reporte`/`Reportes`, `Estado`/`Estados`, `Menú`, `Inicio`) y, para cada una, cuántos elementos la contienen en total (`total`), cuántos están visibles u ocultos (`visibles`/`ocultos`, `total` siempre es la suma), de qué etiqueta son (`porEtiqueta`) y cuántos están dentro de un `nav` o de un menú (`dentroDeNavOMenu`); y **`contenedorMenu`** (ciclo 9, P2): el ancestro común de los enlaces que contienen alguna de esas palabras — `encontrado` (sí/no, hay contenedor), `componente`/`rol` (el nombre, si calzó con uno de `COMPONENTES_MENU_CONOCIDOS`/`ROLES_CONTEO`) o `desconocido: true` (si no calzó con ninguno — nunca se guarda el nombre real de esa etiqueta en ese caso), `totalEnlaces`/`enlacesVisibles`/`enlacesOcultos`, `acordeonExpandido`/`acordeonColapsado` (ancestros con `aria-expanded`), `conAtributoHidden` (señal adicional de plegado), y `profundidadMaxima`/`enlacesPorNivel` (anidación del menú). `estructura.hrefs` trae, además, los `href` reducidos (sin repetidos, máximo 120) de todos los enlaces dentro de `contenedorMenu` — la palabra o la ruta en sí solo aparecen como clave/valor reducido, nunca como texto libre de la página.

Las URL reducidas (en `apis`, `asp`, `red` e `iframes`) nunca tienen query ni hash; cada tramo de la ruta que tenga dígitos, mayúsculas, `@` u otros caracteres raros queda como `:id`; si la URL no se puede leer, queda `<url>`. Los nombres de campo que no parecen identificadores (números, RUT, correos, textos con espacios, claves que mezclan letras y dígitos como `ART001`, o con guion seguido de dígitos) se reemplazan por `<clave>`, porque en algunos JSON las claves son datos. Un objeto con más de 20 claves cuyos valores tienen todos la misma forma se resume como `{ "<clave>": forma }` con `"claves": N`.

## El comando para la próxima corrida real

Después de actualizar el repo a este ciclo (si clonaste desde un remoto, `git pull`; si trabajas en la carpeta local, ya tienes los cambios) y de correr `npm ci && npm run build`, corre directamente:

```bash
node dist/cli/index.js doctor --verificar-acciones --debug
```

Pega en el reporte EXACTAMENTE estas dos cosas, nada más (ni capturas, ni logs sueltos, ni el mensaje de error que a veces imprime el ERP):

1. La tabla de stdout (accion, esquema, filas, segundos, error).
2. El archivo de forma completo cuya ruta imprime stderr al final (`~/.config/defontana-mcp/verificacion/<fecha>.json`) — ábrelo y pega todo su contenido. Ya trae la traza de `pasos`/`red`/`iframes`/`menu` por acción: no hace falta que decidas qué parte es relevante, ni que vuelvas a correr nada si algo falla.

Revisa el archivo antes de pegarlo (es rápido: son nombres de campo, tipos, largos y pasos, nunca valores, pero una revisión de más no está de más).

## Resumen rápido de la traza

Con el JSON que deja `--debug`, genera un resumen de 1-2 KB para leerlo rápido:
```bash
node scripts/resumen-traza.mjs ~/.config/defontana-mcp/verificacion/<fecha>.json
```
Muestra en orden acciones (error/esquema), pasos (`ok`/`FALLO`, motivo/condición), `red`/`descartadas`, pestañas y marcos con el menú en `true`, y la `estructura` (etiquetas, banderas y palabras).
Si `paginas`/`estructura` son iguales en todas las acciones lo imprime una vez ("igual en las N acciones"); si difieren, solo los bloques distintos. Nunca imprime valores.

## Comparar dos corridas

Para ver solo lo que cambió entre dos JSON de `--debug`:
`node scripts/comparar-trazas.mjs <anterior.json> <nuevo.json>`
Muestra error/esquema por acción, pasos (`ok`/`FALLO`, motivo/condición, duración ±50%), menú por marco, `red`/`descartadas` y `estructura`.
Si no hay diferencias, imprime "Sin cambios"; nunca muestra valores fuera de las claves de la lista blanca.
