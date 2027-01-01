# 0051 · Autorización del servidor MCP remoto

- **Fecha:** 2027-01-01 · **Estado:** propuesto · **Issue:** GH-1105
- **Complementa a:** [0039](0039-webmcp-lectura-en-el-navegador.md) y [0040](0040-webmcp-crear-eventos.md).

## Contexto

WebMCP (0039, 0040) sólo sirve con planu abierto en el navegador. Un servidor MCP remoto deja que un asistente lea y cree planes sin la pestaña abierta, y para eso necesita un servidor de autorización OAuth 2.1. Según la especificación MCP, el servidor MCP tiene que publicar los metadatos de RFC 9728, el cliente tiene que usar PKCE con `S256` y RFC 8707, y el registro dinámico (RFC 7591) es opcional ([MCP 2025-11-25, autorización][mcp]).

El inicio de sesión sigue siendo Firebase Auth. Lo que hay que decidir es dónde vive el servidor OAuth y cómo actúa el servidor MCP en nombre de la persona sin saltarse las reglas de Firestore, que son las que hacen privados los planes (0002, 0006).

Este spike compara dos sitios donde alojarlo:

- **(A)** Cloudflare Workers con [`@cloudflare/workers-oauth-provider`][cf-oauth].
- **(B)** Cloud Functions para Firebase en `europe-west1` con [`oidc-provider`][oidc].

Descope queda como plan B.

## Principio común a las dos opciones

El servidor MCP **nunca** usa el Admin SDK para las herramientas. Llama a la API REST de Firestore con el **ID token de Firebase de la persona** (`Authorization: Bearer <idToken>`). Con un ID token de Firebase, Firestore aplica las reglas de seguridad a la petición ([Firestore REST API][fs-rest]). La prueba local de abajo lo confirma contra una copia de `firestore.rules`.

El ID token lo firma siempre Firebase Auth (Google). Lo que cambia entre opciones es quién guarda el material para pedirlo:

1. **El refresh token de Firebase de cada persona**, canjeado en `securetoken.googleapis.com`.
2. **Un custom token** firmado por una cuenta de servicio del proyecto y canjeado con `signInWithCustomToken`. Google avisa de que quien tenga una clave exportada de cualquier cuenta de servicio del proyecto, o el permiso `iam.serviceAccounts.signBlob` (por ejemplo con `roles/iam.serviceAccountTokenCreator`), puede suplantar a cualquier usuario, saltarse MFA y poner claims a su gusto. Por eso recomienda no crear claves y conceder ese rol sólo sobre cuentas de servicio concretas, nunca a nivel de proyecto ([Create custom tokens][custom-tokens]).

## Comparativa

