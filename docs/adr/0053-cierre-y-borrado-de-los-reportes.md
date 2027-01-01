# 0053. Los reportes se cierran solos y se borran a los doce meses

- **Estado:** aceptada
- **Fecha:** 2027-01-01

## Contexto

`reports/{n}` une cada envío con su cuenta y la issue privada lleva un
comentario con el uid (HU-1369). Sin un plazo, ambos se conservan mientras
exista la cuenta.

## Decisión

- Una función programada lee a diario la issue privada de cada reporte abierto.
  Cerrada como `completed` queda `resolved`; como `not_planned`, `discarded`; en
  ambos casos se guarda `closedAt`. Si la issue ya no existe (410), queda
  `discarded` con la fecha de esa ejecución.
- Doce meses después de `closedAt` se borra el comentario del uid y, después, el
  registro.
- Un fallo de GitHub deja el reporte como estaba y se reintenta al día
  siguiente, sin detener los demás.

## Consecuencias

- Sustituye en parte a ADR 0048, en lo que llega a GitHub: además de las
  respuestas y los datos del dispositivo, la issue privada lleva un comentario
  con el uid, hasta que se borra la cuenta o vence el plazo.
- Una issue cerrada con otro motivo (por ejemplo, duplicada) deja el reporte
  abierto.
