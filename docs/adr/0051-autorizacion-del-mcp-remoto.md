# 0051 · Autorización del servidor MCP remoto

- **Fecha:** 2027-01-01 · **Estado:** aceptado (opción B) · **Issue:** GH-1105
- **Complementa a:** [0039](0039-webmcp-lectura-en-el-navegador.md) y [0040](0040-webmcp-crear-eventos.md).

## Contexto

WebMCP (0039, 0040) sólo sirve con planu abierto en el navegador. Un servidor MCP remoto deja que un asistente lea y cree planes sin la pestaña abierta, y para eso necesita un servidor de autorización OAuth 2.1. Según la especificación MCP vigente (`2026-07-28`), el servidor MCP tiene que publicar los metadatos de RFC 9728, el cliente tiene que usar RFC 8707 y PKCE con `S256` cuando sea técnicamente capaz ([consideraciones de seguridad][mcp-2026-sec]), el servidor de autorización debería emitir `iss` (RFC 9207), y Client ID Metadata Documents (CIMD) se recomienda en lugar del registro dinámico (RFC 7591), que queda deprecado para compatibilidad ([MCP 2026-07-28, autorización][mcp-2026], [registro de clientes][mcp-2026-reg]). El spike inicial partió de [MCP 2025-11-25][mcp].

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
| **Precio** | Plan Free: 100 000 peticiones al día y 10 ms de CPU por invocación ([Workers pricing][cf-pricing]); KV: 100 000 lecturas y 1 000 escrituras al día, y 1 GB ([KV pricing][kv-pricing]). Plan Paid: mínimo 5 USD al mes; 10 millones de peticiones y 30 millones de ms de CPU incluidos, luego 0,30 USD por millón de peticiones y 0,02 USD por millón de ms; KV con 10 millones de lecturas y 1 millón de escrituras al mes ([Workers pricing][cf-pricing], [KV pricing][kv-pricing]). Con 1 000 escrituras de KV al día, el plan Free se queda corto en cuanto haya uso real: cada autorización y cada refresco escriben. | Las funciones de 2.ª generación se facturan como servicios de Cloud Run: 2 millones de peticiones, 180 000 vCPU·s y 360 000 GiB·s gratis al mes (a precio de `us-central1`), y luego 0,40 USD por millón de peticiones. `europe-west1` es región de nivel 1 ([Cloud Run pricing][run-pricing]). Firestore da 50 000 lecturas, 20 000 escrituras y 20 000 borrados al día gratis, pero **sólo para una base por proyecto: la primera que se cree, con independencia de su ID**; además, **los borrados por TTL nunca entran en la cuota gratuita** ([Firestore pricing][fs-pricing]). **No se ha podido verificar** sin consultar producción si `planu` es la base con cuota gratuita en `planu-app`. Si no lo es, cada operación se paga, aunque a poco tráfico el importe es mínimo. Sin cuota fija. |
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

Aceptada el 2027-01-01 por el propietario (Jorge): **(B)**, Cloud Functions en `europe-west1` con `oidc-provider`.

1. El servidor MCP llama a la API REST de Firestore con el ID token de la persona, nunca con el Admin SDK.
2. **Abierto hasta antes de la tarjeta 3:** cómo se obtiene el ID token. La propuesta es un custom token firmado por `signBlob` con la cuenta de servicio de la función, sin claves exportadas y con el rol concedido sólo sobre esa cuenta; depende de lo que ocurra con `email_verified` en producción (ver más abajo).
3. Grants, códigos y tokens se guardan en colecciones de sólo servidor (`allow read, write: if false`), sólo como hash y con TTL, y se borran con la cuenta.
4. Antes de implementar hay que revisar el adaptador de Firestore (consumo atómico y repetición) con `security-auditor` y con una persona delante.
5. La especificación objetivo es **MCP `2026-07-28`** (revisión vigente).

## Consecuencias

- No entran encargados nuevos ni cuota fija, y el cómputo y el estado se quedan en la UE. A cambio, hay más código propio que auditar.
- Revocar el token MCP no invalida un ID token ya emitido: sigue valiendo hasta que caduca. Si hace falta cortar al momento, las reglas tendrían que comparar con una marca de revocación por usuario, como describe Google ([Manage sessions][sessions]). Hoy no lo hacen.
- Firebase Authentication procesa los datos sólo en centros de EE. UU. ([Firebase privacy][fb-privacy]). Esto cierra el «no verificado» de [auditoria-ue.md](../auditoria-ue.md), afecta igual a las dos opciones y no lo cambia este ADR.
- Los borrados por TTL en Firestore no tienen cuota gratuita ([Firestore pricing][fs-pricing]), de modo que la expiración automática de grants, códigos y tokens OAuth en Firestore se factura siempre (a coste despreciable con poco tráfico).

