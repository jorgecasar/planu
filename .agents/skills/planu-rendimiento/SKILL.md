---
name: planu-rendimiento
description: Presupuesto de chunks y medidas de rendimiento de Planu. Usar si falla el presupuesto o se mide Lighthouse.
---

# Rendimiento

Línea base medida en agosto de 2026 contra producción, móvil: la página de
acceso pesa **156 KiB** y no contacta con ningún origen ajeno salvo los de
configuración de Firebase.

### Presupuesto de chunks

`npm run build` termina con `scripts/check-chunk-budget.js`: lee `dist/assets`,
comprime cada `.js` con gzip y **falla** si el chunk de entrada o alguno de los
cargados de forma diferida supera su tope. Los topes viven en
`apps/web/build-budget.ts` (con los tamaños medidos en un comentario, +10 %
de margen); la comparación es una función pura en `apps/web/chunk-budget.ts`,
probada en `apps/web/arch/chunk-budget.test.ts`. Un chunk sin entrada usa el
tope por defecto (5 KiB gzip). Los chunks se identifican por su nombre sin hash,
así que los que lo comparten (`index.esm`, de Firebase) se rigen por el mismo
tope.

Para **subir un tope** a conciencia: confirma con `npm run build` qué chunk
crece y por qué (¿una importación estática que debería ser `import()`?), edita
el número en `build-budget.ts` con la nueva medida en el comentario y explica el
motivo en la PR. Un chunk nuevo que pase de 5 KiB necesita su propia entrada.

Dos comprobaciones que **no están en la suite de tests, y no pueden estarlo**:

```bash
node scripts/check-startup-cost.js [url]   # orígenes y peso al arrancar
node scripts/verify-sentry.js [url]        # que un error llega con debug IDs
```

Ambas exigen un bundle construido hablando con Firebase de verdad, así que van
contra producción o contra un canal de preview, nunca contra `npm run dev`.
Se intentó la primera como e2e y **salió vacua**: en desarrollo
`connectAuthEmulator` evita que Firebase cargue gapi, de modo que la condición
se cumplía sola y no detectaba la regresión que venía a impedir. Un test que no
puede fallar es peor que ninguno.

**Al comparar medidas de Lighthouse, usa la mediana de al menos 5 pasadas.** Con
n = 1 este proyecto da entre 93 y 98 de puntuación, con el Speed Index oscilando
entre 1,7 y 4,2 s y el LCP entre 1,4 y 3,2 s: una sola pasada puede «demostrar»
cualquier cosa. Lo que sí es determinista son los recuentos —peso total, JS sin
usar, orígenes contactados—, y es sobre ellos donde conviene apoyar cualquier
afirmación de mejora.
