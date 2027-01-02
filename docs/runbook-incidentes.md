# Runbook de incidentes y brechas de datos personales

> **BORRADOR técnico. No es asesoramiento legal.** No afirma que planu cumpla
> ningún reglamento. Pendiente de la persona responsable (HU-438) y de revisión
> por un asesor jurídico. Todo lo marcado `TODO(owner)` sólo lo puede rellenar
> el responsable o el asesor. Lo que no se ha podido comprobar en el repositorio
> figura como pregunta abierta.

## 1. Alcance

Un incidente es cualquier suceso que comprometa la seguridad o el servicio. Una
brecha de datos personales es el subconjunto que provoca destrucción, pérdida,
alteración, comunicación o acceso no autorizados a datos personales (RGPD, art.
4.12). Los datos que guarda planu: cuenta de Firebase Auth (correo, uid),
perfiles y directorio de usuarios, eventos, invitaciones (también las dirigidas
a correos sin cuenta), imágenes en Storage. Los eventos son privados por defecto
([ADR 0002](adr/0002-eventos-privados-por-usuario.md),
[ADR 0006](adr/0006-sharing-with-invited-members.md)).

## 2. Roles

| Rol | Persona | Contacto |
| --- | --- | --- |
| Responsable del tratamiento y de la decisión de notificar | TODO(owner) | TODO(owner) |
| Persona de guardia técnica | TODO(owner) | TODO(owner) |
| Asesor jurídico | TODO(owner) | TODO(owner) |
| Delegado de protección de datos, si procede | TODO(owner) | TODO(owner) |

El canal público de contacto es el correo que ya publican la landing y los
textos legales (`apps/web/src/ui/landing/legal.ts`). Que sea también el canal de avisos de seguridad es
una decisión pendiente: TODO(owner).

## 3. Detección

- **Sentry**: errores del cliente (`apps/web/src/infrastructure/sentry/`). Sólo
  arranca tras el consentimiento y no envía datos personales por defecto, así
  que **la ausencia de alertas no demuestra la ausencia de incidente**. En el
  repositorio no hay reglas de alerta definidas. Además de las excepciones no
  capturadas, llegan los **fallos gestionados** (los que la app captura y
  explica con un mensaje: subida de la portada con IA, recarga de la lista de
  compartidos, errores inesperados de la IA en la nube, fallo de arranque o de
  carga de una ruta, y fallos inesperados de la copia local o del registro y
  actualización del service worker; el almacenamiento bloqueado o lleno, la
  falta de soporte y las descargas fallidas no se envían) mediante el puerto
  `ErrorReporter`. Cada uno lleva sólo una
  etiqueta fija (`context`, p. ej. `ai-cover-upload`) y el nombre del error:
  ni usuario, ni texto, ni mensaje. Antes de enviar cualquier informe
  (`clean-report.ts`) se descartan los mensajes de error, el contenido del
  rastro técnico y las direcciones: se diagnostica con el tipo, la traza, la
  versión y las etiquetas. Sin consentimiento, sin DSN o en desarrollo no se
  envía nada.
  Las reglas de alerta se crean a mano en Sentry (no viven en el repositorio):
  ver `ops/alerts/README.md`. TODO(owner): crearlas y indicar el destinatario.
- **Cloud Error Reporting**: las funciones (`apps/functions`) registran sus
  fallos con `logger.error(mensaje, error)` pasando un `Error`, de modo que se
  escribe la traza y Error Reporting los agrupa. No se registran fotos, textos
  ni correos. No hay Sentry en las funciones y no se añade.
  Las políticas de alerta de Cloud Monitoring (logs `ERROR`, tasa de 5xx de
  `generateWithCloudAi`) y el presupuesto 50/90/100 % están como código en
  `ops/alerts/` (comandos en `ops/alerts/README.md`). TODO(owner): aportar el
  id del canal de notificación y el id de la cuenta de facturación, y
  aplicarlas.
- **Consola de Firebase**: uso anómalo de Auth, picos de lecturas en Firestore,
  errores y reintentos de la función `onAccountDeleted` (`apps/functions`),
  actividad de Storage. La retención de Cloud Logging no está documentada:
  TODO(owner) comprobarla.
- **Terceros**: avisos de Google, GitHub o Sentry, informes de usuarios o de
  investigadores de seguridad al canal de contacto.
