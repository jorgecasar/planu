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
4. Ejecuta `create_event` con esta entrada y anota el `id` que devuelve:

   ```json
   { "title": "Prueba WebMCP", "startDate": "2027-01-15", "endDate": "2027-01-15" }
   ```

5. Ejecuta `search_events` y comprueba que sale el plan de prueba:

   ```json
   { "query": "Prueba WebMCP" }
   ```

6. Ejecuta `get_event` con el `id` del paso 4:

   ```json
   { "id": "<id>" }
   ```

7. Borra el plan de prueba desde la aplicación.
8. Cierra la sesión y comprueba que las tres herramientas desaparecen del panel.
