# Local, self-contained deployment of planu: Vite dev server + Firebase emulators.
# The app only talks to the emulators in dev mode (import.meta.env.DEV), so there is
# no production-like static image: nothing here touches the real Firebase project.
FROM node:24-trixie-slim

# The Firestore emulator needs a JRE (>= 21 for firebase-tools 15).
RUN apt-get update \
 && apt-get install -y --no-install-recommends openjdk-21-jre-headless ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*

# /app is created by root and handed to node, so the result does not depend on the builder
WORKDIR /app
RUN chown node:node /app
USER node
ENV HOME=/home/node \
    FIREBASE_TELEMETRY_COLLECTION_ENABLED=false \
    npm_config_update_notifier=false

# Dependencies first (cache layer). Every workspace manifest must be present for `npm ci`.
COPY --chown=node:node package.json package-lock.json ./
COPY --chown=node:node apps/web/package.json apps/web/
COPY --chown=node:node apps/functions/package.json apps/functions/
RUN npm ci --ignore-scripts

# Download the emulator binaries at build time so the first start needs no internet.
COPY --chown=node:node .firebaserc firebase.json firestore.rules firestore.indexes.json storage.rules ./
RUN npx firebase setup:emulators:firestore && npx firebase setup:emulators:ui \
 && npx firebase emulators:exec --only storage --project demo-planu 'true'   # starting it once downloads the Storage rules runtime

COPY --chown=node:node . .
RUN mkdir -p /home/node/data

EXPOSE 3000 4001 8181 9099 9199
CMD ["npm", "run", "dev"]