- Cualquier persona que sospeche algo lo comunica a la guardia técnica. Se
  anota la hora en que se detectó (ver §9).

## 4. El reloj de 72 horas

- **Art. 33 RGPD**: el responsable notifica a la autoridad de control sin
  dilación indebida y, si es posible, **a más tardar 72 horas después de tener
  constancia** de la brecha, salvo que sea improbable que entrañe riesgo para
  las personas. Pasadas las 72 horas, la notificación explica el retraso.
  Puede darse por fases si no hay toda la información.
- **Art. 34**: si la brecha entraña **alto riesgo** para derechos y libertades,
  se informa **a las personas afectadas sin dilación indebida**, en lenguaje
  claro.
- Art. 33.5: toda brecha se documenta, se notifique o no (§9).
- El reloj arranca cuando se tiene una constancia razonable, no cuando termina
  la investigación. Anota la hora exacta de esa constancia.
- Autoridad de control competente y su canal de notificación: TODO(owner)
  (depende del establecimiento del responsable; lo confirma el asesor).

## 5. Lista de decisión

Responder por escrito, con hora, y dejarlo en el registro del incidente:

1. ¿Hay datos personales implicados? ¿Cuáles: correos, uid, nombres, eventos
   (título, ubicación, fechas), invitaciones, imágenes?
2. ¿Cuántas cuentas y cuántas personas sin cuenta (ofertas por correo) están
   afectadas? Si no se sabe, anotarlo como desconocido, no como cero.
3. ¿Qué tipo de brecha: confidencialidad (acceso o lectura), integridad
   (modificación) o disponibilidad (pérdida o borrado)?
4. ¿Sigue el acceso abierto? ¿Desde cuándo?
5. ¿Los datos estaban expuestos en claro? Recordatorio: la URL de
   `getDownloadURL()` de una imagen lleva un token portador y no depende de las
   reglas (ver AGENTS.md, «Seguridad»).
6. ¿Riesgo para las personas (suplantación, exposición de agenda o ubicación,
   daño reputacional)? ¿Alto riesgo? Decide el responsable con el asesor:
   TODO(owner).
7. Resultado: sin notificación (con justificación escrita) / notificar a la
   autoridad / notificar además a las personas afectadas.
8. ¿Hay encargados implicados (Google, Sentry)? Avisar a su contacto de
   seguridad.

## 6. Contención específica de este stack

Primero parar la hemorragia, sin destruir evidencia (§7). Todo paso que cambie
producción necesita **aprobación humana explícita**; un agente no despliega.

1. **Credenciales**: rotar las claves de API del proyecto y las cuentas de
   servicio en la consola de Google Cloud, y los secretos del CI
   (`.github/workflows/ci.yml` los usa; no se escriben aquí). Rotar también el
   DSN de Sentry si se sospecha que se ha filtrado.
2. **Sesiones**: revocar los tokens de refresco de las cuentas afectadas con
   Admin SDK (`revokeRefreshTokens`) o deshabilitar la cuenta desde la consola
   de Auth. Los ID tokens ya emitidos siguen valiendo hasta caducar (hasta una
   hora).
3. **Reglas**: si el acceso viene de `firestore.rules` o `storage.rules`,
   preparar el cambio restrictivo en una rama, con su prueba en
   `apps/web/rules/`, y desplegar **sólo con la aprobación de una persona**.
   Recordar el OR entre reglas: un único `allow` por operación.
4. **Función**: si `onAccountDeleted` borra de más o se comporta mal, deshabilitar
   o eliminar la función desde la consola de Firebase para detener el barrido.
   Tiene `retry: true`, así que un fallo se repite hasta resolverse.
5. **Imágenes expuestas**: borrar el objeto de Storage o regenerar su token de
   descarga desde la consola, lo que invalida la URL antigua.
6. **Despliegue sospechoso**: volver a la versión anterior de Hosting desde la
   consola (historial de versiones). El despliegue normal es continuo desde
   `main` ([ADR 0004](adr/0004-despliegue-continuo.md)); considerar parar la
   cadena hasta cerrar el incidente.
7. **Cuentas de desarrollador**: revisar accesos al proyecto en IAM y a GitHub.

