---
name: Reporte de error / Bug report
about: Algo no funciona como se espera / Something doesn't work as expected
title: "[bug] "
labels: bug
---

> **NO pegues datos reales.** Nada de RUT, nombres de clientes o proveedores, montos, folios, correos, capturas con información real, trazas de Playwright, `storageState` ni logs de una cuenta real. Si puedes, reprodúcelo en el modo demo (`--entorno mock`) con "Comercial Ejemplo SpA" (11.111.111-1).
> Si es una vulnerabilidad, **no abras un issue**: usa el canal privado de [SECURITY.md](../../SECURITY.md).
>
> *EN: Do NOT paste real data (RUTs, customer names, amounts, emails, screenshots with real info, traces, storageState or logs from a real account). Reproduce with demo mode if possible. Security issues go through SECURITY.md, not here.*

## Qué pasó / What happened

<!-- Describe el error con tus palabras. Indica solo el TIPO de error, no valores. -->

## Qué esperabas / Expected behavior

## Cómo reproducirlo / Steps to reproduce

1. Comando o prompt usado (con datos ficticios):
2.
3.

- [ ] Se reproduce en modo demo (`--entorno mock`)
- [ ] Solo ocurre con una cuenta real

## Entorno / Environment

- Versión de `defontana-mcp` (`defontana-mcp --version`):
- Sistema operativo:
- Node (`node -v`):
- Cliente MCP (Claude Code, Claude Desktop, Cursor, VS Code, otro):
- Acción afectada (p. ej. `ventas_listar_facturas`):
- Salida de `defontana-mcp doctor` (no imprime secretos, pero revísala antes de pegar):

```
```

## Checklist

- [ ] Revisé que este reporte **no contiene datos reales**, RUT ni capturas con información real.
- [ ] No adjunté trazas, `storageState`, `.env` ni logs de una cuenta real.