## Resolución de los puntos abiertos

### 1. ¿El ID token obtenido con un custom token lleva `email_verified`?

- **Respuesta:** **no puede probarse para producción sin una comprobación contra un proyecto real de Firebase.** En el emulador local sí lo lleva, pero la documentación oficial no garantiza ese comportamiento en producción.
- **Fuentes y cómo se comprobó:**
  - Documentación oficial consultada: [Firebase Auth REST API (`accounts:signInWithCustomToken`)][fb-rest-auth], [Identity Platform (`accounts.signInWithCustomToken`)][ip-custom-token], [Create custom tokens][custom-tokens], [Rules and Auth][rules-auth], [`rules.firestore.Request`][fs-request] y [`DecodedIdToken`][decoded-id-token]. Las dos referencias REST sólo listan los campos de respuesta (`idToken`, `refreshToken`, `expiresIn` y, en Identity Platform, `isNewUser`) y no detallan si el `idToken` devuelto copia `email` y `email_verified` del registro del usuario existente en producción. `Rules and Auth` y `rules.firestore.Request` describen `email_verified` y `firebase.sign_in_provider` (incluido `custom`), y `DecodedIdToken` documenta ambos campos sin enumerar valores; ninguno precisa si `sign_in_provider == "custom"` rellena `email_verified` desde la cuenta guardada. Tampoco `email_verified` figura entre los claims reservados de custom tokens (tabla de [Create custom tokens][custom-tokens] y `BLACKLISTED_CLAIMS` en `node_modules/firebase-admin/lib/auth/token-generator.js`, `firebase-admin` 14.7.0).
  - Código y prueba local: en `node_modules/firebase-tools/lib/emulator/auth/operations.js` (`firebase-tools` 16.0.1, `signInWithCustomToken` y `generateJwt`), el emulador copia `email: user.email` y `email_verified: user.emailVerified` del registro del usuario al generar el JWT (con `firebase.sign_in_provider: "custom"`), sobrescribiendo cualquier `email_verified` que venga en `claims` del custom token. Se ejecutó además una prueba aislada contra el emulador de Auth y Firestore con una copia de `firestore.rules` (ver «Prueba local — canje de custom token» abajo), confirmando que en el emulador `alice` (verificada) obtiene `email_verified: true` y lee su evento (`200`), mientras que `charlie` (sin verificar) obtiene `email_verified: false` y recibe `403` incluso intentando inyectar `email_verified: true` en `claims`.
  - Límite: el emulador de Auth es una reimplementación local que no pasa por los servidores de Identity Toolkit de Google; no se tocó producción, así que el comportamiento real de `accounts:signInWithCustomToken` en producción sigue sin demostrar.
- **Cómo seguirían funcionando las reglas de Firestore si en producción no llega `email_verified`:**
  - Hoy `firestore.rules` exige `isVerified()` (`request.auth.token.email_verified == true`, [ADR 0011](0011-verificacion-de-email-obligatoria.md)) para leer y escribir `events` y para crear y actualizar `userQuotas` (además de invitaciones, directorio y perfiles). Leer y crear planes sólo depende de `request.auth.uid` y de `isVerified()`: no consulta `request.auth.token.email` (que sí se usa en `acceptsInvite()` dentro de `events`, en `offerPath()`/`claimsOffer()` dentro de `eventInvites`, en `eventInvitesByEmail` y en `userDirectory`).
  - Si en producción el ID token de `accounts:signInWithCustomToken` sí incluye `email_verified: true` para usuarios verificados, `firestore.rules` funciona **sin ningún cambio**.
  - Si no lo incluye (o llega ausente/`false`), hay dos vías para que las reglas sigan protegiendo el correo verificado sin relajar [ADR 0011](0011-verificacion-de-email-obligatoria.md):
    1. **Comprobar en el servidor + claim propio en el custom token + ampliación acotada de `isVerified()`:** antes de firmar el custom token, la función lee la cuenta con el Admin SDK (`getAuth().getUser(uid)`) y sólo lo emite si `user.emailVerified === true` y `!user.disabled`, añadiendo un claim propio no reservado (p. ej. `mcp_verified: true`). En `firestore.rules`, `isVerified()` pasa a `request.auth.token.email_verified == true || (request.auth.token.firebase.sign_in_provider == 'custom' && request.auth.token.mcp_verified == true)` (tocar reglas exige revisión humana y `security-auditor`). Si tampoco llegara `request.auth.token.email`, leer y crear planes seguiría funcionando, pero futuras herramientas sobre invitaciones por correo o directorio no podrían usar esa vía.
    2. **Canjear con el refresh token de Firebase en lugar de custom token:** guardar el refresh token de Firebase cifrado en una colección sólo servidor (borrado al revocar el grant o borrar la cuenta) y canjearlo en `securetoken.googleapis.com`. El ID token conserva el proveedor original y su `email_verified` nativo, y `firestore.rules` no cambia.