| Criterio | (A) Cloudflare Workers + `workers-oauth-provider` | (B) Cloud Functions `europe-west1` + `oidc-provider` |
| --- | --- | --- |
| **Precio** | Plan Free: 100 000 peticiones al día y 10 ms de CPU por invocación ([Workers pricing][cf-pricing]); KV: 100 000 lecturas y 1 000 escrituras al día, y 1 GB ([KV pricing][kv-pricing]). Plan Paid: mínimo 5 USD al mes; 10 millones de peticiones y 30 millones de ms de CPU incluidos, luego 0,30 USD por millón de peticiones y 0,02 USD por millón de ms; KV con 10 millones de lecturas y 1 millón de escrituras al mes ([Workers pricing][cf-pricing], [KV pricing][kv-pricing]). Con 1 000 escrituras de KV al día, el plan Free se queda corto en cuanto haya uso real: cada autorización y cada refresco escriben. | Las funciones de 2.ª generación se facturan como servicios de Cloud Run: 2 millones de peticiones, 180 000 vCPU·s y 360 000 GiB·s gratis al mes (a precio de `us-central1`), y luego 0,40 USD por millón de peticiones. `europe-west1` es región de nivel 1 ([Cloud Run pricing][run-pricing]). Firestore da 50 000 lecturas y 20 000 escrituras al día gratis, pero **sólo para una base por proyecto, la primera que se creó** ([Firestore pricing][fs-pricing]). **No verificado:** si la base `planu` es la que tiene la cuota gratuita en `planu-app`. Si no lo es, cada operación se paga, aunque a poco tráfico el importe es mínimo. Sin cuota fija. |
| **Datos tratados** | `uid`, grants, tokens y códigos (sólo su hash) y `props` cifradas en KV ([README][cf-oauth]); la IP y el contenido de los planes que devuelvan las herramientas pasan por Cloudflare. | Los mismos datos OAuth, guardados en Firestore en colecciones de sólo servidor; el contenido de los planes se procesa en `europe-west1`. No entra ningún encargado nuevo. |
| **Región** | Los Workers corren en la red global. Sólo Regional Services, parte del Data Localization Suite (un complemento de pago **sólo para Enterprise**), limita en qué centros se ejecutan ([DLS][cf-dls], [Regional Services][cf-regional]). KV guarda los datos sin restricción y los cachea en todo el mundo. Sobre la jurisdicción `eu` de KV, la documentación se contradice: la página de ubicación dice que existe, aunque la caché sigue saliendo de la UE ([KV data location][kv-location]), y la tabla de compatibilidad del DLS dice que «no está soportada hoy» ([DLS compatibility][cf-dls-compat]). **Sin aclarar.** | El cómputo queda en `europe-west1`, que admite funciones de 1.ª y 2.ª generación ([Functions locations][fn-locations]), y el estado en Firestore `eur3` (verificado en [auditoria-ue.md](../auditoria-ue.md)). |
| **Revocación** | RFC 7009 en el proveedor ([README][cf-oauth]). Borrar la cuenta en Firebase exige además una llamada a Cloudflare para borrar los grants. | RFC 7009 en `oidc-provider` ([README][oidc]). Los grants están en la misma base, así que el borrado de cuenta (`sweepOwnedData`) los borra en el mismo proceso. |
| **Dónde se firma el token que actúa como la persona** | El token MCP lo emite el Worker. El ID token de Firebase lo firma Google, a partir de un refresh token guardado en KV o de un custom token firmado en el Worker. | El token MCP lo emite `oidc-provider` en `europe-west1`. El ID token lo firma Google, a partir de un custom token firmado con `signBlob` por la cuenta de servicio del runtime (sin clave exportada) o de un refresh token guardado en Firestore. |
| **Credencial fuera de Firebase** | **Sí.** O los refresh tokens de Firebase de cada persona en KV (cifrados en `props`), o la clave privada de una cuenta de servicio en los secretos de Cloudflare. Esta segunda permite suplantar a cualquier usuario y es justo lo que Google recomienda no crear ([Create custom tokens][custom-tokens]). | **Ninguna.** Si se usan custom tokens, `roles/iam.serviceAccountTokenCreator` se concede sólo sobre la cuenta de servicio de la función, no sobre el proyecto. |
| **Código propio que mantener** | La librería cubre el descubrimiento, los endpoints de token y de revocación, PKCE, RFC 8707 y 9728, el registro dinámico y CIMD ([README][cf-oauth]). Queda la página `/authorize` (inicio de sesión con Firebase y consentimiento), el canje por el ID token y el borrado entre sistemas. Estimación sin medir: 200–400 líneas. | `oidc-provider` cubre el protocolo y tiene certificación OpenID ([README][oidc]), pero su adaptador en memoria es sólo para desarrollo: en producción **hay que** escribir un adaptador persistente ([docs de oidc-provider][oidc-docs]). Ese adaptador, sobre Firestore y con consumo atómico de códigos, más las vistas de interacción (las de desarrollo aceptan cualquier contraseña y hay que desactivarlas), los metadatos de RFC 9728 y el canje por el ID token. Estimación sin medir: 400–700 líneas. Lo mantiene una sola persona ([README][oidc]). |
| **Cambios en la política de privacidad** | **Grandes.** Un encargado nuevo (Cloudflare) con su DPA, una transferencia internacional (el cómputo se ejecuta fuera de la UE salvo con Enterprise), el tratamiento de IP y contenido en su red y el ciclo de vida de los grants. | **Pequeños.** Un apartado sobre el acceso desde asistentes: qué se guarda, cuánto dura, cómo se revoca y que se borra con la cuenta. Sin encargados nuevos. |

### Plan B: Descope

Si no se quiere operar un servidor OAuth propio, Descope hace de servidor de autorización para servidores MCP, con registro de clientes incluido ([docs de Descope][descope-docs]). El plan Free llega a 7 500 MAU, Pro cuesta 249 USD al mes con 10 000 MAU y Growth 799 USD al mes con 25 000 MAU; la residencia de datos multirregión aparece en Growth ([Descope pricing][descope-pricing]). **No verificado:** que Growth incluya una región UE concreta. Supondría un encargado SaaS más y los mismos cambios en la política de privacidad que (A).

## Decisión

Propuesta: **(B)**, Cloud Functions en `europe-west1` con `oidc-provider`.

1. El servidor MCP llama a la API REST de Firestore con el ID token de la persona, nunca con el Admin SDK.
2. El ID token se obtiene con un custom token firmado por `signBlob` con la cuenta de servicio de la función, sin claves exportadas y con el rol concedido sólo sobre esa cuenta.
3. Grants, códigos y tokens se guardan en colecciones de sólo servidor (`allow read, write: if false`), sólo como hash y con TTL, y se borran con la cuenta.
4. Antes de implementar hay que revisar el adaptador de Firestore (consumo atómico y repetición) con `security-auditor` y con una persona delante.

## Consecuencias

