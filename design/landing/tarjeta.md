# Tarjeta: nueva landing de Planu (aprobada por Jorge el 2027-01-02)

Referencia visual: las capturas de esta carpeta (móvil y escritorio, claro y oscuro, y los cuatro estados de la demo) y `boceto.html` (maqueta estática; sus valores en crudo NO se copian, ver «Estilos»).

## Objetivo
Quien llega entiende en los primeros segundos que planu sirve para no perderse planes, y crea una cuenta.

## Secciones, en orden, y textos finales
El idioma de origen del código es inglés (`msg()`); el español va en el XLIFF. El español es el aprobado; el inglés es propuesta.

### 0. SEO y metadatos
| Dónde | Español | English |
| --- | --- | --- |
| title | planu — Que no se te pase ningún plan | planu — Never miss a plan |
| description (y JSON-LD) | Guarda conciertos, exposiciones, cenas y escapadas en un sitio, mira qué se acaba antes y compártelo con quien quieras. | Keep gigs, exhibitions, dinners and getaways in one place, see what ends soonest and share it with whoever you like. |
| og:image:alt | planu: que no se te pase ningún plan | planu: never miss a plan |

### 1. Cabecera
Logo + «planu». «Entrar» / Log in (botón secundario, `/app/login`) y «Crear cuenta» / Sign up (marca, `/app/login?mode=signup`). `aria-label` del nav: «Cuenta» / Account. El enlace de idioma pasa al pie.

### 2. Hero (`h1`)
- h1: «Que no se te pase **ningún plan**» / Never miss **a single plan** (la parte en negrita va en color de marca; un solo `msg`, con el marcado dentro).
- Párrafo: «Conciertos, exposiciones, cenas, escapadas. Apunta lo que quieres hacer en cuanto te enteres y planu te enseña qué viene antes y qué se está acabando.» / Gigs, exhibitions, dinners, getaways. Note down what you want to do as soon as you hear about it, and planu shows you what comes first and what is about to end.
- Botones: «Crear mi cuenta» / Create my account (signup) y «Ver cómo funciona» / See how it works (`#como`, o `#how`).
- Nota: «Funciona en el navegador del móvil y del ordenador. Entra con tu correo o con Google.» / Works in your phone and computer browser. Sign in with your email or Google.
- Ilustración en HTML (no es captura): tres etiquetas (lista con nombre «De dónde salen los planes» / Where plans come from): «Un cartel en la calle» / A poster in the street, «Un mensaje del grupo» / A message in the group, «Un enlace guardado» / A saved link. Debajo, una tarjeta tipo móvil: «Planes» / Plans; «Lo próximo» / Coming up; (portada cultura) «Quedan 8 días» / 8 days left, «Exposición «Luz de invierno»» / “Winter light” exhibition, «Hasta el domingo 10 de enero» / Until Sunday 10 January; «Viernes 8 · 21:00» / Friday 8 · 21:00, «Cena en casa de Nora» / Dinner at Nora's, «Lavapiés»; «Puedes ir cuando quieras» / Go whenever you like; «Ruta de las cascadas» / Waterfall trail, «Idea sin fecha» / Idea with no date.
- Las fechas son texto fijo de ejemplo. La ilustración no tiene nada pulsable; sus títulos no son encabezados.

### 3. «¿Te suena?» / Sound familiar?
Tres tarjetas, cita (`p`, no `blockquote`: no son testimonios) + respuesta:
1. «La exposición cerró el domingo y me enteré el lunes.» / “The exhibition closed on Sunday and I found out on Monday.” → planu cuenta los días que quedan. / planu counts the days left.
2. «Hice foto al cartel. Estará por ahí, entre las demás.» / “I took a photo of the poster. It's in there somewhere.” → El plan se guarda con su fecha, su sitio y su imagen. / The plan is saved with its date, place and image.
3. «Lo de quedar lleva tres semanas en el chat.» / “We've been ‘meeting up’ in the chat for three weeks.” → Compartes el plan y cada persona dice si va. / Share the plan and each person says whether they're going.

