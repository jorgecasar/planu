import { describe, expect, test } from "vitest";

const MODULE = "../../../../scripts/production-smoke.js";
const FAKE_ACCOUNT_CRED = "MARKER_CRED_HU1481";
const WORKFLOW = "../../../../.github/workflows/production-smoke.yml?raw";

interface SmokeRouteRequest {
	readonly url: () => string;
}

interface SmokeRoute {
	readonly request: () => SmokeRouteRequest;
	readonly abort: () => Promise<void>;
	readonly continue: () => Promise<void>;
}

type RoutePattern = string | RegExp | ((url: URL) => boolean);

interface SmokePage {
	readonly route: (
		pattern: RoutePattern,
		handler: (route: SmokeRoute) => Promise<void> | void,
	) => Promise<void>;
	readonly on: (event: "pageerror", listener: (error: Error) => void) => void;
	readonly goto: (
		url: string,
	) => Promise<{ readonly ok: () => boolean } | null>;
	readonly isLandingVisible: () => Promise<boolean>;
	readonly isSignInVisible: () => Promise<boolean>;
	readonly close: () => Promise<void>;
}

interface SmokeBrowserDriver {
	readonly openPage: () => Promise<SmokePage>;
}

interface SmokeCheckResult {
	readonly ok: boolean;
	readonly attempts: number;
	readonly reason?: string;
}

interface IncidentIssue {
	readonly number: number;
	readonly state: "open" | "closed";
	readonly labels: readonly string[];
	readonly author?: string;
	readonly body?: string;
}

interface GitHubIncidentClient {
	readonly listIncidents: () => Promise<readonly IncidentIssue[]>;
	readonly createIssue: (input: {
		readonly title: string;
		readonly body: string;
		readonly labels: readonly string[];
	}) => Promise<{ readonly number: number }>;
	readonly reopenIssue: (issueNumber: number, body: string) => Promise<void>;
	readonly closeIssue: (issueNumber: number, comment: string) => Promise<void>;
}

interface SyncIncidentResult {
	readonly action: "created" | "reopened" | "kept" | "closed" | "noop";
	readonly issueNumber?: number;
}

interface ProductionSmokeRunResult {
	readonly ok: boolean;
	readonly exitCode: number;
}

interface ProductionSmokeModule {
	readonly isTrackingUrl: (url: URL) => boolean;
	readonly isFirestoreWriteUrl: (url: URL) => boolean;
	readonly mergedPrsFromCommits: (
		messages: readonly string[],
	) => readonly { readonly number: number; readonly title: string }[];
	readonly runAnonymousSmokeCheck: (options?: {
		readonly browser?: SmokeBrowserDriver;
		readonly baseUrl?: string;
		readonly maxAttempts?: number;
	}) => Promise<SmokeCheckResult>;
	readonly runSignedInSmokeCheck: (options?: {
		readonly browser?: SmokeBrowserDriver;
		readonly baseUrl?: string;
		readonly email?: string;
		readonly password?: string;
		readonly planTitle?: string;
		readonly maxAttempts?: number;
	}) => Promise<SmokeCheckResult>;
	readonly incidenteLabels: () => readonly string[];
	readonly buildIncidenteBody: (input: {
		readonly detectedAt: string;
		readonly mergedPrs: readonly {
			readonly number: number;
			readonly title: string;
		}[];
	}) => string;
	readonly shouldCloseIncident: (input: {
		readonly open: boolean;
		readonly ok: boolean;
	}) => boolean;
	readonly retry: <T>(
		task: () => Promise<T>,
		options?: { readonly maxAttempts?: number },
	) => Promise<T>;
	readonly syncIncidentCard: (input: {
		readonly ok: boolean;
		readonly now: string;
		readonly mergedPrs: readonly {
			readonly number: number;
			readonly title: string;
		}[];
		readonly client: GitHubIncidentClient;
	}) => Promise<SyncIncidentResult>;
	readonly runProductionSmoke: (options: {
		readonly check: () => Promise<SmokeCheckResult>;
		readonly client: GitHubIncidentClient;
		readonly now: string;
		readonly mergedPrs: readonly {
			readonly number: number;
			readonly title: string;
		}[];
	}) => Promise<ProductionSmokeRunResult>;
}

