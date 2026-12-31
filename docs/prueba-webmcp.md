# Prueba manual de WebMCP

Las herramientas de [ADR 0039](adr/0039-webmcp-lectura-en-el-navegador.md) y
[ADR 0040](adr/0040-webmcp-crear-eventos.md) están activas en producción por la
prueba de origen de Chrome (Chrome 149 a 166). El token va en
`apps/web/app.html`, sólo vale para `https://planu-app.web.app` y caduca el 25
de mayo de 2027. Se renueva en la
[consola de pruebas de origen](https://developer.chrome.com/origintrials/).

## Pasos

1. Abre <https://planu-app.web.app/app> en Chrome 149 o posterior y entra con tu
   cuenta.
2. Abre DevTools y ve a **Application › WebMCP**
   ([documentación](https://developer.chrome.com/docs/devtools/application/webmcp)).
3. Comprueba que aparecen `search_events`, `get_event` y `create_event`.
4. Ejecuta `search_events` con `{}`: devuelve tus planes, sin uids ni URL de
   imagen.
5. Ejecuta `get_event` con el `id` de uno de ellos.
6. Ejecuta `create_event` con datos de prueba: responde `{ "id": … }` y el plan
   aparece en el listado. Bórralo después.
7. Cierra la sesión: las tres herramientas desaparecen.
