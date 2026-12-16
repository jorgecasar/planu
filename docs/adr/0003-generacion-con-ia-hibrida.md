# 0003 · Generación desde imagen con IA híbrida

- **Fecha:** 2026-08-15
- **Estado:** aceptado; la nube queda **deshabilitada** de momento (2026-08-15)

## Contexto

El prototipo extraía los datos de un evento a partir de la foto de un cartel con
un flow de Genkit y Gemini, invocado desde React mediante una Server Action de
Next. Sin Next no hay Server Actions, así que la función necesitaba otra casa.

Se valoraron cuatro caminos:

1. **Cloud Function con Genkit.** Conserva el flow casi intacto, pero exige plan
   Blaze, una API key y mantener un servicio aparte.
2. **`@google/genai` en el cliente.** Simple, pero expone la clave en el bundle.
3. **Prompt API del navegador** (`LanguageModel`, Gemini Nano). Gratis, privada y
   sin red, pero sólo en Chrome 148+ de escritorio y con 22 GB de disco, 16 GB de
   RAM y 4 GB de VRAM. Deja fuera Safari, Firefox y todo el móvil.
4. **Polyfill de la Prompt API.** Multimodal y con salida estructurada, pero
   experimental y con backends de Gemini u OpenAI que vuelven al problema de la
   clave. La propia documentación de Chrome recomienda no usarlo en producción.

## Decisión

**Firebase AI Logic en modo híbrido**, con
`getGenerativeModel(ai, { mode: InferenceMode.PREFER_ON_DEVICE })`.

Usa la IA integrada del navegador cuando existe y cae a Gemini en la nube cuando
no. Es lo que Chrome recomienda para producción y reutiliza el Firebase que el
proyecto ya tiene, sin Cloud Functions ni clave en el cliente.

## Motivos

- Cobertura total sin renunciar a lo bueno de la ejecución local: cuando hay
  Gemini Nano, la imagen no sale del dispositivo, no hay coste y funciona sin red.
- Una sola ruta de código: el modo lo resuelve el SDK, no un `if` nuestro.
- Sin infraestructura propia que mantener.

## Estado actual: sólo en el dispositivo

La nube está desactivada. El modo es `ONLY_ON_DEVICE` y hay un candado en
`ai-policy.ts` (`CLOUD_LOCKED`) que lo fuerza por encima de cualquier
configuración.

**Corrección de una versión anterior de este ADR:** decía que bastaba con no
configurar `inCloudParams`. Es falso, y lo demostró una auditoría leyendo el
SDK: si no se pasan, `@firebase/ai` los rellena solo con
`gemini-2.5-flash-lite`. Omitirlos no cierra nada. Lo que cierra es la
constante, porque obliga a un diff revisable en lugar de a cambiar una variable
de entorno en el pipeline.

Consecuencias buscadas:

- Coste cero y ninguna imagen sale del dispositivo.
- App Check deja de ser un bloqueante inmediato. Seguirá siéndolo el día que se
  reabra la nube, y Firebase lo exige para AI Logic desde noviembre de 2026.
- `ONLY_ON_DEVICE` **espera** a que el modelo termine de descargarse en vez de
  resolver por otro camino, y ante un problema lanza la causa real. Con
  `PREFER_ON_DEVICE` y sin nube, el primer uso habría fallado en silencio
  mientras la descarga seguía en segundo plano.

### Experiencia de uso

Siguiendo las recomendaciones de Chrome para IA integrada:

- El modelo se prepara **al abrir el diálogo**, no al pulsar generar: la
  descarga ocurre mientras el usuario elige la foto.
- Si hace falta descargar, se avisa **antes** y con barra de progreso. Puede
  tardar minutos, y una espera sin explicación parece un cuelgue.
- Si el navegador no puede dar la función, la opción **no se ofrece**.
- La salida se pide con `responseConstraint` y sin topes de caracteres, que
  empujan al modelo a comprimir con emojis o cambiando de idioma.
- Lo generado nunca se guarda solo: prerrellena el editor y el usuario decide.

### Límites del modelo local

Sólo texto de un turno, imágenes JPEG o PNG en línea, y un tope de 9216 tokens.
Cualquier cosa fuera de ahí lanza en vez de resolverse por otra vía.

## Control del gasto

La ejecución en el dispositivo es gratis; la de la nube factura por token. Por
eso el modo no está fijado en el código: lo resuelve `src/events/ai-policy.ts`
a partir del claim `premium` en el token del usuario.

