---
name: planu-web-awesome
description: Reglas de Web Awesome y del tema en Planu. Usar al crear o tocar componentes Lit, estilos, clases wa-* o la landing.
---

# Web Awesome

**Web Awesome: las reglas.** Los e2e de la landing comprueban también la
presentación (`getComputedStyle` y que cada clase `wa-*` exista en la hoja de Web
Awesome), porque una vez se publicó sin estilos y con clases inventadas.

- **No se inventan ni se redefinen clases `wa-*`.** Antes de usar una,
  compruébala: `grep -r <clase> node_modules/@awesome.me/webawesome/dist/styles/`
  (las de layout se declaran como `[class*='wa-stack']`: busca el nombre, sin
  punto). Lo propio va en clases propias.
- Texto: `wa-heading-*`, `wa-body-*`, `wa-font-size-*`, `wa-font-weight-*` y
  `wa-color-text-*`.
- En la landing no sirve `<wa-button>`, que nunca se definiría: va
  `<a class="wa-button wa-brand wa-size-l">`.
- La marca es el tema `wa-theme-planu`
  (`apps/web/src/ui/styles/theme-planu.css`, ADR 0008), puesto en `<html>`.
  Paleta, tipografía y escala se cambian sólo ahí, sin otro `:root`; las
  `@font-face` van en `fonts.css`.
- **Todo componente con shadow root pone `webAwesomeStyles`
  (`ui/styles/web-awesome.ts`) lo primero en `static styles`**: las hojas del
  documento no atraviesan el shadow root. Lo vigila `web-awesome.test.ts`.
- Sus resets cambian valores del navegador (`box-sizing`, márgenes de `p` y
  `li`, títulos). Qué se corrigió y con qué medidas, en
  [`docs/web-awesome-resets.md`](../../../docs/web-awesome-resets.md).
