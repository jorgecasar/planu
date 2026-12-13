# ADR 0022: Identidad visual «Juego sereno»

Estado: aceptada por la propietaria/el propietario del producto (HU-574, dirección C de la propuesta de marca).

## Contexto

El [ADR 0008](0008-identidad-visual.md) adoptó indigo `#3F51B5` con Belleza y Alegreya, heredados del blueprint. Se compararon varias direcciones de marca y se eligió la C, «Juego sereno»: cercana, con un punto de humor, nunca infantil.

## Decisión

Se sustituyen las partes visuales del 0008 (paleta, tipografías, logotipo). Sigue vigente que haya una sola hoja de tema (`theme-planu.css`) para landing y app, con tokens `--wa-*`, y que las fuentes sean autoalojadas con `font-display: swap`.

- **Color**: coral `#C8402B` (claro) / `#FF8A70` (oscuro) como marca; ciruela para foco y acciones secundarias; papel `#FFF9F2` / `#1A1220` de fondo. En oscuro la etiqueta sobre el relleno de marca es casi negra (`#2A0D07`), no blanca.
- **Decorativos**: yema `#FFB020` y cielo `#6EC1EE` no llegan a 3:1 sobre el papel; solo se usan como confeti e ilustración, nunca como texto ni único portador de significado, y no tienen token.
- **Contraste**: `ui/styles/theme-contrast.test.ts` calcula, en claro y oscuro, texto sobre superficie (4,5:1) y bordes, relleno de marca y anillo de foco (3:1). No se rebajan umbrales.
- **Tipografía**: Fredoka (títulos, `--wa-font-weight-heading: 600`) y Nunito (cuerpo), cada una en una sola cara variable latina (`fredoka-latin.woff2`, `nunito-latin.woff2`). Se borran los ficheros de Belleza y Alegreya. Esto sustituye las caras del [ADR 0016](0016-una-sola-cara-por-familia-tipografica.md); su principio (una cara por familia) se mantiene. `font-src` sigue siendo `'self'`.
- **Radios**: `--wa-border-radius-scale: 1.6`.
- **Logotipo**: ticket inclinado con muescas, perforación y sonrisa, y tres confetis (`public/logo.svg`, también favicon; sigue el esquema claro/oscuro). El `og.png` se regenera con `scripts/generate-og.js`.

## Licencias

Fredoka y Nunito son SIL Open Font License 1.1 (© The Fredoka Project Authors, © The Nunito Project Authors). Los textos y avisos de copyright están en `apps/web/public/fonts/OFL.txt`, que se sirve junto a las fuentes.

## Consecuencias

- Hay que revisar a ojo los componentes rellenos en oscuro (etiqueta casi negra).
- Coral se parece al rojo de peligro: las acciones destructivas llevan icono y texto, no solo color.
- Fuera de alcance: voz y copy.
