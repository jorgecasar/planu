# 0031 · Escritura local primero (crear, editar, borrar) y la cuota de eventos

- **Fecha:** 2026-12-19 · **Estado:** propuesta · **Issue:** GH-739 (HU-739)
- **Complementa a:** [0030](0030-app-instalable-y-offline-first.md), que dejó crear y borrar como «piden conexión», y [0020](0020-cuota-de-escritura-por-usuario.md), el contador que lo obliga. Si se acepta la opción recomendada no se reescribe ninguno: 0030 sigue valiendo para el resto de lo que pide conexión.

## Contexto

El responsable pide dos cosas:

1. **Detectar la conexión con la API del navegador** y avisar con un toast cuando la app pasa a sin conexión y cuando vuelve («estás trabajando sin conexión»).
2. **Escribir siempre primero en local y sincronizar después**, también al crear y al borrar, no solo al editar.

Estado del código:

- `domain/connectivity.ts` ya envuelve `navigator.onLine` y los eventos `online`/`offline`. `false` es fiable; `true` solo es una pista (red levantada que no lleva a ningún sitio).
- `ui/offline-notice.ts` es un aviso fijo con `role="status"` que dice «Sin conexión» mientras no hay red. No hay ningún toast en la app.
- `event-repository.ts`: **editar** ya no espera al servidor (`setDoc` con `merge`, cola del SDK, espera acotada a 4 s). **Crear** y **borrar** usan `runTransaction` para mover el contador `userQuotas/{uid}` junto al evento (ADR 0020). Una transacción de Firestore **no se encola**: sin red falla, y `create` lo comprueba antes y lanza «offline». Borrar, además, limpia después invitaciones y ofertas con `getDocs` (consulta al servidor) y el borrado de cada una exige que el evento ya no exista.
- Las reglas (`firestore.rules`) solo dejan crear un evento si **el mismo lote** sube el contador en uno nombrando el evento (`getAfter`), y solo dejan mover el contador con su evento (+1 al crear, −1 al borrar, tope `maxEvents()` = 500). El cliente escribe el número leído antes, no `increment()`, a propósito: una lectura vieja se rechaza en vez de contarse mal.

El problema, entonces: la cuota exige leer el contador y escribirlo de forma atómica con el evento, y hoy eso se hace con una transacción que necesita al servidor. Para que crear y borrar sean local primero hay que decidir **dónde y cuándo se hace cumplir el tope** sin transacción.

## Opciones para la cuota con escritura local primero

### A. Lote local (`writeBatch`) con el contador de la caché, reglas sin cambios

`create` y `delete` pasan de `runTransaction` a `writeBatch`: se lee el contador de la caché local (`getDocFromCache`, con la escucha del contador siempre viva para que esté caliente), y en un lote se escriben el evento y el contador (`held ± 1`, `lastEventId`). Un `writeBatch` **sí se encola** sin red y se envía en orden al volver. Las reglas actuales (`getAfter`, `existsAfter`) se evalúan en el servidor al sincronizar, igual que hoy.

- **Seguridad:** igual que hoy. El servidor sigue siendo quien cumple el tope y nadie puede saltarlo ni reiniciarlo; no se toca `firestore.rules`.
- **Coste:** igual: una lectura y una escritura más por crear o borrar; ahora la lectura sale de la caché, así que incluso ahorra una lectura de servidor.
- **UX:** el evento aparece al instante y se sincroniza solo. El riesgo está en el rechazo diferido: si al sincronizar el contador del servidor ya no es el que se leyó (otro dispositivo creó o borró mientras tanto), **el lote entero se rechaza** y el evento desaparece de la caché sin que la persona esté mirando. Peor: la cola sigue con los lotes siguientes, que parten del contador local ya falso, y fallan en cascada. Hay que tratarlo (ver más abajo), porque perder un evento creado sin red sin avisar no es aceptable.
- **Complejidad:** baja en el servidor (ninguna) y media en el cliente: mantener el contador caliente, avisar de los lotes rechazados y conservar una copia para reintentar.

### B. Disparador de Cloud Functions que reconcilia

Se relajan las reglas para que un evento se cree con un `setDoc` suelto (sin lote con contador) y una función `onDocumentCreated`/`onDocumentDeleted` mueve el contador con el SDK de administración (transaccional, sin carrera). Si la cuenta se pasa del tope, la función borra el evento o lo marca `overQuota: true` (oculto o de solo lectura).

