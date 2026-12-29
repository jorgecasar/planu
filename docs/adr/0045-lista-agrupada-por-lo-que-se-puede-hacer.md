# 0045 · La lista de planes se agrupa por lo que se puede hacer

- Estado: aceptada
- Fecha: 2026-12-29
- Complementa a [0032](0032-plan-por-evento-y-notificaciones.md) (#1201)

## Contexto

La lista mezclaba en «Próximos» los planes con fecha y los periodos abiertos sin
día elegido, y sólo separaba de ellos los que acababan en diez días o menos
(«Se acaban pronto»). Un plan para el día 12 y una exposición a la que se puede
ir cualquier día piden cosas distintas: uno se espera, a la otra hay que ponerle
día antes de que cierre.

## Decisión

Las secciones de la vista de tarjetas son, en este orden:

1. **Lo próximo**: el plan con fecha más cercano de hoy en adelante.
2. **Un grupo por mes** con el resto de planes con fecha, en orden de calendario.
3. **Puedes ir cuando quieras**: periodos de varios días de tipo `window` (o sin
   tipo) sin día elegido, primero lo que antes acaba, con los días que quedan.
   Entran todos, sin umbral de días.
4. **Ideas sin fecha**, plegadas. Se abren si no queda nada con fecha o abierto,
   o si se ha buscado o filtrado.
5. **Pasados**, plegados como hasta ahora.

La agrupación es una función pura (`apps/web/src/domain/home-sections.ts`); el
componente sólo la pinta. Un periodo abierto nunca es «Lo próximo». El selector
de orden se mantiene hasta #1202: ordena dentro de cada mes, de las ideas y de
los pasados.

## Consecuencias

- Desaparecen «Se acaban pronto», «Próximos» y «Sin planear», y el umbral de diez
  días. El aviso «Se acaban pronto» de los ajustes de notificaciones no cambia.
- Un periodo abierto que acaba dentro de meses deja de aparecer en su mes.
- En pantallas anchas ya no hay dos secciones emparejadas arriba: cada sección
  ocupa todo el ancho, con sus tarjetas en dos columnas.
