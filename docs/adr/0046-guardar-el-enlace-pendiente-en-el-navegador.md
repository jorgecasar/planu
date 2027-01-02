# 0046 · El enlace pendiente de canjear se guarda en el navegador

- **Fecha:** 2026-12-29 · **Estado:** aceptada · **Card:** HU-1153
- **Complementa a:** [0038](0038-compartir-por-enlace-revocable.md).

## Contexto

Quien abre un enlace compartido sin una cuenta verificada tiene que registrarse o verificar el correo antes de canjearlo. El enlace se guardaba sólo en memoria: tras recargar, o al verificar en otra pestaña, había que abrirlo otra vez.

## Decisión

1. **El enlace pendiente (evento y token) se guarda en `localStorage`,** no en cookies ni fuera del navegador. `sessionStorage` no sirve: es de una sola pestaña.
2. **Dura 1 hora como máximo.** Al caducar no se puede canjear y se borra en la siguiente carga o lectura; basta con abrir otra vez el enlace original.
3. **Se borra al canjearse, al fallar, al cerrar sesión y al caducar.** Se quita justo antes de llamar al servidor, para que sólo una pestaña lo canjee.
4. **Un enlace nuevo sustituye al anterior.**
5. **Si el navegador rechaza el almacenamiento,** el enlace se guarda en memoria y dura lo que la página, como antes.
6. **Con sesión, se guarda también el `uid` de quien lo retiene.** Si luego entra otra cuenta, se borra sin canjearse, aunque la sesión anterior acabara con la aplicación cerrada. Un enlace retenido sin ninguna sesión lo puede canjear quien entre.
7. **Tras recargar en la vista previa, la página muestra el enlace pendiente** sin consumirlo ni renovar su caducidad.

## Consecuencias

- El token es una credencial al portador y, durante esa hora, lo puede leer cualquier script del mismo origen. Si se retuvo sin ninguna sesión y otra persona usa el mismo perfil del navegador, lo canjea al entrar con su cuenta.
- Si la página se cierra durante el canje, el enlace pendiente se pierde.
- La caducidad y los permisos del enlace en el servidor no cambian.