> **Enmienda (diciembre de 2026).** Se quitó el interruptor global
> `VITE_AI_CLOUD_FALLBACK` y la constante `CLOUD_LOCKED`: el despliegue lo fija
> el workflow sellado y dos llaves no aportaban nada a un control que ya es por
> cuenta. El claim se concede y se revoca desde el servidor con
> `scripts/set-premium.js`. App Check (#542, reCAPTCHA Enterprise) atestigua la
> app antes de construir el modelo en la nube; sin su clave
> (`VITE_APP_CHECK_SITE_KEY`) la nube queda cerrada. El límite de gasto es la
> alerta de presupuesto.

Sin el claim, el modo es `only_on_device`: la función existe si el navegador
trae IA integrada y, si no, se informa de que no está disponible. Es
deliberado — **es preferible decir que algo no se puede hacer a generar una
factura a espaldas del usuario**.

> **Enmienda (2026-12): la nube ya no está cerrada.** Lo anterior describe el
> punto de partida. Hoy la IA en la nube está abierta a las cuentas con el claim
> `premium`; App Check se exige en el código (sin su clave la nube sigue
> cerrada) y el uso se mide por generación ([0021](0021-medicion-de-uso-de-ia.md),
> informe en [0024](0024-informe-de-uso-y-coste-de-ia.md), límites por ventana
> en [0027](0027-limites-de-ia-por-ventana.md)). Para el resto de cuentas el modo
> sigue siendo `only_on_device`. Se deja el texto original sin reescribir.

El derecho viaja en un claim del token y no en Firestore para que lo conceda el
servidor: un cliente no puede otorgárselo a sí mismo.

Dónde acabó ejecutándose no se deduce del modo, que sólo expresa una
preferencia: lo informa el SDK en `response.inferenceSource`
(`on_device` o `in_cloud`). Se muestra al usuario en el editor y es la señal a
vigilar cuando se abra la nube.

## Consecuencias

- **App Check es obligatorio** antes de abrir esto a terceros: sin él, cualquiera
  puede gastar la cuota del proyecto. Está sin configurar.
- El backend en la nube exige plan Blaze. Hasta que se habilite, la función sólo
  opera en dispositivos con IA integrada; en el resto muestra un aviso y remite
  al alta manual, que es la ruta principal.
- Gemini Nano rinde bastante peor que el modelo de nube, sobre todo extrayendo
  fechas. Por eso **lo generado nunca se guarda directamente**: prerrellena el
  editor y el usuario confirma.
- El parseo es defensivo pese a pedir salida estructurada, porque un modelo
  pequeño devuelve JSON inválido con más frecuencia de la deseable.
- La lógica de extracción no conoce al SDK: recibe una función
  `(parts) => Promise<string>`. El adaptador vive en el componente, de modo que
  cambiar de proveedor no toca la lógica ni sus tests.

## Enmienda 2026-12-13 (GH-571): la nube pasa por una función callable

El propietario decidió abrir la nube **sin** el respaldo del SDK:

- **En el dispositivo primero, siempre.** El SDK de Firebase AI Logic se construye **siempre** en modo `only_on_device`; su fallback a la nube no se usa. Todo lo que puede hacerse en el navegador se hace allí (modelo integrado, reducción y recompresión de imágenes antes de cualquier subida, validación y normalización de fechas sin modelo).
- **La nube es el último recurso:** sólo cuando el dispositivo no tiene IA integrada **y** la cuenta tiene el claim `premium`, el cliente llama a la función callable `generateWithCloudAi` (gen2, europe-west1). `ai-policy.ts` sigue decidiendo quién puede llegar a la nube, no el modo del SDK.
- **La función** exige sesión, claim `premium` y App Check; valida la entrada (texto e imágenes JPEG/PNG/WebP, tope de ~4 MB); aplica un tope diario por cuenta; llama a Gemini `gemini-2.5-flash-lite` en **Vertex AI europe-west1** con credenciales por defecto de la aplicación (sin clave de API) y escribe el registro de uso en el servidor ([0021](0021-medicion-de-uso-de-ia.md)).
- **Imágenes:** el cliente las reduce a 1280 px de lado largo y las recomprime a JPEG 0,8 antes de enviarlas; no se sube nada más.
- App Check, antes del SDK, se inicia ahora en el adaptador de la función (carga perezosa; sin `VITE_APP_CHECK_SITE_KEY` la nube no se abre).

Esto sustituye lo dicho en «Decisión» sobre el modo `PREFER_ON_DEVICE` y «Cloud Functions» como descartadas para la nube: la función existe, pero sólo para quien ya no tiene alternativa local.

## Enmienda 2026-12-13: modelo y endpoint de la nube

Ver la enmienda de la misma fecha en [0021](0021-medicion-de-uso-de-ia.md): el modelo fijado pasa a `gemini-3.1-flash-lite`, llamado por el endpoint multirregión `eu` de Vertex AI, porque el anterior y los endpoints regionales ya no responden. La política de uso (primero el dispositivo, nube solo con el reclamo `premium`) no cambia.
