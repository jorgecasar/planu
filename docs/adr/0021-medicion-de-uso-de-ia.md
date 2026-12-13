# 0021 · Medición de uso de IA: un registro de tokens por generación en la nube

- **Fecha:** 2026-12-13 · **Estado:** propuesto · **Issues:** GH-555 (HU-555), GH-571 (HU-571)
- **Complementa a:** [0018](0018-barrida-en-servidor-al-borrar-la-cuenta.md) (la barrida anonimiza estos registros en vez de borrarlos) y a [0003](0003-generacion-con-ia-hibrida.md) (la nube pasa por una función propia).

## Decisión

Cada generación que de verdad se ejecuta en la nube la registra **el servidor**: la función callable `generateWithCloudAi` (gen2, europe-west1) escribe un documento en `aiUsage/{autoId}` con el SDK de administración. Campos: `userId` (el uid del token verificado, nunca uno enviado por el cliente), `model` (`gemini-2.5-flash-lite`, fijado en una constante de la función), `promptTokenCount`, `candidatesTokenCount`, `totalTokenCount` (de `usageMetadata`), `durationMs`, `createdAt` (hora del servidor) y `source: 'in_cloud'`.

Si el registro no se puede escribir, se anota en el log y la respuesta ya obtenida se entrega igualmente.

Los registros se crean con **id automático**: el uid nunca forma parte de un id, porque identificaría la cuenta aunque se anonimice el campo `userId`.

**Tope diario por cuenta** (50 por día UTC): antes de llamar al modelo, la función **reserva** un hueco en una transacción de Firestore sobre un contador por usuario y día (`aiQuota/{uid}_{yyyymmdd}`); sin hueco responde `resource-exhausted`. Si el modelo falla, el hueco se devuelve; si falla sólo la escritura del registro, el hueco se conserva (no se puede esquivar el tope haciendo fallar el registro). La reserva es atómica: peticiones concurrentes no superan el tope. Es un tope de abuso, no de facturación.

## Por qué tokens y no euros

El precio cambia y su tabla debe verificarse en la fuente oficial (el de Vertex en europe-west1 sigue sin verificar). Guardar tokens permite aplicar cualquier tarifa después, y corregirla, sin reescribir el histórico.

## Reglas y privacidad

- **Los clientes no tienen ningún acceso** a `aiUsage` y `aiQuota`: `allow read, write: if false`. El servidor escribe con el SDK de administración, que no pasa por las reglas. Esto sustituye al diseño de GH-555, donde el cliente creaba su propio registro y por tanto podía omitirlo o falsearlo.
- Al borrar la cuenta, la barrida (`sweepOwnedData`) **anonimiza**: pone `userId = 'deleted'`; un registro heredado cuyo id contenga el uid se reescribe con otro id (hash del anterior, para que una repetición converja) y se borra el antiguo. Los contadores `aiQuota` de la cuenta se borran. Se conservan los totales para dimensionar el servicio, pero ya no identifican a nadie. Es idempotente: tras reescribirlos no vuelven a coincidir con la consulta.
- La política de privacidad lo declara junto a lo que sobrevive al borrado.

## Límites

- Sin facturación por usuario: medición y tope de abuso.
- Las generaciones en el dispositivo no se cuentan: contarlas exigiría que el cliente informara al servidor de un hecho que no toca la nube, y ese contador sería falseable y un riesgo de privacidad sin beneficio claro. Queda fuera de esta decisión.

## Enmienda 2026-12-13: modelo y endpoint

`gemini-2.5-flash-lite` y los endpoints regionales de Vertex AI en Europa devuelven 404 (comprobado el 2026-12-13 con una petición mínima a cada combinación). La función sigue en europe-west1, pero llama al modelo `gemini-3.1-flash-lite` por el endpoint multirregión `eu` (`aiplatform.eu.rep.googleapis.com`), que mantiene el tratamiento en la UE. Precio (0,25 USD de entrada y 1,50 de salida por millón de tokens) tomado del anuncio de Google y de catálogos de terceros, **sin verificar** en la tabla oficial de Vertex: se contrasta con la primera factura de Cloud Billing. Los registros antiguos conservan su modelo y se valoran con su propia fila de la tabla.
