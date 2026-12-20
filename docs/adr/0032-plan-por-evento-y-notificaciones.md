# 0032 · Plan por evento y notificaciones

- **Fecha:** 2026-12-20 · **Estado:** propuesto · **Issue:** #768; implicaciones legales en #438; coste de IA medido en #554
- **Complementa a:** [0030](0030-app-instalable-y-offline-first.md) (app instalable y service worker, base del Web Push) y [0027](0027-limites-de-ia-por-ventana.md) (límites de IA, que aplican a la fase posterior).

## Contexto

Un evento con fecha de inicio y fin no dice **cuándo piensa ir la persona**. Dos casos reales:

- **Festival del 7 al 10 de julio:** dura varios días; el plan es *qué días* se va.
- **Circo del 20 de noviembre al 6 de enero:** es un periodo en el que se puede ir; el plan es *un día y una hora concretos* (por defecto 2 h).

Hoy planu no distingue ambos casos ni avisa de nada: no hay notificaciones ni escritura en calendarios. Se quiere avisar antes de que el evento empiece o de que el periodo se agote sin plan, y poder llevar el plan al calendario personal.

## Decisión

1. **Tipo de evento.** Campo nuevo `kind`: `multiDay` («dura varios días») o `window` («periodo para ir»). Por defecto `window` cuando no se sabe.
   - La IA propone el valor al crear desde texto o imagen; la persona lo confirma.
   - El editor pregunta «¿Dura todos esos días o puedes ir cualquier día del periodo?» (opciones «Lasts all those days» / «Any day in the period»; el texto real va por i18n).
   - Los eventos existentes quedan sin `kind` y muestran una pregunta «¿Cómo es este evento?» hasta que se responda; mientras tanto se tratan como `window`.
2. **Plan concreto.** Campo `plannedAt` (instante) con duración `plannedDurationMin` (por defecto 120) para `window`; para `multiDay`, la lista de días a los que se va (`plannedDays: string[]`, fechas ISO). Se valida en `domain/event.ts` y en `firestore.rules` (dentro del periodo del evento).
3. **Aviso por evento.** Interruptor `notify` (por defecto **desactivado**) y antelación `notifyLeadMin`. Reglas de qué se avisa:
   - `multiDay`: antes del inicio.
   - `window` sin plan: antes de que termine el periodo, más un **último recordatorio 1–2 días antes del final**.
   - `window` con plan: antes del plan (el aviso de fin de periodo se cancela).
4. **Calendario sin lectura.** No se lee el calendario de la persona. Solo hay «Añadir al calendario» (fichero `.ics` y enlace de Google Calendar con la plantilla `https://calendar.google.com/calendar/render?action=TEMPLATE`), y únicamente para eventos **con plan**; uno sin plan no tiene hora que escribir.
5. **Push.** Firebase Cloud Messaging con Web Push: Android y escritorio; en iOS solo con la PWA instalada (0030). El token FCM se guarda en Firestore (`users/{uid}/pushTokens/{tokenId}`, con `createdAt` y agente), solo legible y escribible por su dueño. Una Cloud Function programada (cada 15 min) busca avisos vencidos, envía y marca `notifiedAt` por tipo de aviso para ser idempotente; los tokens inválidos se borran. Pedir permiso solo tras activar el primer interruptor, nunca al arrancar. El consentimiento y el tratamiento de datos se resuelven en #438 antes de lanzar.
6. **Fase posterior (otro ADR y tarjetas propias): «más información» automática.** Función en servidor que usa Gemini con *Google Search grounding* y guarda el resultado en una colección compartida `eventInfo/{key}`:
   - `key` = título normalizado + ciudad + fecha de inicio, con tabla de alias para variantes del mismo evento.
   - Sin datos de usuario; solo las funciones escriben (reglas: lectura para sesión iniciada, escritura denegada).
   - `expiresAt` = fin del evento + 30 días, con TTL de Firestore.
   - Se refresca si tiene más de 7 días y el evento está a menos de 30 días; caché negativa para búsquedas sin resultado.
   - Coste medido en #554; la búsqueda vectorial queda diferida.

Ejemplo de documento (campos en inglés, sin texto de interfaz):

```ts
{ kind: 'window', plannedAt: Timestamp, plannedDurationMin: 120,
  notify: true, notifyLeadMin: 1440 }
```

## Alternativas consideradas

- **Leer Google Calendar:** permitiría saber si ya hay hueco o plan, pero exige OAuth con ámbitos sensibles, verificación de la app por Google y revisión de seguridad, y amplía mucho el tratamiento de datos. Descartada; se queda en escribir con `.ics`/enlace.
- **Solo notificaciones locales del cliente:** sin servidor, pero el navegador no dispara avisos programados con la app cerrada de forma fiable (las *Notification Triggers* no se han estandarizado) y no funcionaría en iOS ni al cambiar de dispositivo.
- **Background Sync / Periodic Background Sync:** pensado para reintentar envíos, no para avisar a una hora; solo Chromium y con heurísticas de engagement, sin garantía de hora. No sirve como mecanismo de aviso.
- **Correo electrónico en lugar de push:** más fiable en iOS, pero exige proveedor, plantillas y baja; se puede añadir después como canal alternativo.

## Consecuencias

- Modelo de datos y reglas crecen (`kind`, `plannedAt`, `plannedDurationMin`, `plannedDays`, `notify`, `notifyLeadMin`, `pushTokens`); hay que actualizar `docs/backend.json`, esquemas de la IA y exportación.
- Aparece infraestructura nueva: función programada, consultas por aviso vencido (índice sobre el siguiente aviso calculado, `nextNotifyAt`) y coste de FCM (gratuito) más las invocaciones.
- Los avisos dependen del permiso del navegador: si se deniega o iOS no tiene la PWA instalada, el interruptor debe decirlo y no fingir que avisará.
- Los eventos antiguos arrastran una pregunta pendiente hasta que se responda.
- La fase de «más información» introduce la primera colección compartida entre usuarios; sin datos personales, pero con reglas distintas a las de 0002.

## Plan incremental

1. Modelo `kind`, `plannedAt` y migración suave; editor con la pregunta y la IA que lo propone.
2. «Añadir al calendario» (`.ics` + enlace) para eventos con plan.
3. Interruptor y antelación por evento, sin envío aún (solo guardar).
4. FCM: registro del token, permiso, Cloud Function programada y pruebas con emulador. Bloqueado por #438.
5. Fase posterior: ADR propio para `eventInfo`.

## Preguntas abiertas

1. ¿Antelación por defecto al activar el aviso (1 día, 1 semana) y opciones permitidas?
2. ¿Hora del día del recordatorio final de `window` (p. ej. 09:00 en la zona del evento)?
3. ¿Una persona con varios dispositivos recibe el aviso en todos o solo en el último activo?
4. En eventos compartidos, ¿el plan y el aviso son por persona o del evento entero?
5. ¿Qué texto legal y qué base (consentimiento explícito) exige #438 para guardar el token?
6. ¿Se ofrece correo como canal alternativo para iOS sin PWA?
