# 0054. Editar, exportar y avisar en la zona del plan

- **Estado:** aceptada
- **Fecha:** 2027-01-01

## Contexto

Con la zona de cada plan guardada
([ADR 0049](0049-zona-horaria-de-cada-plan.md)), editarlo, exportarlo o avisar
desde otra zona todavía podía mover sus horas o sus días.

## Decisión

Supersede del ADR 0049 que un cambio de fechas tome la zona del dispositivo:

- El editor muestra y guarda las horas en la zona del plan, dice cuál es y el
  plan la conserva. Una fecha sin tocar guarda el mismo instante.
- Los días de un plan de día completo son los de su zona, al guardar, en el
  `.ics`, en el enlace de Google Calendar y en los recordatorios, que llegan a
  las 09:00 de la zona de quien los recibe.
- Un plan sin zona, o con una que `Intl` no conoce, se trata como antes.

## Consecuencias

- La zona de un plan no se puede cambiar desde el editor.
- Una hora que no existe en el dispositivo (salto de horario de verano) puede
  mostrarse una hora desplazada; sin tocarla, se guarda igual.
