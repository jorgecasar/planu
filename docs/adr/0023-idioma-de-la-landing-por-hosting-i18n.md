# 0023 · Idioma de la landing en `/` por Hosting i18n

- **Fecha:** 2026-12-13 · **Estado:** propuesto · **Issue:** GH-575 (HU-575)
- **Complementa a:** [0017](0017-analitica-en-las-paginas-publicas.md) sólo en que la landing sigue sin JavaScript; no lo contradice.

## Decisión

`firebase.json` declara `hosting.i18n.root = "/localized"`. El build escribe cada idioma no fuente también en `dist/localized/{locale}/` (hoy `es`), con el mismo HTML que `dist/{locale}/` y el canonical apuntando a `/{locale}/`. `dist/index.html` (inglés) queda como contenido por defecto. Sin JavaScript ni redirecciones: `/` sirve la copia del idioma que pide el visitante.

## Qué dice la documentación (firebase.google.com/docs/hosting/i18n-rewrites)

- Orden: `/__/*`, redirects, contenido i18n exacto (idioma+país, país, idioma; `es/` equivale a `es_ALL/`), contenido por defecto de `public`, rewrites, 404.
- El idioma sale de `Accept-Language` por calidad, **sin subetiquetas** (`es-419` → `es`); el país, de la IP. Las cookies `firebase-language-override` y `firebase-country-override` lo fuerzan.
- **No documenta** `cleanUrls`/`trailingSlash`, cabeceras, caché ni `Vary`, ni si `/es/` se resuelve contra el directorio `es/`.

## Cómo encaja

- `/es/` y `/en/` no están bajo `localized/` (se buscaría `localized/es/es/`), así que caen al contenido por defecto: siguen siendo las URLs canónicas, con hreflang y sitemap sin cambios.
- `/app/**` sigue por rewrite: nada en `localized/es/` se llama `app` (lo vigila `arch/hosting-i18n.test.ts`).
- Cabeceras (CSP, `Cache-Control: no-cache`) siguen aplicándose a `**`.

## Límites, con honestidad

- SEO: buscadores sin `Accept-Language` ven `/` en inglés; `x-default` y canonical de `/` no cambian. La copia en español de `/` declara `/es/` como canonical.
- Caché: `/` pasa a variar por idioma y no está documentado que Hosting emita `Vary: Accept-Language` (el emulador sólo devuelve `Vary: Accept-Encoding`). `no-cache` obliga a revalidar, pero una caché intermedia o la CDN podrían servir el idioma equivocado. Pendiente de comprobar en un canal de vista previa.
- El logo de `/en/` enlaza a `/`: quien eligió inglés con navegador en español vuelve al español.
- Cada página legal se duplica en `localized/es/`: cuatro ficheros más.
- Verificado en local con el emulador de Hosting; **sólo se puede verificar tras desplegar** a un canal de vista previa: cabeceras reales (`Vary`, `Cache-Control`), comportamiento de CDN y `/app/**` en producción.