### 4. Demo `id="como"`: «Cada plan, como es de verdad» / Every plan, the way it really is
Subtítulo: «No todo es una cita a las seis. Pulsa y mira cómo se ve cada tipo.» / Not everything is a six o'clock appointment. Tap to see each kind. Grupo: «Tipo de plan» / Kind of plan.
| Opción | Tarjeta (portada; estado; título; línea) | Título y texto | Ejemplos |
| --- | --- | --- | --- |
| Un día / One day | comida; «Viernes 8 de enero · 21:00»; Cena en casa de Nora; «Lavapiés · vais 4» (4 of you) | Un día: «Tiene su día y, si quieres, su hora. Lo ves arriba cuando se acerca.» / It has its day and, if you like, its time. It moves up as it gets closer. | Cena, concierto, cita / Dinner, gig, date |
| Abierto un tiempo / Open for a while (**marcada al cargar**) | cultura; «Quedan 8 días · hasta el 10 de enero»; Exposición «Luz de invierno»; «Centro cultural del barrio» (Local arts centre); borde de marca | «Dura semanas y vas un día. planu te dice cuántos quedan y tú eliges cuándo ir. También admite horarios y días de cierre.» / It runs for weeks and you go one day. planu tells you how many are left and you pick when. It also handles opening hours and closing days. | Exposición, mercadillo, temporada / Exhibition, market, season |
| Varios días / Several days | viaje; «Viernes 15 – domingo 17 de enero»; Escapada a la sierra (Mountain getaway); «Casa rural · 3 días» (Country house · 3 days) | «Vas todos los días: un solo plan con su principio y su final.» / You're there every day: one plan with a start and an end. | Viaje, festival, feria / Trip, festival, fair |
| Sin fecha / No date | naturaleza; «Idea sin fecha»; Ruta de las cascadas; «Para cuando haga bueno» (For a sunny day) | «Guárdalo como idea. Cuando haya día, lo pones y pasa a lo próximo.» / Keep it as an idea. Once there's a day, add it and it moves to coming up. | «Algún día», «a ver si vamos» / “Some day”, “we should go” |

### 5. «Del «tengo que ir» al «fuimos»» / From “I have to go” to “we went”
Lista ordenada de tres:
1. Apúntalo / Note it. «Escríbelo en un momento: basta con el título. Añade fecha, lugar, etiquetas e imagen cuando quieras.» / Write it in a moment: a title is enough. Add date, place, tags and image whenever you like. «Con la IA de tu navegador, planu lo rellena a partir de un cartel, un texto o un enlace, y tú lo revisas.» / With your browser's AI, planu fills it in from a poster, a text or a link, and you check it. Aviso: «La IA pide un navegador compatible, como Chrome en ordenador» / AI needs a compatible browser, such as Chrome on a computer.
2. No lo pierdas de vista / Keep it in sight. «Lo próximo va arriba. Busca por texto, filtra por fechas o etiquetas, o míralo en calendario.» / What's next goes on top. Search by text, filter by dates or tags, or see it in a calendar. «Activa las notificaciones y te avisa antes de que empiece o se acabe.» / Turn on notifications and it warns you before it starts or ends.
3. Ve / Go. «Abre «Cómo llegar», pásalo a Google Calendar o descarga un fichero .ics para tu calendario.» / Open “Directions”, send it to Google Calendar or download an .ics file for your calendar.

### 6. «Mejor acompañado» / Better with company
Subtítulo: «Comparte un plan sin montar otro grupo.» / Share a plan without starting another group.
- Manda un enlace / Send a link: «Sin cuenta se ve el nombre del plan, las fechas y quién lo manda. Para ver el resto y apuntarse, se entra.» / Without an account you see the plan's name, dates and who sent it. To see the rest and join, sign in.
- Invita a quien quieras / Invite who you like: «Como lector, solo mira. Como editor, cambia el contenido. Borrar e invitar es cosa tuya.» / A viewer only looks. An editor changes the content. Deleting and inviting stay with you.
- Mira quién va / See who's going: «Cada persona invitada responde sí o no, y cuántos acompañantes lleva.» / Each guest answers yes or no, and how many they're bringing.

