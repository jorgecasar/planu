# Efectos de los resets de Web Awesome en los shadow roots

Mediciones tomadas al llevar `native.css` y `utilities.css` a cada shadow root
con `apps/web/src/ui/styles/web-awesome.ts`. Las reglas vigentes están en
[`planu-web-awesome`](../.agents/skills/planu-web-awesome/SKILL.md); esto es el detalle que las motivó.

Efectos de los resets, medidos con un volcado de estilos calculados del listado,
el calendario, la agenda, el editor, el diálogo de compartir, el perfil y el
acceso, antes y después:

- **`box-sizing`, corregido.** `native.css` pone `*` en `box-sizing: inherit` y
  cuenta con que `html` sea `border-box`. La aplicación cuelga del `<slot>` de
  `planu-firebase-provider`, que no tenía ninguna regla: conservaba el
  `content-box` inicial y la herencia, que sigue el árbol aplanado, lo bajaba a
  toda la aplicación; y, desde fuera, esa regla gana al
  `:host { box-sizing: border-box }` de cada `wa-*`. Se corrige en el origen: el
  proveedor pone `slot { box-sizing: inherit }` y la cadena de `native.css` llega
  entera, sin ninguna regla global `*` en `web-awesome.ts`. Medido en el listado
  a 1280 px con la cuenta sembrada (`npm run seed`): en `main`, 263 de 553
  elementos eran `content-box` (todos simples, ningún `wa-*`); sin el remedio,
  369 (196 `wa-*`, entre ellos los seis `wa-radio`).
- **Márgenes de `p`, corregido.** `native.css` los pone a 0 y sólo añade
  `--wa-content-spacing` abajo si hay un hermano detrás, así que el 1em de arriba
  y abajo del navegador desaparece. Donde dependían de él se pone explícito: el
  cuerpo del diálogo de borrar cuenta y el de reautenticación llevan
  `wa-stack`, y el aviso de «sólo tú, por ahora», la introducción del generador
  de IA y los párrafos del estado vacío, `margin-block: var(--wa-space-m)`:
  18 px frente a los 16 px del navegador, 2 px más en esos tres sitios.
- **Desplazamientos visuales, aceptados.** Medidos con una sonda de estilos
  calculados (panel de 1000 px, antes en `main` y después en la rama del cambio):
  rejilla del calendario 483 a 438 px de alto, celda 89 a 80, tarjeta 275 a 267,
  título de la tarjeta (h3) 32 a 24, h1 de la cabecera 32 a 24 con el texto en
  20 px y peso 700 a 600, h1 del acceso 51 a 49 con 32 a 41 px y peso 700 a 600.
  Vienen de `border-box` en toda la aplicación y del interlineado y tamaños de
  títulos de `native.css`; no se midió por separado cuánto aporta cada uno.
- **`li`, corregido.** Recibe un margen de 1,125 em; se quita con la clase real
  `wa-list-plain` en cada `<ul>` sin viñetas (seis sitios, uno por lista).
- **Títulos, aceptado.** Pasan a los tamaños y al interlineado de `native.css`:
  el h1 del acceso de 32 a 41 px, el h2 de la ficha de perfil de 24 a 32 px, h3
  de las tarjetas con la misma familia pero interlineado condensado. Peso 600, que
  con la cara variable de Fredoka (400 a 700) resuelve a 600.
- **`text-wrap`, aceptado.** `balance` en títulos y `pretty` en párrafos.
- **Formularios, aceptado.** Un `<input>` que sigue a su `<label>` gana
  `margin-block-start: 0.5em` (los campos de fichero).

Lo vigila `ui/styles/web-awesome.test.ts`, componente por componente (la lista sale
de las fuentes, no de una lista a mano), y un test por cada arreglo de arriba.
Coste, medido con `npm run build` antes y después: el chunk de `app-shell` pasa de
236,21 a 280,72 kB (+44,51 kB en bruto, +7,98 kB con gzip) y no cambia nada más; las
dos hojas viajan **dos veces**: como texto dentro del JS y ya en `app-*.css` por
`main.ts`. El CSS del documento (`app-*.css`, 144,55 kB) no cambia.
