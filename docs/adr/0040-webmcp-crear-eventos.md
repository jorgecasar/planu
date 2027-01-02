# ADR 0040: crear eventos desde un agente con WebMCP

**Estado:** aceptada

Amplía el [ADR 0039](0039-webmcp-lectura-en-el-navegador.md), que dejaba la
escritura fuera.

## Decisión

- Con sesión se registra además `create_event`, anotada `consequentialHint`,
  con el mismo ciclo de vida que las de lectura.
- Usa el caso de uso `saveEvent` y los esquemas de dominio: una entrada
  inválida se rechaza sin escribir.
- El agente sólo fija título, descripción, ubicación, fechas, horas y
  etiquetas. El evento nace privado y con la sesión como dueña.
- La respuesta es sólo `{ id }`.

## Consecuencias

- `first_event_created` sólo se cuenta si el listado ya estaba cargado.
- Editar y borrar desde un agente queda fuera.
