---
name: planu-arquitectura
description: Capas hexagonales de Planu y sus guardas. Usar al tocar domain, application, infrastructure, imports de Firebase o tests de arch.
---

# Arquitectura y fronteras

La arquitectura hexagonal está implantada —ver
[`docs/spec-arquitectura-hexagonal.md`](../../../docs/spec-arquitectura-hexagonal.md)—.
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
Existen las cuatro capas. Cada dependencia externa entra por un puerto de
`application/ports/` (sesión, repositorio de eventos, imágenes, compartición,
modelo de IA y los demás que hay en la carpeta). Ningún fichero de `ui/` importa
Firebase. Todo lo que conoce al proveedor vive en `infrastructure/firebase/`,
incluidos `firebase-provider.ts` —la raíz de composición: inicializa la app y
publica los contextos— y `config.ts`. Los contextos que consume la interfaz se
definen en `application/context.ts`, junto a los de los puertos, para que ningún
componente importe de `infrastructure/`. Sentry vive aparte, en
`infrastructure/sentry/`, sin Firebase. La interfaz vive entera en `src/ui/`,
organizada por funcionalidad.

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
lista.** Hoy son **31 ficheros**, todos en `infrastructure/firebase/**`. El tope
está en `arch/boundary.test.ts` (`TOPE_ACOPLADOS`): migrar un componente acoplado
lo baja; un adaptador nuevo bajo `infrastructure/firebase/` —el único sitio donde
el acoplamiento es intencional— puede subirlo, siempre con su motivo en el
comentario del test, que guarda el historial. Nunca se sube por una entrada
añadida a la lista para esquivar el recuento.

Y el vigilante vigila **la puerta además de la lista**: comprueba que siga
existiendo exactamente un `override` que impone la regla y otro que exime, y que
el que impone cubra todo `src/**` y el paquete `firebase` entero. Sin eso,
borrar el primero dejaba las aserciones en verde y el lint limpio — lo encontró
una revisión, no el test.

El segundo existe porque el primero no se vigila solo: un comodín `sharing/**`
llegó a eximir tres ficheros que no importaban Firebase, uno de ellos un módulo
de política sin dependencias, y sólo lo detectó una revisión.
