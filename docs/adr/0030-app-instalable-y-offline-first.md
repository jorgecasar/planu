# 0030 · App instalable y con lectura y edición sin conexión

- **Fecha:** 2026-12-18 · **Estado:** propuesto · **Issue:** GH-711 (tarjetas GH-712 a GH-716)
- **Complementa a:** [0020](0020-cuota-de-escritura-por-usuario.md) (la cuota que impide crear y borrar sin red) y [0009](0009-analitica-de-activacion.md) (qué se guarda en el dispositivo).

## Contexto

Hoy planu no tiene `manifest`, ni *service worker*, ni persistencia local: `getFirestore` usa la caché en memoria, así que al recargar sin red no se ve ningún evento ni abre la aplicación. Se quiere que se pueda instalar y que, sin conexión, se vean los eventos y se puedan editar.

Dos hechos del código marcan el alcance:

- **Editar** usa `setDoc` con `merge`: el SDK lo deja en cola sin red y lo envía al volver.
- **Crear y borrar** usan `runTransaction`, por el contador de cuota de la ADR 0020. Las transacciones **no se encolan**: sin red fallan.

## Decisión

1. **Alcance (decidido por el responsable el 2026-12-18):** instalable; con o sin red se ve la lista y el detalle de los eventos que ya se abrieron; sin red se **editan** eventos y los cambios se envían al volver. **Crear, borrar y salir de un evento, compartir, invitar, la IA, exportar a Google Calendar y borrar la cuenta piden conexión**: se desactivan sin red y dicen por qué. No se toca la ADR 0020 ni las reglas de Firestore.
2. **Instalable.** `manifest.webmanifest` con `name` y `short_name` «planu», `start_url` `/app/` y `scope` `/app` (sin barra final: la ruta de inicio de la app es `/app`, y con `/app/` Android la trataba como fuera de ámbito y mostraba la barra del navegador), `display: standalone`, `theme_color` y `background_color` del tema, e iconos PNG de 192 y 512 px más uno `maskable`, generados desde `logo.svg`. El `index.html` de la aplicación enlaza el manifest y declara `theme-color`. La landing no entra en el ámbito: sigue siendo HTML prerrenderizado, sin service worker (ADR 0023).
3. **Service worker propio, sin dependencias.** Un solo fichero, `/sw.js`, servido con `Cache-Control: no-cache` y `Service-Worker-Allowed: /app`. El build genera la lista de ficheros con hash de `dist` y la inyecta; el nombre de la caché lleva el hash del build.
   - Ficheros con hash de `/assets/**`: caché primero.
   - Navegaciones a `/app/**`: red primero, con el shell cacheado como respaldo sin red.
   - **Solo intercepta peticiones GET del mismo origen.** Todo lo demás pasa sin tocar: Firebase Auth (`/__/auth/**`), Firestore, Storage, Functions, App Check, reCAPTCHA, Sentry y Analytics. Una respuesta de datos nunca se guarda en la caché del service worker.
   - Las portadas de los eventos vienen de Storage, son de otro origen y no se cachean: sin red se muestra el hueco de la imagen.
   - No se usa `vite-plugin-pwa` ni Workbox: se evita una dependencia más en la cadena de suministro y en `npm audit`; el coste es mantener unas decenas de líneas con pruebas.
4. **Actualización controlada.** Una versión nueva se instala en espera, la aplicación avisa («Hay una versión nueva») con un botón que envía `SKIP_WAITING` y recarga. No hay `skipWaiting` automático, para no cambiar el código bajo una pestaña con un formulario abierto. Convive con `reload-on-stale-chunk`: si un fragmento ya no existe, se recarga una vez, como ahora. Si una versión mala queda cacheada, el runbook describe cómo desplegar un `sw.js` que se desregistre y vacíe las cachés.
5. **Caché local de Firestore.** `initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) }, DATABASE_ID)`. Si IndexedDB no está disponible (modo privado, navegador antiguo), cae a memoria y la aplicación sigue como hoy. Las escuchas ya usan `onSnapshot`: sin red entregan la caché con `metadata.fromCache`.
6. **Privacidad en el dispositivo.** IndexedDB guarda los eventos de la cuenta con sesión, incluidos los que otros comparten. Al **cerrar sesión** y al **borrar la cuenta** se llama a `terminate` y `clearIndexedDbPersistence`. Si hay cambios pendientes de enviar, cerrar sesión lo avisa y los descarta solo si la persona lo confirma. Si al iniciar sesión el `uid` es distinto del último, se limpia antes de leer. El service worker no guarda datos de nadie, solo el shell público. IndexedDB y el service worker son almacenamiento estrictamente necesario; el aviso de privacidad y el de cookies de la landing deben mencionarlo, y queda en la revisión legal (#438, ADR 0029).
7. **Estado visible.** Un aviso con `role="status"` indica «Sin conexión» y «N cambios sin enviar» (`metadata.hasPendingWrites`). Si el servidor rechaza una edición en cola (por ejemplo, ya no se tiene permiso), la promesa de `setDoc` se rechaza y se avisa con el nombre del evento; el listener devuelve el valor del servidor.
8. **Conflictos.** Gana el último en llegar al servidor, campo a campo (`merge`). No hay fusión de texto. Es suficiente para eventos de pocas personas con roles dueño, editor y lector.
9. **Pruebas.** Unitarias para el service worker (eventos `install`, `activate`, `fetch` con una caché simulada), para la limpieza al salir y para el estado de conexión. Un e2e carga la aplicación, desconecta (`context.setOffline`), recarga, ve los eventos y edita uno, y comprueba que se envía al volver. Lighthouse o una prueba equivalente valida el manifest en CI.

## Alternativas descartadas

- **`vite-plugin-pwa` (Workbox):** menos código propio, pero dos dependencias nuevas con actualizaciones y auditoría, para un caso pequeño.
- **Crear sin red:** exige contar la cuota en el servidor al sincronizar (una función) y cambiar la ADR 0020 y las reglas; riesgo de pasarse del límite. Queda como posible ampliación.
- **Solo manifest, sin service worker:** el navegador ofrece instalar, pero la aplicación no abre sin red.
- **Caché en memoria como hasta ahora:** nada que ver sin red tras recargar.

## Consecuencias

- Los datos de la persona quedan en el dispositivo mientras haya sesión: la limpieza al salir es parte de la funcionalidad, no un extra.
- Un service worker con error puede dejar a las pestañas en una versión vieja; el aviso de actualización, el `no-cache` de `/sw.js` y el procedimiento del runbook son la defensa.
- Cada nuevo origen que use la aplicación pasa sin caché por defecto; no hay que mantener una lista de excepciones.
- La CSP no cambia: `worker-src` y `manifest-src` caen en `default-src 'self'`.
- Las portadas no se ven sin red.

## Pendiente del responsable

- Confirmar el color del tema y el icono (se parte de `logo.svg`).
- Revisión legal del texto sobre almacenamiento local (#438).