- **Acción pendiente:** **esta cuestión pasa a Jorge antes de la tarjeta 3**, para verificar en producción (`planu-app` o un proyecto real) si el ID token de `accounts:signInWithCustomToken` trae `email_verified: true` en una cuenta verificada, o decidir directamente entre las dos vías anteriores antes de implementar el canje de tokens y decidir si se tocan las reglas.

### 2. ¿Qué base de Firestore de `planu-app` tiene la cuota gratuita?

- **Estado:** **no se ha podido verificar** qué base tiene la cuota gratuita en `planu-app`, porque exige consultar el proyecto en producción (y este análisis no toca producción).
- **Qué sí se verificó:**
  - Documentación oficial ([Firestore pricing][fs-pricing]): la cuota gratuita (1 GiB, 50 000 lecturas/día, 20 000 escrituras/día, 20 000 borrados/día, 10 GiB/mes de salida) se asigna a **una sola base por proyecto: la primera que se cree, sea cual sea su ID**; si esa base se borra, pasa a la siguiente que se cree. Las bases adicionales exigen subir el plan de facturación y se cobran por uso. Los borrados por TTL no tienen cuota gratuita.
  - Repositorio: `firebase.json` sólo declara `"database": "planu"`, los scripts de producción que acceden a Firestore (`scripts/ai-usage-report.js`, `scripts/backfill-member-ids.js`) y las funciones operan sobre `"planu"` (otros scripts de producción, como `scripts/set-admin.js` y `scripts/set-premium.js`, sólo tocan Auth), y [ADR 0018](0018-barrida-en-servidor-al-borrar-la-cuenta.md) recoge la decisión de pasar `planu-app` a Blaze usando la base `planu` (no `(default)`), no una comprobación del estado real del proyecto en producción. Ningún fichero del repositorio ni [auditoria-ue.md](../auditoria-ue.md) registra si `(default)` llegó a crearse antes que `planu` ni si sigue existiendo en `planu-app`.
  - Cómo comprobarlo cuando Jorge lo decida: listar las bases en producción (`gcloud firestore databases list --project=planu-app`) o revisar la consola de Firestore/facturación. Por tanto, el nombre `planu` no impide por sí solo tener cuota gratuita, pero **no está verificado** en `planu-app`.

### 3. Versión de la especificación MCP objetivo

