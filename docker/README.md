# planu en local con Docker

Levanta la web y los emuladores de Firebase (Auth, Firestore, Storage) sin tocar el
proyecto real de Firebase. La app, en desarrollo, solo habla con emuladores.

```bash
docker compose up -d --build     # la primera vez tarda unos minutos (Java + emuladores)
docker compose exec emulators npm run seed   # cuenta y 11 eventos de prueba (imprime el usuario y la clave)
```

- App: <http://localhost:3100/app> (el 3000 suele estar ocupado)
- UI de los emuladores: <http://localhost:4001>

Todo se publica solo en `127.0.0.1`: los emuladores no tienen autenticación.

## Acceso desde otra máquina

El código de la app apunta a `localhost` para los emuladores, así que el **navegador debe
poder alcanzar esos puertos como `localhost`**. Desde otro equipo, por túnel SSH:

```bash
ssh -N -L 3100:localhost:3100 -L 9099:localhost:9099 -L 8181:localhost:8181 \
       -L 9199:localhost:9199 -L 4001:localhost:4001 usuario@servidor
```

## Datos

- Las **cuentas** sobreviven a los reinicios (volumen `planu-emulator-data`, se exporta al
  parar con limpieza: `docker compose stop` espera hasta 40 s).
- Los **eventos no**: el emulador solo exporta la base `(default)` y esta app usa `planu`.
  Tras reiniciar, vuelve a ejecutar el seed.
- Empezar de cero: `docker compose down -v`.
- El stack usa el proyecto `demo-planu`
  ([ADR 0043](../docs/adr/0043-proyecto-local-separado-de-produccion.md)). Un volumen creado
  cuando usaba `planu-app` guarda cuentas de ese proyecto: empieza de cero.

## Notas

- No hay imagen de producción: el build de producción habla con el Firebase real, y eso se
  despliega con `firebase deploy` (ver el README principal).
- La imagen lleva el código dentro; para desarrollar editando ficheros, usa `npm run dev`
  fuera de Docker o monta el código con un `docker-compose.override.yml`.
- `firebase.docker.json` lo genera `docker/emulators.sh` a partir de `firebase.json` (mismas
  reglas, índices y puertos, pero escuchando en `0.0.0.0` dentro del contenedor).
