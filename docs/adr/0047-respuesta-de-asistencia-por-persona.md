# 0047 · La respuesta de asistencia de cada persona

- **Fecha:** 2026-12-31 · **Estado:** aceptada · **Card:** HU-1321
- **Complementa a:** [0006](0006-sharing-with-invited-members.md).

## Contexto

Para saber quién va a un plan, cada miembro tiene que guardar su respuesta y los demás miembros tienen que leerla. En el documento del evento sólo escriben el dueño y los editores, así que un lector no podría responder sin abrirle una vía de escritura más.

## Decisión

1. **Colección aparte, `eventAttendance`,** con un documento por persona y plan, de id `{eventId}_{uid}`, como `eventReminders`.
2. **Cuatro campos obligatorios y uno opcional:** `eventId`, `userId`, `answer` (`yes` o `no`) y `updatedAt`, que fija el servidor. `guests`, el número de acompañantes, es un entero de 1 a 5 que sólo se admite con `answer: yes`; sin acompañantes, o con `no`, el campo no existe. No haber respondido es no tener documento.
3. **Leen los miembros del plan con el correo verificado** (ADR 0011). Consultan las respuestas de un plan filtrando por un único `eventId`; la regla lee el evento y comprueba `memberIds`. No hace falta índice compuesto. Por id sólo se puede pedir un documento inexistente si es el propio; las respuestas ajenas se leen con esa consulta.
4. **Escribe sólo su autor, mientras sea miembro.** Borrar no exige correo verificado, como en `eventReminders`.

## Consecuencias

- Autorizar una lectura cuesta además la lectura del evento.
- Quien sale de un plan deja de leer y de poder borrar su respuesta, que sigue visible para los miembros. La interfaz debe cruzarla con `memberIds`.
- Borrar el plan o la cuenta todavía no borra estas respuestas, ni las incluye la exportación de datos. Hay que resolverlo antes de que la interfaz las escriba.
