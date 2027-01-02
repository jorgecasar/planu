import { type Context, ContextProvider } from "@lit/context";
import { afterEach, describe, expect, test, vi } from "vitest";
import { eventsContext, userContext } from "../application/context.js";
import type { SessionUser } from "../application/ports/session.js";
import type { PlanuEvent } from "../domain/event.js";
import "./app-shell.js";
import type { PlanuApp } from "./app-shell.js";
import { deepQueryAll } from "./deep-query.js";

interface RejectedWrite {
	readonly id: string;
	readonly ownerUid: string;
	readonly operation: "create" | "update";
	readonly editingId?: string;
	readonly values: PlanuEvent;
	readonly errorCode?: string;
	readonly failedAt: number;
}

interface RejectedWritesPort {
	readonly items: readonly RejectedWrite[];
	subscribe(listener: () => void): () => void;
	retry(id: string): Promise<boolean>;
	discard(id: string): void;
}

interface RejectedWritesModule {
	rejectedWritesContext: Context<unknown, RejectedWritesPort | undefined>;
}

const REJECTED_WRITES_MODULE = "../application/" + "rejected-writes.js";
const BANNER_MODULE = "./" + "rejected-writes-banner.js";

const MARKER_UID_A = "MARKER_UID_A_UI_HU1550";
const MARKER_UID_B = "MARKER_UID_B_UI_HU1550";
const MARKER_WRITE_ID = "MARKER_WRITE_ID_HU1550";
const MARKER_TITLE = "MARKER_TITLE_UI_HU1550";
const MARKER_DESC = "MARKER_DESC_UI_HU1550";
const MARKER_LOC = "MARKER_LOC_UI_HU1550";

