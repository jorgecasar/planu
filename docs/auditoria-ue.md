# Auditoría técnica de cumplimiento UE de la app y la landing (#427)

> **No es asesoramiento legal.** Es una auditoría técnica: dice qué hace el
> código y la infraestructura, verificado, y deja aparte lo que decide una
> persona con formación jurídica. Cada hallazgo va etiquetado **técnico** (se
> arregla con código o configuración; tiene tarjeta) o **legal** (lo decide la
> revisión de #438; no hay tarjeta técnica).

**Fecha:** 2026-12-13 · **Código:** `main` en `7de96bb` · **Producción:**
proyecto `planu-app`.

## Cómo se verificó

Código y reglas del repositorio; cabeceras de producción con `curl`;
configuración real de Firestore y Storage con `gcloud` (solo lectura); y una
prueba de borrado de cuenta en producción (ver #319). Lo que sale de leer un
comentario de código y no se ha probado en un navegador está marcado.

## Resumen

| Área | Estado |
|---|---|
| Consentimiento y cookies | Bien en el código; un comentario desactualizado (#546) |
| Textos de privacidad | Honestos pero incompletos; contacto corregido (#548); faltan datos que decide un responsable |
| Derechos de las personas | Acceso/portabilidad, rectificación y supresión funcionan |
| Retención | Hay plazos reales sin publicar y tres huecos (#539, #540, #541) |
| Minimización | Correcta, con una excepción documentable (correo del invitado) |
| Seguridad y brechas | Sólida en reglas y CI; faltan App Check, cuota y recuperación |
| Ubicación y encargados | Datos en la UE; transferencias de terceros sin declarar |
| Menores | Sin tratamiento alguno (legal) |
| Accesibilidad | axe sin violaciones; falta la declaración (#456) |

## 1. Consentimiento y cookies

- **Verificado (código):** el banner de la app (`ui/consent/consent-banner.ts`)
  pide una vez, sin nada preseleccionado; aceptar y rechazar pesan igual según
  su comentario. Sentry, Analytics y Performance esperan a «granted»
  (`infrastructure/firebase/observability.ts`, `analytics-adapter.ts`).
  **No comprobado en navegador** el peso visual de los dos botones.
- **Verificado (producción):** la landing no ejecuta JavaScript propio de
  medición ni carga rastreadores; el e2e de la landing lo hace cumplir. La CSP
  ya permite los orígenes de Google Analytics, que necesitará #531.
- **Técnico, #546:** el comentario del banner dice que Performance aún no espera
  al consentimiento; ya lo hace. Es un comentario, no un fallo.
- **Legal:** base jurídica de la analítica y si basta «aceptar/rechazar» con el
  texto actual (borrador de HU-438). La medición de la landing (ADR 0017) está
  aceptada en principio y apagada hasta esa revisión (#531).

## 2. Textos de privacidad

La página de privacidad (`ui/landing/legal.ts`) describe con precisión lo que
hace el código y se declara a sí misma «no un abogado». Lo que **no** contiene:

- **Legal:** identidad del responsable (nombre y domicilio), bases jurídicas,
  lista de derechos y cómo ejercerlos, derecho a reclamar ante la AEPD,
  transferencias fuera de la UE (Google, Sentry), plazos de conservación y
  tratamiento de menores.
- **Técnico, #548 (corregido el 2026-12-13):** la landing y los textos legales
  publicaban `hello@planu.app`, pero ese dominio **no es de planu** (tiene correo
  de otra persona), así que lo que escribieran los usuarios, incluidas las
  peticiones de derechos, no llegaba al responsable. Ahora el contacto es una
  constante (`ui/landing/contact.ts`) con el correo del responsable, hasta que
  haya dominio propio; un test e2e impide que ninguna página apunte a
  `planu.app`. Queda `planu.app` como dominio del `UID` de los `.ics`, que no
  es un buzón.
- **Técnico, #539:** la página afirma recoger «lo que realmente se recoge», pero
  no dice que una **oferta por correo guarda el correo del invitado en claro**
  durante 30 días (reglas y `OFFER_TTL_DAYS`), ni qué guarda el registro de
  borrado (hash truncado del uid), ni el soft delete de Storage (#540).

## 3. Derechos de las personas

- **Acceso y portabilidad: bien.** El perfil exporta los datos de la cuenta
  (`domain/account-export.ts`, formato `planu-account-export` v1).
- **Rectificación: bien.** El nombre y los eventos se editan.
- **Supresión: bien, probada en producción** (#319): la función
  `onAccountDeleted` barre eventos, imágenes, invitaciones y directorio, en una
  ejecución de 1,26 s y sin dejar referencias a la cuenta borrada.
- **Pendiente de decisión legal:** las lápidas de invitaciones (#413) y si el
  borrado de la cuenta debe ser lógico y luego definitivo (propuesta del
  responsable, ya comentada en #413). Hoy es inmediato.

## 4. Retención

| Dato | Plazo hoy | Dónde |
|---|---|---|
| Oferta por correo sin aceptar | 30 días y la borra Firestore TTL | `expiresAt`, #434 |
| Registro de borrado | hash truncado del uid, sin plazo propio (lo marca Cloud Logging) | `log-deleted-user.ts` |
| Imágenes de una cuenta borrada | recuperables **7 días** tras el borrado | soft delete de Storage, #540 |
| Copias de seguridad | **no hay** | #541 |
| Lápidas de invitación | indefinido, a la espera de decisión | #413, #438 |

- **Técnico, #540:** el bucket tiene soft delete de 7 días
  (`softDeletePolicy 604800 s`, verificado con `gcloud`). Una imagen «borrada»
  con la cuenta sigue recuperable esa semana: desactivarlo o documentarlo.
- **Técnico, #541:** Firestore tiene la recuperación a un punto en el tiempo
  **desactivada** y sin copia programada (verificado). Es un hueco de
  disponibilidad; al activarla hay que fijar cuánto tiempo conserva datos ya
  borrados.

## 5. Minimización

- Las reglas validan campos permitidos y tamaños; el directorio no guarda el
  correo, solo su hash; el hash del uid en el log es unidireccional.
- **Excepción documentable:** la oferta por correo guarda `inviteeEmail` en
  claro (hace falta para enseñárselo a quien invita y para reclamarla). Está
  acotada a 30 días; va en #539. **Legal:** que sea proporcionado.

## 6. Seguridad y preparación ante brechas

- **Bien (verificado):** reglas de Firestore y Storage con 323 pruebas de
  reglas; CSP, HSTS, `nosniff`, `X-Frame-Options: DENY` y política de
  referente en producción (#414); `npm audit` y detección de secretos en el CI;
  correo verificado obligatorio para compartir; cero violaciones axe.
- **Técnico, #542:** App Check sin configurar (el README lo declara requisito
  antes de abrir la IA en la nube).
- **Técnico, #543:** sin cuota de escritura por usuario ni alerta de
  facturación: las reglas impiden leer lo ajeno, no que una cuenta escriba sin
  límite.
- **Técnico, #544:** no hay recuperación de contraseña (lo vieron las dos
  revisiones de diseño, #418).
- **Técnico, #545:** el enlace de una imagen de portada funciona sin sesión
  (URL con token); el texto de privacidad lo avisa, pero es una decisión de
  diseño a revisar.
- **Brechas, legal/propietario:** el runbook (`docs/runbook-incidentes.md`) recoge
  el reloj de 72 horas del art. 33, pero **todos los roles están en
  `TODO(owner)`**: responsable, guardia técnica, asesor y, si procede, delegado
  de protección de datos. Sin eso no se puede actuar en 72 horas.

## 7. Ubicación de los datos y encargados

- **Verificado:** Firestore en `eur3` (UE), Storage en la multirregión `EU`,
  función en `europe-west1`, ingesta de Sentry en dominios `ingest.de`/`ingest`
  (según la CSP; el DSN real no se ha leído).
- **No verificado:** dónde se procesan Firebase Authentication y Google
  Analytics (suelen ser globales). **Verificado:** la IA en el
  dispositivo es la opción por defecto (`domain/ai-policy.ts`); la IA en la nube
  solo la usan las cuentas con el claim `premium` (la función lo vuelve a
  comprobar) y llama a Vertex AI por la multirregión `eu`
  (`aiplatform.eu.rep.googleapis.com`, `gemini-vertex.ts`, ADR 0021). La función
  no guarda la foto ni el texto: solo registra modelo, tokens, duración y fecha
  en `aiUsage`, que se anonimiza al borrar la cuenta (`sweep-owned-data.ts`). El
  texto de privacidad lo dice así. **Confirmado por el responsable el 2026-12-16,
  fuera del repositorio:** los términos de Google para esas peticiones. Ningún
  documento del repo los recoge, así que el texto no afirma nada sobre
  retención ni entrenamiento hasta que haya una fuente que lo respalde.
- **Legal:** contratos de encargado con Google y Sentry, y transferencias
  fuera de la UE. No hay lista de encargados publicada.

## 8. Menores

El registro no pide edad ni hay texto sobre menores. **Legal:** edad mínima y
si hace falta verificarla. No hay tarjeta técnica hasta que se decida.

## 9. Accesibilidad

La revisión de diseño (#418) pasó axe en todos los estados alcanzables: cero
violaciones, foco visible y enlace de salto. **Falta** la declaración de
accesibilidad (#456), que espera el correo de contacto del responsable.

## Tarjetas técnicas creadas

| Tarjeta | Qué |
|---|---|
| #539 | Privacidad: qué guardan las ofertas, el registro de borrado y el soft delete |
| #540 | Storage: soft delete de 7 días en cuentas borradas |
| #541 | Firestore: sin PITR ni copia programada |
| #542 | App Check |
| #543 | Cuota de escritura y alerta de facturación |
| #544 | Recuperación de contraseña |
| #545 | Imágenes de portada accesibles sin sesión |
| #546 | Comentario desactualizado del banner |
| #548 | El contacto público apuntaba a un dominio ajeno (corregido) |

## Para la revisión legal (#438)

Responsable y domicilio; bases jurídicas; lista y ejercicio de derechos;
reclamación ante la AEPD; transferencias y encargados (Google, Sentry);
conservación (lápidas, registros, copias); menores; roles del runbook de
brechas; texto del banner y de la declaración de accesibilidad; y el borrado
lógico y definitivo propuesto en #413.

## Límites

Auditoría hecha por un asistente de IA, sin pruebas de intrusión ni revisión
de contratos. No se leyó la consola de Sentry ni la de Google Analytics.
