# planu

Planificador de eventos personales. Creas eventos con título, descripción,
ubicación, fechas e imagen; los buscas por texto y los acotas por rango de
fechas. **Tus eventos son privados por defecto: sólo tú los ves y los
cambias**, salvo que invites a alguien como lector o editor
([ADR 0006](docs/adr/0006-sharing-with-invited-members.md)).

Como atajo puedes subir la foto de un cartel y dejar que la IA extraiga los
campos. Lo que devuelva no se guarda solo: prerrellena el formulario y tú
confirmas.

## Empezar

Necesitas **Node 24 o superior** y, para los emuladores, **Java 25 o superior**.

```bash
npm run setup                  # dependencias + skills del agente
cp .env.example .env.local     # listo para los emuladores
```

En local todo usa el proyecto `demo-planu`, que no llega a los servicios reales;
`planu-app` es sólo producción
([ADR 0043](docs/adr/0043-proyecto-local-separado-de-produccion.md)). Si ya
tenías un `.env.local` con `planu-app`, actualízalo desde `.env.example`.

Después, en dos terminales:

```bash
npm run emulators   # Firebase local: auth, firestore, storage
npm run dev         # http://localhost:3000
```

En desarrollo la aplicación habla siempre con los emuladores, nunca con datos
reales.

> Homebrew instala `openjdk` como *keg-only*, así que `brew install openjdk` no
> basta: añade `export PATH="/opt/homebrew/opt/openjdk/bin:$PATH"` a tu shell.

## Comandos

| Comando | Qué hace |
| --- | --- |
| `npm run dev` | Servidor de desarrollo |
| `npm run build` | Comprueba tipos y compila a `apps/web/dist` |
| `npm test` | Unitarios en Chromium real |
| `npm run test:rules` | Reglas de seguridad contra el emulador |
| `npm run test:e2e` | End to end con Playwright y axe |
| `npm run lint` · `lint:lit` | Biome y `lit-analyzer` |
| `npm run localize:extract` · `localize:build` | Traducciones |

Los tests con navegador necesitan `npx playwright install chromium`.

## Cómo está montado

Monorepo con npm workspaces: `apps/web` (la aplicación) y `apps/functions`
(Cloud Functions).

- **Lit 3** y **Web Awesome 3** para la interfaz, **Vite 8** para el build.
- **Firebase** como único backend: Auth, Firestore, Storage y Cloud Functions.
  El cliente lee y escribe los datos directamente, así que **las reglas de
  seguridad son su frontera** — de ahí que tengan sus propios tests.
- **Firebase AI Logic** en modo híbrido para la generación desde imagen: usa la
  IA integrada del navegador si existe y la nube si no. La nube está **cerrada
  por defecto** porque factura por token.
- Interfaz traducible con `@lit/localize`. El idioma sale del navegador y cae a
  inglés si no lo servimos.

La base de Firestore **no** es la `(default)`: se llama `planu`.

## Documentación

- [`SPEC.md`](SPEC.md) — qué se construye, con qué criterios de éxito y qué
  fronteras no se cruzan sin preguntar.
- [`AGENTS.md`](AGENTS.md) — convenciones de trabajo, para personas y agentes.
- [`docs/adr/`](docs/adr/) — por qué se decidió cada cosa importante.
- [`tasks/`](tasks/) — plan vigente y lista de tareas.

## Despliegue

**Automático.** Un push a `main` que pase la verificación despliega hosting,
reglas e índices y la función `onAccountDeleted` (la barrida que limpia los
datos de una cuenta borrada), y sube los source maps a Sentry.

No hay entornos de preproducción ni canales de preview: la aplicación no está
lanzada y no hay usuarios reales que proteger. El día que los haya habrá que
montarlos — ver [`docs/adr/0005`](docs/adr/0005-sin-entornos-de-preview.md).

A mano, si hace falta:

```bash
firebase deploy --only hosting                  # compila antes, vía predeploy
firebase deploy --only firestore,storage        # reglas e índices
firebase deploy --only functions --force        # la primera vez, ver abajo
```

La función tiene `retry: true`: Firebase exige `--force` la primera vez que se
crea una función con política de reintento, porque en CI no hay a quién
preguntar. Una vez creada, los despliegues de CI pasan sin él.

Un despliegue manual **no** sube source maps: el interruptor es `SENTRY_UPLOAD`
y sólo lo pone CI. Ver [`docs/adr/0004`](docs/adr/0004-despliegue-continuo.md).

## Lo que todavía no está

Con honestidad, porque afecta a quien lo use:

- **App Check sin configurar.** Es requisito antes de abrir la IA en la nube.
- **Sin recuperación de contraseña.** Quien olvide la suya se queda fuera.
- **El acceso con Google no se ha probado** de punta a punta.
- **Cuota de escritura parcial y sin alerta de facturación.** Los eventos
  tienen un tope por cuenta ([ADR 0020](docs/adr/0020-cuota-de-escritura-por-usuario.md),
  propuesto); invitaciones, ofertas por email e imágenes siguen sin límite.
- Las imágenes se sirven con una URL que lleva un token: quien la tenga accede
  sin sesión. El texto del evento sí lo protegen las reglas.