function matchesRoutePattern(pattern: RoutePattern, rawUrl: string): boolean {
	if (typeof pattern === "function") {
		return pattern(new URL(rawUrl));
	}
	if (pattern instanceof RegExp) {
		return pattern.test(rawUrl);
	}
	if (pattern === "**/*" || pattern === "*") {
		return true;
	}
	const escaped = pattern
		.replace(/[.+?^${}()|[\]\\]/g, "\\$&")
		.replace(/\*+/g, ".*");
	return new RegExp(`^${escaped}$`).test(rawUrl);
}

interface FakePageConfig {
	readonly landingVisible?: boolean;
	readonly signInVisible?: boolean;
	readonly pageError?: Error;
	readonly outgoingUrls?: readonly string[];
}

function createFakeBrowser(attemptsConfig: readonly FakePageConfig[]): {
	readonly browser: SmokeBrowserDriver;
	readonly abortedUrls: string[];
	readonly allowedUrls: string[];
	readonly visitedUrls: string[];
} {
	const abortedUrls: string[] = [];
	const allowedUrls: string[] = [];
	const visitedUrls: string[] = [];
	let openCount = 0;

	const browser: SmokeBrowserDriver = {
		openPage: async () => {
			const config =
				attemptsConfig[Math.min(openCount, attemptsConfig.length - 1)] ?? {};
			openCount += 1;

			const routes: {
				readonly pattern: RoutePattern;
				readonly handler: (route: SmokeRoute) => Promise<void> | void;
			}[] = [];
			const errorListeners: ((error: Error) => void)[] = [];

			return {
				route: async (pattern, handler) => {
					routes.push({ pattern, handler });
				},
				on: (_event, listener) => {
					errorListeners.push(listener);
				},
				goto: async (url) => {
					visitedUrls.push(url);
					for (const outgoing of config.outgoingUrls ?? []) {
						let handled = false;
						let aborted = false;
						for (const entry of routes) {
							if (!matchesRoutePattern(entry.pattern, outgoing)) continue;
							await entry.handler({
								request: () => ({ url: () => outgoing }),
								abort: async () => {
									handled = true;
									aborted = true;
								},
								continue: async () => {
									handled = true;
								},
							});
							if (handled) break;
						}
						if (aborted) {
							abortedUrls.push(outgoing);
						} else {
							allowedUrls.push(outgoing);
						}
					}
					if (config.pageError) {
						for (const listener of errorListeners) {
							listener(config.pageError);
						}
					}
					return { ok: () => true };
				},
				isLandingVisible: async () => config.landingVisible ?? true,
				isSignInVisible: async () => config.signInVisible ?? true,
				close: async () => {},
			};
		},
	};

	return { browser, abortedUrls, allowedUrls, visitedUrls };
}

function createFakeGitHubClient(initialIssues: readonly IncidentIssue[]): {
	readonly client: GitHubIncidentClient;
	readonly created: {
		readonly title: string;
		readonly body: string;
		readonly labels: readonly string[];
	}[];
	readonly reopened: {
		readonly issueNumber: number;
		readonly body: string;
	}[];
	readonly closed: {
		readonly issueNumber: number;
		readonly comment: string;
	}[];
} {
	const created: {
		readonly title: string;
		readonly body: string;
		readonly labels: readonly string[];
	}[] = [];
	const reopened: { readonly issueNumber: number; readonly body: string }[] =
		[];
	const closed: { readonly issueNumber: number; readonly comment: string }[] =
		[];

	const client: GitHubIncidentClient = {
		listIncidents: async () => initialIssues,
		createIssue: async (input) => {
			created.push(input);
			return { number: 901 };
		},
		reopenIssue: async (issueNumber, body) => {
			reopened.push({ issueNumber, body });
		},
		closeIssue: async (issueNumber, comment) => {
			closed.push({ issueNumber, comment });
		},
	};

	return { client, created, reopened, closed };
}

