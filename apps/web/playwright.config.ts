import { defineConfig, devices } from "@playwright/test";
import firebaseE2e from "../../firebase.e2e.json" with { type: "json" };
import { API_KEY } from "./e2e/verified-account.js";

// Not the dev server's 3000: the suite starts its own app and emulators.
const APP_PORT = Number(process.env["PORT"]) || 3200;
const OFFLINE_PORT = 4174;

const { emulators } = firebaseE2e;
const APP_ENV = {
	VITE_EMULATOR_AUTH_PORT: String(emulators.auth.port),
	VITE_EMULATOR_FIRESTORE_PORT: String(emulators.firestore.port),
	VITE_EMULATOR_STORAGE_PORT: String(emulators.storage.port),
	VITE_EMULATOR_FUNCTIONS_PORT: String(emulators.functions.port),
	// Fake: a spec that calls a function answers the token exchange itself.
	VITE_APP_CHECK_SITE_KEY: "e2e-fake-site-key",
	VITE_FIREBASE_API_KEY: API_KEY,
	VITE_FIREBASE_AUTH_DOMAIN: "demo-planu.firebaseapp.com",
	VITE_FIREBASE_PROJECT_ID: "demo-planu",
	VITE_FIREBASE_STORAGE_BUCKET: "demo-planu.firebasestorage.app",
	VITE_FIREBASE_MESSAGING_SENDER_ID: "000000000000",
	VITE_FIREBASE_APP_ID: "1:000000000000:web:0000000000000000000000",
	VITE_AI_CLOUD_FALLBACK: "false",
};

export default defineConfig({
	testDir: "./e2e",
	// One worker, in order. Every test wipes the emulators before it starts
	// (see e2e/fixtures.ts) so it begins from a known state, and that wipe
	// would erase the data of a test running in another worker at the same
	// time. Determinism costs the parallelism; the flakes it replaces cost more.
	fullyParallel: false,
	workers: 1,
	forbidOnly: !!process.env["CI"],
	// No retries, not even in CI: a test that fails and passes on retry
	// counts as "flaky" to Playwright, not "failed", and exits 0 — the
	// pipeline AGENTS.md calls worse than no test at all. Kept even though
	// `test:e2e` isn't in `.github/workflows/ci.yml` right now (see below):
	// this is what makes `npm run test:e2e` trustworthy for local runs, and
	// what it needs to still be if this suite ever goes back into CI. See
	// docs/spec-ci-e2e-reliability.md.
	retries: 0,
	// Playwright's 30s/5s defaults, not raised: doubling both to 60s/10s was
	// tried against real CI contention (`nproc` = 2 on the runner, `vmstat`
	// measured genuine CPU pressure) and only took a failure count from
	// 8-10 down to 6 — with those 6 still burning the full 60s on a click
	// that resolves in under a second locally, more consistent with an
	// unbounded hang than bounded contention. `test:e2e` came out of
	// `.github/workflows/ci.yml` instead of raising the timeout further; the
	// defaults are what every local run in this investigation actually
	// needed. If e2e goes back into CI, start from 60s/10s with the
	// evidence in docs/spec-ci-e2e-reliability.md rather than guessing again.
	reporter: "list",
	use: {
		baseURL: `http://localhost:${APP_PORT}`,
		trace: "on-first-retry",
	},
	projects: [
		{
			name: "chromium",
			testIgnore: "**/offline/**",
			use: { ...devices["Desktop Chrome"] },
		},
		{
			// The service worker only exists in a production build, so these specs
			// run against one (the second web server below), not the dev server.
			name: "offline",
			testMatch: "**/offline/**/*.spec.ts",
			use: {
				...devices["Desktop Chrome"],
				baseURL: `http://localhost:${OFFLINE_PORT}`,
			},
		},
	],
	webServer: [
		{
			// First, because the app servers below need them. No URL to probe: only
			// this line says all of them are up. A busy port makes it exit, so a
			// running emulator is never reused (and never wiped). The functions
			// emulator serves the compiled code, hence the build.
			command:
				"npm run build --workspace @planu/functions && firebase emulators:start --config ../../firebase.e2e.json --project demo-planu --only auth,firestore,storage,functions",
			wait: { stdout: /All emulators ready/ },
			// SIGINT lets the CLI stop its Java children; a kill would orphan them.
			gracefulShutdown: { signal: "SIGINT", timeout: 10_000 },
			timeout: 120_000,
		},
		{
			command: "npm run dev",
			// Not the root: that is reserved for the landing and serves nothing yet,
			// so Playwright would wait for a 404 until it timed out and report it as
			// "the server never started".
			url: `http://localhost:${APP_PORT}/app`,
			// Never a running `npm run dev`: it talks to the manual-testing emulators.
			reuseExistingServer: false,
			env: { ...APP_ENV, PORT: String(APP_PORT) },
		},
		{
			// A production build wired to the emulators, served as it is deployed
			// (`serve-dist.js` routes /app like the hosting rewrite). The flag is
			// only ever set here: an arch test keeps it out of the deploy.
			command: `npx vite build --outDir dist/e2e-offline && DIST_DIR=dist/e2e-offline node ../../scripts/serve-dist.js ${OFFLINE_PORT}`,
			url: `http://localhost:${OFFLINE_PORT}/app`,
			reuseExistingServer: false,
			timeout: 240_000,
			env: { ...APP_ENV, VITE_USE_EMULATORS: "true" },
		},
	],
});
