# 0037 · Avisos activados por defecto en cada evento

- **Fecha:** 2026-12-27 · **Estado:** aceptado · **Tarjeta:** HU-1070
- **Sustituye:** el valor por defecto **desactivado** del interruptor `notify` en el punto 3 del [0032](0032-plan-por-evento-y-notificaciones.md). El resto del 0032 sigue vigente.

## Contexto

El 0032 pedía activar el aviso evento por evento. Quien ya había aceptado las notificaciones y configurado su cuenta no recibía nada de un evento hasta acordarse de activarlo.

## Decisión

Todo evento con fecha avisa a quien ha aceptado las notificaciones. El interruptor del evento sólo sirve para silenciarlo. En el servidor:

- Sin documento `eventReminders` para esa persona y evento: se avisa con las antelaciones de la cuenta.
- `notify: false`: el evento queda silenciado.
- `notify: true`: se avisa, con `notifyLeadMin` propia si la tiene.

No cambian las demás condiciones: consentimiento (`consentVersion > 0`, [0036](0036-base-legal-para-enviar-avisos.md)), interruptores por tipo de la cuenta, zona horaria válida y ser miembro del evento.

## Consecuencias

- Esta decisión sólo cambia la regla de cálculo. Qué eventos se recalculan y con qué disparadores no cambia aquí (HU-1071): un evento sin documento `eventReminders` no se programa hasta que algo lo recalcule.
- Borrar un documento `eventReminders` ya no silencia el evento: lo devuelve a las antelaciones de la cuenta.
