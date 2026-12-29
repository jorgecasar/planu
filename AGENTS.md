# planu

Planificador de eventos: crear, listar, buscar, filtrar, ordenar y compartir
eventos con título, descripción, ubicación, fechas —con o sin hora—,
etiquetas e imagen. **Los eventos son privados por defecto: sólo su creador
los lee y los modifica, salvo que invite a alguien más como lector o
editor** (ver [ADR 0006](docs/adr/0006-sharing-with-invited-members.md)).

Si lees en algún sitio que son públicos de lectura, es documentación heredada
del prototipo y está equivocada. La lectura pública fue una fuga real que se
corrigió; ver [`docs/adr/0002-eventos-privados-por-usuario.md`](docs/adr/0002-eventos-privados-por-usuario.md).

Esta es la **segunda implementación** del proyecto. La primera fue un prototipo
generado con Firebase Studio en julio de 2025 (Next.js, React y shadcn/ui),
abandonado el mismo día; se sustituyó por completo por esta reescritura con web
components. Del prototipo se conservan el concepto, el modelo de datos, las
reglas de seguridad —reescritas, ver más abajo— y el proyecto de Firebase
`planu-app`.

La especificación de producto original está en [`docs/blueprint.md`](docs/blueprint.md);
del prototipo, sólo su identidad visual (paleta, tipografías) se revisó y se
decidió adoptar, en el [ADR 0008](docs/adr/0008-identidad-visual.md) — el resto
del documento sigue sin revisar para esta reescritura. El modelo de datos real
vive en [`docs/backend.json`](docs/backend.json), que ya no describe el
prototipo: se mantiene al día con `apps/web/src/domain/event.ts` y
`firestore.rules`.

## Stack

Monorepo con npm workspaces (`apps/*`, `packages/*`). Hoy sólo existe
`apps/web`.

| Capa | Elección |
| --- | --- |
| Componentes | Lit 3 (web components) |
| Librería de UI | Web Awesome 3 (`@awesome.me/webawesome`) |
| Build y dev server | Vite 7 |
| Lenguaje | TypeScript 5.9, `@tsconfig/strictest` |
| Tests unitarios | Vitest 4 en modo browser (Playwright/Chromium) |
| Tests e2e | Playwright + axe-core |
| Lint y formato | Biome 2, `lit-analyzer` |
| Backend | Firebase: Auth, Firestore, Storage |
| Despliegue | Firebase Hosting clásico, proyecto `planu-app` |

### Detalles de configuración que no son obvios

1. **Decoradores legacy, no estándar.** `tsconfig.json` usa
   `experimentalDecorators: true` y `useDefineForClassFields: false` porque
   esbuild —que es quien transpila TypeScript dentro de Vite— no implementa los
   decoradores estándar de TC39. Con `useDefineForClassFields: true` el bundle
   falla con `SyntaxError` al importar cualquier componente. Cambiarlo exige
   añadir `vite-plugin-babel` con `@babel/plugin-proposal-decorators`.
2. **La base de Firestore no es la `(default)`: se llama `planu`.** En
   `firebase.json` la clave `firestore` es un array con `"database": "planu"`,
   y el cliente tendrá que usar `getFirestore(app, "planu")`. Sin eso, las
   reglas se despliegan a una base que no existe y el SDK lee de otra vacía.
3. **`complexity/useLiteralKeys` está desactivada en Biome.** Choca de frente
   con `noPropertyAccessFromIndexSignature` de `@tsconfig/strictest`: una exige
   `process.env.CI` y la otra `process.env["CI"]`.
4. **`correctness/noUnusedPrivateClassMembers` también está desactivada.** Da
   falsos positivos con el patrón que usamos para leer los contextos de Lit:

   ```ts
   const { firestore, user } = this;
   if (!firestore || !user) return;   // aquí TypeScript estrecha el tipo
   ```

   La regla no sigue la desestructuración de `this` y da el campo por muerto.
   Su autofix está marcado como seguro y **borraría campos en uso**: aplicarlo
   deja al editor sin guardar ni subir imágenes. El patrón es deliberado —con
   `@tsconfig/strictest`, estrechar sobre variables locales es lo que evita el
   `!` más abajo, porque `this.firestore` pierde el estrechamiento tras el
   primer `await`— y hay 26 campos `@consume` en el proyecto, así que sembrar
   `biome-ignore` en cada uno sería peor.

**Si `npm run lint` sale con 1 sin mostrar ningún hallazgo, reintenta.** Con
`vcs.enabled` Biome consulta git para respetar `.gitignore`, y si el índice está
ocupado —acabas de hacer `git mv`, o hay otra sesión trabajando en un worktree
que comparte el mismo `.git`— falla en silencio con «Checked N files» y ni un
diagnóstico. Es transitorio: a la segunda pasa. Un fallo real siempre imprime
qué regla y en qué fichero.

**Nada de comentarios en `biome.json`.** Aunque el fichero parezca JSONC, un
comentario invalida la configuración **en silencio**: Biome no avisa, cae a sus
valores por defecto y se pone a analizar `dist/` y `node_modules/`. La señal es
un salto repentino a miles de errores. Los motivos van aquí, no ahí.

## Convenciones

### Idioma

- **Comentarios de código: inglés.** No siempre fue así: hasta T42 iban en
  español, y ese cambio de convención tradujo comentario por comentario todo
  `apps/web/src/**`, sin tocar una sola línea de comportamiento.
- **Documentación, ADRs y cualquier fichero Markdown: siguen en español**,
  con acentos y diacríticos correctos, sin sustituirlos por ASCII. T42 sólo
  tradujo lo que vive dentro del código TypeScript; `docs/`, los ADR y este
  mismo fichero no cambian de idioma.
