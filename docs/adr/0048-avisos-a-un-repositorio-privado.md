# 0048. Los problemas contados desde la aplicación van a un repositorio privado

- **Estado:** aceptada
- **Fecha:** 2026-12-31

## Contexto

Contar un problema exige hoy escribir un correo o abrir una issue pública con
una cuenta de GitHub. El texto libre de una persona puede traer datos
personales, así que no puede publicarse sin revisarlo.

## Decisión

- La callable `reportProblem` (App Check y correo verificado) crea la issue en
  `jorgecasar/planu-reports`, privado, con `por-revisar` y `bug` o
  `enhancement`.
- La issue lleva sólo las respuestas, el navegador, el tamaño de pantalla y el
  idioma, dentro de un bloque de código que el texto no puede cerrar.
- Máximo 10 envíos al día por cuenta y 30 entre todas. Los contadores van en
  `rateLimits` (sólo servidor, TTL, clave con hash del uid). Un envío fallido
  también cuenta.
- El acceso a GitHub usa el secreto `GITHUB_REPORTS_TOKEN` de Secret Manager:
  un token limitado a las issues de ese repositorio.

## Consecuencias

- El secreto tiene que existir antes de desplegar:
  `firebase functions:secrets:set GITHUB_REPORTS_TOKEN --project planu-app`.
- Si el token caduca, los envíos fallan con error y hay que renovarlo.
