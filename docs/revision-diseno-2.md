# Segunda revisión de diseño de la app (#418, hija de #186)

**Fecha:** 2026-12-13 · **Código revisado:** `main` en `c1ae3c1` · **Resultado:
28/40** (la primera revisión, la de noviembre, dio 22/40).

## Método

Dos revisores independientes, sin ver el trabajo del otro, con la misma escala
que la primera vez: las 10 heurísticas de Nielsen, de 0 a 4 cada una, total
sobre 40. Cada punto por debajo de 4 exige un hallazgo concreto.

- **Revisor A:** lectura del código de las pantallas (`apps/web/src/ui/**`) y
  del ADR 0008, sin ejecutar la app.
- **Revisor B:** recorrido en un Chromium real (Playwright) contra los
  emuladores sembrados, en 1280×800 y 390×844, con axe-core en cada estado
  alcanzable.

Los dos son agentes de IA, como en la primera revisión. De la primera solo
consta el total (22/40), no el desglose por heurística, así que la comparación
es de total.

## Puntuación

| # | Heurística | A | B |
|---|---|---|---|
| 1 | Visibilidad del estado del sistema | 3 | 3 |
| 2 | Relación entre el sistema y el mundo real | 3 | 3 |
| 3 | Control y libertad del usuario | 3 | 3 |
| 4 | Consistencia y estándares | 3 | 3 |
| 5 | Prevención de errores | 3 | 3 |
| 6 | Reconocer en vez de recordar | 3 | 3 |
| 7 | Flexibilidad y eficiencia | 3 | 3 |
| 8 | Diseño estético y minimalista | 3 | 3 |
| 9 | Ayudar a reconocer y recuperarse de errores | 2 | 2 |
| 10 | Ayuda y documentación | 2 | 2 |
| | **Total** | **28** | **28** |

Coinciden en las diez notas. Sube 6 puntos sobre noviembre (22 → 28); lo que
frena el resto son las dos últimas heurísticas, errores y ayuda.

## Hallazgos que ven los dos

1. **No hay recuperación de contraseña.** El acceso con correo no tiene
   «¿Olvidaste la contraseña?» ni flujo de restablecimiento. Alto.
2. **Los errores no dicen la causa ni dejan reintentar.** «No se pudo guardar la
   invitación», «No se pudieron cargar tus eventos», el aviso de sesión lenta:
   una frase genérica, sin distinguir sin conexión de permiso denegado y sin
   botón de reintentar. Medio-alto.
3. **Cerrar el editor descarta lo escrito sin avisar** (fuera del diálogo o con
   Esc, o «Cancelar»). Medio.
4. **Borrar un evento no se puede deshacer**, mientras que quitar a un invitado
   sí ofrece «Invitar de nuevo». Medio.
5. **El aviso de verificación del correo es denso** y no guía si el correo no
   llega. Medio-bajo.

## Solo el revisor B (verificado en navegador)

- **Sesión con token caducado sin salida.** Verificar el correo en otra pestaña
  deja «No se pudieron cargar tus eventos» y recargar no lo arregla. Alto.
  Conviene reproducirlo antes de abrir tarjeta.
- «Nuevo evento» abre con el generador de IA y el botón de guardar visible pero
  sin sentido; escribir a mano queda detrás. Medio-alto.
- El error «fin antes que inicio» queda fuera de vista si el diálogo está
  desplazado. Medio-alto.
- En escritorio, el selector de rol del diálogo de compartir se recorta
  («Viewe») y el texto de ayuda queda apretado. Medio.
- Validación nativa del navegador, sin estilo y sólo en inglés, mezclada con
  los avisos propios. Medio.
- El menú «⋯» de la tarjeta no tiene nombre accesible ni tooltip; los eventos
  compartidos no se marcan en la tarjeta. Medio-bajo.
- Sin avisos al guardar o borrar un evento, ni al pulsar «Ya lo he verificado»
  sin estarlo. Las rutas desconocidas dejan una página en blanco.
- axe-core: **cero violaciones** en todos los estados alcanzables; foco visible
  y enlace de salto presentes.

## Solo el revisor A (desde el código)

- Los filtros activos sólo se ven como «Filtros (n)»: hay que abrir el cajón
  para recordar cuáles son. Medio.
- En móvil, la barra de herramientas es alta y la barra fija de «Nuevo
  evento» tapa contenido. Medio.
- Vocabulario inconsistente al compartir: «Ofertas por correo / Retirar oferta»
  frente a «Pendiente / Cancelar invitación». Medio-bajo.
- La contraseña sólo avisa de «al menos 6 caracteres», sin mostrar/ocultar.
  Bajo.

## Lo que mejoró desde noviembre

Identidad propia del ADR 0008 aplicada (Belleza, Alegreya, índigo), tema claro
y oscuro con contraste AA probado, filtros plegados, pantalla principal que
empieza por «qué viene», flujo de quitar acceso con confirmación que nombra a
la persona y «Invitar de nuevo», y accesibilidad sin violaciones.

## Límites de esta revisión

- Dos agentes de IA, no personas usuarias: no miden comprensión real.
- El revisor B no pudo invitar a un correo sin cuenta: el emulador local corría
  con reglas anteriores a #434 (un fallo del entorno, no de producción, donde las
  reglas están desplegadas y probadas). Puntuó la calidad del mensaje, no el
  fallo.
- El revisor A no ejecutó la app; lo suyo es lectura de código.

## Siguiente paso posible

Una tarjeta por hallazgo, empezando por la recuperación de contraseña, los
errores con causa y reintento, y el aviso al descartar el editor. No se crean
hasta que el responsable elija cuáles.
