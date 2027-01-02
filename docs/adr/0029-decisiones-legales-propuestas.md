# 0029 · Decisiones legales propuestas: primer borrador para el responsable y su asesor

- **Fecha:** 2026-12-16 · **Estado:** propuesto (no aceptado) · **Issues:** GH-685, GH-438 (revisión legal), GH-531 (medición de la landing), GH-427 (auditoría), GH-413 (lápidas), GH-456 (accesibilidad)
- **Complementa a:** [0009](0009-analitica-de-activacion.md), [0017](0017-analitica-en-las-paginas-publicas.md), [0015](0015-lapida-al-salir-de-un-evento.md), [0018](0018-barrida-en-servidor-al-borrar-la-cuenta.md), [0021](0021-medicion-de-uso-de-ia.md) y [`../auditoria-ue.md`](../auditoria-ue.md) (sección «Para la revisión legal (#438)»). No cambia ningún texto publicado ni código.

> **No es asesoramiento legal.** Lo ha redactado un asistente de IA a petición
> del propietario («pon lo que sea y lo revisaremos todo»). **Toda afirmación
> jurídica de este documento es una propuesta, a validar por un asesor.**
> Nada se da por decidido hasta que el responsable y su asesor lo confirmen y
> el estado pase a «aceptado».
>
> Convenciones: **`[lo aporta el responsable]`** marca un dato que solo el
> propietario tiene y que no se ha inventado; **«verificar»** marca lo que no se
> ha comprobado en el código ni en un contrato.
>
> Nota de numeración: el encargo hablaba de `0028`, pero ese número ya lo usa
> [`0028-reduccion-de-imagenes-para-la-ia.md`](0028-reduccion-de-imagenes-para-la-ia.md);
> este es el siguiente libre.

## Cómo revisar este borrador

| # | Punto | Propuesta (resumen) | Qué falta | Quién |
|---|---|---|---|---|
| 1 | Responsable y domicilio | Jorge Casar, persona física, contacto por `CONTACT_EMAIL` | Domicilio, NIF, teléfono si se quiere | Responsable |
| 2 | Bases jurídicas | Contrato (6.1.b), consentimiento (6.1.a), interés legítimo (6.1.f) por tratamiento | Confirmar cada base y el análisis de interés legítimo | Asesor |
| 3 | Derechos | Arts. 15-22 RGPD, respuesta en 1 mes, vía el contacto público | Confirmar prórroga y verificación de identidad; qué derechos son automáticos en la app | Asesor |
| 4 | Reclamación ante la AEPD | Mención a la AEPD (aepd.es) en la política | Confirmar autoridad competente según domicilio | Asesor |
| 5 | Transferencias y encargados | Google (Firebase/GCP, Vertex AI UE) y Functional Software (Sentry) como encargados | Contratos/DPA aceptados, estado SCC/DPF, DSN y región de Sentry | Responsable + asesor |
| 6 | Conservación | Plazos atados a constantes del código; lápidas, registros y copias | Plazos definitivos; decidir #540 y #541 | Responsable + asesor |
| 7 | Menores | Edad de consentimiento digital 14 (LOPDGDD art. 7) | Verificar con el asesor; decidir si se pide edad | Asesor |
| 8 | Roles del runbook | Jorge Casar en responsable, guardia y decisión; asesor por designar; sin DPO | Nombre y contacto del asesor; canal de avisos | Responsable |
| 9 | Banner y analítica (#531) | Texto en español e inglés; consentimiento 6.1.a; botones equivalentes | Aprobar texto; activar solo tras revisión | Asesor + responsable |
| 10 | Declaración de accesibilidad | La página existe como borrador; añadir datos del responsable y procedimiento | Revisión externa, lectores de pantalla, plazos de respuesta | Responsable |
| 11 | Borrado lógico y definitivo (#413) | Marcar lápida con `expireAt` y quitar el uid del invitado; borrado por TTL | Base, plazo X y si hay interés legítimo del dueño | Responsable + asesor |

## 1. Responsable del tratamiento y domicilio

**Estado actual.** Ningún texto identifica al responsable ni su domicilio
([`auditoria-ue.md`](../auditoria-ue.md), sección 2). La política de privacidad
(`apps/web/src/ui/landing/legal.ts`) se declara «no un abogado» y solo da un
canal de contacto: la constante `CONTACT_EMAIL` de
`apps/web/src/ui/landing/contact.ts`, que es el buzón del propietario hasta
que haya dominio propio.

**Propuesta (a validar por un asesor).**

- Responsable: **Jorge Casar (del Casar), persona física**, autor del
  repositorio y titular del proyecto de Firebase `planu-app`. Mientras no haya
  sociedad, no hay otra persona jurídica a la que atribuir el tratamiento.
- Texto propuesto para la política: «El responsable del tratamiento es Jorge
  Casar, `[nombre completo y NIF, lo aporta el responsable]`, con domicilio en
  `[domicilio postal, lo aporta el responsable]`. Contacto para cualquier
  asunto de privacidad: el correo indicado en esta página (constante
  `CONTACT_EMAIL` de `contact.ts`)».
- Si se constituye una sociedad o se pasa a actividad económica estable, el
  responsable cambiará y habrá que rehacer este punto.

**Por qué.** El RGPD (art. 13) exige identidad y datos de contacto del
responsable; el contacto ya existe y funciona (#548). Un particular que ofrece
un servicio a terceros puede quedar fuera de la «exención doméstica»: eso lo
valora el asesor.

**Pendiente del responsable/asesor.** Nombre completo exacto y NIF
`[lo aporta el responsable]`; domicilio postal `[lo aporta el responsable]`;
teléfono, solo si quiere publicarlo `[lo aporta el responsable]`; si actúa como
autónomo/empresario y qué implica (también para el aviso legal de la LSSI, que
valora el asesor).

## 2. Bases jurídicas por tratamiento

**Estado actual.** La política no nombra ninguna base
([`auditoria-ue.md`](../auditoria-ue.md), sección 2). Los tratamientos reales
salen del código y de los ADR: cuenta y autenticación, eventos e imágenes,
invitaciones y directorio ([0007](0007-client-side-user-directory.md),
[0012](0012-invitaciones-pendientes-por-email.md)), generación con IA en la
nube ([0003](0003-generacion-con-ia-hibrida.md),
[0021](0021-medicion-de-uso-de-ia.md)), analítica y rendimiento
([0009](0009-analitica-de-activacion.md), [0017](0017-analitica-en-las-paginas-publicas.md)),
errores con Sentry, y registros de seguridad y borrado.

**Propuesta (a validar por un asesor).**

| Tratamiento | Base propuesta | Texto corto propuesto |
|---|---|---|
| Cuenta, inicio de sesión, verificación de correo | Contrato, art. 6.1.b | «Para darte la cuenta que has pedido.» |
| Crear, guardar, editar y compartir eventos e imágenes | Contrato, art. 6.1.b | «Para prestar el servicio de planificación.» |
| Invitaciones, directorio por hash, ofertas por correo (30 días) | Contrato, art. 6.1.b (con quien invita); para la persona invitada, interés legítimo 6.1.f | «Para que quien te invita pueda hacerlo.» |
| IA en la nube (solo cuentas `premium`) | Contrato, art. 6.1.b, porque la pide el usuario al pulsar | «Solo si la usas, enviamos la foto o el texto a Google Vertex AI (UE).» |
| Registro de uso de IA (`aiUsage`: modelo, tokens, duración) | Interés legítimo, art. 6.1.f (control de coste y abuso) | «Para controlar el coste y los abusos.» |
| Analítica de producto (GA4), Firebase Performance | Consentimiento, art. 6.1.a (y art. 22.2 LSSI para almacenamiento en el dispositivo) | «Solo si lo aceptas.» |
| Errores con Sentry | Consentimiento, art. 6.1.a, tal como está implementado hoy (arranca tras aceptar) | «Solo si lo aceptas.» |
| Registros de seguridad, reglas, registro de borrado con hash del uid | Interés legítimo, art. 6.1.f; obligación legal, art. 6.1.c, si el asesor la ve en la gestión de brechas | «Para proteger el servicio y probar que un borrado se hizo.» |
| Correo de la persona invitada guardado en claro 30 días | Interés legítimo, art. 6.1.f | Ver punto 6 y #539 |

**Por qué.** Lo que el usuario pide para usar la app encaja en el contrato; lo
que no es necesario (medición, errores) solo se enciende con consentimiento,
que es lo que el código ya hace. La seguridad se apoya en interés legítimo con
un análisis de ponderación breve.

**Pendiente del responsable/asesor.** Confirmar cada base; redactar el
análisis de ponderación del interés legítimo (registros, `aiUsage`, correo del
invitado); decidir si Sentry debe pasar a interés legítimo (hoy es
consentimiento: se propone mantenerlo, es más prudente); alta del registro de
actividades de tratamiento si procede.

## 3. Lista de derechos y cómo ejercerlos

**Estado actual.** Acceso y portabilidad: exportación en el perfil
(`apps/web/src/domain/account-export.ts`, formato `planu-account-export` v1).
Rectificación: nombre y eventos editables. Supresión: borrado de cuenta con
barrida en servidor `onAccountDeleted` ([0018](0018-barrida-en-servidor-al-borrar-la-cuenta.md),
probada en producción, #319). La política **no lista los derechos** ni explica
cómo ejercerlos ([`auditoria-ue.md`](../auditoria-ue.md), secciones 2 y 3).

**Propuesta (a validar por un asesor).**

- Listar: acceso (art. 15), rectificación (16), supresión (17), limitación
  (18), portabilidad (20), oposición (21), no ser objeto de decisiones
  automatizadas (22) y retirar el consentimiento en cualquier momento (7.3).
- Cómo: acceso, portabilidad, rectificación y supresión **desde la propia
  app** (perfil: exportar y borrar cuenta); el resto, y cualquier duda, por el
  contacto público (`CONTACT_EMAIL`). El consentimiento se cambia desde el
  banner reabrible.
- Plazo: respuesta **en un mes** desde la solicitud, prorrogable por dos meses
  más si es complejo y avisando (art. 12.3). Gratuito, salvo solicitudes
  manifiestamente infundadas o excesivas.
- Identidad: se atiende desde la cuenta verificada; si llega por correo, se
  responde al correo de la cuenta y no se pide más documentación de la
  necesaria.
- Texto propuesto: «Puedes ejercer tus derechos de acceso, rectificación,
  supresión, limitación, portabilidad y oposición desde tu perfil o escribiendo
  al contacto de esta página. Respondemos en un mes como máximo.»

**Por qué.** Es lo que el RGPD pide informar (art. 13.2.b y c) y la app ya
cubre lo más caro de implementar. Falta solo decirlo.

**Pendiente del responsable/asesor.** Confirmar la verificación de identidad
por correo; decidir si limitación y oposición necesitan un flujo en la app o
bastan por correo; quién atiende las solicitudes cuando el responsable no
esté `[lo aporta el responsable]`.

## 4. Reclamación ante la AEPD

**Estado actual.** No se menciona
([`auditoria-ue.md`](../auditoria-ue.md), sección 2). El runbook deja la
autoridad competente en `TODO(owner)`
([`runbook-incidentes.md`](../runbook-incidentes.md), sección 4).

**Propuesta (a validar por un asesor).** Si el responsable reside en España,
la autoridad de control competente es la **Agencia Española de Protección de
Datos (AEPD, aepd.es)**. Texto: «Si crees que tus datos no se tratan
correctamente, puedes reclamar ante la Agencia Española de Protección de Datos
(www.aepd.es), sin perjuicio de que antes nos escribas.» En el runbook, la
AEPD sería también el destino de la notificación de brecha (art. 33).

**Por qué.** Es el derecho del art. 77 RGPD y la autoridad depende del
establecimiento del responsable, que aquí se propone en España.

**Pendiente del responsable/asesor.** Confirmar el domicilio (punto 1) y, con
él, la autoridad; el canal exacto de notificación de brechas de la AEPD
(se confirma con el asesor, no se ha comprobado aquí).

## 5. Transferencias y encargados (Google, Sentry)

**Estado actual** ([`auditoria-ue.md`](../auditoria-ue.md), sección 7):
Firestore en `eur3`, Storage en la multirregión `EU`, función en
`europe-west1`, IA en la nube por Vertex AI multirregión `eu`
(`apps/functions/src/gemini-vertex.ts`, [0021](0021-medicion-de-uso-de-ia.md)),
Sentry con ingesta en dominios `ingest.de`/`ingest` según la CSP (el DSN real
no se ha leído). **No verificado:** dónde se procesan Firebase Authentication
y Google Analytics (suelen ser globales); qué hace Google con las peticiones de
IA (retención, entrenamiento). No hay lista de encargados publicada.

**Propuesta (a validar por un asesor).**

| Encargado | Servicios | Datos | A verificar |
|---|---|---|---|
| Google (Firebase / Google Cloud, incl. Vertex AI UE) | Auth, Firestore, Storage, Functions, Hosting, Vertex AI, Analytics, Performance | Cuenta, eventos, imágenes, peticiones de IA, medición con consentimiento | Que los términos de tratamiento de datos de Google Cloud/Firebase estén aceptados en el proyecto `planu-app`; mecanismo de transferencia (cláusulas contractuales tipo y/o Marco de Privacidad de Datos UE-EEUU) para Auth y Analytics; términos de Vertex AI sobre no entrenamiento y retención |
| Functional Software, Inc. (Sentry) | Informes de errores del cliente | Errores técnicos, sin datos personales por defecto | DPA firmado; región real de la organización (UE o EEUU); estado SCC/DPF; qué se envía realmente |

- Publicar en la política una lista de encargados con su finalidad y, donde
  corresponda, la mención de transferencias fuera del EEE con su garantía.
- Texto provisional: «Usamos como encargados de tratamiento a Google
  (Firebase y Google Cloud) y a Functional Software (Sentry). Algunos pueden
  tratar datos fuera del Espacio Económico Europeo con las garantías que
  exige el RGPD.» **Solo publicarlo cuando se haya verificado.**

**Por qué.** Los arts. 28 y 44-46 RGPD piden contrato de encargo y garantía de
transferencia; el código ya limita el daño (UE por defecto, consentimiento
para Sentry y Analytics) pero no sustituye al contrato.

**Pendiente del responsable/asesor.** Los datos de contrato y cuenta con
Google y Sentry `[lo aporta el responsable]`; capturas o referencias de los
términos aceptados; región de la organización de Sentry y su DSN `[lo aporta
el responsable]`; decisión sobre si desactivar Google Signals y la
personalización de anuncios (propuesta: desactivadas, como dice el ADR 0009).

## 6. Conservación: lápidas, registros y copias

**Estado actual** ([`auditoria-ue.md`](../auditoria-ue.md), sección 4):

| Dato | Plazo hoy | Fuente |
|---|---|---|
| Oferta por correo sin aceptar | 30 días (`OFFER_TTL_DAYS = 30`, `apps/web/src/domain/email-offer-expiry.ts`); la borra Firestore TTL | #434 |
| Registro de borrado (hash truncado del uid) | Lo marca Cloud Logging; el e2e y la política de privacidad dicen **30 días** (`apps/web/e2e-landing/landing.spec.ts`, bloque `RETENTION_COPY`) | `apps/functions/src/log-deleted-user.ts` |
| Imágenes de una cuenta borrada | Recuperables 7 días (soft delete de Storage) | #540 |
| Copias de seguridad | No hay (PITR desactivado) | #541 |
| `aiUsage` | Se anonimiza al borrar la cuenta (`userId = 'deleted'`); sin plazo propio | [0021](0021-medicion-de-uso-de-ia.md) |
| Lápidas de invitación | Indefinido hasta que se borre el evento o la cuenta del dueño | [0015](0015-lapida-al-salir-de-un-evento.md), #413 |

**Propuesta (a validar por un asesor).**

- Ofertas por correo: **mantener 30 días**; es el mínimo útil para que alguien
  se registre y las acepte.
- Registro de borrado: **mantener 30 días**, como ya publica la política, y
  verificar que la retención de Cloud Logging lo cumple (el runbook ya lo
  deja como `TODO(owner)`). Un hash unidireccional del uid basta para probar
  que se borró y cuándo.
- Imágenes: **decidir en #540**. Opción 1, desactivar el soft delete (borrado
  inmediato; cero retención). Opción 2, mantener los 7 días y declararlo
  (se propone la 2 mientras no haya copias, por si un borrado accidental de
  infraestructura lo requiere; el asesor valora si choca con el art. 17).
- Copias: **si se activa PITR en #541**, fijar y publicar el plazo (propuesta:
  el mínimo, 7 días) y la frase «los datos borrados pueden permanecer en
  copias hasta ese plazo».
- `aiUsage`: **conservar anonimizado 12 meses** como máximo para el control de
  coste; después, borrar. Hoy no hay mecanismo de borrado: sería una tarjeta
  técnica nueva (no se crea aquí). Propuesta, a validar por un asesor.
- Lápidas: ver punto 11.
- Expediente de incidentes: propuesta de **5 años**
  (`TODO(owner)` en [`runbook-incidentes.md`](../runbook-incidentes.md),
  sección 7), para poder acreditar la gestión de una brecha; el asesor debe
  confirmar el plazo mínimo que cubre una reclamación.

**Por qué.** Cada plazo es el más corto que cubre su finalidad; los tres
plazos que ya existen en código se publican tal cual, y los huecos se tratan
como tarjetas técnicas, no como texto.

**Pendiente del responsable/asesor.** Elegir la opción de #540; si se activa
PITR (#541) y con qué retención; plazos de `aiUsage` y del expediente;
publicar los plazos en la política (#539 es la tarjeta de redacción).

## 7. Menores

**Estado actual.** El registro no pide edad y no hay texto sobre menores
([`auditoria-ue.md`](../auditoria-ue.md), sección 8). Sin tarjeta técnica
hasta que se decida.

**Propuesta (a validar por un asesor).**

- Edad mínima para registrarse por sí mismo: **14 años**, la edad de
  consentimiento digital en España (LOPDGDD art. 7; RGPD art. 8 permite fijarla
  entre 13 y 16). **Verificar con el asesor.**
- Texto propuesto en los términos y la política: «planu no está dirigido a
  menores de 14 años. Si eres menor de 14, necesitas el consentimiento de tu
  madre, padre o tutor para usarlo. Si crees que un menor de 14 años se ha
  registrado sin ese permiso, escríbenos y borraremos la cuenta.»
- No pedir fecha de nacimiento ni verificar la edad al registrarse (minimización):
  una casilla «tengo 14 años o más» en el alta sería el paso siguiente si el
  asesor lo exige. No se propone verificación documental.

**Por qué.** Mínimo coste y sin recoger datos nuevos; la base de las cuentas es
el contrato (6.1.b), cuya validez con menores es una cuestión de capacidad que
resuelve el asesor, no el código.

**Pendiente del responsable/asesor.** Confirmar el umbral y si basta el
aviso o hace falta casilla; decidir el mecanismo de consentimiento parental si
se admiten menores de 14.

## 8. Roles del runbook de brechas

**Estado actual.** [`runbook-incidentes.md`](../runbook-incidentes.md),
sección 2: responsable, guardia técnica, asesor y DPO están en `TODO(owner)`;
también el canal de avisos de seguridad, el destino de la notificación, el
medio de aviso a las personas, las plantillas y la retención del expediente.
Sin eso no se puede actuar en 72 horas ([`auditoria-ue.md`](../auditoria-ue.md),
sección 6).

**Propuesta (a validar por un asesor).**

| Rol | Persona propuesta | Contacto |
|---|---|---|
| Responsable del tratamiento y de la decisión de notificar | Jorge Casar | `CONTACT_EMAIL` (`contact.ts`); teléfono `[lo aporta el responsable]` |
| Persona de guardia técnica | Jorge Casar (único mantenedor conocido) | Igual que arriba; suplente `[lo aporta el responsable]` |
| Asesor jurídico | Por designar | `[lo aporta el responsable]` (nombre y contacto del asesor) |
| Delegado de protección de datos | No procede salvo asesoramiento en contra | — |

- Canal de avisos de seguridad: usar el mismo contacto público; si hay
  dominio propio, añadir una dirección dedicada.
- Destino de la notificación: la AEPD (punto 4), dentro de las 72 horas del
  art. 33, decidido por el responsable con el asesor.
- Aviso a las personas (art. 34): correo de la cuenta y aviso en la app.
- Documentar que, con un único responsable y guardia, **un incidente fuera de
  su disponibilidad no se atiende**; el asesor puede sugerir un suplente.

**Por qué.** Hay una sola persona conocida; es mejor un rol real, aunque
solitario, que un `TODO` vacío. El art. 37 RGPD solo exige DPO en supuestos
concretos que, con un servicio pequeño y sin tratamiento a gran escala, no
parecen darse (a validar por un asesor).

**Pendiente del responsable/asesor.** Teléfono y suplente `[lo aporta el
responsable]`; designar al asesor `[lo aporta el responsable]`; id del canal de
notificación y de la cuenta de facturación para `ops/alerts/`; reglas de alerta
de Sentry (runbook, sección 3); plantillas de aviso con el asesor.

## 9. Banner de consentimiento y analítica (#531, ADR 0009 y 0017)

**Estado actual.**

- El banner de la app (`apps/web/src/ui/consent/consent-banner.ts`) dice, en
  inglés: «planu can send error reports and measure how the app is used and how
  fast it runs, using Sentry and Google Firebase, so that problems can be found
  and fixed. Nothing is sent unless you accept, and you can change your mind at
  any time.» Botones «Do not allow» y «Allow». Sentry, Analytics y Performance
  esperan al «granted» ([`auditoria-ue.md`](../auditoria-ue.md), sección 1).
- La landing no mide nada y no ejecuta JavaScript propio; la medición con
  banner en la landing está **aceptada en principio y apagada** hasta esta
  revisión ([0017](0017-analitica-en-las-paginas-publicas.md), #531). La CSP ya
  admite los orígenes de Google Analytics.
- Eventos de analítica: `page_view`, `sign_up`, `first_event_created`, `share`,
  `ai_used`, sin contenido del usuario
  ([0009](0009-analitica-de-activacion.md)).
- **Verificar** que `VITE_FIREBASE_MEASUREMENT_ID` está definido en producción
  ([0017](0017-analitica-en-las-paginas-publicas.md)).

**Propuesta (a validar por un asesor).**

- Base: consentimiento (6.1.a) y, para el almacenamiento en el dispositivo,
  art. 22.2 LSSI. Nada se carga antes de aceptar. Aceptar y rechazar con el
  mismo peso visual y la misma facilidad; rechazar por defecto; la elección se
  puede cambiar después con un enlace permanente («Preferencias de cookies»).
- Texto propuesto (español):
  - Título: «Tus preferencias de privacidad».
  - Cuerpo: «planu puede enviar informes de errores y medir cómo se usa y lo
    rápido que va, con Sentry y Google (Firebase y Google Analytics), para
    encontrar y arreglar problemas. Solo se usan cookies o almacenamiento del
    dispositivo para esto si aceptas. No medimos el contenido de tus eventos.
    Puedes cambiar de opinión cuando quieras. Más información en la política
    de privacidad y cookies.»
  - Botones: «Rechazar» y «Aceptar», del mismo tamaño y estilo.
- En la landing, aplicar el mismo texto y mecanismo cuando se active #531;
  mantener la CSP como está.
- Activar solo con el visto bueno del asesor; mientras tanto, la landing sigue
  sin medir.
- Propuesta opcional a valorar: separar «errores» y «medición» en dos
  interruptores. Hoy es una sola elección; juntarlas puede ser poco granular
  (valora el asesor).

**Por qué.** Es lo que el código hace hoy; solo hay que ajustar el texto a lo
que exige el consentimiento informado y dar a rechazar el mismo coste que a
aceptar.

**Pendiente del responsable/asesor.** Aprobar o corregir el texto en español e
inglés; decidir una o dos categorías; confirmar la configuración de
Google Analytics (Signals desactivado, retención de datos al mínimo,
anonimización de IP donde aplique) `[lo aporta el responsable]`; el ID de
medición real `[lo aporta el responsable]`; duración y renovación del
consentimiento (propuesta: volver a preguntar a los 12 meses).

## 10. Declaración de accesibilidad

**Estado actual.** Existe una página de accesibilidad como borrador
(`accessibilityPage()` en `apps/web/src/ui/landing/legal.ts`): objetivo WCAG
2.1 AA, lo verificado (axe sin violaciones, contraste, foco y enlace de salto,
[`revision-diseno-2.md`](../revision-diseno-2.md)), lo no verificado (sin
auditoría externa ni lectores de pantalla) y una laguna conocida (mensajes
nativos de validación en inglés). Contacto: `CONTACT_EMAIL`. La tarjeta #456
está cerrada.

**Propuesta (a validar por un asesor).**

- Conservar el contenido y añadir, cuando se tengan, estos elementos de una
  declaración formal: el responsable (punto 1), el estado de conformidad
  («parcialmente conforme» mientras no haya auditoría), la fecha de
  la última revisión, el procedimiento de queja con plazo de respuesta
  (propuesta: 20 días hábiles) y la vía de reclamación ante la autoridad
  competente en accesibilidad.
- No declarar «conforme» sin auditoría externa y prueba con lectores de pantalla.
- Texto propuesto para el estado: «planu es parcialmente conforme con WCAG 2.1
  nivel AA. Las excepciones son las que se listan en esta página.»

**Por qué.** La página ya es honesta; la declaración formal añade la
identidad del responsable y el procedimiento. Que la normativa de
accesibilidad (RD 1112/2018 y la Ley Europea de Accesibilidad) obligue a un
servicio como este, y con qué contenido, lo decide el asesor.

**Pendiente del responsable/asesor.** Si procede la declaración formal y su
modelo; plazo de respuesta que el responsable puede cumplir; auditoría manual
y prueba con lectores de pantalla `[lo aporta el responsable]`; fecha de
revisión; autoridad de reclamación.

## 11. Borrado lógico y definitivo (#413)

**Estado actual.** Una lápida es un documento `eventInvites` con `status:
removed` y los campos `eventId`, `inviteeUid`, `invitedBy` y `decidedAt`, sin
correo ([0015](0015-lapida-al-salir-de-un-evento.md)). La barrida de
[0018](0018-barrida-en-servidor-al-borrar-la-cuenta.md) borra las invitaciones
enviadas y recibidas **excepto las lápidas**, que quedan con el uid de una
cuenta ya muerta, un dato seudónimo. La #413 recoge el informe técnico
(opciones A: borrarlas con la barrida; B: dejarlas), la premisa del
cumplimiento de la normativa UE (que refuerza la A) y la propuesta del
propietario: **marcarlas como borradas lógicamente y borrarlas del todo tras X
meses o años, por si hay una auditoría**. Está pendiente de #438; nada
implementado.

**Propuesta (a validar por un asesor).**

- Adoptar la propuesta del propietario en su **variante intermedia** que
  ya recoge #413: al borrar la cuenta, la barrida **marca** la lápida con
  `expireAt = ahora + X` y **elimina `inviteeUid`**, conservando solo el
  evento, el dueño y la fecha; una política TTL de Firestore sobre `expireAt`
  la borra definitivamente, sin función programada.
- Valor propuesto de X: **90 días**, el plazo más corto que cubre una
  reclamación o revisión próxima. Si el asesor ve una obligación concreta que
  pida más, subirlo con su base; sin ella, no conservar más.
- Prueba del borrado: el registro con el hash del uid (HU-469) acredita que la
  cuenta se borró y cuándo, de modo que la lápida no es necesaria para eso.
- Base de conservación durante X: interés legítimo del dueño del evento
  (recordar que expulsó a alguien) y defensa de reclamaciones, art. 6.1.f y
  art. 17.3.e RGPD. **«Por si hay una auditoría» no basta como base por sí
  solo; hace falta fijar cuál es la obligación o el interés.**
- Además, el ADR que acepte esto complementará al
  [0015](0015-lapida-al-salir-de-un-evento.md) sin reescribirlo, y habrá una
  tarjeta técnica para el cambio en `sweep-references.ts` con su test (que hoy
  fija el comportamiento contrario).
- Aplicar el mismo patrón a otros datos que hoy sobreviven al borrado (por
  ejemplo `aiUsage`, punto 6) si el asesor lo aprueba.
- Texto propuesto: «Cuando borras tu cuenta, el rastro de que saliste o te
  expulsaron de un evento ajeno se conserva sin tu identificador durante 90
  días y luego se borra.»

**Por qué.** Quita el dato personal (el uid) desde el primer momento y deja
solo lo que sostiene el interés del dueño un plazo corto y explícito. Sigue
la recomendación revisada de #413, adaptada a la propuesta del propietario.

**Pendiente del responsable/asesor.** Elegir X `[lo aporta el responsable]`;
confirmar la base y si basta el interés legítimo; decidir si la interfaz del
dueño muestra expulsados con lápida (no verificado en #413); cómo constará la
decisión en el registro de tratamientos.

## Resumen de lo que solo puede aportar el responsable

Ninguno de estos datos está en el repositorio y **no se han inventado**:

1. Nombre completo, NIF y domicilio postal; teléfono si se publica.
2. Nombre y contacto del asesor jurídico.
3. Suplente de guardia técnica y teléfono de urgencias.
4. Contratos y términos aceptados con Google y Sentry; DSN y región de Sentry;
   estado de DPA, SCC y DPF.
5. Configuración real de Google Analytics y el ID de medición de producción.
6. Elección de plazos: #540 (soft delete), #541 (PITR y copias), `aiUsage`,
   expediente de incidentes, X de las lápidas.
7. Id del canal de notificación y de la cuenta de facturación (`ops/alerts/`)
   y reglas de alerta de Sentry.
8. Auditoría de accesibilidad y prueba con lectores de pantalla.

## Qué pasa después

- Con el asesor, aceptar, corregir o rechazar cada punto; este ADR pasa a
  «aceptado» solo entonces y se enmienda si algo cambia.
- Luego se actualizan la política de privacidad, los términos, el banner y la
  declaración de accesibilidad (código en `apps/web/src`, fuera del alcance de
  este borrador) y el runbook, y se abren o se desbloquean las tarjetas
  técnicas: #531, #539, #540, #541, #413, y la de retención de `aiUsage`.
- Hasta entonces, los textos publicados siguen siendo los actuales y siguen
  marcados como borrador.
