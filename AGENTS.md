# AGENTS.md

## Qué es
`defontana-mcp` es un servidor MCP y CLI en Node/TypeScript que opera Defontana con Playwright,
usando la sesión local del usuario y sin API oficial. Es local y de solo lectura por defecto, y
devuelve JSON estructurado. Proyecto independiente, no afiliado a Defontana.

## Mapa del código
- `src/acciones/` — registro explícito y las acciones de lectura publicadas. La v1.0 es **solo inventario** (13 acciones: 5 consultas y los 8 informes de Mis Informes, con su flujo común en `inventario/mis-informes.ts`). Ventas, contabilidad, reportes y la búsqueda vieja escrita sobre una hipótesis están en reserva en `test/ayudas/reserva/`, solo contra el mock, para los tests del núcleo. `prueba.ts` es solo para tests.
- `src/cli/` — CLI `defontana-mcp`: comandos, flags, demo, doctor e instalación.
- `src/mcp/` — servidor MCP por stdio (stdout reservado a JSON-RPC).
- `src/nucleo/` — motor compartido: contrato de acción, ejecutor, configuración, límites, confirmación, redacción, trazas y parseo.
- `src/sesion/` — credenciales/keychain, navegador, ASP y SPA, red y archivos.
- `src/docs/` — generador de `docs/acciones.md`.
- `mock/` — Defontana simulado (ASP, GraphQL, pantallas, servidor) y fixtures ficticios. `mock/inventario.ts` responde con la forma REAL de inventario y OC y rechaza consultas que no calcen.
- `test/` — unitarios, anti-fuga, e2e de acciones contra el mock, CLI, MCP y sesión.
- `scripts/` — `secretos.mjs`, `docs-acciones.mjs`, `resumen-traza.mjs` y hook `pre-commit`.
- `docs/` — referencia generada, ficha técnica y verificación manual.

## Comandos
```bash
npm ci
npx playwright install chromium     # solo si no hay Google Chrome
npm run build                       # src/ y mock/ -> dist/, copia fixtures
npm test                            # Vitest; requiere build previo
npm run lint                        # ESLint
npm run typecheck                   # tipos de src/, mock/ y test/
npm run secretos                    # gitleaks (si está) + patrones propios
npm run verificar                   # lint + build + test (lo mismo que CI)
npm run demo                        # Defontana simulado, datos ficticios
npm run docs:acciones               # regenerar docs/acciones.md tras cambiar acciones
```

Verificación real (solo la corre el humano, con su cuenta y sesión):
`node dist/cli/index.js doctor --verificar-acciones` (entorno real por defecto; reporta solo esquema, filas y tiempo). Nunca la ejecutes tú.

## Reglas duras
- Nada contra Defontana real, ni credenciales, ni `~/.config/defontana-mcp/` (sesión, descargas, verificación): no leer, listar ni escribir ahí.
- Nunca adivines una API: la consulta (operación, argumentos y campos) sale de una ficha técnica verificada contra el ERP real (`docs/ficha-inventario.md`).
- Cero datos reales en el repo: fixtures escritos a mano y ficticios ("Comercial Ejemplo SpA", RUT 11.111.111-1, terceros con "Ejemplo", correos `@ejemplo.cl`, URLs `127.0.0.1`/`localhost`/`ejemplo.cl`). No copies respuestas reales ni archivos de `datos/`, `informes/`, `.env` o `auth.json`.
- Nada de publicar, crear remotos ni `push`.
- Solo lectura por defecto: sin `mutation`, salvo las de generar informe de la lista cerrada `src/nucleo/informes.ts` (por campo raíz y solo hacia la API de informes); escritura solo con lista blanca (`--permitir-escritura <acción>`) y token de confirmación.
- No toques `src/sesion/` ni `src/nucleo/` sin revisión de seguridad.
- No uses `console.log`: usa `ctx.log`. No abras navegadores ni hagas llamadas en paralelo por fuera del núcleo.

## Convenciones
- Comentarios, nombres de acciones y documentación en español.
- Acción: `<dominio>_<verbo>_<objeto>`, minúsculas y `_` (`^[a-z]+_[a-z_]+$`); dominio entre `contabilidad`, `ventas`, `compras`, `inventario`, `tesoreria`, `reportes`; archivo `src/acciones/<dominio>/<verbo-objeto>.ts`.
- Una acción nueva: un `export default definirAccion({...})`, `modo: "lectura"`, esquema zod con `.describe()`, sin campos reservados (`entorno`, `urlBase`, `ritmo`, `maxFilas`, `ver`, `debug`, `permitirEscritura`, `json`, `si`, `help`, `version`, `confirmacion`), import estático en `src/acciones/index.ts`, fixture propio en `mock/fixtures/<dominio>/<acción>/`, resolver en `mock/inventario.ts` (inventario y OC, forma real) o `mock/graphql.ts`, y e2e en `test/acciones/`. `test/unit/registro.test.ts` falla si un archivo de `src/acciones/` no está registrado.
- Tras cambiar acciones: `npm run build && npm test && npm run lint && npm run typecheck && npm run docs:acciones && npm run secretos`.
- No agregues excepciones a `test/anti-fuga.test.ts`: corrige el fixture.
