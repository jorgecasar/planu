# ADR 0041: horarios de apertura en el evento

**Estado:** aceptada

Complementa al [ADR 0032](0032-plan-por-evento-y-notificaciones.md).

## Contexto

Un evento de periodo puede abrir sólo algunos días y horas. El modelo está en
`apps/web/src/domain/opening-hours.ts` (HU-1040); faltaba que las reglas
admitieran guardarlo (HU-1041).

## Decisión

- El documento del evento admite `shifts` (turnos, máximo 10) y `closedDays`
  (días cerrados, máximo 100).
- Los dos son opcionales y no entran en `hasAll`: los eventos ya guardados
  siguen siendo editables y no hace falta migración.
- Se deniegan si `kind` es `multiDay`. Sin `kind` se lee como `window`.
- Son contenido: los puede escribir quien tiene la propiedad y quien edita.

## Alternativas descartadas

- **Subcolección:** añade lecturas y reglas propias para unas pocas entradas que
  siempre se leen con el evento.
- **Validar cada elemento en las reglas:** no hay bucles, así que habría que
  desplegar la comprobación índice a índice.

## Consecuencias

- Las reglas sólo acotan el número de elementos, no su forma ni su tamaño.
  Quien puede editar el evento puede guardar elementos arbitrarios hasta el
  límite de 1 MiB del documento; lo acota además el cupo de eventos por cuenta
  ([ADR 0020](0020-cuota-de-escritura-por-usuario.md)).
- El cliente tiene que validar al leer con `openingHoursSchema()` y no dar por
  buena la forma guardada.
- Pasar a `multiDay` un evento con horarios exige borrar los dos campos en la
  misma escritura.