- No entran encargados nuevos ni cuota fija, y el cómputo y el estado se quedan en la UE. A cambio, hay más código propio que auditar.
- Revocar el token MCP no invalida un ID token ya emitido: sigue valiendo hasta que caduca. Si hace falta cortar al momento, las reglas tendrían que comparar con una marca de revocación por usuario, como describe Google ([Manage sessions][sessions]). Hoy no lo hacen.
- Firebase Authentication procesa los datos sólo en centros de EE. UU. ([Firebase privacy][fb-privacy]). Esto cierra el «no verificado» de [auditoria-ue.md](../auditoria-ue.md), afecta igual a las dos opciones y no lo cambia este ADR.
- **Pendiente de comprobar antes de implementar:**
  - Que el ID token obtenido con un custom token lleve `email_verified` del usuario. La prueba de abajo usa `signInWithPassword`.
  - Qué base de `planu-app` tiene la cuota gratuita de Firestore.
  - La versión MCP 2026-07-28 que cita `workers-oauth-provider`. Este spike leyó la 2025-11-25.

## Prueba local

Sólo emuladores, con el proyecto de demostración `demo-planu-mcp`, la base `planu` y una copia sin cambios de `firestore.rules` (mismo SHA-256, `66faef02…8050698`). Se hizo en una carpeta temporal fuera del repositorio: no añade ficheros, cuentas ni dependencias. Los emuladores usan puertos propios para no tocar los de `npm run emulators`, y `emulators:exec` los para al terminar.

Configuración (`firebase.json` de la carpeta temporal):

```json
{
  "firestore": [{ "database": "planu", "rules": "firestore.rules" }],
  "emulators": {
    "auth": { "host": "127.0.0.1", "port": 9909 },
    "firestore": { "host": "127.0.0.1", "port": 8981, "websocketPort": 9951 },
    "hub": { "host": "127.0.0.1", "port": 4991 },
    "logging": { "host": "127.0.0.1", "port": 4992 },
    "ui": { "enabled": false },
    "singleProjectMode": true
  }
}
```

Pasos de `proof.js` (Node 24, `fetch`, sin dependencias):

1. Crea `alice` y `bob` con el correo verificado y `charlie` sin verificar. Usa `accounts:signUp`, luego `accounts:update` con `Bearer owner` para verificar, y obtiene el ID token con `accounts:signInWithPassword` en el emulador de Auth.
2. Siembra con `Bearer owner` (se salta las reglas, sólo en el emulador) `events/ev-alice`, `ev-bob` y `ev-charlie`, cada uno con su dueño en `userId` y `memberIds`.
3. Llama como cada persona a `GET /v1/projects/demo-planu-mcp/databases/planu/documents/events/{id}` y a `POST …/documents:runQuery`, con `Authorization: Bearer <idToken>`.

Comando, con el Firebase CLI del repositorio (16.0.1):

```sh
firebase emulators:exec --config firebase.json --project demo-planu-mcp \
  --only auth,firestore ./run.sh   # run.sh: node proof.js
```

Salida (código de salida 0):

```text
charlie email_verified=false
OK   alice GET own event: 200 ["ev-alice"]
OK   alice GET bob's event: 403 PERMISSION_DENIED
OK   alice runQuery without filter: 403 PERMISSION_DENIED
OK   alice runQuery memberIds array-contains alice: 200 ["ev-alice"]
OK   charlie (unverified) GET own event: 403 PERMISSION_DENIED
✔  Script exited successfully (code 0)
```

Para ver que la prueba puede fallar, se repitió con una copia de las reglas en la que `isVerified()` devuelve `true`. El caso de `charlie` pasa a `200 ["ev-charlie"]`, la prueba marca `FAIL` y sale con código 1.

Límite: el emulador de Auth no firma de verdad los tokens. La prueba demuestra que las reglas se aplican a una petición REST con el token de la persona, no la verificación de firmas de producción.

[mcp]: https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization
[cf-oauth]: https://github.com/cloudflare/workers-oauth-provider
[oidc]: https://github.com/panva/node-oidc-provider
[oidc-docs]: https://github.com/panva/node-oidc-provider/blob/main/docs/README.md
[cf-pricing]: https://developers.cloudflare.com/workers/platform/pricing/
[kv-pricing]: https://developers.cloudflare.com/kv/platform/pricing/
[kv-location]: https://developers.cloudflare.com/kv/reference/data-location/
[cf-dls]: https://developers.cloudflare.com/data-localization/
[cf-regional]: https://developers.cloudflare.com/data-localization/regional-services/
[cf-dls-compat]: https://developers.cloudflare.com/data-localization/compatibility/
[run-pricing]: https://cloud.google.com/run/pricing
[fs-pricing]: https://firebase.google.com/docs/firestore/pricing
[fn-locations]: https://firebase.google.com/docs/functions/locations
[fs-rest]: https://firebase.google.com/docs/firestore/use-rest-api
[custom-tokens]: https://firebase.google.com/docs/auth/admin/create-custom-tokens
[sessions]: https://firebase.google.com/docs/auth/admin/manage-sessions
[fb-privacy]: https://firebase.google.com/support/privacy
[descope-pricing]: https://www.descope.com/pricing
[descope-docs]: https://docs.descope.com/llms.txt