const userA: SessionUser = {
	uid: MARKER_UID_A,
	email: "ana@example.com",
	displayName: "Ana",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

const userB: SessionUser = {
	uid: MARKER_UID_B,
	email: "luis@example.com",
	displayName: "Luis",
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

function sampleRejectedWrite(
	overrides: Partial<RejectedWrite> = {},
): RejectedWrite {
	return {
		id: MARKER_WRITE_ID,
		ownerUid: MARKER_UID_A,
		operation: "update",
		editingId: "MARKER_EVENT_ID_UI_HU1550",
		errorCode: "permission-denied",
		failedAt: 1_700_000_000_000,
		values: {
			title: MARKER_TITLE,
			description: MARKER_DESC,
			location: MARKER_LOC,
			startDate: new Date(2027, 4, 15, 19, 30),
			endDate: new Date(2027, 4, 15, 22, 0),
			allDay: false,
			isPublic: false,
			imageUrl: undefined,
			userId: MARKER_UID_A,
			memberIds: [MARKER_UID_A],
			roles: {},
			tags: [],
		},
		...overrides,
	};
}

function fakeRejectedWritesPort(
	initial: RejectedWrite[],
	options: { retryResult?: boolean } = {},
) {
	let items = [...initial];
	const listeners = new Set<() => void>();
	const notify = () => {
		for (const listener of listeners) listener();
	};
	const retry = vi.fn(async (id: string) => {
		const ok = options.retryResult ?? true;
		if (ok) {
			items = items.filter((item) => item.id !== id);
			notify();
		}
		return ok;
	});
	const discard = vi.fn((id: string) => {
		items = items.filter((item) => item.id !== id);
		notify();
	});
	const port: RejectedWritesPort = {
		get items() {
			return items;
		},
		subscribe(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		retry,
		discard,
	};
	return { port, retry, discard };
}

function findActionButton(
	root: ParentNode,
	action: "retry" | "copy" | "discard",
	labelPattern: RegExp,
): HTMLElement | undefined {
	const byData = deepQueryAll<HTMLElement>(
		root,
		`[data-action="${action}"]`,
	)[0];
	if (byData) return byData;
	return deepQueryAll<HTMLElement>(root, "button, wa-button").find((el) =>
		labelPattern.test(el.textContent?.trim() ?? ""),
	);
}

let host: HTMLDivElement | undefined;

afterEach(() => {
	host?.remove();
	host = undefined;
	vi.restoreAllMocks();
});

describe("rejected writes UI (HU-1550)", () => {
	test("reports a rejected write with an accessible alert, the plan title, and Retry, Copy and Discard actions", async () => {
		const mod = (await import(/* @vite-ignore */ REJECTED_WRITES_MODULE).catch(
			() => ({}),
		)) as Partial<RejectedWritesModule>;
		expect(mod).toHaveProperty("rejectedWritesContext");
		const bannerMod = await import(/* @vite-ignore */ BANNER_MODULE).catch(
			() => undefined,
		);
		expect(bannerMod).toBeDefined();
		const { rejectedWritesContext } = mod as RejectedWritesModule;

		const { port } = fakeRejectedWritesPort([sampleRejectedWrite()]);
		host = document.createElement("div");
		new ContextProvider(host, { context: userContext, initialValue: userA });
		new ContextProvider(host, {
			context: rejectedWritesContext,
			initialValue: port,
		});
		const banner = document.createElement("planu-rejected-writes");
		host.append(banner);
		document.body.append(host);

		await vi.waitFor(() => {
			const alert = deepQueryAll<HTMLElement>(
				banner,
				'[role="alert"], [aria-live="assertive"]',
			)[0];
			expect(alert).toBeDefined();
			expect(banner.shadowRoot?.textContent ?? "").toContain(MARKER_TITLE);
		});

		expect(
			findActionButton(banner, "retry", /retry|reintentar/i),
		).toBeDefined();
		expect(findActionButton(banner, "copy", /copy|copiar/i)).toBeDefined();
		expect(
			findActionButton(banner, "discard", /discard|descartar/i),
		).toBeDefined();
	});

	test("clicking Retry calls retry(id) and removes the notice when it succeeds", async () => {
		const mod = (await import(/* @vite-ignore */ REJECTED_WRITES_MODULE).catch(
			() => ({}),
		)) as Partial<RejectedWritesModule>;
		expect(mod).toHaveProperty("rejectedWritesContext");
		const bannerMod = await import(/* @vite-ignore */ BANNER_MODULE).catch(
			() => undefined,
		);
		expect(bannerMod).toBeDefined();
		const { rejectedWritesContext } = mod as RejectedWritesModule;

		const { port, retry } = fakeRejectedWritesPort([sampleRejectedWrite()], {
			retryResult: true,
		});
		host = document.createElement("div");
		new ContextProvider(host, { context: userContext, initialValue: userA });
		new ContextProvider(host, {
			context: rejectedWritesContext,
			initialValue: port,
		});
		const banner = document.createElement("planu-rejected-writes");
		host.append(banner);
		document.body.append(host);

		const retryButton = await vi.waitFor(() => {
			const btn = findActionButton(banner, "retry", /retry|reintentar/i);
			expect(btn).toBeDefined();
			return btn as HTMLElement;
		});
		retryButton.click();

		await vi.waitFor(() => {
			expect(retry).toHaveBeenCalledWith(MARKER_WRITE_ID);
			expect(banner.shadowRoot?.textContent ?? "").not.toContain(MARKER_TITLE);
		});
	});

	test("clicking Retry keeps the notice and content when retry fails", async () => {
		const mod = (await import(/* @vite-ignore */ REJECTED_WRITES_MODULE).catch(
			() => ({}),
		)) as Partial<RejectedWritesModule>;
		expect(mod).toHaveProperty("rejectedWritesContext");
		const bannerMod = await import(/* @vite-ignore */ BANNER_MODULE).catch(
			() => undefined,
		);
		expect(bannerMod).toBeDefined();
		const { rejectedWritesContext } = mod as RejectedWritesModule;

		const { port, retry } = fakeRejectedWritesPort([sampleRejectedWrite()], {
			retryResult: false,
		});
		host = document.createElement("div");
		new ContextProvider(host, { context: userContext, initialValue: userA });
		new ContextProvider(host, {
			context: rejectedWritesContext,
			initialValue: port,
		});
		const banner = document.createElement("planu-rejected-writes");
		host.append(banner);
		document.body.append(host);

		const retryButton = await vi.waitFor(() => {
			const btn = findActionButton(banner, "retry", /retry|reintentar/i);
			expect(btn).toBeDefined();
			return btn as HTMLElement;
		});
		retryButton.click();

		await vi.waitFor(() => {
			expect(retry).toHaveBeenCalledWith(MARKER_WRITE_ID);
		});
		expect(banner.shadowRoot?.textContent ?? "").toContain(MARKER_TITLE);
	});

	test("clicking Copy copies what the person wrote to the clipboard without discarding it", async () => {
		const mod = (await import(/* @vite-ignore */ REJECTED_WRITES_MODULE).catch(
			() => ({}),
		)) as Partial<RejectedWritesModule>;
		expect(mod).toHaveProperty("rejectedWritesContext");
		const bannerMod = await import(/* @vite-ignore */ BANNER_MODULE).catch(
			() => undefined,
		);
		expect(bannerMod).toBeDefined();
		const { rejectedWritesContext } = mod as RejectedWritesModule;

		const writeText = vi.fn<(text: string) => Promise<void>>(async () => {});
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText },
		});

		const { port, discard } = fakeRejectedWritesPort([sampleRejectedWrite()]);
		host = document.createElement("div");
		new ContextProvider(host, { context: userContext, initialValue: userA });
		new ContextProvider(host, {
			context: rejectedWritesContext,
			initialValue: port,
		});
		const banner = document.createElement("planu-rejected-writes");
		host.append(banner);
		document.body.append(host);

		const copyButton = await vi.waitFor(() => {
			const btn = findActionButton(banner, "copy", /copy|copiar/i);
			expect(btn).toBeDefined();
			return btn as HTMLElement;
		});
		copyButton.click();

		await vi.waitFor(() => {
			expect(writeText).toHaveBeenCalledTimes(1);
		});
		const copied = writeText.mock.calls[0]?.[0] ?? "";
		expect(copied).toContain(MARKER_TITLE);
		expect(copied).toContain(MARKER_DESC);
		expect(copied).toContain(MARKER_LOC);
		expect(discard).not.toHaveBeenCalled();
		expect(banner.shadowRoot?.textContent ?? "").toContain(MARKER_TITLE);
	});

	test("clicking Discard calls discard(id) and removes the notice", async () => {
		const mod = (await import(/* @vite-ignore */ REJECTED_WRITES_MODULE).catch(
			() => ({}),
		)) as Partial<RejectedWritesModule>;
		expect(mod).toHaveProperty("rejectedWritesContext");
		const bannerMod = await import(/* @vite-ignore */ BANNER_MODULE).catch(
			() => undefined,
		);
		expect(bannerMod).toBeDefined();
		const { rejectedWritesContext } = mod as RejectedWritesModule;

		const { port, discard } = fakeRejectedWritesPort([sampleRejectedWrite()]);
		host = document.createElement("div");
		new ContextProvider(host, { context: userContext, initialValue: userA });
		new ContextProvider(host, {
			context: rejectedWritesContext,
			initialValue: port,
		});
		const banner = document.createElement("planu-rejected-writes");
		host.append(banner);
		document.body.append(host);

		const discardButton = await vi.waitFor(() => {
			const btn = findActionButton(banner, "discard", /discard|descartar/i);
			expect(btn).toBeDefined();
			return btn as HTMLElement;
		});
		discardButton.click();

		await vi.waitFor(() => {
			expect(discard).toHaveBeenCalledWith(MARKER_WRITE_ID);
			expect(banner.shadowRoot?.textContent ?? "").not.toContain(MARKER_TITLE);
		});
	});

	test("hides rejected writes when the signed-in user changes to another account or signs out", async () => {
		const mod = (await import(/* @vite-ignore */ REJECTED_WRITES_MODULE).catch(
			() => ({}),
		)) as Partial<RejectedWritesModule>;
		expect(mod).toHaveProperty("rejectedWritesContext");
		const bannerMod = await import(/* @vite-ignore */ BANNER_MODULE).catch(
			() => undefined,
		);
		expect(bannerMod).toBeDefined();
		const { rejectedWritesContext } = mod as RejectedWritesModule;

		const { port } = fakeRejectedWritesPort([sampleRejectedWrite()]);
		host = document.createElement("div");
		const userProvider = new ContextProvider(host, {
			context: userContext,
			initialValue: userA,
		});
		new ContextProvider(host, {
			context: rejectedWritesContext,
			initialValue: port,
		});
		const banner = document.createElement("planu-rejected-writes");
		host.append(banner);
		document.body.append(host);

		await vi.waitFor(() => {
			expect(banner.shadowRoot?.textContent ?? "").toContain(MARKER_TITLE);
		});

		userProvider.setValue(userB);
		await vi.waitFor(() => {
			expect(banner.shadowRoot?.textContent ?? "").not.toContain(MARKER_TITLE);
		});

		userProvider.setValue(null);
		await vi.waitFor(() => {
			expect(banner.shadowRoot?.textContent ?? "").not.toContain(MARKER_TITLE);
		});
	});

	test("planu-app surfaces rejected writes to the signed-in person", async () => {
		const mod = (await import(/* @vite-ignore */ REJECTED_WRITES_MODULE).catch(
			() => ({}),
		)) as Partial<RejectedWritesModule>;
		expect(mod).toHaveProperty("rejectedWritesContext");
		const { rejectedWritesContext } = mod as RejectedWritesModule;

		const { port } = fakeRejectedWritesPort([sampleRejectedWrite()]);
		window.history.pushState({}, "", "/app");
		host = document.createElement("div");
		new ContextProvider(host, { context: userContext, initialValue: userA });
		new ContextProvider(host, {
			context: eventsContext,
			initialValue: { status: "ready", events: [] },
		});
		new ContextProvider(host, {
			context: rejectedWritesContext,
			initialValue: port,
		});
		const app = document.createElement("planu-app") as PlanuApp;
		host.append(app);
		document.body.append(host);

		await vi.waitFor(
			() => {
				const banner = deepQueryAll<HTMLElement>(
					app.shadowRoot ?? app,
					"planu-rejected-writes",
				)[0];
				expect(banner).toBeDefined();
				expect(banner?.shadowRoot?.textContent ?? "").toContain(MARKER_TITLE);
			},
			{ timeout: 5000 },
		);
	});
});
