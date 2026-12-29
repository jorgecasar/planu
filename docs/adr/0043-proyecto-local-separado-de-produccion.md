# ADR 0043: proyecto local separado de producción

**Estado:** aceptada

## Contexto

Los emuladores, las semillas y el stack Docker usaban el identificador de
producción, `planu-app`. Lo que un emulador no cubre (una función que llama a
un servicio no emulado, un comando sin `--project`) podía acabar actuando sobre
los datos reales.

## Decisión

- Lo local usa el proyecto `demo-planu`: `npm run emulators`, `npm run seed`,
  `npm run seed:landing`, `Dockerfile`, `docker-compose.yml`,
  `docker/emulators.sh` y `.env.example`. Firebase trata los identificadores
  `demo-*` como ficticios y no deja que lleguen a recursos reales.
- El alias por defecto de `.firebaserc` es `demo-planu`.
- Producción se nombra siempre de forma explícita: el despliegue de CI usa
  `--project planu-app`, y los scripts de administración fijan `planu-app`.

## Consecuencias

- Un `firebase` sin `--project` ya no actúa sobre producción. Un despliegue
  manual necesita `--project planu-app` y los valores de producción en
  `.env.production.local`, que Vite antepone a `.env.local` al construir.
- Cada `.env.local` existente hay que actualizarlo desde `.env.example`, y los
  datos guardados de los emuladores bajo `planu-app` (`.emulator-data/` o el
  volumen de Docker) no se ven desde `demo-planu`.
- La configuración de Playwright, los e2e y los jobs de emuladores de CI siguen
  con `planu-app`. Para lanzar los e2e en local, los emuladores se arrancan con
  `npx firebase emulators:exec --project planu-app`, no con
  `npm run emulators`.
