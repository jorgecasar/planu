# 0036 · Base legal para enviar avisos

- **Fecha:** 2026-12-26 · **Estado:** aceptado · **Tarea:** HU-1034
- **Complementa a:** [0032](0032-plan-por-evento-y-notificaciones.md); sustituye el punto 7 del [0034](0034-ajustes-de-notificaciones.md).

## Contexto

El punto 7 del 0034 dejaba el envío de avisos bloqueado por #438 (revisión de los textos legales), y con él la decisión sobre la edad mínima.

## Decisión

El responsable del proyecto decide que #438 **deja de bloquear el envío de avisos**, con estas condiciones. **No la ha validado un asesor legal.**

1. **Base legal:** el consentimiento (RGPD, art. 6.1.a), dado con un botón explícito. Se guardan la versión del texto y la fecha.
2. **Edad mínima:** 14 años (LOPDGDD, art. 7), dicha en privacidad y términos. No se pide la fecha de nacimiento.
3. **Encargado:** Google entrega los avisos mediante Firebase Cloud Messaging, y la política de privacidad lo dice.
4. **Datos:** token del dispositivo, ajustes de avisos por evento y zona horaria. Todos se borran con la cuenta.

## Consecuencias

- Hoy activar un interruptor en los ajustes también registra el consentimiento, no solo los botones de permiso y de activación. La política de privacidad lo dice así.
- La fecha guardada es `updatedAt`, la del último cambio de las preferencias, no una fecha propia del consentimiento. Demostrar cuándo se aceptó exigirá un campo aparte.
- Los ajustes por evento (`eventReminders`) los borra el cliente al eliminar la cuenta; las preferencias y los tokens, la limpieza del servidor.
- La edad mínima se declara, no se verifica.
- Este ADR no envía nada: hoy solo salen avisos de invitación.
- #438 sigue abierta para la revisión de los textos.
