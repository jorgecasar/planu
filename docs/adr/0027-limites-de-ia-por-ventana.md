# 0027 · Límites de IA por hora, día, semana y mes

- **Fecha:** 2026-12-14 · **Estado:** propuesto · **Issue:** GH-605
- **Complementa a:** [0021](0021-medicion-de-uso-de-ia.md) y [0026](0026-modelo-de-ia-en-remote-config.md).

## Contexto

0021 fijó un único tope de 50 generaciones por cuenta y día UTC, escrito en el código. Dos generaciones descontroladas del 2026-12-14 (65.520 tokens de salida cada una, unos 0,10 USD) mostraron que un tope diario no frena una ráfaga ni acota el mes. Requisito del propietario: límites por hora, día, semana y mes, que se puedan cambiar sin desplegar.

## Decisión

1. **Cuatro contadores por usuario** (`aiQuota`, documento `{uid}_{clave}`): hora (`hAAAAMMDDHH`), día (`dAAAAMMDD`), semana (`wAAAAMMDD` del lunes) y mes (`mAAAAMM`), todo en UTC.
2. **Todo o nada.** `reserve` toma un hueco en las cuatro ventanas en una sola transacción, o ninguno: si una está llena devuelve su nombre y no cuenta nada en las demás. `release` devuelve los cuatro si el modelo falla.
3. **Valores en Remote Config**, parámetro `cloud_ai_limits` (JSON): `{"hour":10,"day":50,"week":200,"month":600}`. Cada ventana se valida por separado (entero entre 1 y 100.000).
4. **Un límite que falta o es inválido nunca se abre.** A diferencia del modelo (0026, sin nombre en el código), aquí el valor seguro vive en el código (`DEFAULT_LIMITS`, los mismos cuatro números): un límite que fallara hacia «sin límite» costaría dinero. Remote Config sin leer o sin parámetro = valores por defecto.
5. **Mensaje.** Se responde `resource-exhausted` con la ventana llena en el texto del servidor; el cliente muestra un mensaje genérico («has alcanzado el límite… inténtalo más tarde»), ya no «mañana».
6. Las ventanas son **cubos fijos en UTC**, no deslizantes: es simple y atómico, a costa de que, justo al cambiar de hora, un usuario pueda gastar el tope de dos horas seguidas. El máximo por día, semana y mes sigue acotado.

7. **Por cuenta.** La evaluación de Remote Config lleva el uid como señal personalizada `uid` (además de como `randomizationId`): en la consola, una condición «señal personalizada `uid` es uno de …» da a una cuenta sus propios límites (o su propio modelo, 0026) sin tocar el código.

## Consecuencias

- Coste máximo por usuario con los valores iniciales: 600 generaciones al mes, unos 0,25 USD con conversiones de texto normales.
- Los contadores antiguos (`{uid}_{AAAAMMDD}`) quedan sin uso; el barrido del borrado de cuenta ya los elimina por `userId`.
- Cambiar un límite = editar el parámetro en Remote Config (efecto en unos 5 minutos).
