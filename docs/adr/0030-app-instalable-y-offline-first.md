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
   - **Solo intercepta peticiones GET del mismo origen.** Todo lo demás pasa sin tocar: Firebase Auth (`/__/auth/**`), Firestore, Storage, Functions, App Check, reCAPTCHA, Sentry y Analytics. Una respuesta de datos nunca se guarda en la caché del service worker (las portadas son imágenes, no datos).
   - Las portadas de los eventos son la única excepción de otro origen; ver la enmienda de HU-737 al final.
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
- Las portadas se ven sin red si ya se vieron con red (enmienda HU-737).

## Pendiente del responsable

- Confirmar el color del tema y el icono (se parte de `logo.svg`).
- Revisión legal del texto sobre almacenamiento local (#438).

## Enmienda HU-737: portadas sin conexión

**Decidido por el responsable.** Esta enmienda revisa el punto 3: las portadas ya no se quedan sin verse sin red.

- **Qué se guarda.** Solo peticiones GET de una `<img>` (`destination === "image"`) a `https://firebasestorage.googleapis.com/v0/b/<bucket>/o/events…`, es decir, objetos bajo `events/` (la ruta de `storage.rules`). Nada más de otro origen: ni Auth, ni Firestore, ni Functions, ni otros ficheros de Storage.
- **Portadas privadas.** Las reglas solo dejan leer a su dueño, así que la URL de descarga lleva un `token` propio; la URL completa es la clave de la caché. El worker no añade credenciales (`credentials: "omit"`) ni cabeceras: solo guarda lo que el navegador ya pidió con esa URL. Cambiar la portada genera una URL nueva, así que una copia nunca queda desfasada.
- **Sin respuestas opacas.** Una `<img>` hace una petición `no-cors` con respuesta opaca, que no se puede comprobar. El worker repite la petición con `mode: "cors"` y solo guarda si la respuesta es `cors`, con estado 200 y `content-type` `image/*`. Si el CORS falla, la petición original sigue (la imagen se ve con red) y no se guarda nada. Si la descarga con CORS no funcionara en el bucket, el efecto es no guardar nada, no un fallo; en ese caso habría que configurar CORS del bucket (`gsutil cors`), y es lo único que debe comprobar el responsable.
- **Límite.** Caché propia `planu-covers-v1`, de hasta 60 portadas; al guardar una nueva se borran las más antiguas (orden de inserción). No empieza por `planu-shell-`, así que un despliegue no la vacía.
- **Privacidad.** Se borra al cerrar sesión, al borrar la cuenta y cuando entra una persona distinta de la última, junto con la copia de Firestore (`local-cache.ts`). Como esa copia, queda en el dispositivo mientras haya sesión y entra en la revisión legal (#438).
- **Sin copia.** Si no hay copia ni red, la tarjeta cambia la imagen por un bloque neutro de la misma proporción en vez del icono de imagen rota. No hay texto nuevo: es decorativo (`aria-hidden`).
- **No se fija el bucket** en el worker: el host de Storage y la ruta `events/` bastan, y la CSP (`img-src`) ya limita los orígenes de imagen. El bucket no está disponible en el build del worker sin cargar el entorno.
- **Alternativas descartadas:** guardar las imágenes como `data:` en IndexedDB (más código en el bundle de la aplicación) y aceptar respuestas opacas (ocupan mucho espacio de cuota y no se pueden comprobar).

## Enmienda #756: detectar la pérdida de conexión con un sondeo

**Problema.** En una PWA instalada en Android, al activar el modo avión con la app abierta el navegador puede no entregar `offline` y dejar `navigator.onLine` en `true`: no cambiaba ni la barra, ni el aviso, ni la IA.

**Decisión.** `domain/connectivity.ts` mantiene su interfaz (`online()`, `subscribe`), pero la fuente de la app añade, además de `online`/`offline`:

- el evento `change` de `navigator.connection` (Network Information API), si existe, solo como pista para sondear;
- un sondeo: `HEAD` con `cache: "no-store"` y tiempo máximo de 4 s a `/health.txt` (`public/health.txt`, mismo origen). El worker no lo intercepta (solo atiende `GET`, y no está en la precaché) y el hosting lo sirve como estático.
- **Cuándo.** Al volver a primer plano, al recibir `online`/`change`, cada 10 s con la página visible y creyéndose online, y cada 5 s si se cree offline o tras un fallo (para detectar la vuelta o confirmar). Con la página oculta no se sondea.
- **Histéresis.** Offline con el evento `offline` o con dos fallos seguidos del sondeo; online con un sondeo correcto o el evento `online`. Un fallo suelto no cambia nada.
- **Coste.** Una petición `HEAD` de unos pocos bytes cada 10 s con la app visible; nada en segundo plano. Solo corre mientras hay alguien suscrito.
- **Pruebas.** `fetch`, temporizadores y documento se inyectan en `createConnectivity`; `appConnectivity()` es el único sitio que usa `window`/`navigator` reales.

## Enmienda: actualizar sola cuando es seguro (HU-759)

El aviso con «Actualizar ahora» se queda como respaldo, pero una app instalada
puede pasar días abierta y el aviso se ignora. Cuando hay una versión
esperando y la app pasa a segundo plano, se aplica sola si no hay nada a
medias: ni el editor abierto, ni una imagen o texto pendientes de analizar, ni
un análisis en curso. Esas pantallas retienen un `busyGuard` (dominio) mientras
dura su trabajo. Con algo retenido nunca se recarga sola; la próxima apertura
ya es la versión nueva.

## Enmienda: compartir con la app (#758, ampliada en #764)

El manifiesto declara un `share_target` (POST `multipart/form-data` a
`/app/share-target`) con una imagen (`image/*`) o con `title`, `text` y `url`.
El worker lo atiende sin red: guarda una sola entrada (la imagen, o el texto
unido por líneas, sin vacíos ni el enlace repetido y con un tope de 5000
caracteres) en la caché propia `planu-share-v1`, que no empieza por
`planu-shell-`, y redirige con 303 a `/app/events/new?mode=image&shared=1` o
`?mode=text&shared=1`. `main.ts` quita la marca y lee la entrada una vez;
la caché se borra siempre al leerla, se ignora si tiene más de 10 minutos y se
borra al cerrar sesión o cambiar de persona (`local-cache.ts`). Nada se
analiza solo: la imagen se previsualiza y el texto se escribe en el área, y la
persona confirma; sin red ni modelo local se ven con el aviso de que hace falta
conexión. Un worker anterior a #764 redirige a `/app?shared=1`; la lista sigue
abriendo «Nuevo evento» con esa imagen durante la actualización.

## Enmienda: actualizar sin aviso (HU-1480)

Sustituye el aviso de actualización: el que cita las consecuencias y el respaldo
«Actualizar ahora» de la enmienda HU-759.

- **Sin aviso.** La versión en espera se aplica sola.
- **Cuándo.** Solo sin nada a medias (`busyGuard` libre): con la página oculta o
  tras una navegación pedida dentro de la aplicación (`planu-navigated`). Nunca
  solo por detectarla con la página visible.
- **Qué retiene.** Toda pantalla con datos escritos sin guardar, además del
  editor y los análisis en curso.
- **Sin bucles.** Como mucho una vez por carga y no repite en la misma pestaña
  durante 5 minutos (`sessionStorage`); sin almacenamiento no se aplica sola.
- **Otras pestañas.** La que no pidió aplicar no se recarga al cambiar el
  worker, y la recarga por un fragmento que ya no existe espera a que no haya
  nada a medias.
- **Consecuencia.** La defensa ante un worker defectuoso queda en el `no-cache`
  de `/sw.js` y el procedimiento del runbook.
