# Lighthouse en la landing (HU-668)

`apps/web/scripts/lighthouse-landing.mjs` mide `/`, `/en/` y `/es/` de la
landing **ya construida** (`dist/`, servida con `scripts/serve-dist.js`) con
Lighthouse en emulación móvil (la de por defecto). Hace **5 pasadas por página**
y compara la **mediana** (no n = 1, ver `docs/spec-landing-registro.md` §8) con:

| Medida | Umbral (falla si...) |
| --- | --- |
| LCP | > 2500 ms |
| CLS | > 0,1 |
| Accesibilidad | < 100 |
| Buenas prácticas | < 95 |

El TBT se informa pero no bloquea. Sale con 1 si algo falla y con 2 si falta
`lighthouse` o `dist/`. La lógica pura (mediana, umbrales, informe) está en
`apps/web/scripts/lighthouse-landing-lib.ts`, con test en
`apps/web/arch/lighthouse-landing.test.ts`.

Chrome: variable `CHROME_PATH` o, si no existe, el chromium de Playwright.

## Qué debe hacer el responsable

1. **Añadir la dependencia** (decisión humana: trae un árbol de dependencias;
   este cambio no la instala):

   ```sh
   npm i -D lighthouse chrome-launcher -w @planu/web
   ```

2. **Añadir el paso de CI** al workflow (este cambio no toca `.github/`), tras
   construir la landing y con Chromium de Playwright instalado:

   ```yaml
   - name: Lighthouse landing (mediana de 5, móvil)
     run: |
       npm run build:landing
       npx playwright install --with-deps chromium
       npm run lighthouse:landing -w @planu/web
   ```

Local: `npm run build:landing && npm run lighthouse:landing -w @planu/web`.
