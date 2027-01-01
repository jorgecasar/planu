# 0052 · Servir el calendario del enlace secreto

- **Fecha:** 2027-01-01 · **Estado:** propuesto · **Issue:** GH-1329
- **Complementa a:** [0050](0050-enlace-secreto-de-calendario.md).

## Contexto

Una aplicación de calendario sólo sabe pedir una dirección: no inicia sesión ni pasa App Check.

## Decisión

1. **`calendarFeed` es una función HTTP pública de sólo lectura,** en `europe-west1`, que recibe el secreto en `?token=`.
2. **Sirve los planes en los que la persona es miembro en ese momento** (`memberIds`) y que tienen fecha o día elegido.
3. **Enlace inexistente, anulado o caducado y cuenta deshabilitada, borrada o sin verificar responden igual:** un calendario vacío con código 200.
4. **30 lecturas por hora y enlace,** contadas por el hash antes de buscar el enlace. Por encima responde 429 sin calendario, con `Cache-Control: no-store` y `Retry-After`.
5. **El coste se acota** además con `maxInstances: 10` y `Cache-Control: private, max-age=3600, must-revalidate`.
6. **Toda respuesta lleva** `X-Content-Type-Options: nosniff` y `Referrer-Policy: no-referrer`.
7. **El generador `.ics` es una copia** de la parte necesaria del de `apps/web`, que `functions` no puede importar. La copia quita además los controles C1, U+2028 y U+2029, y sólo emite `URL` para direcciones `http` o `https` sin espacios ni controles.
8. **Los planes de día completo se fechan en su `timeZone`.** Sin zona válida, en la medianoche UTC más cercana.
9. **Un secreto sin el formato del generador (43 caracteres base64url)** recibe la respuesta de un enlace inexistente sin tocar Firestore.
10. **Una lectura trae como mucho 1000 planes.**

## Consecuencias

- Al anular un enlace, la aplicación de calendario vaciará los planes en su siguiente lectura.
- El código no registra el secreto, pero **el registro de peticiones de Cloud Run guarda la URL completa.** Excluir las de `calendarFeed` de esos registros en Cloud Logging es obligatorio antes de desplegar la función.
- Un plan sin zona escrito a 12 horas o más de UTC puede salir un día desplazado.
