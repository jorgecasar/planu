# 0020 · Cuota de escritura por usuario: un contador que sólo se mueve con su evento

- **Fecha:** 2026-12-13 · **Estado:** propuesto · **Issue:** GH-543 (HU-543)
- **Complementa a:** [0007](0007-client-side-user-directory.md), que no se reescribe. La alerta de facturación es infraestructura y se trata aparte.

## Decisión

Un documento `userQuotas/{uid}` con `{events, lastEventId}` cuenta los eventos de la cuenta. Las reglas sólo dejan crear un evento si el mismo lote sube ese contador en uno nombrando el evento (`getAfter`), y sólo dejan tocar el contador si se mueve con su evento: +1 al crearlo, −1 al borrarlo, nunca más allá de `maxEvents()`. Tope provisional: **500 eventos** por cuenta, una constante en `firestore.rules` y otra en `user-quota.ts`.

## Por qué esta opción

1. Las reglas no cuentan colecciones; un contador atado al evento por `getAfter`/`existsAfter` es lo mínimo que lo hace imposible de saltar o reiniciar sin servidor (ADR 0007 sigue en pie).
2. Un límite de ritmo (`lastWriteAt` contra `request.time`) no acota el total, y una cuenta paciente lo esquiva; el tope sí.
3. Acotar por ids no cabe: los ids de evento los genera el cliente.
4. Cuesta una lectura y una escritura más por crear o borrar un evento, no por editar.
5. El cliente escribe el número leído antes, no `increment()`: el emulador no evalúa la transformación sobre un documento existente, y con un número una lectura vieja se rechaza en vez de contarse mal.

## Límites, con honestidad

- **No frena** invitaciones, ofertas por email ni imágenes: sólo eventos. Siguen sin tope; son la siguiente rebanada (un contador igual para `eventInvitesByEmail` choca con que las borran el invitado y el reclamo, no sólo el dueño).
- **No frena** el tamaño ni la frecuencia: 500 eventos de 1 MiB siguen siendo caros; lo acota `isValidEvent()`.
- Los eventos anteriores a la cuota no están contados: el contador empieza en 0 y borrar uno antiguo libera un hueco que nunca ocupó. Holgura de a lo sumo el número de eventos previos.
- Quien borra un evento sin bajar el contador sólo se perjudica a sí mismo.
- Nadie impide crear cuentas nuevas: la cuota es por cuenta; la acota la verificación de email (0011) y, más adelante, App Check.
- Borrar la cuenta borra el contador, y lo hace el servidor (la barrida del 0018, `sweepOwnedData`). El dueño sólo puede borrarlo si cuenta 0: si pudiera borrarlo con eventos, reiniciaría la cuenta y se saltaría el tope.
- El mensaje de cara al usuario cuando se alcanza el tope (hoy es un error genérico de permisos) queda pendiente.
