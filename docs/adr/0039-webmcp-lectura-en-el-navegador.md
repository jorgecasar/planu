# ADR 0039: herramientas WebMCP de lectura en el navegador

**Estado:** aceptada

## Contexto

Un agente que corre en el navegador puede usar herramientas que la página
declara en `document.modelContext` (borrador WebMCP). Los eventos son privados
(ADR 0002 y 0006) y su texto lo pueden escribir los invitados.

## Decisión

- Tras iniciar sesión se registran `search_events` y `get_event`; al cerrarla
  se aborta su `AbortSignal`. Ambas llevan `readOnlyHint` y
  `untrustedContentHint`.
- El agente actúa con la sesión ya abierta en la pestaña: no hay credenciales
  nuevas ni servidor.
- El adaptador vive en `apps/web/src/ui/webmcp/`, sobre `EventReaderPort`
  (lado de lectura del repositorio de eventos). Se alimenta del listado vivo
  que ya publica `eventsContext`, así que rigen las mismas reglas y no hay
  consultas nuevas.
- Sin `document.modelContext` no se descarga el código.
- La respuesta es una lista blanca de campos: sin uids, roles ni la URL de la
  imagen (su token da acceso). Los correos escritos en el texto se sustituyen
  por `[email]`.

## Consecuencias

- Tras la primera llamada la suscripción al listado puede quedar abierta fuera
  de la vista de eventos, hasta que una vista que la use se cierre o se cierre
  la sesión: `eventsInterestContext` es un booleano, y retirarlo desde aquí
  vaciaría una vista montada.
- El borrador puede cambiar. Cada herramienta expone `execute` (el nombre del
  borrador) y `call` (el que usan los tests de contrato).
- Escribir eventos desde un agente queda fuera de este ADR.
