# 0055. A GitHub sólo llegan opciones de una lista

- **Estado:** aceptada
- **Fecha:** 2027-01-02

## Contexto

El texto libre puede traer datos personales o de un plan, y el comentario con el
uid une la issue con una cuenta fuera de Firestore.

## Decisión

- `reportProblem` sólo admite tipo de aviso, pantalla, tipo de problema (si es un
  fallo), familia de navegador, tipo de dispositivo, versión de la aplicación y
  un comentario de hasta 2000 caracteres, obligatorio en las ideas. Las listas
  están en `apps/functions/src/report-options.ts`; se rechaza cualquier otro
  campo o valor.
- La issue lleva esos valores y si hay comentario, nunca su texto.
- No se escribe ningún comentario con el uid en la issue. `reports/{n}` es lo que
  une el envío con su cuenta.
- Los límites diarios no cambian.

## Consecuencias

- Sustituye a ADR 0048 en lo que llega a GitHub (respuestas libres, tamaño de
  pantalla e idioma) y a ADR 0053 en el comentario del uid.
- El comentario todavía no se guarda: llega con HU-1506.
- Los reportes anteriores conservan su comentario del uid, que se sigue borrando
  como decía ADR 0053.