Preguntas abiertas: ¿hay copias de seguridad o exportaciones programadas de
Firestore? ¿App Check está activo? (la auditoría de #427 no encontró App Check; para exigirlo, ver §11).

## 7. Evidencia a conservar

- Exportar registros de Cloud Logging, de Auth y de Sentry del periodo antes de
  que caduquen. Plazo de conservación del expediente: TODO(owner).
- Capturas de la consola con hora, versión de reglas desplegada, SHA del
  commit en producción y diff de lo que se cambió.
- Lista de cuentas y recursos afectados (identificadores, no contenido).
- Quién hizo qué y cuándo, incluidas las comunicaciones con terceros.
- No copiar datos personales a chats ni a tickets públicos.

## 8. Comunicaciones

- **A la autoridad**: contenido mínimo del art. 33.3 (naturaleza de la brecha,
  categorías y número aproximado de personas y registros, contacto, consecuencias
  probables, medidas adoptadas). Redacta el responsable con el asesor.
- **A las personas** (art. 34): qué ha pasado, qué datos, qué hacer y a quién
  escribir, en el idioma de la aplicación. Medio de aviso (correo de la cuenta,
  aviso en la aplicación): TODO(owner).
- Plantillas de ambos textos: TODO(owner) con el asesor.

## 9. Registro cronológico (plantilla)

Copiar por incidente a un expediente privado, no a este repositorio.

| Hora (UTC) | Suceso o decisión | Quién | Evidencia |
| --- | --- | --- | --- |
| | Detección | | |
| | Constancia razonable de brecha (arranca el reloj de 72 h) | | |
| | Contención | | |
| | Evaluación de riesgo (§5) | | |
| | Notificación a la autoridad, o justificación de no hacerlo | | |
| | Aviso a las personas, o justificación de no hacerlo | | |
| | Cierre | | |

## 10. Revisión posterior

En la semana siguiente al cierre, sin buscar culpables:

1. Causa raíz y qué la dejó pasar (regla, prueba, alerta o proceso ausente).
2. ¿Se cumplieron las 72 horas? Si no, por qué.
3. Qué funcionó y qué estorbó en este runbook; corregirlo.
4. Acciones con responsable y fecha; las técnicas, como tarjetas del plan.
5. Si cambia una decisión de seguridad, añadir un ADR nuevo en lugar de
   reescribir uno aceptado.
6. Actualizar los textos legales si los hechos que describen han cambiado.

## 11. Pasar App Check de Supervisión a Exigir

App Check se despliega en modo **Supervisión**: el cliente envía token, pero
Firebase no rechaza nada. Pasar a **Exigir** rechaza toda petición sin token
válido, así que un paso mal dado deja fuera a usuarios reales. Es un cambio en
producción: necesita **aprobación humana explícita** (§6).

### Requisitos previos

1. **La clave está en el despliegue.** `VITE_APP_CHECK_SITE_KEY` (variable del
   repositorio) está puesta y el build de despliegue falla si falta
   (`apps/web/app-check-key.ts`). Comprobar que la versión actual de Hosting se
   desplegó con ella.
2. **#646 desplegado.** La aplicación inicia App Check al arrancar, antes de
   Auth, Firestore y Storage, para que todas las llamadas lleven token.
3. **Sin clientes antiguos.** Han pasado días desde el despliegue de #646 y ya
   no quedan pestañas ni PWA instaladas con la versión anterior (sin token):
   Exigir las dejaría sin servicio hasta que recarguen.
4. **Las métricas lo confirman.** En la consola de Firebase, App Check, en las
   métricas de cada producto (Storage, Cloud Firestore, Authentication), las
   peticiones verificadas son la gran mayoría y las no verificadas son
   despreciables. No continuar si no es así.

### Procedimiento

Un producto cada vez, en este orden: **Storage**, **Cloud Firestore** y
**Authentication**. Tras cada uno, esperar unos minutos y vigilar errores en
Sentry y las métricas del propio producto antes de pasar al siguiente. La
consola tarda en aplicar el cambio; no encadenar los tres seguidos.

1. En la consola de Firebase, App Check, pestaña de productos, elegir el
   producto y cambiar de Supervisión a Exigir.
2. Probar en producción con una sesión nueva (ventana privada):
   - Inicio de sesión completo, **incluido el popup de Google** (abre una
     ventana de Google y vuelve a la aplicación) y el cierre de sesión.
   - Leer y escribir un dato (Firestore).
   - Subir y ver una imagen (Storage).
3. Probar también con la sesión que ya estaba abierta, tras recargar.

### Qué verían los usuarios si algo falla

- **Authentication:** el inicio de sesión no completa; el SDK devuelve un error
  de App Check o de petición no autorizada y la aplicación muestra su mensaje
  genérico de fallo al entrar. Quien ya tenía sesión puede perderla al renovar
  el token.
- **Cloud Firestore:** las lecturas y escrituras fallan con `permission-denied`;
  las pantallas se quedan sin datos o los guardados no se completan.
- **Storage:** las subidas y descargas de imágenes fallan con un error de
  autorización.
- En los tres casos, en Sentry aparecerá un aumento de errores de red o de
  permisos, y en la consola de App Check, peticiones no verificadas rechazadas.

### Cómo deshacerlo

Volver el producto afectado a **Supervisión** desde la misma pantalla de la
consola de Firebase. No requiere despliegue ni cambio de código. Después, apuntar
la causa (clave ausente, dominio no autorizado en la clave de reCAPTCHA
Enterprise, cliente antiguo) y registrar el incidente según §9 si hubo impacto.

## 12. Service worker: actualizar o retirar una versión mala

Aplica al `sw.js` propio de la app (ADR 0030). Los ficheros con huella en el nombre no cambian nunca; lo que puede quedarse atascado es el propio worker o el shell guardado.

### Cómo llega una versión nueva

1. Cada despliegue genera un `sw.js` distinto (lleva la lista de ficheros y un nombre de caché derivado de su huella). Se sirve con `Cache-Control: no-cache`, así que el navegador lo comprueba en cada navegación a `/app`.
2. El worker nuevo se instala en segundo plano y **espera**: no se activa solo ni avisa a la persona.
3. Cuando no hay nada a medias, la página le envía `SKIP_WAITING` al estar en segundo plano o tras una navegación dentro de la aplicación; el worker toma el control y la página se recarga una vez (no repite en la misma pestaña en 5 minutos). Al activarse borra las cachés `planu-shell-*` de versiones anteriores.
4. Las navegaciones a `/app/**` van **primero a la red**: con conexión siempre se recibe el `app.html` del despliegue actual. El shell guardado solo se usa sin red.

### Comprobar qué hay desplegado

- `curl -sI https://planu-app.web.app/sw.js` debe dar `Cache-Control: no-cache` y `Service-Worker-Allowed: /app`.
- En el navegador: DevTools → Application → Service Workers (estado y ámbito `/app`) y Cache Storage (`planu-shell-<huella>`).

### Si una versión mala quedó cacheada

1. **Desplegar la corrección.** Con conexión, el `app.html` nuevo llega en la siguiente navegación y el `sw.js` nuevo se descarga a la vez. La versión nueva se aplica sola; no hay que pedir nada a las personas usuarias.
2. **Si el worker en sí está roto** (no arranca la página, o sirve algo que no es): desplegar un `sw.js` que se retira a sí mismo, con este contenido exacto, en `apps/web/public/sw.js` (el build lo sobrescribe con el real, así que hay que sustituir el plugin `serviceWorker()` en `vite.config.ts` durante el incidente):

   ```js
   self.addEventListener("install", () => self.skipWaiting());
   self.addEventListener("activate", (event) => {
   	event.waitUntil(
   		(async () => {
   			await self.registration.unregister();
   			for (const name of await caches.keys()) await caches.delete(name);
   			for (const client of await self.clients.matchAll())
   				client.navigate(client.url);
   		})(),
   	);
   });
   ```

   Los navegadores lo recogen en la siguiente navegación a `/app` (como mucho en 24 h, el límite que impone el estándar para el script del worker). Quita el worker y las cachés; la app vuelve a funcionar como una web normal.
3. **A una persona concreta**, para desatascarla ya: Chrome → Ajustes → Configuración de sitios → `planu-app.web.app` → *Borrar datos y restablecer*. Esto también borra la copia local de sus eventos; se recupera del servidor al volver a entrar.
4. Después, retirar el `sw.js` de emergencia y desplegar el worker corregido: los navegadores que lo retiraron se volverán a registrar solos en la siguiente visita.

### Qué no hacer

- No subir `Cache-Control` de `/sw.js` ni de `/app.html`: sin `no-cache` el navegador no vería la corrección.
- No añadir cachés de respuestas de Firebase o Functions al worker: ADR 0030 las excluye a propósito (datos de otras personas y de sesión).
