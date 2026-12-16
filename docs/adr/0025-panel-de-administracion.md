# 0025 · Panel de administración: callables con el claim `admin`, auditoría y sin correos en claro

- **Fecha:** 2026-12-13 · **Estado:** propuesto · **Issue:** GH-566 (HU-566), primera porción (sólo servidor; la interfaz llega después)
- **Complementa a:** [0003](0003-generacion-con-ia-hibrida.md) (el claim `premium` ya no se concede sólo por script), [0021](0021-medicion-de-uso-de-ia.md) (se leen sus registros), [0024](0024-informe-de-uso-y-coste-de-ia.md) (misma tabla de precios) y [0018](0018-barrida-en-servidor-al-borrar-la-cuenta.md) (la barrida también anonimiza la auditoría).

## Decisión

Dos funciones callable gen2 (europe-west1), ambas con `enforceAppCheck: true`:

- **`adminSetPremium({ email, premium })`** devuelve `{ uid, premium }`. Busca la cuenta con `getAuth().getUserByEmail`, fusiona el claim `premium` conservando el resto (misma semántica que `mergePremium` de `scripts/set-premium.js`) y escribe el claim con `setCustomUserClaims`.
- **`adminAiUsage({ days })`** devuelve, por usuario, generaciones, tokens y coste estimado en USD sobre `aiUsage`; `days` se acota a 1..90 (30 por defecto).

El claim **`admin`** lo concede sólo `scripts/set-admin.js` (REST de Identity Toolkit con la sesión `gcloud` del propietario), nunca una callable.

## Modelo de amenazas

- **Quién puede llamar:** una sesión con el claim `admin === true` (booleano estricto) **y** que lo conserve ahora: además del token, el guardia lee las claims vigentes de la cuenta con el SDK de administración. Así un administrador revocado pierde el acceso al instante y no al cabo de la hora de vida del token. Sin sesión: `unauthenticated`; sin claim: `permission-denied`.
- **App Check:** exigido en ambas; frena el uso desde clientes que no son la aplicación. No sustituye a la autorización.
- **Por qué callable y no el SDK de administración desde el navegador:** el SDK de administración no se puede ejecutar en el navegador sin entregarle credenciales con poder total; y las reglas de Firestore no pueden tocar claims de Auth. La callable concentra el poder en un punto con guardia, validación, auditoría y límites.
- **Escalada:** ninguna callable puede crear administradores ni quitar el claim `admin`: sólo toca `premium`. Así un administrador no puede bloquearse a sí mismo (protección contra el autobloqueo) y una sesión de administrador robada no puede crear más. Revocarlos es cosa del propietario, fuera de banda.
- **Auditoría:** cada cambio escribe antes un documento en `adminAudit/{autoId}` (`actorUid`, `action` = `grant_premium` o `revoke_premium`, `targetUid`, `outcome`, `at`). No se guarda el correo ni ningún hash de él: es dato personal (cambio del 2026-12-14; antes se guardaba `targetEmailHash`, y los registros antiguos conservan ese campo hasta que se anonimice la cuenta). Si no se puede auditar, **no se cambia nada** (falla cerrado) y el error de fondo se registra en el log (sólo su mensaje, nunca el correo). El registro previo lleva `outcome = 'attempted'`: es la intención, no una concesión confirmada. Si el cambio de claims falla después, se añade un segundo registro igual con `outcome = 'failed'` (cambio del 2026-12-15; los registros anteriores no tienen `outcome`). Sólo se añade, nunca se actualiza ni se borra desde el código. Las reglas lo cierran a todos los clientes (`allow read, write: if false`), administradores incluidos.
- **Sin correos en claro:** el correo no se guarda ni se registra en el log, ni tampoco ningún hash derivado de él (un hash corto de un correo adivinable se puede probar por diccionario, así que sería dato personal). Los registros anteriores al 2026-12-14 conservan `targetEmailHash` hasta que la barrida anonimiza la cuenta.
- **Vida del claim:** un cambio de `premium` llega al navegador al refrescar el token (hasta 1 h o un nuevo inicio de sesión). La concesión es, por tanto, eventual; la revocación de `admin` no lo es (comprobación en vivo).
- **Datos de uso:** `adminAiUsage` nunca devuelve el uid, sólo el prefijo de hash de 8 caracteres que ya usa el informe (0024); los registros anonimizados salen agrupados como «deleted accounts». Los costes son estimaciones; la respuesta lleva, por modelo, si tiene precio y si éste está verificado (el de Vertex no lo está). La lectura está acotada por fecha y a 20 000 filas (`truncated` avisa).
- **Tabla de precios:** `apps/functions` no puede importar `apps/web`, así que `ai-pricing.ts` es una copia mínima; un test la compara con `apps/web/src/domain/ai-pricing.ts` y falla si divergen.

## Borrado de la cuenta

Como con `aiUsage` (0021), la barrida **anonimiza** la auditoría: en los registros donde la cuenta es el objetivo, `targetUid = 'deleted'`; donde es el actor (administrador borrado), `actorUid = 'deleted'`. Se conservan acción y fecha. Es idempotente: tras reescribirlos dejan de coincidir con la consulta.

## Límites

- Sin límite de frecuencia por administrador (App Check y el poder acotado a `premium` lo hacen tolerable de momento).
- El correo del objetivo viaja en la petición a la callable (TLS); no se guarda.

## Enmienda (HU-670): listar las cuentas premium

Tercera callable gen2 (europe-west1, `enforceAppCheck: true`), con el mismo guardia `admin` en vivo que `adminAiUsage`:

- **`adminListPremium()`** devuelve `[{ uid, email, displayName?, lastSignInTime? }]` de las cuentas cuyo claim `premium` es `true` estricto, ordenadas por correo, para que el panel las muestre y permita retirar el premium desde la lista (reutiliza `adminSetPremium`). Las cuentas premium sin correo no se listan: no se podrían retirar por correo.
- **Lectura acotada:** recorre `listUsers` en páginas de 1000 con un tope duro de 10 páginas (10 000 cuentas); si se alcanza, la lista es parcial y se registra un aviso. Hay que revisarlo si el número de cuentas se acerca.
- **Sin auditoría:** como `adminAiUsage`, es una lectura y no se audita (sólo los cambios, ver más arriba).
- **Sin datos personales en el log:** sólo se registra el recuento. El correo y el uid viajan únicamente en la respuesta al administrador (TLS).
