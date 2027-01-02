# 0038 · Compartir un evento por enlace revocable

- **Fecha:** 2026-12-26 · **Estado:** propuesto · **Issue:** GH-981
- **Complementa a:** [0006](0006-sharing-with-invited-members.md).

## Contexto

Hoy sólo se comparte un evento invitando a una dirección o a una cuenta concreta (0006). Un enlace permite compartir sin conocer el correo de nadie, pero es una credencial al portador: quien lo recibe, también reenviado, puede usarlo.

## Decisión

1. **Se comparte por un enlace revocable.** Los eventos siguen siendo privados: el enlace no abre la lectura de `events`.
2. **`eventShareLinks` y `rateLimits` son de sólo servidor.** Ningún cliente las lee ni las escribe.
3. **El token es un secreto de alta entropía** y sólo se guarda su hash.
4. **`expiresAt` es un `Timestamp` de Firestore que fija el servidor,** con una vida máxima de 30 días.
5. **El servidor comprueba `expiresAt` en cada lectura,** tanto en enlaces como en límites de uso: el borrado por TTL se retrasa (alrededor de 24 h).
6. **Antes de entrar no se muestran ni el lugar ni la imagen,** ni datos derivados de ellos: coordenadas, URL de mapas, miniaturas, blurhash, texto alternativo de la imagen ni URL de descarga.
7. **Las claves de los límites de uso son hashes,** nunca la IP ni el correo en claro.
8. **Revocar borra el enlace y no expulsa a nadie:** quienes ya entraron conservan su acceso.
9. **La vista previa sin cuenta lee sólo el enlace.** Al crearlo se copian en él título, fechas y nombre público del dueño; si el evento cambia después, la copia no se actualiza hasta regenerar el enlace.

## Consecuencias

- Las dos colecciones quedan cerradas en `firestore.rules` y caducan por TTL sobre `expiresAt` (`firestore.indexes.json`).
- `storage.rules` no cambia.
- Quien tenga un enlace vigente podrá usarlo hasta que caduque o se revoque.

## Pendiente

Nada de esto lo implementa todavía el código:

- Funciones para crear, revocar, consultar el estado, previsualizar y canjear el enlace.
- Rol con el que se entra y tope de miembros.
- Limpieza al borrar el evento o la cuenta.
- Exportación de los enlaces propios.
- Límites de uso atómicos.
- Metadatos de la vista previa de enlaces.
- Interfaz.
