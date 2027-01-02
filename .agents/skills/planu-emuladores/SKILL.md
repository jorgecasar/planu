---
name: planu-emuladores
description: Emuladores de Firebase, datos de prueba, puertos y variables de entorno de Planu. Usar al arrancar en local o sembrar datos.
---

# Emuladores y entorno local

`npm run emulators` necesita **Java 25 o superior en el PATH**. `firebase-tools`
16 rechaza cualquier versión anterior y aborta con «no longer supports Java
version before 25», sin llegar a levantar nada.

Homebrew instala `openjdk` como *keg-only*, así que no basta con
`brew install openjdk`; hay que añadirlo:

```bash
export PATH="/opt/homebrew/opt/openjdk/bin:$PATH"   # en ~/.zshrc
```

`npm run emulators` **conserva los datos entre reinicios**: exporta a
`.emulator-data/` al salir e importa de ahí al arrancar. Sin eso, cada reinicio
se llevaba las cuentas y había que volver a registrarse; el síntoma era un
«no me autentica» que no explicaba nada, porque la cuenta simplemente había
dejado de existir.

Dos límites que conviene conocer antes de extrañarse:

1. **Sólo exporta si los emuladores salen limpiamente.** Ctrl-C sí; `kill -9`
   no.
2. **La exportación de Firestore sólo cubre la base `(default)`, y la de este
   proyecto se llama `planu`.** Comprobado escribiendo un documento en cada una:
   tras reiniciar sobrevive el de `(default)` y desaparece el de `planu`. Es
   decir, **las cuentas sobreviven y los eventos no**.

Para volver a poner datos con los que probar a mano:

```bash
npm run seed                        # cuenta de ejemplo y once eventos
npm run seed -- otra@example.com    # o la cuenta que quieras
```

Siembra **escribiendo como el usuario**, no con el acceso de administración: si
algo no pasa `firestore.rules`, es mejor enterarse ahí que en la interfaz. Y las
fechas son relativas a hoy, porque el listado separa próximos de pasados por el
instante actual y un dato fijo dejaría de enseñar lo que viene a enseñar.

Los puertos no son los de por defecto: Firestore usa el **8181** y Hosting el
**5050**, porque en macOS el 5000 lo ocupa el receptor AirPlay del sistema y el
8080 suele estar cogido. Están en `firebase.json` y replicados en
`src/infrastructure/config.ts`; si cambias uno, cambia el otro.

**Los e2e no usan esos emuladores.** `npm run test:e2e` arranca los suyos con
`firebase.e2e.json` (Auth **9909**, Firestore **8981**, Storage **9919**,
Functions **5911**, que compila `apps/functions` antes de arrancar) y su
propia aplicación en el **3200**, así que no borra los datos de
`npm run emulators` ni reutiliza un `npm run dev` abierto. La aplicación toma
esos puertos de `VITE_EMULATOR_{AUTH,FIRESTORE,STORAGE}_PORT`; las URL de
`apps/web/e2e/` los llevan escritos y cambian junto con `firebase.e2e.json`,
cuyas reglas e índices replican los de `firebase.json`.

Las variables de entorno viven en `.env.local` **en la raíz del monorepo**, no
en `apps/web`. Por eso `vite.config.ts` fija `envDir`: sin ello Vite las busca
junto a sí mismo y la aplicación arranca con `auth/invalid-api-key`.
