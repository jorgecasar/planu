---
name: planu-idiomas
description: Cómo añadir o cambiar textos visibles en Planu (lit-localize). Usar al tocar cadenas de interfaz o el XLIFF.
---

# Idiomas

**Todo texto visible va envuelto en `msg()` de `@lit/localize`.** Ninguna cadena
de interfaz se escribe suelta en una plantilla.

El idioma sale del navegador: se elige el primero de `navigator.languages` que
sepamos servir, ignorando la región (`es-AR` se sirve como `es`), y si no encaja
ninguno se usa inglés. La lógica está en `src/domain/pick-locale.ts`, aislada y
con tests.

Se fija **antes del primer render** en `src/main.ts`. Pintar y cambiar después
haría saltar la interfaz de inglés al idioma del usuario a la vista.

Al añadir o cambiar un texto:

```bash
npm run localize:extract   # actualiza xliff/es.xlf
# traducir los <target> nuevos
npm run localize:build     # regenera los dos módulos de src/generated/
npx @biomejs/biome check --write apps/web/src/generated/
```

Hay **un solo XLIFF y dos módulos generados** (HU-1060):
`lit-localize.landing.json` extrae todo `src/**` y genera
`generated/landing-locales/`, que sólo carga el prerenderizado de
`scripts/build-landing.js`; `lit-localize.json` excluye `ui/landing/**` y genera
`generated/locales/`, el de la aplicación, para que no descargue los textos de
las páginas públicas. `localize:build` construye los dos; sus avisos `does not
exist in canonical messages, skipping` son esos mensajes y son esperados.

**El último paso no es opcional.** `lit-localize extract`/`build` —las
herramientas oficiales de `lit.dev/docs/localization/cli-and-config`— generan
`locale-codes.ts` y `es.js` con su propio estilo: comillas simples, sin
comillas en claves que son identificadores válidos, indentación de cuatro
espacios. Ninguno de los dos coincide con Biome, así que sin este paso
`npm run lint` falla en esos dos ficheros y —peor, porque tarda en
diagnosticarse— `test:arch` también: su comparación busca el id entre
comillas dobles en el `.js` generado, no lo encuentra en el crudo de
`lit-localize`, y el fallo se lee como «39 mensajes desfasados» cuando
ninguno lo está realmente. Corre `npx @biomejs/biome check --write` sobre
los dos ficheros generados, no sobre todo el repo: así no arrastra el
formateo de nada que no acabas de tocar tú.

Los mensajes que viven fuera de un componente —esquemas de Zod, mapas de
errores— se construyen en **fábricas**, no en constantes de módulo: `msg()` se
evalúa al llamarlo, y un valor creado al importar congelaría el idioma de ese
instante.
