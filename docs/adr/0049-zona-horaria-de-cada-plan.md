# 0049. Cada plan guarda la zona horaria en la que se escribió

- **Estado:** aceptada
- **Fecha:** 2027-01-01

## Contexto

Las fechas se guardan y se leen en la zona local de quien las escribe, sin
registrar cuál era ([ADR 0010](0010-all-day-flag-y-zona-horaria.md)). Sin ese
dato no se puede saber a qué instante se refiere un plan escrito desde otra zona.

## Decisión

- Campo opcional `timeZone` en el evento: nombre IANA, texto de 1 a 64
  caracteres. Las reglas comprueban tipo y longitud, no que la zona exista.
- Un plan nuevo guarda la zona del dispositivo que lo crea.
- Al editar se conserva la guardada mientras no cambien fechas ni horas
  (incluido el día elegido); si cambian, se toma la del dispositivo.
- Sin migración: un plan sin zona se lee y se edita como antes, y sólo la gana
  al cambiar fechas u horas.

Quedan fuera mostrarla, elegirla a mano y escribir `VTIMEZONE` en el `.ics`.

## Consecuencias

- La lectura y el `.ics` siguen como describe el ADR 0010, al que éste
  complementa.
- Cambiar sólo los horarios de apertura no cambia la zona.
