---
name: planu-despliegue
description: Despliegue de Planu (Hosting, Functions, reglas, Sentry) y CI colgada. Usar al tocar ci.yml, firebase.json o el despliegue.
---

# Despliegue y CI

**Lo que se publica es `dist/`, no `apps/web/dist`.** El `predeploy` de
`firebase.json` corre `build:landing`, que construye la aplicación y luego copia
su salida junto a la landing. Si `public` volviera a apuntar a `apps/web/dist`,
se desplegaría la aplicación sin la portada.

**Un push a `main` que pase la verificación y los e2e despliega.** Hosting,
Functions, reglas e índices, en un solo `firebase deploy`. Todo vive en
`.github/workflows/ci.yml`; el porqué, en
[`docs/adr/0004`](../../../docs/adr/0004-despliegue-continuo.md).

**El TTL de la información sugerida no viaja con el despliegue.** Las demás
colecciones que caducan lo declaran en `firestore.indexes.json`; `suggestedInfo`
([`ADR 0035`](../../../docs/adr/0035-informacion-sugerida-de-eventos-publicos.md))
todavía no, y que Firestore borre sus entradas por `expiresAt` lo activa una
persona, una sola vez por proyecto:

```bash
gcloud firestore fields ttls update expiresAt \
  --collection-group=suggestedInfo --database=planu --project=planu-app \
  --enable-ttl
```

El borrado no es inmediato: la aplicación ya trata como ausente una entrada
caducada.

**No hay entornos ni canales de preview**, y es deliberado: no hay usuarios
reales, así que no existe el dato que un entorno de preproducción viene a
proteger. Se llegó a montar y se deshizo; el motivo y lo que habrá que hacer al
lanzar están en [`docs/adr/0005`](../../../docs/adr/0005-sin-entornos-de-preview.md).
La consecuencia a tener presente es que **ningún test sirve la CSP ni las
cabeceras de caché antes de publicar**: los e2e corren contra `npm run dev`.
`arch/hosting-headers.test.ts` vigila lo que pide `firebase.json`, y tras
desplegar el workflow avisa si producción no sirve las cabeceras de seguridad,
sin marcar el job en rojo. Lo demás se comprueba a mano.

Tres cosas que no son obvias y que conviene no deshacer:

1. **El build del despliegue sale del `predeploy` de `firebase.json`**, nunca de
   un paso propio del workflow. Si el job construyera por su cuenta, el
   predeploy volvería a construir encima y se publicaría un bundle distinto de
   aquel cuyos debug IDs se subieron a Sentry: maps huérfanos, trazas
   minificadas, y ni un solo error visible. Ese predeploy es hoy
   **`npm run build:landing`**, que construye la aplicación *y* prerrenderiza la
   portada; `npm run build` a secas dejaría `dist/` sin landing.
2. **La subida de source maps la gobierna `SENTRY_UPLOAD=true`**, que sólo pone
   el job de producción — no la presencia de `SENTRY_AUTH_TOKEN`. Con el gate
   por token, exportarlo en el `.zshrc` convertiría cada build local en una
   release. Si el interruptor está puesto y falta alguna variable, el build
   **para**: ver `apps/web/vite.config.ts`.
3. **El job `deploy` tiene grupo de concurrencia propio, sin
   `cancel-in-progress`.** El grupo general cancela lo anterior en cada push, y
   eso a mitad de un `firebase deploy` deja producción sin revisar.

### Si el paso de emuladores de CI se queda colgado

No lo depures: reintenta. El optimizador de dependencias de Vite falla de vez
en cuando al crear su directorio temporal y **entra en un bucle de reintentos
sin salida**, de modo que el job no tiene en qué fallar. La señal es exacta:

```
Error: ENOENT: no such file or directory, mkdir
  '.../apps/web/node_modules/.vite/vitest/<hash>/deps_temp_XXXXXXXX'
[vite] (client) error while updating dependencies
```

y después nada más, durante horas. Suelen aparecer **dos** errores seguidos con
temporales distintos: es una carrera entre dos optimizadores.

No lo provoca el contenido de la rama. Se comprobó aislando los dos únicos
cambios que compartían las dos ramas afectadas —tocar `apps/web/vite.config.ts`
y añadir un prefijo `TZ=` al script `test`— y **cada uno por separado pasa**, y
juntos también. El job lleva `timeout-minutes` para que esto falle en veinte
minutos en vez de consumir el tope de seis horas.