- **Mensajes de commit: inglés**, siguiendo [Conventional Commits](https://www.conventionalcommits.org):
  `feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`. Lo valida commitlint.
- Los identificadores de código van en inglés.

### Módulos

**ES modules en todo el repo, siempre. CommonJS no entra nunca.** Cada
`package.json` declara `"type": "module"` —también los que se añadan a
`packages/`—, así que **la extensión de todo fichero de JavaScript es `.js`,
sin excepción**: con `"type": "module"` puesto, un `.js` ya *es* un módulo
ECMAScript, que es el estándar del lenguaje, y no hace falta —ni se usa—
`.mjs` para decirlo dos veces. Tampoco se usa `.cjs`, porque eso significaría
que algo en el repo necesita CommonJS, y nada lo necesita. Cualquiera de las
dos extensiones delata que el paquete no está bien configurado.

Al importar un paquete de terceros que aún distribuya ambos formatos, coge su
entrada ESM (`exports["."].import`). La de CommonJS obliga a rodeos del tipo
`mod.default ?? mod`, y en el caso de Sentry además impedía el tree-shaking:
importar el espacio de nombres completo dejaba 162 KiB de Session Replay en el
bundle.

### Capas, y la regla que las mantiene separadas

La arquitectura hexagonal está implantada —ver
[`docs/spec-arquitectura-hexagonal.md`](docs/spec-arquitectura-hexagonal.md)—.
El objetivo es **testabilidad**: poder probar la lógica sin levantar emuladores.
No es portabilidad; Firebase se queda.

| Capa | Qué vive ahí | Puede importar |
| --- | --- | --- |
| `src/domain/` | Modelo y reglas de negocio | nada externo salvo `zod` y `@lit/localize` |
| `src/application/` | Casos de uso y sus puertos | `domain/` |
| `src/infrastructure/` | Adaptadores. **El único sitio con `firebase/*`** | `domain/`, puertos |
| `src/ui/` | Componentes Lit, la landing, el shell y los estilos | `domain/`, `application/`, `i18n/`, `generated/` |

`i18n/` y `generated/` quedan en la raíz de `src/`, junto a `main.ts`, porque
`main.ts` fija el idioma antes de cargar la interfaz. `apps/web/arch/layers.test.ts`
(`npm run test:arch`) vigila estas fronteras y que la raíz de `src/` no reciba
carpetas nuevas.
Existen las cuatro capas, y
`application/ports/` tiene siete puertos: sesión (T36), analítica (T31),
borrado de cuenta (T32), repositorio de eventos y almacén de imágenes
(T37/T38), compartición (`SharingPort`) y modelo de IA (`AiModelPort`). Ningún
fichero de `ui/` importa ya Firebase. Todo lo que conoce al proveedor vive en
`infrastructure/firebase/`, incluidos `firebase-provider.ts` —la raíz de
composición: inicializa la app y publica los contextos— y `config.ts`; hasta
GH-108 vivían en un
`src/firebase/` aparte. Los contextos que consume la interfaz se definen en
`application/context.ts`, junto a los de los puertos, para que ningún
componente importe de `infrastructure/`. Fuera de ahí ya no queda nada
acoplado: desde GH-185, Sentry vive en `infrastructure/sentry/`, sin
Firebase, y `infrastructure/firebase/observability.ts` añade
`firebase/performance` y arranca las dos mitades. Desde T39, la interfaz
vive entera en `src/ui/`, organizada por funcionalidad dentro de ella.

**La regla, y no es opcional: toda tarea que toque un componente acoplado lo
deja tras su puerto antes de darse por hecha.** Es lo que hace incremental la
migración en vez de dejar dos estilos conviviendo para siempre. Saltársela tiene
precedente y coste medido: `sharing/` nació con Firebase dentro mientras se
redactaba la especificación, y los ficheros acoplados pasaron de 16 a 20 en unas
horas.

Lo vigilan dos cosas, no la buena voluntad:

1. **`biome.json` prohíbe `firebase/**` en todo `apps/web/src/**`**, con una
   lista de exenciones heredadas que **sólo puede encoger**. Hoy tiene una
   sola entrada: `infrastructure/firebase/**`. Añadir una entrada es un
   cambio visible en la revisión; olvidarse de migrar, no.
2. **`npm run test:arch`** vigila esa configuración con siete aserciones. Corre
   en Node, sin emuladores, junto a la calidad estática.

**La métrica de progreso son los ficheros acoplados, no las entradas de la
lista.** Hoy son **24 ficheros**, todos en `infrastructure/firebase/**`
—trece fuentes y once tests—. GH-108 trasladó ahí los siete de
`src/firebase/`, y la lista perdió una entrada; el recuento bajó de 25 a 24
porque `context.ts` sólo importaba Firebase para tipar tres contextos que
nadie consumía, y sin ellos pasó a `application/`. GH-185 quitó la última
entrada ajena, `observability/index.ts`, sin mover el recuento: liberó ese
fichero y añadió `infrastructure/firebase/observability.ts`. GH-109 (#294)
absorbió `storage.ts` y su test en `image-store.ts` y su test, sin fichero
nuevo (24 → 22). El tope está
fijado en `arch/boundary.test.ts`: migrar un componente acoplado lo baja,
pero un adaptador nuevo bajo `infrastructure/firebase/` —el único sitio donde el
acoplamiento es intencional— puede subirlo, siempre con su motivo
documentado en el propio comentario del test. Ya ha pasado varias veces, de
19 (tras T36) a 27 (tras T32) y a 29 (tras T38 y T37); después, de 29 a 28
con la migración a `SharingPort`: tres ficheros ya acoplados
(`sharing/user-directory.ts`, `sharing/share-dialog.ts`,
`profile/profile-view.ts`) pasaron tras ese puerto nuevo (mismo patrón que
`AccountDataPort`, T32), con dos ficheros de adaptador nuevos compensando
parte de los tres que se liberaron. De ahí bajó a 24: GH-107 (#121) puso
`ai-event-generator.ts` y su test tras `AiModelPort` a cambio de un
adaptador (28 → 27), GH-106 (#122) llevó la sugerencia de etiquetas por el
mismo puerto y liberó `event-editor.ts` (27 → 26), y GH-105 (#159) llevó
`sharing/invitations.ts` e `invitations-inbox.ts` tras `SharingPort` sin
fichero nuevo (26 → 24). GH-100 (#161) lo subió a 25 con
`account-data-adapter.test.ts`, que prueba el borrado de cuenta sin
emulador. GH-300 fundió `collection-controller.ts` y su test en
`events-controller.ts`, su único consumidor (22 → 20). GH-244 lo subió a 21 con
`firebase-provider.test.ts`: la raíz de composición no tenía test y el suyo no
puede vivir fuera de `infrastructure/firebase/`. HU-429 lo subió a 22 con
`observability.test.ts`: la puerta que arranca Sentry y Performance sólo tras
el consentimiento no tenía test. HU-447 lo subió a 24 con
`account-export-adapter.ts` y su test. Nunca por una entrada añadida a la lista para esquivar el
recuento, sólo por ficheros nuevos en el sitio al que pertenecen.

Y el vigilante vigila **la puerta además de la lista**: comprueba que siga
existiendo exactamente un `override` que impone la regla y otro que exime, y que
el que impone cubra todo `src/**` y el paquete `firebase` entero. Sin eso,
borrar el primero dejaba las aserciones en verde y el lint limpio — lo encontró
una revisión, no el test.

El segundo existe porque el primero no se vigila solo: un comodín `sharing/**`
llegó a eximir tres ficheros que no importaban Firebase, uno de ellos un módulo
de política sin dependencias, y sólo lo detectó una revisión.

### Dónde va cada cosa

| Qué | Dónde |
| --- | --- |
| Aplicación web | `apps/web/src/` |
| Tests unitarios | junto al fuente, `*.test.ts` |
| Tests e2e | `apps/web/e2e/` |
| Paquetes compartidos | `packages/` (vacío por ahora) |
| Documentación general | `docs/` |
| Decisiones arquitectónicas | `docs/adr/` |
| Plan de trabajo vigente | `tasks/plan.md` |
| Lista de tareas | `tasks/todo.md` |
| Reglas de seguridad | `firestore.rules`, `storage.rules` (raíz) |

Los ADRs se numeran (`0001-titulo-en-kebab-case.md`) y no se reescriben una vez
aceptados: si una decisión cambia, se añade un ADR nuevo que la supersede.

### El plan también se actualiza, no sólo la lista de tareas

`tasks/todo.md` lleva las casillas de cada tarea; `tasks/plan.md` lleva las de
cada **checkpoint**, que es lo que decide si una fase se cierra. Durante meses
sólo se marcó lo primero, y el resultado fue que **las veintiséis casillas de
checkpoint seguían vacías con las fases 6, 7 y 10 terminadas** — incluida una
que hoy es **falsa a sabiendas** y nadie había registrado.

Por eso:

- **La tarea que cierra una fase evalúa su checkpoint en el mismo commit.** Las
  demás tareas de la fase dejan su evidencia en su entrada de `todo.md` y no
  tocan `plan.md`: varias ramas escribiendo en las mismas líneas garantizan
  conflicto, y ninguna puede cerrar sola un checkpoint que depende de sus
  hermanas.
- **Una casilla se marca sólo con la evidencia al lado**: el comando y su
  código de salida, o el fichero y la línea.
- **Lo que no se puede demostrar no se marca.** Se deja sin marcar diciendo qué
  falta y de quién depende. Hay tres clases que nunca las cierra un agente: la
  revisión humana de las reglas, abrir un `.ics` en una aplicación real, y todo
  lo que viva en `firebase.json` —redirecciones, CSP, cabeceras— porque los e2e
  corren contra `npm run dev` y no ven esa configuración.
- **Un ítem que quedó obsoleto se tacha, no se borra.** Si se borra, se pierde
  que el plan es anterior a la decisión que lo invalidó.

### Ramas: `git branch --merged` miente aquí

Las PR entran con **squash**, así que el commit que aterriza en `main` tiene un
SHA distinto del de la rama. Git no puede deducir por ascendencia que está
fusionada, y `--merged` la da por viva aunque su contenido esté dentro entero.

Lo que sí funciona es comparar contenido:

```bash
git diff origin/main origin/<rama> --name-only    # vacío = ya está en main
```

Y aplasta **antes** de abrir la PR: es la convención de este repo, y así el
mensaje del commit lo escribe quien conoce el cambio, no el formulario de
GitHub.

## Comandos

```bash
npm run setup       # instala dependencias y restaura las skills del agente
npm run dev         # servidor de desarrollo en http://localhost:3000
npm run build       # typecheck + build de producción a apps/web/dist
npm run build:landing  # landing prerrenderizada + app, a dist/ (lo que se publica)
npm test            # tests unitarios (Vitest en Chromium real)
npm run test:coverage  # lo mismo, y escribe los lcov para Sonar (app y arch)
node scripts/check-coverage-fresh.js  # 0 si el lcov es más nuevo que src/, 1 si no
npm run test:e2e    # tests e2e con Playwright y axe, contra `npm run dev`
npm run test:e2e:landing  # e2e de la landing, contra dist/ (exige build:landing)
npm run lint        # Biome: formato y lint
npm run lint:fix    # Biome con autoarreglo
npm run lint:lit    # lit-analyzer sobre las plantillas
npm run typecheck   # tsc --noEmit
npm run emulators   # emuladores de Firebase (auth, firestore, storage)
```

`npm test` y los dos `test:e2e*` necesitan el navegador de Playwright:
`npx playwright install chromium`.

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

**Los e2e de la landing comprueban también la presentación, no sólo el DOM.**
Se publicó una landing **sin un solo estilo** y ninguno de los doce tests que
tenía se enteró: miraban encabezados, landmarks, `hreflang` y axe —que no se
queja de una página sin CSS, porque el HTML semántico es accesible igual—. Dos
fallos se colaron por ese hueco: faltaba la hoja de Web Awesome entera, y nueve
clases (`wa-text-3xl`, `wa-button--brand`…) estaban **inventadas** con la
convención de otro framework. Por eso ahora hay un test que recorre las clases
`wa-*` del marcado y falla si alguna no casa con ninguna regla **de la hoja de
Web Awesome** —no del CSS en línea: con él contando, `landing.css` llegó a
definir esas clases inventadas y el test las daba por buenas—, más tres que
leen `getComputedStyle` del hero, los botones y la rejilla.

Web Awesome sí tiene utilidades de texto, y son las que se usan:
`wa-heading-*` (familia, peso y tamaño de título), `wa-body-*`,
`wa-font-size-*`, `wa-font-weight-*` y `wa-color-text-*`, en
`utilities/text.css`. Los botones sin JavaScript también existen: `native.css`
estiliza `a.wa-button`, con `wa-brand`/`wa-neutral`/`wa-danger` para la variante,
`wa-outlined`/`wa-plain` para la apariencia y `wa-size-*` para el tamaño. En la
landing `<wa-button>` no sirve —el custom element no se definiría nunca—, así que
va `<a class="wa-button wa-brand wa-size-l">`. **No se inventan ni se redefinen
clases `wa-*`**: lo propio va en clases propias, y la marca, en los tokens
`--wa-*` de `ui/styles/theme-planu.css`. Antes de usar una clase `wa-*`, compruébala:
`grep -r <clase> node_modules/@awesome.me/webawesome/dist/styles/`. Las de
layout se declaran como `[class*='wa-stack']`, así que busca el nombre, no
`.nombre`.

La identidad visual (ADR 0008) es un tema de Web Awesome propio,
`wa-theme-planu`, en `apps/web/src/ui/styles/theme-planu.css`: vive en la capa
`wa-theme` y parte del tema por defecto, que aporta los tokens que no nombra.
`index.html`, `app.html` y las páginas de la landing llevan esa clase en
`<html>`. No se pisan tokens desde fuera del tema ni se añade otro `:root`:
un cambio de paleta, tipografía o escala va en ese fichero. Las `@font-face`
están aparte, en `fonts.css`. La landing compila el tema dentro de la hoja de
Web Awesome (`scripts/build-landing.js`).

**Dentro de la aplicación, `native.css` y `utilities.css` llegan a cada shadow
root por `ui/styles/web-awesome.ts`.** `main.ts` los carga en el documento, pero una
hoja del documento no atraviesa un shadow root, y toda la interfaz vive dentro de
uno: sin el módulo, los títulos no piden `--wa-font-family-heading` —y Fredoka
no llega a descargarse—, los enlaces salen en el azul del navegador, el
`<input type=file>` en Arial y `wa-stack` no apila nada. Web Awesome no documenta
una vía propia para esto. Todo componente con shadow root pone `webAwesomeStyles`
lo primero en su `static styles`; cada `CSSResult` construye su `CSSStyleSheet`
una vez y Lit adopta ese mismo objeto en todas las raíces, así que se parsea una
sola vez. Las reglas conservan sus capas `wa-native` y `wa-utilities`, de modo
que cualquier regla sin capa del componente gana.

Efectos de esos resets, medidos con un volcado de estilos calculados del listado,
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
  calculados (panel de 1000 px, antes en `main` y después en esta rama):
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

Ese servidor **no hace fallback a `index.html` a propósito**: la landing es
multipágina y un fallback haría responder 200 a cualquier ruta inexistente,
incluidas las tres que el `hreflang` promete —y comprobar que existen es justo
uno de los tests.

**Lo que se publica es `dist/`, no `apps/web/dist`.** El `predeploy` de
`firebase.json` corre `build:landing`, que construye la aplicación y luego copia
su salida junto a la landing. Si `public` volviera a apuntar a `apps/web/dist`,
se desplegaría la aplicación sin la portada.

`npm run emulators` necesita **Java 25 o superior en el PATH**. `firebase-tools`
16 rechaza cualquier versión anterior y aborta con «no longer supports Java
version before 25», sin llegar a levantar nada.

Homebrew instala `openjdk` como *keg-only*, así que no basta con
`brew install openjdk`; hay que añadirlo:

```bash
export PATH="/opt/homebrew/opt/openjdk/bin:$PATH"   # en ~/.zshrc
```

`npm run emulators` **conserva los datos entre reinicios**: exporta a
`.emulator-data/` al salir e importa de ahí al arrancar. Sin eso, cada reinicio
se llevaba las cuentas y había que volver a registrarse; el síntoma era un
«no me autentica» que no explicaba nada, porque la cuenta simplemente había
dejado de existir.

Dos límites que conviene conocer antes de extrañarse:

1. **Sólo exporta si los emuladores salen limpiamente.** Ctrl-C sí; `kill -9`
   no.
2. **La exportación de Firestore sólo cubre la base `(default)`, y la de este
   proyecto se llama `planu`.** Comprobado escribiendo un documento en cada una:
   tras reiniciar sobrevive el de `(default)` y desaparece el de `planu`. Es
   decir, **las cuentas sobreviven y los eventos no**.

Para volver a poner datos con los que probar a mano:

```bash
npm run seed                        # cuenta de ejemplo y once eventos
npm run seed -- otra@example.com    # o la cuenta que quieras
```

Siembra **escribiendo como el usuario**, no con el acceso de administración: si
algo no pasa `firestore.rules`, es mejor enterarse ahí que en la interfaz. Y las
fechas son relativas a hoy, porque el listado separa próximos de pasados por el
instante actual y un dato fijo dejaría de enseñar lo que viene a enseñar.

Los puertos no son los de por defecto: Firestore usa el **8181** y Hosting el
**5050**, porque en macOS el 5000 lo ocupa el receptor AirPlay del sistema y el
8080 suele estar cogido. Están en `firebase.json` y replicados en
`src/infrastructure/config.ts`; si cambias uno, cambia el otro.

Las variables de entorno viven en `.env.local` **en la raíz del monorepo**, no
en `apps/web`. Por eso `vite.config.ts` fija `envDir`: sin ello Vite las busca
junto a sí mismo y la aplicación arranca con `auth/invalid-api-key`.

## Soporte de navegador

Por defecto, **Baseline widely available** sin fallback. Todo lo que no lo sea
va detrás de detección de disponibilidad y degrada a una ruta que sí funcione
en cualquier navegador moderno.

Hoy la única excepción es la IA integrada, y la resuelve el SDK de Firebase AI
Logic. Sin ella y sin derecho a la nube, el aviso remite al alta manual.

## Idiomas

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

## Coste de la IA

La inferencia en el dispositivo es gratis; la de la nube factura por token, así
que **sólo se abre a las cuentas con el claim `premium`** en el token, que se
concede y se revoca desde el servidor (`scripts/set-premium.js`). Ya no hay
interruptor global en el despliegue. La lógica está en `src/domain/ai-policy.ts`, aislada y con
tests; no la dupliques en los componentes.

Para saber dónde se resolvió una generación, mira
`response.inferenceSource`: el modo es una preferencia, no una garantía.

Los precios viven en **una sola tabla**, `src/domain/ai-pricing.ts` (USD, con
`verified`); todo importe que se muestre es una **estimación** y en USD, sin
convertir (`apps/functions/src/ai-pricing.ts` es una copia vigilada por un test). El precio de Vertex no está verificado. Informe de uso y coste:
`node scripts/ai-usage-report.js` ([`docs/adr/0024`](docs/adr/0024-informe-de-uso-y-coste-de-ia.md)).

## Despliegue

**Un push a `main` que pase la verificación despliega.** Hosting, reglas e
índices, en un solo `firebase deploy`. Todo vive en
`.github/workflows/ci.yml`; el porqué, en
[`docs/adr/0004`](docs/adr/0004-despliegue-continuo.md).

**No hay entornos ni canales de preview**, y es deliberado: no hay usuarios
reales, así que no existe el dato que un entorno de preproducción viene a
proteger. Se llegó a montar y se deshizo; el motivo y lo que habrá que hacer al
lanzar están en [`docs/adr/0005`](docs/adr/0005-sin-entornos-de-preview.md).
La consecuencia a tener presente es que **la CSP y las cabeceras de caché no las
prueba nadie automáticamente**: los e2e corren contra `npm run dev` y nunca ven
la configuración de hosting. Se comprueban a mano tras desplegar.

Tres cosas que no son obvias y que conviene no deshacer:

1. **El build del despliegue sale del `predeploy` de `firebase.json`**, nunca de
   un paso propio del workflow. Si el job construyera por su cuenta, el
   predeploy volvería a construir encima y se publicaría un bundle distinto de
   aquel cuyos debug IDs se subieron a Sentry: maps huérfanos, trazas
   minificadas, y ni un solo error visible. Ese predeploy es hoy
   **`npm run build:landing`**, que construye la aplicación *y* prerrenderiza la
   portada; `npm run build` a secas dejaría `dist/` sin landing.
2. **La subida de source maps la gobierna `SENTRY_UPLOAD=true`**, que sólo pone
   el job de producción — no la presencia de `SENTRY_AUTH_TOKEN`. Con el gate
   por token, exportarlo en el `.zshrc` convertiría cada build local en una
   release. Si el interruptor está puesto y falta alguna variable, el build
   **para**: ver `apps/web/vite.config.ts`.
3. **El job `deploy` tiene grupo de concurrencia propio, sin
   `cancel-in-progress`.** El grupo general cancela lo anterior en cada push, y
   eso a mitad de un `firebase deploy` deja producción sin revisar.

### Si el paso de emuladores de CI se queda colgado

No lo depures: reintenta. El optimizador de dependencias de Vite falla de vez
en cuando al crear su directorio temporal y **entra en un bucle de reintentos
sin salida**, de modo que el job no tiene en qué fallar. La señal es exacta:

```
Error: ENOENT: no such file or directory, mkdir
  '.../apps/web/node_modules/.vite/vitest/<hash>/deps_temp_XXXXXXXX'
[vite] (client) error while updating dependencies
```

y después nada más, durante horas. Suelen aparecer **dos** errores seguidos con
temporales distintos: es una carrera entre dos optimizadores.

No lo provoca el contenido de la rama. Se comprobó aislando los dos únicos
cambios que compartían las dos ramas afectadas —tocar `apps/web/vite.config.ts`
y añadir un prefijo `TZ=` al script `test`— y **cada uno por separado pasa**, y
juntos también. El job lleva `timeout-minutes` para que esto falle en veinte
minutos en vez de consumir el tope de seis horas.

## Rendimiento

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

## Estado de seguridad

`firestore.rules` se reescribió al portarlo. El original de planu tenía dos
fallos que **no deben reintroducirse**:

- Las reglas de Firestore se combinan con **OR**. Separar la validación de
  campos en su propio `allow create, update` anulaba el control de propiedad en
  lugar de sumarse a él: cualquiera, sin autenticar, podía modificar cualquier
  evento. Regla vigente: **un único `allow` por operación**.
- El control de propiedad comparaba contra `resource.data.userId`, un campo que
  el modelo de datos no definía. `userId` es ahora obligatorio y se fija al uid
  de quien crea.

Y uno más en `storage.rules`, **ya resuelto**: el prototipo subía a
`events/{uid}/` pero sus reglas sólo permitían escribir en
`event-images/{imageId}`, así que la subida nunca llegó a funcionar. La ruta
vigente es `events/{userId}/{fileName}`, que además es la única que permite
comprobar propiedad.

### Verificado, no supuesto

Un red-team contra los emuladores probó 10 ataques a Firestore y 6 a Storage:
leer un documento ajeno, listar la colección entera, suplantar `userId`, robar
la propiedad en un `update`, escribir en la carpeta de otro, subir 6 MB y
salirse del prefijo `events/`. Todos bloqueados.

Lo que **no** protegen las reglas, y conviene saber antes de prometer nada:

- La URL que devuelve `getDownloadURL()` lleva un token portador. Quien la
  tenga accede a la imagen sin sesión. El texto del evento sí está protegido;
  la imagen sólo por lo impredecible del token.
- `contentType` lo declara el cliente y no se contrasta con los bytes. Se puede
  subir cualquier cosa etiquetada como `image/png`.

## Toolchain de agente

Este repo trae configuración de agente versionada. Si acabas de clonar, ejecuta
`npm run setup` antes que nada.

### Skills

Se declaran en `skills-lock.json` (versionado); sus cuerpos **no** se versionan.
`npm run setup` los restaura en `.agents/skills/` y los enlaza con symlinks
relativos en `.claude/skills/`. Son 40, de cuatro orígenes:

- `addyosmani/agent-skills` — 24 skills del ciclo de desarrollo.
- `firebase/skills` — 12 skills de Firebase.
- `anthropics/skills` — `frontend-design`.
- `GoogleChrome/modern-web-guidance` — `modern-web-guidance`.
- **Web Awesome** — `webawesome` y `webawesome-design`, que viajan dentro del
  propio paquete npm (`sourceType: local` en el lock, apuntando a
  `node_modules/@awesome.me/webawesome/dist/skills/`). Por eso `setup` ejecuta
  `npm install` **antes** que `setup-skills.mjs`: sin `node_modules` no hay nada
  que enlazar. `npm update` las mantiene al día solas.

Para añadir una skill de GitHub:

```bash
npx -y skills add <owner>/<repo> --skill <nombre> --agent claude-code -y
```

Instalamos sólo para `claude-code`. Si algún día se usa otro agente, se repite
el mismo `skills add` añadiéndolo a `--agent`: el lock no cambia.

### Servidores MCP

- **serena** — navegación de código por LSP (`typescript`). Config en
  `.serena/project.yml`; reindexa con `serena project index`.
- **chrome-devtools** — DOM, consola, red y rendimiento reales. Es lo que hace
  utilizable la skill `browser-testing-with-devtools`.

Están registrados con scope local, fuera del repo: un clon nuevo debe volver a
registrarlos (ver `CLAUDE.md`).

### Búsqueda semántica (qmd)

**No está montada.** `docs/` sólo tiene los dos ficheros heredados de planu, que
no son corpus suficiente. Merece la pena montarla cuando haya ADRs y
especificaciones; `scripts/setup-skills.js` ya contempla el reindexado si
aparece `.qmd/index.yml`.

## Cómo trabajar aquí

### El ciclo de vida es obligatorio

Todo desarrollo sigue las seis fases de
[skills.addy.ie/lifecycle](https://skills.addy.ie/lifecycle/), una por comando,
**en orden**:

| Fase | Comando | Principio |
| --- | --- | --- |
| Definir | `/spec` | Especificación antes que código |
| Planificar | `/plan` | Tareas pequeñas, atómicas, ordenadas |
| Construir | `/build` | Una rodaja fina cada vez: implementar, probar, verificar, commitear |
| Verificar | `/test` | Los tests son la prueba, con evidencia de ejecución real |
| Revisar | `/review` | Puerta de calidad, seguridad y rendimiento antes de fusionar |
| Publicar | `/launch` | Despliegue con reversión y observación |

Más `/webperf` —medir antes de optimizar— y `/code-simplify`.

**Saltarse `/spec` y `/plan` es el error caro.** En agosto de 2026 se
construyeron entornos de preview por PR sin ninguna de las dos: canales de
hosting, autorización dinámica de dominios OAuth, un rol de IAM, una base de
Firestore y un bucket. Se desmontó entero horas después porque la pregunta que
`/spec` habría hecho —*¿qué dato protege esto hoy?*— tenía como respuesta
«ninguno, no hay usuarios». Ver [`docs/adr/0005`](docs/adr/0005-sin-entornos-de-preview.md).

### Trabajar en loops, con la autonomía justa

Según [skills.addy.ie/loops](https://skills.addy.ie/loops/), la regla que manda
es: **concede a un loop tanta autonomía como puedas verificar barata y
fiablemente, y ni un dedo más.**

- **Maker ≠ checker.** Quien escribe no juzga: un modelo se aprueba a sí mismo
  con demasiada facilidad. Aquí eso significa subagentes distintos —`/review` y
  `/launch` ya lanzan `code-reviewer`, `security-auditor` y `test-engineer`.
- **Loops cortos**, de tres a diez pasos, para que un error no se esconda.
- **Luces encendidas** —con persona delante— en seguridad, reglas de Firestore,
  migraciones, facturación y cualquier cosa de radio de impacto grande.
- **Luces apagadas** sólo cuando la comprobación es un oráculo binario y difícil
  de falsear: la suite de tests, axe, un umbral de Core Web Vitals.

**Todo desarrollo de código sigue este patrón: maker, checker independiente y
convergencia, todo antes de que exista un PR.**

1. Cada tarea se lanza como un agente («maker») con un objetivo verificable —no
   «mejora X», sino «cero imports de `firebase/firestore` en estos ficheros» o
   equivalente— y su batería de comandos con código de salida, decidida de
   antemano para que el maker no tenga que parar a preguntar un diseño que ya
   está resuelto en el propio repo.
2. El maker trabaja en su rama y **no abre PR** al terminar. Corre su propia
   verificación y, cuando él mismo se da por hecho, se detiene ahí.
3. Un segundo agente («checker»), con contexto nuevo y sin ver el razonamiento
   del maker, revisa **el diff de la rama contra `main`**, sin PR de por medio.
   Re-ejecuta la verificación por su cuenta —nunca confía en lo que el maker
   reportó— y busca lo que el maker no puede ver de sí mismo: un `grep` que no
   es tan exhaustivo como parece, un método de puerto que se parece al pedido
   pero no tiene su misma semántica, una transición de reglas que nadie probó
   que deniegue. Reporta hallazgos verificados, no narrados.
4. Si hay hallazgos, se le devuelven al **mismo maker** —continuando su sesión,
   no uno nuevo sin contexto—, que corrige y vuelve a verificar. El checker
   vuelve a pasar sobre el estado nuevo. Se repite hasta que el checker no
   encuentre nada más.
5. **El PR se abre sólo cuando el par ya convergió.** Lo que llega a revisión
   humana es el resultado final del maker y el checker de acuerdo, no la
   primera propuesta con «arreglado tras revisión» como commits sueltos: esa
   negociación ya ocurrió en background, antes de que hubiera nada que
   revisar desde fuera.
6. Tareas de seguridad o con reglas de Firestore de por medio (ver «luces
   encendidas» arriba) llevan además `security-auditor` en paralelo al
   `code-reviewer`, no en su lugar.

### Verificar de verdad

1. **Comprueba el código de salida, no la salida.** Leer «Tests passed» en un
   texto no es verificar. En esta sesión se reportó el pipeline en verde tres
   veces estando en rojo por leer la salida en lugar de `$?`, y se publicó un
   commit con `lint` en 1 por imprimir el código sin usarlo como puerta.
2. **Un test que no puede fallar es peor que ninguno.** Antes de dar uno por
   bueno, rómpelo a propósito y comprueba que lo detecta. Dos e2e que defendían
   un ahorro de 137 KiB pasaban igual con la regresión puesta: en desarrollo la
   condición se cumplía sola.
3. **Nunca `biome check --write` a ciegas.** Hay autofixes marcados como seguros
   que borran código en uso; ver el punto 4 de la configuración.

### Flujo de trabajo de los agentes

El estado vivo (cola, quién tiene qué, bloqueos) está en la issue #1129
«Coordinación Mac y NUC». Las reglas estables son estas.

1. **Terminar antes que empezar.** Al quedar libre, por este orden: arreglar una PR en rojo, resolver rechazos, fusionar lo aprobado y, solo entonces, coger otra issue.
2. **Límite de issues en curso:** 5 en el Mac y 2 en el NUC, contando las que esperan revisión o CI. Si se llega al límite, se ayuda a cerrar lo abierto.
3. **Nada de esperar mirando.** CI, tests y revisiones van en segundo plano, y mientras tanto se avanza en otra issue que no toque los mismos ficheros.
4. **Toda espera caduca.** Si un proceso pasa de 20 minutos, se corta y se reintenta una vez. Si vuelve a fallar, se anota el bloqueo y se sigue con otra.
5. **Cola de revisión visible.** Primero lo más antiguo, y no se escribe más código si ya hay 3 issues esperando revisión.
6. **Issues pequeñas,** de una sola PR.

Antes de tocar código:

1. Comprueba que Docker responde (`docker info`). Sin él, Sonar no analiza.
2. Consulta el RAG sobre cada fichero que vayas a cambiar.
3. No pongas la tarjeta en curso si no puedes trabajarla ya (cuota, bloqueos).

Antes de pedir revisión:

1. Ejecuta los tests afectados, typecheck y lint, y no la pidas en rojo.
2. Repasa el diff: nada borrado sin querer, traducciones conservadas tras
   resolver conflictos.
3. Comprueba estados y errores: cambio de usuario, desmontaje, promesas que
   fallan.
4. Cada criterio de aceptación tiene un test que fallaría sin el cambio.
5. Si el diff es grande, pártelo en commits revisables por separado.

### Y además

- **Antes de escribir código**, comprueba si aplica alguna skill. Para UI, las
  de Web Awesome son la referencia de componentes y de diseño.
- **Las decisiones se documentan** en `docs/adr/`. Un ADR aceptado no se
  reescribe: si cambia, se añade otro que lo supersede.
- **No toques `.agents/skills/` ni `.claude/skills/` a mano**: son contenido de
  terceros y se regeneran. Lo que manda es `skills-lock.json`.
- **La accesibilidad no es opcional**: el e2e falla si axe detecta violaciones.

## Decisiones pendientes

- ~~Revisar `docs/blueprint.md` para la reescritura~~ — **resuelto**: el
  [ADR 0008](docs/adr/0008-identidad-visual.md) adopta la paleta y las
  tipografías del blueprint, traducidas a tokens `--wa-*`.
- ~~El generador de eventos con IA (Genkit sobre Next en planu) está
  aplazado~~ — **resuelto**: el
  [ADR 0003](docs/adr/0003-generacion-con-ia-hibrida.md) adopta Firebase AI
  Logic híbrido, implementado desde imagen y desde texto pegado.
- ~~Convención de nombres para las imágenes en Storage~~ — **resuelto**: ver
  «Estado de seguridad» más abajo, `events/{userId}/{fileName}`.
- **Arquitectura hexagonal, implantada.** El alcance está fijado
  en [`docs/spec-arquitectura-hexagonal.md`](docs/spec-arquitectura-hexagonal.md):
  tres puertos —sesión, repositorio de eventos, almacén de imágenes— más
  analítica y borrado de cuenta. Los cinco viven ya tras su puerto, y se
  sumaron dos fuera de ese alcance, compartición y modelo de IA; desde
  GH-185 no queda nada acoplado fuera de `infrastructure/firebase/**`.
  La frontera de `src/ui/` está cerrada y vigilada por `layers.test.ts`. Ver T39 en `tasks/todo.md`.
- **Backfill de `memberIds` en eventos de la fase 1.** Sigue sin entregarse:
  exige `firebase-admin` (cae en «preguntar primero») y, antes de eso, saber
  si la base `planu` tiene documentos heredados sin ese campo — la primera
  pregunta abierta de `SPEC.md`, todavía sin comprobar. Bloquea el despliegue
  con datos reales, no el desarrollo (ver Checkpoint A en `tasks/plan.md`).
- **Zona horaria entre invitados.** El
  [ADR 0010](docs/adr/0010-all-day-flag-y-zona-horaria.md) añadió la bandera
  `allDay` pero dejó la zona horaria pospuesta: toda fecha se guarda y se lee
  en la zona local de quien la escribe, sin registrar cuál era.

## Claude Code

Lo anterior aplica a cualquier agente. Esto es sólo de Claude Code.

### Comandos de proyecto

Viven en `.claude/commands/` y **sí** están versionados (la CLI de `skills` no
los instala; se copiaron a mano desde `addyosmani/agent-skills`).

| Comando | Para qué |
| --- | --- |
| `/spec` | Escribir la especificación antes de picar código |
| `/plan` | Partir el trabajo en tareas verificables → `tasks/plan.md` + `tasks/todo.md` |
| `/build` | Implementar de forma incremental: build, test, verificar, commit |
| `/test` | Flujo TDD; para bugs, patrón Prove-It |
| `/review` | Review en cinco ejes: corrección, legibilidad, arquitectura, seguridad, rendimiento |
| `/code-simplify` | Reducir complejidad sin cambiar comportamiento |
| `/launch` | Checklist de prelanzamiento y decisión go/no-go |
| `/webperf` | Auditoría de rendimiento web |

### Subagentes

En `.claude/agents/`, también versionados. **No son opcionales:** `/launch` lanza
`code-reviewer`, `security-auditor` y `test-engineer` en paralelo, y `/webperf`
usa `web-performance-auditor`. Sin ellos esos dos comandos quedan degradados.

### Tras clonar

`npm run setup` restaura las skills, pero **los servidores MCP no están en el
repo** (scope local, viven en `~/.claude.json`). Hay que registrarlos:

```bash
claude mcp add serena --scope local -- \
  serena start-mcp-server --context claude-code --project "$(pwd)"
claude mcp add chrome-devtools --scope local -- npx chrome-devtools-mcp@latest
```

Reinicia Claude Code después de tocar skills, comandos, subagentes o MCP: se
cargan al arrancar la sesión.

El panel de administración ([`docs/adr/0025`](docs/adr/0025-panel-de-administracion.md))
vive en tres callables (`adminSetPremium`, `adminAiUsage`, `adminListPremium`) que exigen App Check y el
claim `admin`, y cada cambio (no las lecturas) deja un registro en `adminAudit` sin correos en
claro. El claim `admin` sólo se concede con `scripts/set-admin.js`; ninguna
callable lo toca. No guardes ni registres correos en claro.
<!-- >>> kj:managed:guidelines v1 >>> (regenerated by kj harden: anything written inside is lost; keep your own rules outside this block) -->
# Project guidelines (kj harden)

## Code
- SOLID, DRY, KISS, YAGNI. Names in English, descriptive.
- No silent fallbacks: the system works or fails loudly. Validate and sanitize all input.

## Commits & PRs
- Commits follow the project's own commitlint convention. Header <=100 chars.
- Never attribute commits or PRs to AI (no `Co-Authored-By`, no "generated by").
- One task, one PR, with as many commits as needed: each commit one purpose, small (~150 LOC), compiling and passing its tests.

## Testing
- Test-first. Run the tests after each meaningful change. Never skip tests.

## Security
- Never commit secrets, keys or tokens. Parameterized queries; sanitize output against injection.

## Files
- Edit existing files in place; never overwrite a whole file to make a small change.

## JavaScript / TypeScript
- `const` by default; arrow callbacks; template literals.
- ES2025 target: never `var`, `document.write`, `alert`/`confirm`/`prompt`, `escape`/`unescape`, `substr`.
  Prefer modern APIs (`structuredClone`, `Object.groupBy`, `Array.at`/`findLast`/`toSorted`, optional chaining, `??`).
- ES modules (`import`/`export`), never `require` in new code. Avoid `any` in TypeScript.

## UI/UX
- No native `alert`/`confirm`/`prompt` — use the app's modal system. Loading states; accessible; mobile-first.
<!-- <<< kj:managed:guidelines <<< -->
