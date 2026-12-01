<!--
NO incluyas datos reales en el PR, en los commits ni en los fixtures: nada de RUT, nombres, montos,
folios, correos, capturas con información real, trazas, storageState ni logs de una cuenta real.
EN: Do NOT include real data in the PR, commits or fixtures (RUTs, names, amounts, emails,
screenshots with real info, traces, storageState or logs from a real account).
-->

## Qué cambia / What changes

<!-- Resumen breve. Si agrega una acción, enlaza el issue "Nueva acción". -->

## Cómo se probó / How it was tested

<!-- Contra el mock. Si probaste con una cuenta real, informa SOLO pasó/falló, tiempos y número de filas. -->

## Checklist

- [ ] `npm run lint`, `npm run build` y `npm test` pasan localmente.
- [ ] Agregué o actualicé tests (e2e contra el mock para acciones nuevas: normal, filtro, vacío y truncado).
- [ ] **Sin datos reales**: fixtures escritos a mano solo con "Comercial Ejemplo SpA", 11.111.111-1, terceros con "Ejemplo" en el nombre y correos `@ejemplo.cl`.
- [ ] `test/anti-fuga.test.ts` pasa y no agregué excepciones a la lista permitida.
- [ ] No hay capturas, trazas, `storageState`, `.env` ni logs reales en el diff.
- [ ] **Solo lectura por defecto**: si la acción escribe, está marcada `modo: "escritura"`, no aparece sin `--permitir-escritura` y exige confirmación.
- [ ] Respeta el rate limit (sin navegaciones extra ni paralelismo nuevo).
- [ ] Los logs nuevos pasan por el logger redactado y no registran payloads de datos.

*EN summary: lint/build/test pass; tests added; no real data (fake fixtures only); anti-leak test passes; no screenshots/traces/storageState/logs; read-only by default (writes gated and confirmed); rate limit respected; logs redacted.*
