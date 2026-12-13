# 0021 · Medición de uso de IA: un registro de tokens por generación en la nube

- **Fecha:** 2026-12-13 · **Estado:** propuesto · **Issue:** GH-555 (HU-555)
- **Complementa a:** [0018](0018-barrida-en-servidor-al-borrar-la-cuenta.md) (la barrida anonimiza estos registros en vez de borrarlos).

## Decisión

Cada generación que de verdad se ejecuta en la nube (`inferenceSource === 'in_cloud'`; nunca en el dispositivo) crea un documento en `aiUsage/{autoId}` con: `userId`, `model` (por defecto `gemini-2.5-flash-lite`), `promptTokenCount`, `candidatesTokenCount`, `totalTokenCount` (de `usageMetadata`), `durationMs` y `createdAt` (hora del servidor). Si la respuesta no trae `usageMetadata`, no se registra nada.

El registro es fire-and-forget: un fallo al escribir se captura y nunca rompe ni retrasa la generación.

## Por qué tokens y no euros

El precio cambia y su tabla debe verificarse en la fuente oficial. Guardar tokens permite aplicar cualquier tarifa después, y corregirla, sin reescribir el histórico.

## Reglas y privacidad

- Los clientes sólo pueden **crear** su propio registro (`userId == request.auth.uid`, campos exactos, enteros ≥ 0, `createdAt == request.time`). **Ni leer, ni actualizar, ni borrar**: el cliente no ve su consumo; la lectura es del servidor/consola.
- Al borrar la cuenta, la barrida (`sweepOwnedData`) **anonimiza**: pone `userId = 'deleted'`. Se conservan los totales para dimensionar el servicio, pero ya no identifican a nadie. Es idempotente: tras reescribirlos no vuelven a coincidir con la consulta.
- La política de privacidad lo declara junto a lo que sobrevive al borrado.

## Límites

- Sin tope ni facturación por usuario: sólo medición.
- Un cliente modificado puede omitir o falsear sus propios registros (la escritura es del cliente); sirve para dimensionar, no para cobrar.