### 7. «Tus planes son tuyos» / Your plans are yours
«Nadie ve un plan si no lo compartes. Y cuando cambias de idea, anulas el enlace o quitas el acceso.» / Nobody sees a plan unless you share it. Change your mind and you revoke the link or remove access.
Preguntas (`details`/`summary`, cerradas al cargar):
- ¿Tengo que instalar algo? / Do I need to install anything? — «No. Es una web. Si quieres, puedes instalarla como una aplicación desde el navegador.» / No. It's a website. You can also install it as an app from the browser.
- ¿Quién ve mis planes? / Who sees my plans? — «Tú. Y las personas a las que invites o que entren con un enlace tuyo.» / You. And the people you invite or who join with your link.
- ¿La otra persona necesita cuenta? / Does the other person need an account? — «Para ver el nombre y las fechas desde un enlace, no. Para ver el plan entero y responder, sí.» / Not to see the name and dates from a link. Yes to see the whole plan and reply.
- ¿Puedo irme? / Can I leave? — «Sí. Puedes descargar tus datos y borrar tu cuenta cuando quieras.» / Yes. Download your data and delete your account whenever you like.

### 8. Cierre
h2 «¿Qué plan no quieres perderte?» / Which plan don't you want to miss? «Apúntalo hoy. Es el primero de la lista.» / Note it down today. It goes first on the list. Botón «Crear mi cuenta». «¿Ya tienes cuenta? Iniciar sesión» (enlace de texto).

### 9. Pie
Privacidad, Términos, Accesibilidad, Contacto y el enlace al otro idioma («English» / «Español», con `hreflang` y `lang`). Copyright y aviso de cookies: las funciones actuales `copyrightNotice()` y `cookiesNotice()`, sin cambiar. No se toca `legal.ts`.

## No decir
Nada de «gratis» ni «sin anuncios» (Jorge no lo ha confirmado). Ni cifras, opiniones o funciones que no estén arriba.

## Comportamiento y estados
- Sin JavaScript (se mantiene la prueba). Demo: cuatro radios nativos en un `fieldset` con `legend` (puede ser solo para lectores), con aspecto de píldora; los cuatro paneles están en el HTML y CSS (`:has()` o hermanos) muestra el marcado. Foco visible, flechas del teclado, objetivo de 44 px. La opción marcada no se distingue solo por color (relleno + peso, o marca).
- `details` nativo para las preguntas.
- Estados: botones y enlaces en reposo, hover, foco y pulsado. No hay carga, vacío ni error: la página es estática.

## Movimiento
Solo dentro de `prefers-reduced-motion: no-preference`, con tokens `--wa-transition-*`, todo finito y de menos de 5 s:
etiquetas del hero caen y la tarjeta sube una vez; el borde de «Quedan 8 días» late dos veces; la tarjeta de la demo entra al cambiar; las tarjetas de las secciones suben al hacer scroll **solo** dentro de `@supports (animation-timeline: view())`.
Ajuste sobre el boceto: las animaciones usan solo `transform` y `box-shadow`, nunca `opacity` (regla actual: el movimiento no oculta nada), y no se anima el elemento LCP.

## Móvil, 320 px y texto al 200 %
- Una columna por debajo de ~700 px; el hero pasa a dos columnas cuando caben dos bloques de 20rem; rejillas `auto-fit minmax(min(100%, 17rem), 1fr)`.
- Sin scroll horizontal a 320 px ni con texto al 200 % (comprobado en la maqueta). La cabecera y los botones saltan de línea; ningún alto fijo en contenedores de texto (el alemán llegará y es más largo).
- `h1` y el CTA del hero visibles sin scroll a 390×844 y 1280×800.

## Accesibilidad
axe sin violaciones en `/`, `/es/`, `/en/`, claro y oscuro, móvil y escritorio. Un `h1`; secciones con `h2` y tarjetas con `h3`. SVG decorativos con `aria-hidden`. Contraste 4,5:1. Enlaces del pie de 44 px. El grupo de radios se anuncia con su nombre y estado.