- **Seguridad:** más débil. Las reglas ya no pueden acotar el total; entre la escritura y el disparador hay una ventana en la que una cuenta (o un script) crea todos los eventos que quiera, y la función solo limpia después. Obliga a un límite de ritmo en las reglas y a idempotencia ante reintentos del disparador. Sustituye la lógica de 0020, así que haría falta un ADR que lo supere.
- **Coste:** una invocación por cada crear y borrar, más escrituras de reconciliación y los arranques en frío; el atacante además paga menos que hoy por pasarse del tope. Más caro en el caso malo.
- **UX:** nunca se rechaza un lote por contador viejo, pero un evento puede aparecer y luego desaparecer o marcarse minutos después, lo cual es más confuso que un error claro.
- **Complejidad:** alta: reglas nuevas, función con reintentos, migración de los contadores existentes, reconciliación periódica y pruebas con emulador de las carreras.

### C. Crear y borrar siguen pidiendo conexión (estado actual de 0030)

Sin cambios de reglas ni de repositorio; solo el toast. Es lo más barato y no añade ningún riesgo, pero **no cumple** el punto 2 que pide el responsable: crear y borrar sin red seguirían desactivados.

## Recomendación

**Opción A**, entregada por pasos y con una prueba temprana que la valide antes de tocar la interfaz.

1. Las reglas actuales ya admiten un lote encolado: no hay que reabrir 0020 ni la superficie de seguridad.
2. El servidor sigue siendo la única autoridad sobre el tope; B la cambia por una ventana de abuso a cambio de evitar un caso (carrera entre dispositivos sin conexión) que es raro con eventos privados de una sola persona.
3. El rechazo por contador viejo es el único coste real, y se trata en cliente: (a) al rechazarse, volver a leer el contador del servidor y avisar con el nombre del evento; (b) guardar una copia del contenido rechazado para que la persona lo recree con un toque; (c) no encadenar creaciones sin leer: encolar como mucho un lote nuevo si el anterior sigue pendiente, o numerar sobre el valor local y aceptar que la cascada se resuelva con (a) y (b).
4. Si la telemetría posterior muestra rechazos frecuentes, se pasa a B con un ADR nuevo; A no cierra esa puerta.

Hay que **verificarlo, no darlo por hecho**: el primer PR es una prueba con el emulador de que un lote encolado sin red (evento + contador) se acepta al volver con las reglas actuales, y de qué hace el SDK con los lotes siguientes cuando uno se rechaza. Si el emulador no se comporta como se espera, esta recomendación se revisa antes de escribir código de producto.

## El aviso de conexión (toast)

- **Fuente de verdad:** `appConnectivity()`; no se añade otra API. Un componente nuevo `planu-toast-host` (o el que ya ofrezca Web Awesome, a comprobar) se suscribe con `subscribe()` y recibe el `Connectivity` por propiedad, como `planu-offline-notice`, para probarlo con uno falso.
- **Cuándo:** solo en **transiciones** (online→offline y offline→online), no al arrancar ya sin red (ahí basta el aviso fijo). Se descartan parpadeos: se retrasa el toast de «sin conexión» unos cientos de ms y se cancela si vuelve la red. Como `onLine === true` no garantiza servidor, el toast de «conexión recuperada» se mantiene solo hasta que `hasPendingWrites` pasa a falso, y si hay cambios pendientes durante más de unos segundos con la red «arriba» el aviso fijo sigue diciendo «N cambios sin enviar».
- **Accesibilidad:** una sola región viva. El toast usa `role="status"` (`aria-live="polite"`, nunca `alert`), vive siempre en el DOM y solo cambia su texto, por lo que el lector lo anuncia; se cierra solo (varios segundos) y con botón, sin robar el foco, y respeta `prefers-reduced-motion`.
- **Sin duplicar con el aviso fijo:** hoy `planu-offline-notice` es también `role="status"`; con dos regiones se anunciaría dos veces. Propuesta: el toast pasa a ser el único anunciante de transiciones y el aviso fijo queda como estado persistente **sin** `role="status"` (texto visible y legible, pero sin anuncio), mostrando además «N cambios sin enviar». Así hay anuncio una sola vez y estado siempre visible.
- **Texto (i18n):** cadenas fuente en inglés con `msg()` de `@lit/localize`, como el resto, y traducción al español en los locales generados; nada de texto en el código fuera de i18n.
  - es: «Estás trabajando sin conexión. Tus cambios se guardan en este dispositivo y se enviarán al volver.» / «Conexión recuperada. Enviando tus cambios…» / «Cambios enviados.»
  - en: «You are working offline. Your changes are saved on this device and will be sent when you are back online.» / «Back online. Sending your changes…» / «Changes sent.»

