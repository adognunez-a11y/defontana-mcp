# Seguridad / Security

> **EN summary:** `defontana-mcp` runs locally and handles your Defontana credentials, session and accounting data. Report vulnerabilities **privately** through GitHub Security Advisories ("Report a vulnerability" in the repo's Security tab). Never include real credentials, RUTs, company data, screenshots, traces or logs in a report. Only the latest released minor version receives security fixes.

## Reportar una vulnerabilidad

- Usa el canal **privado** de GitHub: pestaña **Security › Report a vulnerability** (GitHub Security Advisories) del repositorio, cuando sea público.
- **No abras un issue público** para vulnerabilidades.
- **No incluyas** credenciales reales, RUT, nombres de clientes, montos, capturas, trazas de Playwright, `storageState` ni logs de una cuenta real. Si necesitas mostrar el problema, reprodúcelo contra el modo demo (`--entorno mock`) con los datos ficticios de "Comercial Ejemplo SpA" (11.111.111-1).
- Intentaremos responder el acuse de recibo en un plazo de 7 días y acordar contigo la fecha de divulgación.

## Versiones soportadas

| Versión | Soporte de seguridad |
|---|---|
| Última versión menor publicada (`0.x` más reciente) | Sí |
| Versiones anteriores | No; actualiza a la última |
| Código sin publicar (`main`) | Mejor esfuerzo |

Mientras el proyecto esté en `0.x`, las correcciones de seguridad solo se publican sobre la última versión.

## Modelo de amenazas (resumen)

### Activos

| Activo | Dónde vive |
|---|---|
| **Credenciales** de Defontana (correo y contraseña) | Keychain del sistema (`@napi-rs/keyring`); como respaldo, variables de entorno o un `.env` local ignorado por git |
| **Sesión** (`storageState` de Playwright: cookies y localStorage) y tokens de módulo | `storageState` en `~/.config/defontana-mcp/` con permisos `0700`/`0600`; los tokens de módulo solo en memoria |
| **Datos contables** de la empresa (documentos, montos, RUT de terceros, stock) | Solo en la respuesta de la tool al agente; nunca en logs |

### Amenazas y mitigaciones

| Amenaza | Mitigación |
|---|---|
| **Fuga en logs o en el repo** (contraseña, cookies, tokens, RUT o datos que terminan en un log, un issue, un fixture o un commit) | Logs a stderr con redacción obligatoria (contraseña nunca entra al logger; `authorization`/`cookie` → `[REDACTADO]`; JWT → `[JWT]`; RUT → `**.***.***-*`; correo enmascarado; sin payloads de datos ni en `--debug`). Trazas, capturas y videos apagados por defecto. `.gitignore` cubre `.env`, sesión, trazas y descargas. Fixtures escritos a mano y `test/anti-fuga.test.ts` que falla ante RUT o correos fuera de la lista permitida. Secret scanning (gitleaks) en CI. Plantillas de issue y PR que prohíben pegar datos reales |
| **Prompt injection que intente escribir** (contenido de un documento o de una página que le ordena al agente modificar datos en el ERP) | **Solo lectura por defecto**: las acciones de escritura no se registran en MCP sin `--permitir-escritura`, que se fija en la configuración del cliente y es visible para el usuario. Lista blanca por acción. En modo lectura la capa de red rechaza toda `mutation` GraphQL, con una sola excepción: las de generar un informe de Inventario › Mis Informes (lista cerrada por campo raíz, solo hacia la API de informes, nunca combinadas con otra). Esas crean una operación de informe en el ERP y no modifican datos; sus tools no se anuncian como `readOnlyHint`, para que el cliente pueda pedir aprobación. La guarda solo permite esas mutations a las acciones marcadas `generaEnErp`, así la anotación y el bloqueo no pueden divergir. Cada escritura exige un **token de confirmación** HMAC de un solo uso, ligado al input exacto y con expiración de 5 min, tras mostrar el resumen al usuario. La contraseña nunca viaja por MCP: ninguna tool la acepta ni la devuelve |
| **Prompt injection por los datos** (una descripción de artículo o un nombre de proveedor con instrucciones para el agente) | Los textos del ERP llegan al agente tal cual, como datos. Este servidor no ofrece escrituras por defecto, así que por sí solo no puede modificar nada; el riesgo depende de las otras herramientas que tenga tu agente. Trata las respuestas como datos no confiables y no combines este servidor con herramientas que envíen información fuera sin tu aprobación |
| **Credenciales enviadas a un sitio falso** | En `--entorno real` la URL base solo puede ser `https://portal.defontana.com`; cualquier otra (por flag o por variable de entorno) se rechaza antes de abrir el navegador. El login verifica el origen de la página y el destino del formulario antes de escribir |
| **Robo del `storageState`** (otro proceso o usuario del equipo, un backup o un sync de la carpeta) | Archivo fuera del repo y del directorio de trabajo, permisos `0600` verificados y corregidos al leer. `logout` borra sesión y keychain. Se recomienda no sincronizar `~/.config/defontana-mcp/` con servicios en la nube y cifrar el disco |
| **Scraping agresivo** (que la herramienta, un bug o un agente en bucle sature la cuenta o parezca abuso) | Concurrencia de 1 acción en cola FIFO; **1 navegación cada 2 s**; llamadas directas a APIs a 2/s con ráfaga de 4; backoff exponencial ante 429/5xx con 3 reintentos; tope de filas por acción con `truncado: true`. No existe un modo más rápido que el por defecto |
| **Dependencias comprometidas** | `npm ci` con lockfile, dependencias mínimas, CI con permisos `contents: read` |

### Fuera de alcance

- La seguridad de la propia plataforma de Defontana.
- Un equipo ya comprometido (malware con acceso a tu usuario puede leer el keychain y la sesión).
- El uso que hagas de la herramienta respecto de los Términos de Servicio de Defontana: revísalos antes de usarla.

`defontana-mcp` es un proyecto independiente, sin afiliación con Defontana.
