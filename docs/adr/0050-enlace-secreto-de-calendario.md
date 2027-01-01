# 0050 · Enlace secreto de suscripción al calendario

- **Fecha:** 2027-01-01 · **Estado:** propuesto · **Issue:** GH-1328
- **Complementa a:** [0038](0038-compartir-por-enlace-revocable.md).

## Contexto

Una aplicación de calendario que se suscribe a una dirección no puede iniciar sesión: la credencial tiene que ir en la propia dirección. Es un secreto al portador sobre todos los planes de una persona.

## Decisión

1. **Cada cuenta con correo verificado tiene como mucho un enlace.** Crear otro sustituye al anterior y anularlo lo borra; ambos surten efecto al momento.
2. **El token es un secreto de 256 bits** que se devuelve una sola vez. Sólo se guarda su hash SHA-256, en `calendarLinks/{uid}`, y no se registra en ningún log.
3. **`calendarLinks` es de sólo servidor.** Ningún cliente la lee ni la escribe.
4. **El enlace vive 365 días.** Los 30 del enlace de compartir (0038) obligarían a volver a suscribir el calendario cada mes. El servidor comprueba `expiresAt` en cada lectura.
5. **Crear está limitado a 30 veces al día por cuenta,** en `rateLimits`, y las tres funciones exigen App Check.
6. **Borrar la cuenta borra el enlace.**
7. **Las tres funciones exigen una cuenta viva:** el token de sesión sigue valiendo después de deshabilitar o borrar la cuenta, así que se pregunta a Auth.
8. **Crear no revive un enlace.** Anular anota una marca en `rateLimits` y la escritura del enlace se rechaza, en la misma transacción, si la marca ha cambiado. Después de escribir se vuelve a comprobar la cuenta y, si ya no vive, el enlace se borra.

## Consecuencias

- Quien tenga el enlace podrá leer lo que sirva el calendario hasta que caduque o se anule.
- No hay TTL sobre `calendarLinks`: un enlace caducado queda hasta que se sustituye, se anula o se borra la cuenta.

## Pendiente

- Servir el calendario (HU-1329).
- Interfaz en «Mi cuenta» (HU-1330).