- **Decisión:** **MCP `2026-07-28`**.
- **Comprobación y fuentes:** el 2027-01-01, `https://modelcontextprotocol.io/specification/latest` redirige (`HTTP 307`) a `/specification/2026-07-28`, [Versioning][mcp-versioning] señala `2026-07-28` como la revisión **Current** (vigente) y el [changelog][mcp-2026-changelog] lista los cambios respecto a la revisión anterior (`2025-11-25`). Es la misma versión que cita `workers-oauth-provider` ([README][cf-oauth]).
- **Qué cambia frente a `2025-11-25` para la opción (B):**
  - **Transporte sin estado** ([changelog][mcp-2026-changelog], [Versioning][mcp-versioning], [Streamable HTTP][mcp-2026-http]): elimina las sesiones de protocolo (`Mcp-Session-Id`) y el handshake `initialize`/`notifications/initialized`, añade el RPC obligatorio `server/discover` y declara la versión en cada petición (en `_meta` según el [changelog][mcp-2026-changelog], y también en la cabecera `MCP-Protocol-Version` en Streamable HTTP según [Versioning][mcp-versioning] y [Streamable HTTP][mcp-2026-http]). Esto simplifica correr el servidor MCP en Cloud Functions sin estado entre invocaciones.
  - **Autorización** ([MCP 2026-07-28, autorización][mcp-2026], [descubrimiento][mcp-2026-discovery], [registro de clientes][mcp-2026-reg], [consideraciones de seguridad][mcp-2026-sec]): mantiene OAuth 2.1 (`draft-ietf-oauth-v2-1-13`), PKCE con `S256` cuando el cliente sea técnicamente capaz ([consideraciones de seguridad][mcp-2026-sec]), RFC 6750, RFC 8707, RFC 9728 y descubrimiento por RFC 8414 / OpenID Connect Discovery 1.0 con sufijo `oauth-authorization-server` ([descubrimiento][mcp-2026-discovery], [changelog][mcp-2026-changelog]); añade **RFC 9207** (`iss` recomendado con `SHOULD` en la respuesta de autorización y `authorization_response_iss_parameter_supported: true` si se emite; el [README de `oidc-provider`][oidc] lista RFC 9207 entre las especificaciones implementadas, con la nota de que no todas las funciones vienen activadas por defecto); recomienda **Client ID Metadata Documents (CIMD)** y **depreca el registro dinámico (RFC 7591)** manteniéndolo sólo por compatibilidad (el [README de `oidc-provider`][oidc] lista RFC 7591 entre las implementadas y CIMD —borrador 03— como experimental); e indica no anunciar `offline_access` en `WWW-Authenticate` ni en Protected Resource Metadata.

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

### Prueba local — canje de custom token (2027-01-01)

Repetida en otra carpeta temporal fuera del repositorio, con `firebase emulators:exec` (Firebase CLI 16.0.1), proyecto `demo-planu-mcp`, copia sin cambios de `firestore.rules` (SHA-256 `47b038b8…4810752`, distinto del `66faef02…8050698` de la prueba anterior porque `firestore.rules` cambió entre ambas pruebas en `main`) y puertos aislados (`auth` 9919, `firestore` 8991, `websocketPort` 9961, `hub` 4993, `logging` 4994; sin tocar los emuladores en 8181/9099/9199). En lugar de `accounts:signInWithPassword`, canjea un custom token sin firma (`alg: "none"`) en `accounts:signInWithCustomToken` para `alice` (verificada), `charlie` (sin verificar) y `charlie` con `claims: { email_verified: true }`.

Salida (código de salida 0):

```text
alice(custom) {"sub":"WZNOhFrCMC3KwsX80mS4wzqftm17","email":"alice@example.com","email_verified":true,"sign_in_provider":"custom"}
charlie(custom) {"sub":"sj7N1Kv28DqTwie66qQwv1c4PQq5","email":"charlie@example.com","email_verified":false,"sign_in_provider":"custom"}
charlie(custom+claim) {"sub":"sj7N1Kv28DqTwie66qQwv1c4PQq5","email":"charlie@example.com","email_verified":false,"sign_in_provider":"custom"}
alice GET ev-alice -> 200
alice GET ev-charlie -> 403
charlie GET ev-charlie -> 403
charlie+claim GET ev-charlie -> 403
✔  Script exited successfully (code 0)
```

Límite: confirma el comportamiento del emulador de Auth (`firebase-tools` 16.0.1), no el del servidor de Identity Toolkit en producción.

[mcp]: https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization
[mcp-2026]: https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization
[mcp-2026-discovery]: https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/authorization-server-discovery
[mcp-2026-reg]: https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration
[mcp-2026-sec]: https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations
[mcp-2026-changelog]: https://modelcontextprotocol.io/specification/2026-07-28/changelog
[mcp-2026-http]: https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http
[mcp-versioning]: https://modelcontextprotocol.io/specification/versioning
[fb-rest-auth]: https://firebase.google.com/docs/reference/rest/auth
[ip-custom-token]: https://cloud.google.com/identity-platform/docs/reference/rest/v1/accounts/signInWithCustomToken
[rules-auth]: https://firebase.google.com/docs/rules/rules-and-auth
[fs-request]: https://firebase.google.com/docs/reference/rules/rules.firestore.Request
[decoded-id-token]: https://firebase.google.com/docs/reference/admin/node/firebase-admin.auth.decodedidtoken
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
