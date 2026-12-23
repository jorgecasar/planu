# 0034 · Ajustes de notificaciones

- **Fecha:** 2026-12-24 · **Estado:** aceptado · **Issue:** #803 (subtareas #823 a #828)
- **Complementa a:** [0032](0032-plan-por-evento-y-notificaciones.md); sustituye su criterio sobre cuándo pedir el permiso.

## Contexto

El 0032 prevé avisos por evento con Web Push, pero no dónde decide cada persona qué avisos quiere. Antes de enviar nada hacen falta unas preferencias por cuenta, todo desactivado, y las reglas que las gobiernan.

## Decisión

1. **Tres tipos:** invitaciones, eventos por vencer y eventos que empiezan. Todos desactivados por defecto; un documento ausente, parcial o corrupto se lee como todo desactivado.
2. **Antelación por tipo**, de una lista cerrada: 1 h, 3 h, 1, 2, 3 o 7 días. Por defecto, 2 días para los que vencen y 1 día para los que empiezan.
3. **Ámbito:** las preferencias son de la cuenta; el permiso del navegador y el token, de cada dispositivo.
4. **Global sobre evento:** un tipo desactivado aquí nunca envía. El ajuste por evento solo puede silenciarlo o cambiar la antelación.
5. **Permiso:** se pide con un botón explícito, no al activar el primer interruptor como decía el punto 5 del 0032. Así la persona sabe qué está aceptando y cambiar una preferencia no abre un diálogo del navegador.
6. **Consentimiento:** se guarda solo la versión del texto y la fecha, sin historial.
7. **Legal:** #438 bloquea el envío, no guardar preferencias. La edad mínima se decide allí.
8. **Visibilidad:** la página de ajustes no se enlaza hasta #802.

## Consecuencias

- Hay preferencias guardadas que todavía no producen ningún aviso; por eso la página no se enlaza.
- Cambiar la lista de antelaciones exige tocar el dominio y las reglas.
- Sin historial no se puede demostrar qué versiones anteriores aceptó una persona.
