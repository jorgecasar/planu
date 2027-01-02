# 0035 · Información sugerida de un evento público

- **Fecha:** 2026-12-24 · **Estado:** propuesto · **Issue:** GH-772
- **Complementa a:** [0006](0006-sharing-with-invited-members.md), [0027](0027-limites-de-ia-por-ventana.md) y [0032](0032-plan-por-evento-y-notificaciones.md).

## Contexto

Un concierto o un festival suelen tener una página oficial con entradas e información que hoy cada persona busca y pega a mano en `infoUrl`. Sugerirla cuesta inferencia en la nube y obliga a enviar datos del evento fuera, algo que no debe pasar con un evento privado.

## Decisión

1. **Sólo rellena `infoUrl`.** No toca título, descripción, fechas ni ubicación.
2. **Sólo para eventos públicos.** El evento lleva `isPublic`, opcional y falso por defecto; si falta, es privado. La marca no abre la lectura: quién lee y edita sigue siendo lo del 0006.
3. **Se pide con un botón.** Nada se genera al crear, guardar o abrir un evento.
4. **Generar exige premium** (claim `premium`).
5. **Misma cuota de IA.** Cada generación cuenta en los límites por ventana del 0027; no hay contador aparte.
6. **El HTML se analiza en el servidor con parse5.** Es un analizador que sigue el estándar HTML; no se extrae con expresiones regulares ni se ejecuta nada de la página.
7. **Caché compartida con TTL de 30 días desde el fin del evento.** Pasado ese plazo, la sugerencia se borra.

## Consecuencias

- `isPublic` sólo se escribe cuando es verdadero, así los documentos existentes no cambian. Como las escrituras usan `merge`, desmarcarlo exigirá borrar el campo de forma explícita.
- `firestore.rules` todavía no admite `isPublic`: hasta que lo haga, escribirlo en `true` se rechaza.
- Quedan para las tareas siguientes las reglas, el formulario, la colección compartida, la función y la interfaz.
- parse5 será una dependencia nueva de `apps/functions`.