## Plan incremental (PRs pequeños)

1. **Toast de conexión** (solo UI, independiente de la cuota): componente + cadenas es/en, aviso fijo sin `role="status"`. Pruebas unitarias con `createConnectivity` falso (transiciones, antirrebote, ningún toast al arrancar sin red, una sola región viva) y comprobación axe en el e2e existente.
2. **Prueba de viabilidad de A** (sin cambios de producto): prueba de reglas con el emulador de que un `writeBatch` evento + contador pasa con las reglas actuales, que un contador viejo se rechaza entero y qué ocurre con los lotes encolados detrás. Su resultado confirma o descarta la recomendación.
3. **Crear local primero:** `create` con `writeBatch` y contador de la caché (escucha del contador caliente en `events-controller`), sin espera de servidor más allá de la acotada de `update`. Pruebas unitarias del repositorio con Firestore simulado (online/offline, contador ausente de la caché = pide conexión y lo dice).
4. **Borrar local primero:** `delete` con `writeBatch`; la limpieza de invitaciones y ofertas pasa a ejecutarse cuando el borrado se confirma (tras `waitForPendingWrites`), no al llamar. Pruebas del orden y del caso «cierra la pestaña antes de limpiar».
5. **Rechazos visibles:** aviso con el nombre del evento cuando el servidor rechaza un lote encolado, copia local del contenido para reintentar, relectura del contador del servidor. Pruebas unitarias y de reglas del caso contador viejo.
6. **E2E sin red** en `apps/web/e2e/offline` (proyecto `offline`, build de producción, `context.setOffline`): crear y borrar sin red, volver, y comprobar en el emulador que el evento existe o no y que el contador cuadra; toast visible en las dos transiciones; rechazo por tope (cuenta con 500) tras reconectar. El caso de dos dispositivos se cubre en la prueba de reglas del PR 2 y 5, no en Playwright.
7. **Documentación:** actualizar el índice de ADR, marcar este ADR como aceptado y ajustar el texto de 0030 si el responsable lo aprueba (nota, no reescritura).

## Consecuencias

- Crear y borrar dejan de depender de la red; compartir, invitar, IA, exportar, salir de un evento y borrar la cuenta siguen pidiéndola (0030).
- Aparece un nuevo modo de fallo (rechazo diferido por contador viejo) que el cliente debe mostrar bien; sin eso la opción A no se debe lanzar.
- Las imágenes de portada: subir a Storage necesita conexión. Un evento creado sin red se guarda sin imagen o con la imagen pendiente; qué hacer (y mostrar un hueco alternativo o cachear portadas, ver 0030) queda para una tarjeta propia.
- El mensaje de tope alcanzado (pendiente desde 0020) se vuelve más importante: ahora se descubre al reconectar, no al pulsar «Guardar».

## Preguntas abiertas para el responsable

1. ¿Aceptas A (reglas sin cambios, rechazo diferido tratado en cliente) o prefieres B por evitar el rechazo, a costa de una ventana de abuso y una función nueva?
2. ¿Qué debe pasar con un evento creado sin red que el servidor rechaza al volver: aviso con botón «recrear», o descartarlo con aviso?
3. ¿Quieres conservar el aviso fijo (como estado persistente, sin anuncio) además del toast, o sustituirlo por completo por el toast y un indicador pequeño de «N cambios sin enviar»?
4. ¿El toast de «Cambios enviados» es deseable o es ruido? ¿Duración y si debe ser descartable?
5. Imágenes de portada al crear sin red: ¿crear sin imagen y subirla al volver, bloquear solo ese campo sin red, o cachear las portadas en el service worker (revisando el punto de 0030)?
6. ¿Borrar sin red debe ofrecer «deshacer» mientras no se ha sincronizado?
7. ¿El tope de 500 eventos se mantiene tal cual para este cambio?
