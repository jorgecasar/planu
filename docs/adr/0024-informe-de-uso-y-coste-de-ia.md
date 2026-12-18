# 0024 · Informe de uso y coste de la IA

- **Fecha:** 2026-12-13 · **Estado:** aceptado · **Issues:** GH-556, GH-557
- **Complementa a:** [0021](0021-medicion-de-uso-de-ia.md) (los tokens que mide) y [0003](0003-generacion-con-ia-hibrida.md).

## Decisión

1. **Una sola tabla de precios**, en `apps/web/src/domain/ai-pricing.ts`: USD por millón de tokens, con `source` y `verified` por entrada. `estimateCost({model, promptTokens, candidatesTokens})` devuelve USD, o `undefined` si el modelo no está en la tabla (un coste desconocido no se muestra como cero). Los registros siguen guardando tokens (0021): corregir un precio no reescribe nada.
2. **GH-556, al usuario:** tras una generación en la nube, el editor muestra «N tokens · ~$X (estimación)» (es/en, formato `Intl` del idioma) en un `role="status"`. Sólo para generaciones en la nube (el `usage` que devuelve la función); nunca en el dispositivo. Si una generación hace varias llamadas, se suman.
3. **GH-557, para el administrador:** `scripts/ai-usage-report.js` lee `aiUsage` de la base `planu` por la API REST de Firestore (`PLANU_ACCESS_TOKEN`, cabecera `x-goog-user-project`, sin dependencias) y agrega generaciones, tokens y coste estimado por usuario y día, semana ISO y mes (UTC). Del uid sólo imprime un prefijo de hash de 8 caracteres; los registros anonimizados (`deleted`) salen como «deleted accounts». Lógica pura en `scripts/ai-usage-report-lib.js`, probada en `apps/web/arch/ai-usage-report.test.ts`.
   - `--free N --period day|week|month`: coste de las primeras N generaciones de cada usuario y periodo (a cargo nuestro), y coste medio por usuario-periodo.
   - `--price P`: suscripción mensual de P USD: coste y margen medios por usuario y mes. Sin valores por defecto: sin flags no hay hipótesis.
   - Las cuentas borradas no cuentan como usuario en las hipótesis (son varias personas mezcladas).

## Moneda y precios: lo que NO está verificado

- Todo va en **USD**, la moneda de la lista de precios. No se convierte a euros: no hay tipo de cambio fiable que fijar en el código.
- Todo importe se rotula **estimación**.
- Precio usado: `gemini-2.5-flash-lite`, 0,10 USD/M tokens de entrada y 0,40 USD/M de salida (la salida incluye los tokens de razonamiento). Verificado el 2026-12-13 en la página de precios de la **Gemini Developer API** (nivel de pago, estándar).
- **No verificado:** el precio en **Vertex AI** (europe-west1), que es lo que llama la función; se asume igual al de la Developer API (`verified: false` en la tabla). Tampoco están verificados los límites del nivel gratuito.
- **Cómo verificarlo:** con la primera factura de Cloud Billing, dividir el importe del SKU de Vertex AI Gemini 2.5 Flash Lite entre los tokens de `aiUsage` del mismo periodo (el informe los suma) y comparar con la tabla; si difiere, corregir `ai-pricing.ts` y poner `verified: true`.
- **Actualización 2026-12-18 (HU-709):** el precio de `gemini-3.1-flash-lite` (el modelo en uso) se verificó en el catálogo de Cloud Billing de Vertex AI, SKUs regionales «Text Input» y «Text Output - Predictions»: 0,275 USD/M de entrada y 1,65 USD/M de salida (antes 0,25 y 1,5, de catálogos de terceros). Queda `verified: true`. No está verificado que las imágenes de entrada cuesten lo mismo que el texto. El importe real de la factura sigue sin compararse por SKU: no hay exportación de facturación a BigQuery.

## Límites

- Sólo cuenta lo que registra 0021: las generaciones en el dispositivo no existen para el informe.
- El informe lee todo el histórico en cada ejecución (volumen pequeño); lo ejecuta una persona con permisos de lectura en el proyecto.
