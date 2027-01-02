# 0056. Las lecturas del calendario se cuentan sólo para enlaces guardados

- **Estado:** aceptada
- **Fecha:** 2027-01-02

## Contexto

El punto 4 del ADR 0052 cuenta cada lectura antes de buscar el enlace.

## Decisión

`calendarFeed` busca primero el enlace y sólo cuenta la lectura si está
guardado. El límite de 30 por hora y enlace no cambia.

## Consecuencias

- Sustituye al orden descrito en el punto 4 del ADR 0052.
- Una dirección sin enlace guardado recibe siempre el calendario vacío.
