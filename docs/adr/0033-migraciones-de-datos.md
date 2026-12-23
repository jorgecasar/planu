# 0033 · Migraciones de datos con registro, respaldo y rollback

- **Fecha:** 2026-12-20 · **Estado:** propuesto · **Issue:** GH-787
- **Complementa a:** [0004](0004-despliegue-continuo.md) (despliegue continuo) y [0018](0018-barrida-en-servidor-al-borrar-la-cuenta.md) (primer código de servidor con el SDK de administración).

## Contexto

Hasta ahora los cambios de forma de los datos se resolvían «al leer»: el cliente
rellena lo que falta (`allDay` por defecto, `tags` saneadas, `effectiveEnd` en
#776). Eso funciona mientras la regla nueva sea tolerante, pero #786 decide que
un evento **nunca** tiene sólo inicio, y las reglas de Firestore van a rechazar
guardarlo así: los eventos antiguos con sólo `startDate` quedarían sin poder
editarse hasta que alguien los complete. Hace falta cambiar datos existentes en
producción, de forma repetible, revisable en cada PR y reversible.

Firestore no tiene migraciones propias ni transacciones de más de 500
escrituras, y el despliegue ([0004](0004-despliegue-continuo.md)) va directo a
producción sin entorno intermedio ([0005](0005-sin-entornos-de-preview.md)).

## Decisión

1. **Ficheros numerados.** Cada migración vive en
   `apps/functions/src/migrations/NNNN-nombre.ts` (dentro de `src` para
   compartir `tsconfig`, build y tests con las funciones) y exporta
   `{ id, description, up(ctx), down(ctx) }`. El `id` es el nombre del fichero
   (`0001-complete-event-end`); el orden de aplicación es el orden de los ids.
   `migrations/index.ts` las lista: una migración que no está ahí no existe.
2. **Contrato idempotente.** `up` sólo cambia los documentos que todavía no
   cumplen la forma nueva, así que ejecutarlo dos veces no cambia nada la
   segunda. `down` restaura lo que guardó el respaldo y también es repetible.
   `up` no escribe directamente: lee con `ctx.scan(colección)` y pide cambios
   con `ctx.update(ruta, parche)`; el ejecutor decide si se escriben.
3. **Registro en `_migrations/{id}`**: `{ id, status, appliedAt, counts,
   error }`, con `status` = `applied`, `failed` o `rolled-back`. Una migración
   `applied` o `rolled-back` no se vuelve a ejecutar: para rehacer una deshecha
   se escribe otra con id nuevo. Una `failed` sí se reintenta en el siguiente
   despliegue.
4. **Respaldo antes de escribir.** Antes de cada `update`, el documento entero
   tal como estaba y la lista de campos que se tocan se guardan en
   `_migrationBackups/{migrationId}/docs/{ruta codificada}`, **en el mismo lote**
   que la escritura: o se guardan los dos o ninguno. El `down` restaura sólo esos
   campos (borrando los que no existían) y no resucita documentos borrados
   después, para no pisar lo que la persona haya editado en otros campos.
5. **Lotes de 400 operaciones** como mucho (cada documento son dos: respaldo y
   cambio), por debajo del límite de 500 de Firestore.
6. **Tres modos**, en un ejecutor puro (`runMigrations`) que sólo habla con
   puertos (`MigrationStore`, `BackupStore`, `DocReader`, `DocWriter`), con
   adaptadores de Firestore aparte:
   - `dry-run`: ejecuta los `up` pendientes contando lo que cambiaría
     (`scanned`, `changed`), sin escribir nada, ni siquiera el registro. Cada
     migración se cuenta sobre los datos actuales, sin ver el efecto de las
     anteriores pendientes.
   - `apply`: aplica las pendientes en orden y **se detiene en el primer
     fallo**, que queda como `failed` con su mensaje. `limit` acota cuántas se
     aplican en una ejecución.
   - `rollback`: ejecuta el `down` de la migración `failed`, si la hay (el
     `apply` se detiene en el primer fallo, así que es siempre la más reciente
     y puede haber dejado lotes escritos con sus copias), y si no, el de la
     **última** aplicada (por `appliedAt`); la marca `rolled-back`. Sólo una
     por ejecución; es manual.
7. **Comando.** `apps/functions/src/migrations/cli.ts`, con los scripts
   `migrate:dry`, `migrate:apply` y `migrate:rollback` del workspace de
   funciones. Usa `firebase-admin` con las credenciales por defecto de la
   aplicación (en CI, las de Workload Identity del job de despliegue; nunca
   una clave en el repositorio) y la base `planu` (`FIRESTORE_DATABASE_ID` la
   cambia). Con `FIRESTORE_EMULATOR_HOST` apunta al emulador.
8. **En el despliegue**: `dry-run` en cada PR y `apply` justo después de
   desplegar las funciones; si falla, el job queda en rojo. Como el workflow
   está sellado, el cambio de `ci.yml` lo hace el responsable a mano.
9. **Reglas.** `_migrations` y `_migrationBackups` no tienen acceso de cliente;
   sólo el SDK de administración, que ignora las reglas.
10. **Primera migración: `0001-complete-event-end`** (#786). Para cada evento
    con `startDate` y sin `endDate` (ausente o `null`): `endDate = startDate`
    si es de día completo (`allDay` ausente cuenta como día completo, igual que
    en el cliente) o `startDate + 1 h` si tiene hora. Son los mismos valores que
    `defaultEnd` (`apps/web/src/domain/event-period.ts`), que aplica el editor
    al guardar. La lectura (`effectiveEnd` en
    `apps/web/src/domain/effective-end.ts`) supone 2 h para un evento con hora y
    sólo inicio; la migración no adopta ese valor sino que escribe el fin
    explícito de 1 h del editor, de modo que un evento migrado y uno guardado
    hoy terminan igual. Tras aplicarla, esa rama de `effectiveEnd` queda sólo
    como red de seguridad para un documento que se escape a la migración.

## Alternativas consideradas

- **Seguir corrigiendo al leer.** No sirve cuando la regla de escritura se
  endurece: el documento antiguo deja de poder guardarse.
- **Exportar e importar la base** (`gcloud firestore export`) como respaldo.
  Es una copia completa y lenta, exige un bucket y no permite deshacer una sola
  migración sin pisar todo lo escrito después. Sigue siendo útil como red
  manual antes de una migración grande.
- **Una herramienta externa de migraciones.** Ninguna conocida cubre Firestore
  con respaldo por documento; el ejecutor propio son unas pocas funciones puras
  con tests.

## Consecuencias

- Cambiar la forma de los datos pasa a ser una PR con su migración, su test y
  un `dry-run` visible en la propia PR.
- Los respaldos se quedan en `_migrationBackups` tras aplicar y tras deshacer;
  borrarlos es manual cuando ya no se quiera volver atrás. Contienen datos
  personales (eventos): el borrado de cuenta **no** los barre todavía.
- El ejecutor no se protege de dos ejecuciones a la vez: lo evita el grupo de
  concurrencia `deploy-production` del job de despliegue.
- Las fechas se leen como `Date`: una marca de tiempo con nanosegundos pierde
  precisión por debajo del milisegundo al pasar por el respaldo.
- El `dry-run` en PRs necesita leer producción; lo hace una cuenta de servicio
  de sólo lectura, y en PRs desde forks (sin token OIDC) no se ejecuta.

## Preguntas abiertas

1. Cuenta de servicio de sólo lectura para el `dry-run` de las PRs: crearla y
   limitar el proveedor de Workload Identity a ella.
2. Retención de los respaldos y si el borrado de cuenta debe barrerlos.
