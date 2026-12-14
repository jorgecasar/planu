# 0026 · Modelo de IA y catálogo en Remote Config

- **Fecha:** 2026-12-13 · **Estado:** propuesto · **Issue:** GH-595
- **Complementa a:** [0003](0003-generacion-con-ia-hibrida.md), [0021](0021-medicion-de-uso-de-ia.md) y [0024](0024-informe-de-uso-y-coste-de-ia.md).

## Contexto

El modelo de la nube estaba fijado en el código: cambiarlo, añadir otro, retirar uno o probar uno con una parte de los usuarios exigía un despliegue, y un modelo por defecto en el código puede retirarse. Requisito del propietario: **ningún nombre de modelo en el código de las funciones**; añadir o retirar un modelo no necesita despliegue; A/B estable por usuario.

## Decisión

1. **Tres parámetros de la plantilla de servidor de Remote Config** (espacio `firebase-server`, no la plantilla de clientes):
   - `cloud_ai_models` (cadena JSON): catálogo `id -> {"in": USD por 1M tokens de entrada, "out": USD por 1M de salida}`.
   - `cloud_ai_model`: modelo para este usuario. Su valor por defecto en la consola más las condiciones por porcentaje dan el A/B.
   - `cloud_ai_fallback_model`: modelo de reserva (reintento y último recurso).
2. **El código valida sólo la forma** (`cloud-ai-model.ts`): id con `/^gemini-[a-z0-9][a-z0-9.-]{0,60}$/`; precios finitos, `>= 0` y `<= 100` USD por millón; máximo 10 entradas. Todo o nada: una entrada mala invalida el catálogo.
3. **Elección** (`planModels`): modelo = `cloud_ai_model` si es clave del catálogo válido; si no, `cloud_ai_fallback_model` si lo es; si no, **no hay modelo**. La reserva del reintento sólo existe si está en el catálogo y es distinta del elegido. Nunca lanza.
4. **Sin modelo = `HttpsError("unavailable")`**, lanzado **antes** de reservar el hueco del tope diario y de llamar a Vertex (la reserva de 0021 se hace antes de la llamada, así que el control va delante de ella: una petición que no pudo ejecutarse no consume tope). Lo mismo si Remote Config no se puede leer y no hay una última plantilla buena. El cliente ya traduce `functions/unavailable` a la razón `service` (`apps/web/src/domain/ai-failure.ts`): no hay cambio en la web.
5. **Reparto estable:** `template.evaluate({ randomizationId: uid })`; las condiciones por porcentaje hashean el uid.
6. **Adaptador** `remote-config-model.ts` tras `ModelSource`: carga la plantilla una vez (espera máx. 2 s, sólo en la primera petición de la instancia), refresca como mucho cada 5 minutos en segundo plano y, si el refresco falla, sigue con la última plantilla buena. Tras un fallo no reintenta antes de 1 minuto. Un `logger.warn` como mucho por minuto, sin datos de usuario, cuando no hay modelo o la API falla.
7. **Reintento por modelo retirado:** si el modelo elegido responde 404/`NOT_FOUND` y hay reserva, se reintenta **una vez** con ella, con un aviso. Otros errores no se reintentan. `usage.model` y `aiUsage` llevan el modelo que **respondió**. El resto de barreras (sesión, App Check, premium, tope) no cambian; el hueco se devuelve si fallan los dos intentos.
8. **Precios:** la estimación del resultado (`usage.price`, siempre `verified: false`) sale del catálogo de Remote Config. Las tablas estáticas `AI_PRICES` (0024) quedan sólo para poner precio a los registros guardados en los informes.
9. **Medición del A/B:** `aiUsage` ya guarda el modelo de cada generación (0021). `scripts/ai-usage-report.js` añade la sección «Per model». `admin-ai-usage` no cambia.

## Prerrequisito de despliegue

La plantilla de servidor con los tres parámetros debe estar **PUBLICADA antes** de desplegar la versión que los lee; si no, toda generación en la nube responde `unavailable`. Valores a publicar hoy:

- `cloud_ai_models` = `{"gemini-3.1-flash-lite":{"in":0.25,"out":1.5}}`
- `cloud_ai_model` = `gemini-3.1-flash-lite`
- `cloud_ai_fallback_model` = `gemini-3.1-flash-lite`

## Qué pasa si no hay nada configurado

Respuesta `unavailable` (el cliente muestra «servicio no disponible»), sin gastar tope ni llamar a Vertex, con un aviso por minuto en el registro. No hay modelo escondido en el código.

## Riesgo aceptado

Quien pueda editar Remote Config puede elegir **cualquier id `gemini-*`** válido por el patrón y fijar el precio de la estimación. No puede cambiar la región ni el endpoint (fijos en el código, `gemini-vertex.ts`) y un valor inválido nunca rompe la función. El control es el IAM de Remote Config.

## Procedimientos (consola de Firebase > Remote Config > Servidor)

**Añadir un modelo:** comprobar que el endpoint de la UE responde 200 para él; añadir `"id":{"in":X,"out":Y}` a `cloud_ai_models` y publicar. Para usarlo en todos: `cloud_ai_model` = id y publicar.

**Retirar un modelo:** primero cambiar `cloud_ai_model` (valor por defecto y condicionales) y `cloud_ai_fallback_model` si lo usan; después quitarlo de `cloud_ai_models`; publicar. Si Vertex lo retira antes, el 404 reintenta con la reserva hasta que se publique.

**Hacer un A/B:** con A y B en el catálogo y `cloud_ai_model` = A, añadir una condición «Porcentaje de usuarios» (p. ej. 0-10 %) con el valor B; publicar (las instancias lo recogen en ≤ 5 minutos). Resultados: `export PLANU_ACCESS_TOKEN=$(gcloud auth print-access-token); node scripts/ai-usage-report.js` (sección «Per model»). Terminar: el ganador como valor por defecto, quitar la condición, publicar. Volver atrás: publicar la versión anterior. Cambiar el porcentaje cambia de variante a algunos usuarios (inherente al hash).

## Requisitos de la plataforma (no concedidos aquí)

- **API de Firebase Remote Config** (`firebaseremoteconfig.googleapis.com`) habilitada; si no, `unavailable`.
- La cuenta de servicio de las funciones debe poder leer la plantilla: **a verificar**, `roles/firebaseremoteconfig.viewer` (o un rol con `cloudconfig.configs.get`).

## Privacidad

El uid es sólo la **semilla local de hash** de `evaluate()`: comprobado en el código de `firebase-admin` 13.10.0, `evaluate()` es local (usa la plantilla descargada por `load()`); la única red es `load()`, sin uid. Los avisos no llevan datos de usuario.

## Límites y seguimiento

- **Informes:** `admin-ai-usage` y `scripts/ai-usage-report.js` ponen precio a los tokens guardados por nombre de modelo con las tablas estáticas. Un modelo con precio sólo en Remote Config sale **sin precio** allí (tokens contados, coste no) hasta añadir su fila a las tablas. Seguimiento propuesto, no construido: guardar el precio usado en `aiUsage` o leer el catálogo en el informe.
- El cliente web sigue estimando con su tabla; `usage.price` queda para una iteración posterior.
- Cada instancia tiene su caché: hasta ~5 minutos de diferencia tras publicar.
