# ADR 0044: deshacer el borrado de un plan

**Estado:** aceptada

## Contexto

Borrar pedía confirmación y no tenía vuelta atrás (#1181).

## Decisión

- Sin diálogo: «Plan borrado · Deshacer» durante 6 segundos.
- El borrado pendiente vive en memoria (`application/delete-event.ts`). No se
  escribe nada hasta que vence el plazo, y entonces se usa el borrado atómico
  del repositorio. Otro borrado completa antes el que esperaba.
- Si la aplicación se cierra o cambia la cuenta antes, el plan **se conserva**.

Descartado: completar el borrado al cerrar (una transacción en `pagehide` no
tiene garantías) y marcar el plan como borrado (cambia el modelo y las reglas).

## Consecuencias

- El documento y la imagen nunca quedan a medias por cerrar la aplicación.
- Quien cierre antes de 6 segundos volverá a ver el plan.