## Rendimiento
- 0 JavaScript y 0 orígenes ajenos. Fuentes propias ya existentes (la maqueta usa Google Fonts: no copiarlo).
- HTML con CSS en línea: **18 KB o menos** (prueba actual; el build corta en 24 KB). La maqueta con un solo panel de demo ya pesa 17 KB con las portadas en línea, así que las portadas van como ficheros (`portadas/*.svg`, sin metadatos, en `apps/web/public/assets/landing/`, con `width`/`height` y `loading="lazy"` salvo la del hero). Un SVG en `<img>` no hereda las variables del tema: cada fichero necesita sus colores claros y oscuros con `prefers-color-scheme`. Si aun así no cabe, se dice en la PR antes de subir el tope.
- CLS 0; LCP por debajo de 1,5 s en móvil, como hoy.

## Estilos
Tema `wa-theme-planu wa-auto` y clases `wa-*` existentes (`a.wa-button` con `wa-brand`/`wa-outlined`/`wa-plain`/`wa-size-l`, `wa-stack`, `wa-cluster`, `wa-grid`, `wa-heading-*`). En `landing.css`, tokens, sin colores ni tamaños en crudo. Amarillo y cielo solo decorativos, dentro de las portadas.

## SEO
Nuevo title, description, OG, Twitter y JSON-LD (tabla 0). Canonical, `hreflang`, sitemap y robots sin cambios. Regenerar `og.png`: `scripts/generate-og.js` lleva escrito «The private event planner»; ponerlo en «Never miss a plan».

## Qué se reutiliza y qué se retira
Se reutiliza: `build-landing.js`, `landingTemplate()` (cabeza del documento), `header()`, `hero()` y el pie reescritos, `legal.ts`, `contact.ts`, estilos de las páginas legales, tema y fuentes.
Se retira: `features()`, `featureCard()`, los iconos `ICON_PATHS`, `steps()`, `rules()` (la tabla de roles), sus estilos y sus textos en el XLIFF; las capturas `hero*`, `share-*`, `export-*.webp` y sus `preload`/`picture`.
Pruebas a reescribir (no borrar sin sustituto): `landing.test.ts` y `e2e-landing/landing.spec.ts` (h1 y title, una acción primaria —ahora son tres enlaces de marca al mismo alta: cabecera, hero y cierre—, «Iniciar sesión» en cabecera —ahora «Entrar», con botón secundario—, idioma en el pie, cuatro beneficios, tres pasos, tabla de roles, capturas del hero, movimiento `hero-rise`).
`docs/spec-landing-registro.md` queda superada: anotarlo.

## Cómo partirla (tres tarjetas, en orden; cada una publica una página completa)
1. **Landing nueva, estática:** secciones 0-3 y 5-9, portadas, estilos, textos ES/EN, pruebas y `og.png`. Commits separados por sección.
2. **Demo de tipos y movimiento:** sección 4 y «Movimiento».
3. **Limpieza:** `scripts/capture-landing.js`, `seed-landing.js`, `landing-demo.js`, `landing-covers.js`, `scripts-support/landing-selectors.js`, `capture-selectors.test.ts`, sus entradas en `package.json`, `ci-select-lib.js`, `sw-manifest.ts` y pruebas que los citen. Comprobar antes que nada más los usa.

## Criterios de aceptación
- [ ] Textos y orden como arriba, en `/`, `/en/` y `/es/`.
- [ ] Sin JavaScript; la demo cambia con ratón, tacto y teclado.
- [ ] axe sin violaciones (claro y oscuro, móvil y escritorio).
- [ ] Sin scroll horizontal a 320 px ni al 200 %.
- [ ] Con movimiento reducido no se anima nada.
- [ ] HTML ≤ 18 KB, 0 orígenes ajenos.
- [ ] `npm run verify`, `build:landing` y `test:e2e:landing` en verde.
