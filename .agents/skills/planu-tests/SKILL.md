---
name: planu-tests
description: Cobertura para Sonar y e2e de la landing en Planu. Usar al añadir scripts o tests, o si Sonar o los e2e fallan.
---

# Tests, cobertura y Sonar

**Cobertura para Sonar.** El quality gate lee dos informes
(`sonar.javascript.lcov.reportPaths`): `apps/web/coverage/lcov.info`, de la
aplicación, y `apps/web/coverage/arch/lcov.info`, que sólo mide
`scripts/check-coverage-fresh.js` porque es el único script con test. El resto
de `scripts/` —capturas, semillas, emuladores— necesita navegador, emuladores o
servicios externos y no cuenta para la cobertura (`sonar.coverage.exclusions`;
siguen analizándose). Un script nuevo con test se mide añadiéndolo al `include`
de `vitest.arch.config.ts`; sin test, a esa exclusión, y es decisión de
revisión: 158 líneas de cuatro scripts nuevos bastaron para poner `new_coverage`
en 70 % con la aplicación al 95 %. Orden: `npm run test:coverage`, luego
`node scripts/check-coverage-fresh.js` y, con 0, `kj scan`. Un lcov más viejo
que `src/` da un gate calculado sobre código que ya no existe, y por eso la guarda
sale con 1 y dice qué ejecutar; ignora `src/generated/`, que no se mide. El lcov
no se commitea (`coverage/` está en `.gitignore`). Si Sonar sigue en 0 %, mira dos
cosas: que las líneas `SF:` empiecen por `apps/web/src/` (se cuentan con
`grep -c '^SF:apps/web/src/' apps/web/coverage/lcov.info`; salieron 98 el
2026-11-18) y el aviso de rutas sin resolver que imprime el scanner. El
`sonarqube.coverage` de kj, que lo haría solo, está apagado en la configuración
global y no se toca desde aquí.

**La landing no existe en `npm run dev`.** La genera `build:landing` con
`@lit-labs/ssr` y sale a `dist/`, así que sus e2e tienen configuración propia
—`playwright.landing.config.ts`— que levanta `scripts/serve-dist.js` sobre ese
directorio. Probarla contra el servidor de desarrollo comprobaría una página que
no es la que se publica, que es la definición de test vacuo de este repo.

Ese servidor **no hace fallback a `index.html` a propósito**: la landing es
multipágina y un fallback haría responder 200 a cualquier ruta inexistente,
incluidas las tres que el `hreflang` promete —y comprobar que existen es justo
uno de los tests.
