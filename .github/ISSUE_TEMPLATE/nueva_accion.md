---
name: Propuesta de nueva acción / New action proposal
about: Propón una acción nueva (una pantalla de Defontana por función) / Propose a new action
title: "[acción] <modulo>_<verbo>_<objeto>"
labels: nueva-accion
---

> **NO pegues datos reales.** Nada de RUT, nombres, montos, folios, correos, capturas con información real, HAR, trazas ni respuestas reales de la API. Describe la pantalla y la forma de los datos con valores inventados ("Comercial Ejemplo SpA", 11.111.111-1, "Cliente Ejemplo Ltda.", `demo@ejemplo.cl`).
>
> *EN: Propose one action per screen/function. Do NOT paste real data, screenshots with real info, HAR files or real API responses. Use made-up values only.*

## Nombre propuesto / Proposed name

`<modulo>_<verbo>_<objeto>` (p. ej. `compras_listar_ordenes`)

## Para qué sirve / Use case

<!-- Qué pregunta le haría un contador o CFO al agente. Ej.: "¿Qué órdenes de compra están por aprobar?" -->

## Pantalla de Defontana / Screen

- Ruta en el menú (p. ej. Compras › Órdenes de compra):
- Una acción = una pantalla y una función. Si son varias, abre una propuesta por cada una.

## Generación de la pantalla / Screen generation

- [ ] **ASP antiguo en iframe** (formulario con "Vista previa"/"Exportar")
- [ ] **Angular + GraphQL** (pantallas "Nuevo"; hay una request a una API al abrirla)
- [ ] **Servicio propio REST/serverless** (informes asíncronos: generar → esperar → bajar)
- [ ] No lo sé

## Lectura o escritura / Read or write

- [ ] **Lectura** (no cambia nada en el ERP)
- [ ] **Escritura** (crea, modifica, aprueba o anula algo). Requiere `--permitir-escritura`, lista blanca y confirmación explícita. Describe los efectos y si es reversible:

## Entrada y salida esperadas / Expected input and output

```ts
// Entrada (valores inventados)
{ desde: "2026-09-01", hasta: "2026-09-30" }

// Salida (valores inventados)
{ filas: [{ rut: "22.222.222-2", razonSocial: "Cliente Ejemplo Ltda.", total: 119000 }], truncado: false }
```

## Checklist

- [ ] Esta propuesta **no contiene datos reales**, RUT reales ni capturas con información real.
- [ ] Revisé que no exista ya una acción o propuesta igual.
