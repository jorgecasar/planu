# Prueba manual de WebMCP

Comprueba en producción las herramientas de los ADR
[0039](adr/0039-webmcp-lectura-en-el-navegador.md) y
[0040](adr/0040-webmcp-crear-eventos.md).

## Token de la prueba de origen

- El build lo lee de `VITE_WEBMCP_ORIGIN_TRIAL_TOKEN` y lo añade como
  `<meta http-equiv="origin-trial">` solo en `app.html`. No se escribe en el
  código.
- En producción, la variable tiene que llegar al build del despliegue. Sin ella
  el build funciona, pero la prueba no se activa.
- Caduca el **25 de mayo de 2027**. Se renueva en
  <https://developer.chrome.com/origintrials/>; después hay que actualizar la
  variable y volver a desplegar.

## Pasos

Usa Chrome 149 o superior.

1. Abre <https://planu-app.web.app/app> e inicia sesión.
2. Abre DevTools > Application > WebMCP.
3. Comprueba que aparecen `search_events`, `get_event` y `create_event`.
El panel pide **un campo por propiedad**, no un JSON entero: escribe cada
valor, sin comillas, en su campo. Los que un paso no nombra se dejan vacíos.

4. Ejecuta `create_event` y anota el `id` que devuelve:

   | Campo | Valor |
   | --- | --- |
   | `title` | `Prueba WebMCP` |
   | `startDate` | `2027-01-15` |
   | `endDate` | `2027-01-15` |

5. Ejecuta `search_events` y comprueba que sale el plan de prueba:

   | Campo | Valor |
   | --- | --- |
   | `query` | `Prueba WebMCP` |

6. Ejecuta `get_event` con el `id` del paso 4:

   | Campo | Valor |
   | --- | --- |
   | `id` | el `id` anotado |

7. Borra el plan de prueba desde la aplicación.
8. Cierra la sesión y comprueba que las tres herramientas desaparecen del panel.

## Si una llamada falla

Una entrada no válida devuelve `{ "error": "…" }`, que nombra el campo y lo que
se espera. Para informar de un fallo, pulsa la llamada en la lista del panel y
copia el contenido de **Input** y el error tal como aparece (selecciona el texto
y cópialo). Revisa antes que no lleven datos personales.
