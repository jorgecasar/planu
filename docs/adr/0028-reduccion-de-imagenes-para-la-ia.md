# 0028 · Reducción de imágenes antes de la IA en la nube

- **Fecha:** 2026-12-14 · **Estado:** propuesto · **Issue:** GH-597, GH-609
- **Complementa a:** [0003](0003-generacion-con-ia-hibrida.md) y [0021](0021-medicion-de-uso-de-ia.md).

## Contexto

El modelo cobra las imágenes por tokens, y los tokens siguen a las dimensiones, no al peso del archivo. Una foto de móvil de 12 megapíxeles se enviaba tal cual, con un coste mayor y sin que el modelo lea mejor un cartel.

## Decisión

1. **En el navegador** (`ui/events/shrink-image.ts`): el lado mayor se limita a 1024 px y la imagen se recodifica a WebP (JPEG si el navegador no codifica WebP) con `createImageBitmap` y `canvas`, sin dependencias. Las imágenes de menos de 300 KB y dentro de 1024 px se envían sin tocar; lo que no se pueda decodificar sale como está.
2. **En el servidor** (`functions/src/shrink-image.ts`): la misma regla con `sharp` (libvips, binarios precompilados), para un cliente que no reduzca (pestaña antigua, cliente manipulado, una API pública futura). Decodificación acotada a 40 millones de píxeles; se respeta la orientación EXIF; si el lado ya cabe y la recodificación no ahorra bytes, se envía el original; si el lado supera el tope, siempre se reduce, aunque el archivo resultante no sea más pequeño (el tope de dimensiones es el objetivo). Sólo se descodifica para peticiones que pueden ejecutarse: hay modelo y los límites de 0027 dejan pasar.
3. **Una imagen ilegible se rechaza** con `invalid-argument` sin llamar al modelo y devolviendo el hueco de cuota.
4. **Los números son los mismos** en cliente y servidor; una prueba de arquitectura falla si se separan.
5. La portada del evento sigue siendo el archivo original: sólo cambia lo que se envía a la IA.

## Por qué `sharp` y no sin dependencias

El navegador trae descodificador y lienzo; Node no trae códecs de imagen. Las opciones eran `sharp` (nativa, ~20 MB con libvips, rápida, estándar en Cloud Run), una librería en JavaScript puro (lenta y con peor soporte de WebP) o WASM (más pequeña, pero con más código de unión). Se eligió `sharp` por fiabilidad y velocidad; el coste es un paquete mayor en la función.

## Consecuencias

- El tope de 4 MB por petición sigue como defensa; ahora lo que llega al modelo pesa mucho menos.
- La primera llamada tras un arranque en frío carga `sharp`.