describe("comprobación de humo de producción sin sesión (HU-1481)", () => {
	test("el flujo es propio (no se edita ci.yml): workflow_run tras el despliegue de main y ejecución manual", async () => {
		const mod = (await import(/* @vite-ignore */ WORKFLOW).catch(
			() => ({}),
		)) as { readonly default: string };
		expect(mod).toHaveProperty("default");
		const { default: yml } = mod;
		expect(typeof yml).toBe("string");
		// Standalone workflow, not an edit to ci.yml.
		expect(yml).not.toBe("");
		// Triggered when CI finishes (main deploy).
		expect(yml).toMatch(/workflow_run/);
		expect(yml).toMatch(/workflows:/);
		expect(yml).toMatch(/CI/);
		// Only runs after a successful deploy job.
		expect(yml).toMatch(/deploy/);
		// Can also be triggered on demand.
		expect(yml).toMatch(/workflow_dispatch/);
		// Runs the smoke check without swallowing failures.
		expect(yml).toMatch(/production-smoke/);
		expect(yml).not.toMatch(/continue-on-error:\s*true/);
		expect(yml).not.toMatch(/production-smoke[^\n]*\|\|\s*true/);
	});

	test("passes when landing and sign-in screen render without uncaught errors", async () => {
		const smoke = (await import(/* @vite-ignore */ MODULE).catch(
			() => ({}),
		)) as ProductionSmokeModule;
		expect(smoke).toHaveProperty("runAnonymousSmokeCheck");
		const { browser, visitedUrls } = createFakeBrowser([
			{ landingVisible: true, signInVisible: true },
		]);

		const result = await smoke.runAnonymousSmokeCheck({
			browser,
			baseUrl: "https://planu.app",
			maxAttempts: 2,
		});

		expect(result.ok).toBe(true);
		expect(result.attempts).toBe(1);
		expect(visitedUrls.length).toBeGreaterThanOrEqual(2);
	});

	test("fails when the landing does not render", async () => {
		const smoke = (await import(/* @vite-ignore */ MODULE).catch(
			() => ({}),
		)) as ProductionSmokeModule;
		expect(smoke).toHaveProperty("runAnonymousSmokeCheck");
		const { browser } = createFakeBrowser([
			{ landingVisible: false, signInVisible: true },
		]);

		const result = await smoke.runAnonymousSmokeCheck({
			browser,
			baseUrl: "https://planu.app",
			maxAttempts: 2,
		});

		expect(result.ok).toBe(false);
		expect(result.attempts).toBe(2);
	});

	test("fails when the sign-in screen does not render", async () => {
		const smoke = (await import(/* @vite-ignore */ MODULE).catch(
			() => ({}),
		)) as ProductionSmokeModule;
		expect(smoke).toHaveProperty("runAnonymousSmokeCheck");
		const { browser } = createFakeBrowser([
			{ landingVisible: true, signInVisible: false },
		]);

		const result = await smoke.runAnonymousSmokeCheck({
			browser,
			baseUrl: "https://planu.app",
			maxAttempts: 2,
		});

		expect(result.ok).toBe(false);
		expect(result.attempts).toBe(2);
	});

	test("fails when the page throws an uncaught error", async () => {
		const smoke = (await import(/* @vite-ignore */ MODULE).catch(
			() => ({}),
		)) as ProductionSmokeModule;
		expect(smoke).toHaveProperty("runAnonymousSmokeCheck");
		const { browser } = createFakeBrowser([
			{
				landingVisible: true,
				signInVisible: true,
				pageError: new Error("MARKER_UNCAUGHT_ERROR_HU1481"),
			},
		]);

		const result = await smoke.runAnonymousSmokeCheck({
			browser,
			baseUrl: "https://planu.app",
			maxAttempts: 2,
		});

		expect(result.ok).toBe(false);
		expect(result.attempts).toBe(2);
	});

	test("retries a transient browser failure before counting it", async () => {
		const smoke = (await import(/* @vite-ignore */ MODULE).catch(
			() => ({}),
		)) as ProductionSmokeModule;
		expect(smoke).toHaveProperty("runAnonymousSmokeCheck");
		const { browser } = createFakeBrowser([
			{ landingVisible: false, signInVisible: true },
			{ landingVisible: true, signInVisible: true },
		]);

		const result = await smoke.runAnonymousSmokeCheck({
			browser,
			baseUrl: "https://planu.app",
			maxAttempts: 2,
		});

		expect(result.ok).toBe(true);
		expect(result.attempts).toBe(2);
	});

	test("blocks requests to Sentry and analytics without blocking the app", async () => {
		const smoke = (await import(/* @vite-ignore */ MODULE).catch(
			() => ({}),
		)) as ProductionSmokeModule;
		expect(smoke).toHaveProperty("runAnonymousSmokeCheck");
		const sentryUrl = "https://o123456.ingest.sentry.io/api/1/envelope/";
		const gaUrl = "https://www.google-analytics.com/g/collect?v=2";
		const gtmUrl = "https://www.googletagmanager.com/gtag/js?id=G-MARKER";
		const appUrl = "https://planu.app/app";
		const { browser, abortedUrls, allowedUrls } = createFakeBrowser([
			{
				landingVisible: true,
				signInVisible: true,
				outgoingUrls: [sentryUrl, gaUrl, gtmUrl, appUrl],
			},
		]);

		const result = await smoke.runAnonymousSmokeCheck({
			browser,
			baseUrl: "https://planu.app",
			maxAttempts: 1,
		});

		expect(result.ok).toBe(true);
		expect(abortedUrls).toContain(sentryUrl);
		expect(abortedUrls).toContain(gaUrl);
		expect(abortedUrls).toContain(gtmUrl);
		expect(allowedUrls).toContain(appUrl);
	});

	test("la tarjeta lleva las etiquetas prio:1 e incidente", async () => {
		const smoke = (await import(/* @vite-ignore */ MODULE).catch(
			() => ({}),
		)) as ProductionSmokeModule;
		expect(smoke).toHaveProperty("incidenteLabels");
		expect(typeof smoke.incidenteLabels).toBe("function");
		expect(smoke.incidenteLabels()).toEqual(["prio:1", "incidente"]);
	});

	test("el bloque Incidente lleva la hora de detección y los PRs fusionados", async () => {
		const smoke = (await import(/* @vite-ignore */ MODULE).catch(
			() => ({}),
		)) as ProductionSmokeModule;
		expect(smoke).toHaveProperty("buildIncidenteBody");
		const body = smoke.buildIncidenteBody({
			detectedAt: "MARKER_DETECTED_AT_HU1481",
			mergedPrs: [
				{ number: 42, title: "MARKER_PR_TITLE_HU1481" },
				{ number: 43, title: "MARKER_PR_TITLE_HU1481_B" },
			],
		});
		expect(typeof body).toBe("string");
		expect(body).toContain("## Incidente");
		expect(body).toContain("MARKER_DETECTED_AT_HU1481");
		expect(body).toContain("MARKER_PR_TITLE_HU1481");
		expect(body).toContain("MARKER_PR_TITLE_HU1481_B");
		expect(body).toContain("42");
		expect(body).toContain("43");
	});

	test("se cierra la tarjeta cuando la comprobación vuelve a pasar", async () => {
		const smoke = (await import(/* @vite-ignore */ MODULE).catch(
			() => ({}),
		)) as ProductionSmokeModule;
		expect(smoke).toHaveProperty("shouldCloseIncident");
		expect(smoke.shouldCloseIncident({ open: true, ok: true })).toBe(true);
		expect(smoke.shouldCloseIncident({ open: false, ok: true })).toBe(false);
		expect(smoke.shouldCloseIncident({ open: true, ok: false })).toBe(false);
	});

	test("reintenta una tarea asíncrona antes de contar el fallo", async () => {
		const smoke = (await import(/* @vite-ignore */ MODULE).catch(
			() => ({}),
		)) as ProductionSmokeModule;
		expect(smoke).toHaveProperty("retry");
		expect(typeof smoke.retry).toBe("function");

		let attempts = 0;
		const result = await smoke.retry(
			async () => {
				attempts += 1;
				if (attempts < 3) throw new Error("MARKER_TRANSIENT_HU1481");
				return "MARKER_OK_HU1481";
			},
			{ maxAttempts: 3 },
		);
		expect(result).toBe("MARKER_OK_HU1481");
		expect(attempts).toBe(3);

		attempts = 0;
		await expect(
			smoke.retry(
				async () => {
					attempts += 1;
					throw new Error("MARKER_PERSISTENT_HU1481");
				},
				{ maxAttempts: 3 },
			),
		).rejects.toThrow("MARKER_PERSISTENT_HU1481");
		expect(attempts).toBe(3);
	});

	test("creates one incident card when a failure happens and none exists", async () => {
		const smoke = (await import(/* @vite-ignore */ MODULE).catch(
			() => ({}),
		)) as ProductionSmokeModule;
		expect(smoke).toHaveProperty("syncIncidentCard");
		const { client, created, reopened, closed } = createFakeGitHubClient([]);

		const result = await smoke.syncIncidentCard({
			ok: false,
			now: "MARKER_DETECTED_AT_HU1481",
			mergedPrs: [{ number: 101, title: "MARKER_PR_HU1481" }],
			client,
		});

		expect(result.action).toBe("created");
		expect(created).toHaveLength(1);
		expect(created[0]?.labels).toEqual(["prio:1", "incidente"]);
		expect(created[0]?.body).toContain("## Incidente");
		expect(created[0]?.body).toContain("MARKER_DETECTED_AT_HU1481");
		expect(created[0]?.body).toContain("MARKER_PR_HU1481");
		expect(reopened).toHaveLength(0);
		expect(closed).toHaveLength(0);
	});

	test("reopens an existing closed incident card on failure instead of creating a duplicate", async () => {
		const smoke = (await import(/* @vite-ignore */ MODULE).catch(
			() => ({}),
		)) as ProductionSmokeModule;
		expect(smoke).toHaveProperty("syncIncidentCard");
		expect(smoke).toHaveProperty("buildIncidenteBody");
		const ownBody = smoke.buildIncidenteBody({
			detectedAt: "MARKER_PREV_CLOSED_HU1481",
			mergedPrs: [],
		});
		const { client, created, reopened, closed } = createFakeGitHubClient([
			{
				number: 77,
				state: "closed",
				labels: ["prio:1", "incidente"],
				author: "github-actions[bot]",
				body: ownBody,
			},
		]);

		const result = await smoke.syncIncidentCard({
			ok: false,
			now: "MARKER_REOPENED_AT_HU1481",
			mergedPrs: [{ number: 102, title: "MARKER_PR_REOPEN_HU1481" }],
			client,
		});

		expect(result.action).toBe("reopened");
		expect(result.issueNumber).toBe(77);
		expect(reopened).toHaveLength(1);
		expect(reopened[0]?.issueNumber).toBe(77);
		expect(reopened[0]?.body).toContain("## Incidente");
		expect(reopened[0]?.body).toContain("MARKER_REOPENED_AT_HU1481");
		expect(created).toHaveLength(0);
		expect(closed).toHaveLength(0);
	});

	test("leaves an already open incident card as is on repeated failure", async () => {
		const smoke = (await import(/* @vite-ignore */ MODULE).catch(
			() => ({}),
		)) as ProductionSmokeModule;
		expect(smoke).toHaveProperty("syncIncidentCard");
		expect(smoke).toHaveProperty("buildIncidenteBody");
		const ownBody = smoke.buildIncidenteBody({
			detectedAt: "MARKER_PREV_OPEN_HU1481",
			mergedPrs: [],
		});
		const { client, created, reopened, closed } = createFakeGitHubClient([
			{
				number: 88,
				state: "open",
				labels: ["prio:1", "incidente"],
				author: "github-actions[bot]",
				body: ownBody,
			},
		]);

		const result = await smoke.syncIncidentCard({
			ok: false,
			now: "MARKER_STILL_FAILING_HU1481",
			mergedPrs: [],
			client,
		});

		expect(result.action).toBe("kept");
		expect(result.issueNumber).toBe(88);
		expect(created).toHaveLength(0);
		expect(reopened).toHaveLength(0);
		expect(closed).toHaveLength(0);
	});

	test("closes an open incident card with the fix time when the check passes again", async () => {
		const smoke = (await import(/* @vite-ignore */ MODULE).catch(
			() => ({}),
		)) as ProductionSmokeModule;
		expect(smoke).toHaveProperty("syncIncidentCard");
		expect(smoke).toHaveProperty("buildIncidenteBody");
		const ownBody = smoke.buildIncidenteBody({
			detectedAt: "MARKER_PREV_OPEN_HU1481",
			mergedPrs: [],
		});
		const { client, created, reopened, closed } = createFakeGitHubClient([
			{
				number: 88,
				state: "open",
				labels: ["prio:1", "incidente"],
				author: "github-actions[bot]",
				body: ownBody,
			},
		]);

		const result = await smoke.syncIncidentCard({
			ok: true,
			now: "MARKER_FIXED_AT_HU1481",
			mergedPrs: [],
			client,
		});

		expect(result.action).toBe("closed");
		expect(result.issueNumber).toBe(88);
		expect(closed).toHaveLength(1);
		expect(closed[0]?.issueNumber).toBe(88);
		expect(closed[0]?.comment).toContain("MARKER_FIXED_AT_HU1481");
		expect(created).toHaveLength(0);
		expect(reopened).toHaveLength(0);
	});

	test("fails the run with a non-zero exit code when a check is deliberately broken", async () => {
		const smoke = (await import(/* @vite-ignore */ MODULE).catch(
			() => ({}),
		)) as ProductionSmokeModule;
		expect(smoke).toHaveProperty("runProductionSmoke");
		const { client, created } = createFakeGitHubClient([]);

		const failedRun = await smoke.runProductionSmoke({
			check: async () => ({
				ok: false,
				attempts: 2,
				reason: "MARKER_BROKEN_CHECK_HU1481",
			}),
			client,
			now: "MARKER_BROKEN_AT_HU1481",
			mergedPrs: [{ number: 103, title: "MARKER_BROKEN_PR_HU1481" }],
		});

		expect(failedRun.ok).toBe(false);
		expect(failedRun.exitCode).not.toBe(0);
		expect(created).toHaveLength(1);

		const passingRun = await smoke.runProductionSmoke({
			check: async () => ({ ok: true, attempts: 1 }),
			client: createFakeGitHubClient([]).client,
			now: "MARKER_HEALTHY_AT_HU1481",
			mergedPrs: [],
		});

		expect(passingRun.ok).toBe(true);
		expect(passingRun.exitCode).toBe(0);
	});

	test("isTrackingUrl identifies Sentry, analytics and Firebase logging hosts only", async () => {
		const smoke = (await import(/* @vite-ignore */ MODULE).catch(
			() => ({}),
		)) as ProductionSmokeModule;
		expect(smoke).toHaveProperty("isTrackingUrl");
		expect(
			smoke.isTrackingUrl(
				new URL("https://o123456.ingest.sentry.io/api/1/envelope/"),
			),
		).toBe(true);
		expect(
			smoke.isTrackingUrl(
				new URL("https://www.google-analytics.com/g/collect?v=2"),
			),
		).toBe(true);
		expect(
			smoke.isTrackingUrl(
				new URL("https://www.googletagmanager.com/gtag/js?id=G-MARKER"),
			),
		).toBe(true);
		expect(
			smoke.isTrackingUrl(new URL("https://analytics.google.com/g/collect")),
		).toBe(true);
		expect(
			smoke.isTrackingUrl(
				new URL(
					"https://firebaselogging-pa.googleapis.com/v1/firelog/legacy/batchlog",
				),
			),
		).toBe(true);
		expect(smoke.isTrackingUrl(new URL("https://planu.app/app"))).toBe(false);
		expect(
			smoke.isTrackingUrl(
				new URL(
					"https://firestore.googleapis.com/v1/projects/planu-app/databases/planu/documents:runQuery",
				),
			),
		).toBe(false);
	});

	test("mergedPrsFromCommits extracts squash-merge PR numbers and titles", async () => {
		const smoke = (await import(/* @vite-ignore */ MODULE).catch(
			() => ({}),
		)) as ProductionSmokeModule;
		expect(smoke).toHaveProperty("mergedPrsFromCommits");
		expect(
			smoke.mergedPrsFromCommits([
				"feat: MARKER_ONE_HU1481 (#120)\n\nDetailed body line",
				"chore: MARKER_NO_PR_HU1481",
				"fix: MARKER_TWO_HU1481 (#121)",
			]),
		).toEqual([
			{ number: 120, title: "feat: MARKER_ONE_HU1481 (#120)" },
			{ number: 121, title: "fix: MARKER_TWO_HU1481 (#121)" },
		]);
		expect(smoke.mergedPrsFromCommits([])).toEqual([]);
	});

	test("blocks Firestore SDK write channels, :commit and :batchWrite without blocking reads", async () => {
		const smoke = (await import(/* @vite-ignore */ MODULE).catch(
			() => ({}),
		)) as ProductionSmokeModule;
		expect(smoke).toHaveProperty("isFirestoreWriteUrl");

		// Firestore writes must be blocked.
		expect(
			smoke.isFirestoreWriteUrl(
				new URL(
					"https://firestore.googleapis.com/google.firestore.v1.Firestore/Write/channel?database=projects%2Fplanu-app%2Fdatabases%2Fplanu",
				),
			),
		).toBe(true);
		expect(
			smoke.isFirestoreWriteUrl(
				new URL(
					"https://firestore.googleapis.com/v1/projects/planu-app/databases/planu/documents:commit",
				),
			),
		).toBe(true);
		expect(
			smoke.isFirestoreWriteUrl(
				new URL(
					"https://firestore.googleapis.com/v1/projects/planu-app/databases/planu/documents:batchWrite",
				),
			),
		).toBe(true);

		// Firestore reads and non-Firestore hosts must not be blocked.
		expect(
			smoke.isFirestoreWriteUrl(
				new URL(
					"https://firestore.googleapis.com/google.firestore.v1.Firestore/Listen/channel?database=projects%2Fplanu-app%2Fdatabases%2Fplanu",
				),
			),
		).toBe(false);
		expect(
			smoke.isFirestoreWriteUrl(
				new URL(
					"https://firestore.googleapis.com/v1/projects/planu-app/databases/planu/documents:runQuery",
				),
			),
		).toBe(false);
		expect(
			smoke.isFirestoreWriteUrl(
				new URL(
					"https://firestore.googleapis.com/v1/projects/planu-app/databases/planu/documents:batchGet",
				),
			),
		).toBe(false);
		expect(
			smoke.isFirestoreWriteUrl(
				new URL(
					"https://planu.app/google.firestore.v1.Firestore/Write/channel",
				),
			),
		).toBe(false);
	});

	test("buildIncidenteBody embeds a hidden HTML marker to identify the bot's own card", async () => {
		const smoke = (await import(/* @vite-ignore */ MODULE).catch(
			() => ({}),
		)) as ProductionSmokeModule;
		expect(smoke).toHaveProperty("buildIncidenteBody");
		const body = smoke.buildIncidenteBody({
			detectedAt: "MARKER_HIDDEN_MARKER_HU1481",
			mergedPrs: [],
		});
		expect(body).toMatch(/<!--[\s\S]+?-->/);
	});

	test("never closes, reopens or overwrites a human-made incidente issue", async () => {
		const smoke = (await import(/* @vite-ignore */ MODULE).catch(
			() => ({}),
		)) as ProductionSmokeModule;
		expect(smoke).toHaveProperty("syncIncidentCard");
		expect(smoke).toHaveProperty("buildIncidenteBody");
		const ownBody = smoke.buildIncidenteBody({
			detectedAt: "MARKER_OWN_BODY_HU1481",
			mergedPrs: [],
		});

		// Passing run ignores an open human-made incidente issue (never closes it).
		const humanOpen = createFakeGitHubClient([
			{
				number: 301,
				state: "open",
				labels: ["prio:1", "incidente"],
				author: "MARKER_HUMAN_AUTHOR_HU1481",
				body: "MARKER_HUMAN_INCIDENT_HU1481",
			},
		]);
		const passWithHumanOpen = await smoke.syncIncidentCard({
			ok: true,
			now: "MARKER_FIXED_HUMAN_HU1481",
			mergedPrs: [],
			client: humanOpen.client,
		});
		expect(passWithHumanOpen.action).toBe("noop");
		expect(humanOpen.closed).toHaveLength(0);

		// Failing run ignores a closed human-made incidente issue (creates its own, never reopens).
		const humanClosed = createFakeGitHubClient([
			{
				number: 302,
				state: "closed",
				labels: ["prio:1", "incidente"],
				author: "MARKER_HUMAN_AUTHOR_HU1481",
				body: "MARKER_HUMAN_CLOSED_HU1481",
			},
		]);
		const failWithHumanClosed = await smoke.syncIncidentCard({
			ok: false,
			now: "MARKER_FAIL_HUMAN_CLOSED_HU1481",
			mergedPrs: [],
			client: humanClosed.client,
		});
		expect(failWithHumanClosed.action).toBe("created");
		expect(humanClosed.reopened).toHaveLength(0);
		expect(humanClosed.created).toHaveLength(1);

		// Bot-authored issue without the hidden marker is not treated as the smoke card.
		const botNoMarker = createFakeGitHubClient([
			{
				number: 303,
				state: "open",
				labels: ["prio:1", "incidente"],
				author: "github-actions[bot]",
				body: "MARKER_BOT_WITHOUT_MARKER_HU1481",
			},
		]);
		const passWithBotNoMarker = await smoke.syncIncidentCard({
			ok: true,
			now: "MARKER_FIXED_NO_MARKER_HU1481",
			mergedPrs: [],
			client: botNoMarker.client,
		});
		expect(passWithBotNoMarker.action).toBe("noop");
		expect(botNoMarker.closed).toHaveLength(0);

		// Human-authored issue that happens to contain the marker is still not touched.
		const humanWithMarker = createFakeGitHubClient([
			{
				number: 304,
				state: "open",
				labels: ["prio:1", "incidente"],
				author: "MARKER_HUMAN_AUTHOR_HU1481",
				body: ownBody,
			},
		]);
		const passWithHumanMarker = await smoke.syncIncidentCard({
			ok: true,
			now: "MARKER_FIXED_HUMAN_MARKER_HU1481",
			mergedPrs: [],
			client: humanWithMarker.client,
		});
		expect(passWithHumanMarker.action).toBe("noop");
		expect(humanWithMarker.closed).toHaveLength(0);
	});

	test("workflow uses SITE_URL, production-check env, scoped E2E_PROD secrets, persist-credentials false, and allows failed CI with succeeded deploy", async () => {
		const mod = (await import(/* @vite-ignore */ WORKFLOW).catch(
			() => ({}),
		)) as { readonly default: string };
		expect(mod).toHaveProperty("default");
		const { default: yml } = mod;
		const uncommented = yml
			.split("\n")
			.filter((line) => !/^\s*#/.test(line))
			.join("\n");

		expect(uncommented).toMatch(/vars\.SITE_URL/);
		expect(uncommented).toMatch(/environment:\s*production-check\b/);
		expect(uncommented).toMatch(/secrets\.E2E_PROD_EMAIL/);
		expect(uncommented).toMatch(/secrets\.E2E_PROD_PASSWORD/);

		// Split job header (before steps:) from steps.
		const [beforeSteps = "", afterSteps = ""] =
			uncommented.split(/^\s*steps:\s*$/m);
		expect(afterSteps).not.toBe("");

		// Secrets and token must not be set at job level.
		expect(beforeSteps).not.toMatch(/secrets\./);
		expect(beforeSteps).not.toMatch(/GITHUB_TOKEN/);
		expect(beforeSteps).not.toMatch(/github\.token/);

		// Checkout must set persist-credentials: false.
		const steps = afterSteps.split(/^(?=\s*-\s+)/m);
		const checkoutStep = steps.find((step) => /actions\/checkout/.test(step));
		expect(checkoutStep).toBeDefined();
		expect(checkoutStep).toMatch(/persist-credentials:\s*false/);

		// Secrets and token are set only on the step that runs the script.
		const scriptStep = steps.find((step) =>
			/production-smoke-run\.js/.test(step),
		);
		expect(scriptStep).toBeDefined();
		expect(scriptStep).toMatch(/secrets\.E2E_PROD_EMAIL/);
		expect(scriptStep).toMatch(/secrets\.E2E_PROD_PASSWORD/);
		expect(scriptStep).toMatch(/GITHUB_TOKEN/);
		expect(scriptStep).toMatch(/github\.token/);

		const otherSteps = steps.filter((step) => step !== scriptStep).join("\n");
		expect(otherSteps).not.toMatch(/secrets\./);
		expect(otherSteps).not.toMatch(/GITHUB_TOKEN/);
		expect(otherSteps).not.toMatch(/github\.token/);

		// Must also run when CI concluded with failure (deploy job succeeded).
		const blocksFailedCi =
			/workflow_run\.conclusion\s*==\s*['"]success['"]/.test(beforeSteps) &&
			!/failure/.test(beforeSteps);
		expect(blocksFailedCi).toBe(false);
	});

	test("signed-in check fails (never silently passes) when credentials or plan title are missing", async () => {
		const smoke = (await import(/* @vite-ignore */ MODULE).catch(
			() => ({}),
		)) as ProductionSmokeModule;
		expect(smoke).toHaveProperty("runSignedInSmokeCheck");
		const { browser } = createFakeBrowser([
			{ landingVisible: true, signInVisible: true },
		]);

		const missingAll = await smoke.runSignedInSmokeCheck({
			browser,
			baseUrl: "https://planu.app",
			email: "",
			password: "",
			planTitle: "",
		});
		expect(missingAll.ok).toBe(false);

		const missingEmail = await smoke.runSignedInSmokeCheck({
			browser,
			baseUrl: "https://planu.app",
			email: "",
			password: FAKE_ACCOUNT_CRED,
			planTitle: "MARKER_PLAN_HU1481",
		});
		expect(missingEmail.ok).toBe(false);

		const missingPassword = await smoke.runSignedInSmokeCheck({
			browser,
			baseUrl: "https://planu.app",
			email: "MARKER_EMAIL_HU1481@example.com",
			password: "",
			planTitle: "MARKER_PLAN_HU1481",
		});
		expect(missingPassword.ok).toBe(false);

		const missingPlanTitle = await smoke.runSignedInSmokeCheck({
			browser,
			baseUrl: "https://planu.app",
			email: "MARKER_EMAIL_HU1481@example.com",
			password: FAKE_ACCOUNT_CRED,
			planTitle: "",
		});
		expect(missingPlanTitle.ok).toBe(false);
	});
});
