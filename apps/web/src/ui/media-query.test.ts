import { html, LitElement, type ReactiveController } from "lit";
import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";

// Loaded dynamically because the module does not exist yet before the coder
// builds it; @vite-ignore keeps Vite from failing collection while missing.
const MEDIA_QUERY_MODULE = "./media-query.js";

interface MediaQueryInstance extends ReactiveController {
	readonly matches: boolean;
}

interface MediaQueryModule {
	RAIL_QUERY: string;
	MediaQueryController: new (
		host: LitElement,
		query: string,
	) => MediaQueryInstance;
}

async function loadMediaQuery(): Promise<MediaQueryModule | null> {
	try {
		return (await import(
			/* @vite-ignore */ MEDIA_QUERY_MODULE
		)) as MediaQueryModule;
	} catch {
		return null;
	}
}

const { innerWidth: INITIAL_WIDTH, innerHeight: INITIAL_HEIGHT } = window;

class MediaQueryHost extends LitElement {
	rail: MediaQueryInstance | undefined;
	renderCount = 0;

	override render() {
		this.renderCount += 1;
		const matches = this.rail?.matches ?? false;
		return html`<span data-matches=${matches}>
			${matches ? "rail" : "drawer"}
		</span>`;
	}
}
customElements.define("test-media-query-host", MediaQueryHost);

const nextFrames = (): Promise<void> =>
	new Promise((resolve) => {
		requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
	});

async function setViewport(width: number, height = 768): Promise<void> {
	await page.viewport(width, height);
	await nextFrames();
}

afterEach(async () => {
	document.body.replaceChildren();
	await page.viewport(INITIAL_WIDTH, INITIAL_HEIGHT);
});

test("RAIL_QUERY matches from 1024px and not at 1023px", async () => {
	const mod = await loadMediaQuery();
	expect(mod).not.toBeNull();
	expect(mod?.RAIL_QUERY).toBe("(min-width: 1024px)");
	if (!mod) return;

	await setViewport(1023);
	expect(window.matchMedia(mod.RAIL_QUERY).matches).toBe(false);

	await setViewport(1024);
	expect(window.matchMedia(mod.RAIL_QUERY).matches).toBe(true);
});

test("MediaQueryController reports matches and re-renders when crossing RAIL_QUERY", async () => {
	const mod = await loadMediaQuery();
	expect(mod).not.toBeNull();
	expect(typeof mod?.MediaQueryController).toBe("function");
	if (!mod) return;

	await setViewport(1023);
	const host = document.createElement(
		"test-media-query-host",
	) as MediaQueryHost;
	host.rail = new mod.MediaQueryController(host, mod.RAIL_QUERY);
	document.body.append(host);
	await host.updateComplete;

	expect(host.rail.matches).toBe(false);
	expect(host.shadowRoot?.textContent?.trim()).toBe("drawer");

	const rendersBefore = host.renderCount;
	await setViewport(1024);
	await vi.waitFor(() => expect(host.rail?.matches).toBe(true));
	await host.updateComplete;

	expect(host.renderCount).toBeGreaterThan(rendersBefore);
	expect(host.shadowRoot?.textContent?.trim()).toBe("rail");

	await setViewport(1023);
	await vi.waitFor(() => expect(host.rail?.matches).toBe(false));
	await host.updateComplete;

	expect(host.shadowRoot?.textContent?.trim()).toBe("drawer");
});

test("MediaQueryController stops listening while disconnected and refreshes on reconnect", async () => {
	const mod = await loadMediaQuery();
	expect(mod).not.toBeNull();
	expect(typeof mod?.MediaQueryController).toBe("function");
	if (!mod) return;

	await setViewport(1023);
	const host = document.createElement(
		"test-media-query-host",
	) as MediaQueryHost;
	host.rail = new mod.MediaQueryController(host, mod.RAIL_QUERY);
	document.body.append(host);
	await host.updateComplete;
	expect(host.rail.matches).toBe(false);

	host.remove();
	const rendersWhileDetached = host.renderCount;

	await setViewport(1024);
	expect(host.isUpdatePending).toBe(false);
	expect(host.renderCount).toBe(rendersWhileDetached);

	document.body.append(host);
	await host.updateComplete;

	expect(host.rail.matches).toBe(true);
	expect(host.renderCount).toBeGreaterThan(rendersWhileDetached);
	expect(host.shadowRoot?.textContent?.trim()).toBe("rail");
});
