# Grabación opcional de navegación

Este modo es opcional y se usa solo para pantallas con `menu_ambiguo` persistente. Sirve para que el humano documente el camino hasta una pantalla sin compartir sus datos. La implementación debe pasar por Seguridad y por la revisión del Director antes de integrarse.

## Comando para el humano

Con el proyecto compilado y tu mecanismo habitual de entrada configurado, ejecútalo tú en tu terminal:

```bash
node dist/cli/index.js doctor --grabar
```

El entorno predeterminado es real. Ningún agente debe ejecutar este comando contra el ERP real ni acceder a tu configuración, sesión o credenciales.

El núcleo abre el navegador visible mediante la entrada habitual y espera a que la app esté lista. Esa preparación no se graba. La escucha empieza cuando la terminal muestra `Grabación iniciada`. Desde ese momento tú haces toda la navegación; el observador no hace clic, no rellena campos y no envía formularios.

## Durante la grabación

Navega manualmente hasta la pantalla que quieres documentar. La terminal pregunta:

```text
¿esta es la pantalla? (sí/no/grabar)
```

- `sí` (también `si`): anota la forma de la pantalla actual y continúa.
- `no`: continúa sin anotar esa pantalla.
- `grabar`: anota la pantalla actual, guarda el JSON y termina.
- `Ctrl+C`: cancela sin guardar un archivo de grabación.

Al alcanzar 200 pasos, 500 grupos de requests reducidas o 100 marcos ASP acumulados, deja de acumular y marca `truncado: true`. La terminal avisa y puedes usar `grabar` para guardar lo anterior; el resumen identifica que está truncado. Solo observa requests `xhr`, `fetch` y `document`; las consecutivas con igual método, ruta reducida y operationName se agrupan con `repeticiones`. Imágenes, fuentes, estilos y otros tipos no consumen el cupo. Cerrar el navegador, cancelar o un fallo de observación sí termina sin guardar.

Los clics sintéticos se ignoran. Una carga inválida del binding se descarta y se cuenta en el resumen, sin cancelar toda la sesión. Un marco que falla durante la lectura se omite con un aviso fijo; los demás siguen disponibles para guardar.

## Qué contiene el archivo

Las rutas usan la lista cerrada de `redactarUrlEstricta`; un segmento desconocido, incluso si está en minúsculas, se reemplaza por `:id`.

Contiene rutas/hashes reducidos, palabras de una lista cerrada para enlaces y ancestros, y nombres de campos de formularios ASP. Para red conserva solamente método, origen y ruta reducidos y, si existe, el nombre de la operación GraphQL. También contiene el número de pasos, la duración, `truncado`, contadores de repetición y el número de cargas inválidas descartadas. `operationName` solo se conserva si es un identificador ASCII de hasta 64 caracteres.

De cada campo ASP se conservan sus nombres `name`/`id`, con los nombres que parecen datos sustituidos por `<campo>`. Los campos password se omiten por completo. De `WCE` solo se conserva que el parámetro existe, nunca su valor.

Un `name` o `id` dinámico formado solo por letras (o por letras y guiones bajos, como el ejemplo ficticio `cliente_ejemplo`) pasa `claveVisible` y puede conservarse tal cual. El filtro comprueba la forma del identificador, no su significado. Es un riesgo bajo conocido: el humano debe revisar **cada nombre de campo** del resumen y del JSON antes de compartir el archivo, aunque no tenga cifras ni caracteres sospechosos. Si un nombre contiene un dato de negocio, no compartas el archivo.

No contiene valores de campos, textos de etiquetas/celdas/opciones, cuerpos, variables o cabeceras de requests, cookies, respuestas, capturas de pantalla ni video. Los enlaces sin ruta útil ni palabra conocida aparecen como `enlace_sin_palabra_conocida`.

El archivo se guarda únicamente en `<directorio de configuración>/grabaciones/<fecha>.json`. Respeta `DEFONTANA_MCP_DIR` y la ubicación de configuración de Windows; en sistemas POSIX la subcarpeta tiene permisos `0700` y el archivo `0600`. En Windows se usan las ACL del perfil. No acepta una carpeta de destino como argumento y rechaza rutas dentro de repositorios git sin ignorar.

## Antes de mandarlo al Director

No compartas el JSON. Desde la raíz del producto, crea un resumen filtrado con la ruta que el comando mostró al terminar:

```bash
node scripts/resumen-traza.mjs "<ruta-del-json>" > resumen-observacion.txt
```

El resumidor de grabaciones imprime únicamente caminos de lista cerrada, palabras conocidas, banderas y conteos. Rechaza formatos mezclados, archivos especiales y archivos grandes. Aun así, revisa `resumen-observacion.txt` antes de compartirlo.

Lee el resumen de la terminal y abre tú el JSON localmente. Comprueba:

- Que el camino corresponda a lo que navegaste y que los campos sean nombres técnicos del formulario.
- Que no haya RUT, ningún `@`, montos, nombres de clientes/empresas/personas, folios ni otros datos de negocio.
- Que no haya contraseñas, claves, tokens, cookies ni valores de inputs, selects u options.

Antes de escribir se aplican los detectores existentes de redacción y secretos; si alguno coincide, no se guarda y se informa solo la regla y el paso. Esta defensa no tiene un detector específico de tarjetas ni garantiza reconocer todo dato arbitrario. La revisión manual sigue siendo necesaria.

Si encuentras un dato, no compartas el archivo: informa el tipo de problema sin pegar el valor. El comando termina recordando: «revisa el archivo antes de pegarlo en cualquier lado — nunca debería traer valores, pero una revisión de más no está de más», junto con la ruta. Ese recordatorio también se agregó a la salida de `doctor --verificar-acciones --debug`.

## Observación desde ventana vacía

El humano también puede iniciar una observación sin preparación automática:

```bash
node dist/cli/index.js doctor --grabar-manual
```

Se abre una ventana vacía, sin cargar ni guardar sesión. El observador se instala antes de que el humano introduzca la dirección y navegue; si corresponde, el humano inicia sesión por su cuenta. Se usan las mismas reglas de cancelación, guardado y revisión descritas arriba. La observación no comprueba el funcionamiento de las acciones y no certifica que los eventos correspondan a una operación segura; la persona decide qué hacer en el navegador.
