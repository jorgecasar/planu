#!/bin/sh
# Starts the Firebase emulators listening on all interfaces (inside the container),
# keeping accounts between restarts. Firestore's `planu` database is NOT exported by
# the emulator (only `(default)` is), so re-seed after a restart: see docker/README.md.
set -eu
cd /app

# Derive the container config from the repo's own firebase.json so it never drifts:
# same rules, indexes and ports, but bound to 0.0.0.0.
node -e '
const c = JSON.parse(require("fs").readFileSync("firebase.json", "utf8"));
for (const k of Object.keys(c.emulators)) if (typeof c.emulators[k] === "object") c.emulators[k].host = "0.0.0.0";
require("fs").writeFileSync("/tmp/firebase.docker.json", JSON.stringify(c, null, 2));
'
cp /tmp/firebase.docker.json /app/firebase.docker.json

ARGS="emulators:start --only auth,firestore,storage,ui --config firebase.docker.json --project demo-planu --export-on-exit /home/node/data"
if [ -f /home/node/data/firebase-export-metadata.json ]; then
  ARGS="$ARGS --import /home/node/data"
else
  echo "No previous data to import: starting empty (it exports on clean exit)."
fi
exec npx firebase $ARGS
