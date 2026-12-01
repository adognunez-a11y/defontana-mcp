/**
 * Credenciales fijas del mock. Viven en `mock/` (no en `src/`) porque son del
 * propio simulador: valores de prueba, nunca de una cuenta real. `mock/`
 * compila aparte a `dist/mock/` (ver `tsconfig.mock.json`); el núcleo
 * (`src/cli/montaje.ts`) las carga con un `import()` dinámico de
 * `dist/mock/credenciales.js`, igual que hace con `iniciarMock()`, para no
 * necesitar que `src/` importe fuentes de `mock/` (rompería `rootDir`).
 */
export const CREDENCIALES_MOCK = { correo: "demo@ejemplo.cl", contrasena: "demo-ejemplo" } as const; // secretos:permitido (valor de prueba)
