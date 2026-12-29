import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "./styles/theme-planu.css";
import { afterAll, afterEach, expect, test, vi } from "vitest";
import {
	type ConnectivitySource,
	createConnectivity,
} from "../domain/connectivity.js";
import { initLocale } from "../i18n/localization.js";
import type { PlanuOfflineNotice } from "./offline-notice.js";
import "./offline-notice.js";

document.documentElement.classList.add("wa-theme-planu", "wa-light");

function offlineSource(): ConnectivitySource {
	return {
		onLine: false,
		addEventListener: () => {},
		removeEventListener: () => {},
	};
}

const mounted: PlanuOfflineNotice[] = [];

async function mountOffline(): Promise<PlanuOfflineNotice> {
	const el = document.createElement(
		"planu-offline-notice",
	) as PlanuOfflineNotice;
	el.connectivity = createConnectivity(offlineSource());
	document.body.append(el);
	mounted.push(el);
	await el.updateComplete;
	return el;
}

afterEach(() => {
	for (const el of mounted.splice(0)) el.remove();
});

afterAll(() => {
	vi.restoreAllMocks();
});

test("when offline, the notice has visible styling (padding, background and border)", async () => {
	const el = await mountOffline();

	const box = el.shadowRoot?.querySelector<HTMLElement>("[data-offline-state]");
	expect(box).not.toBeNull();

	const style = getComputedStyle(box as HTMLElement);
	expect(Number.parseFloat(style.paddingTop)).toBeGreaterThan(0);
	expect(style.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
	expect(Number.parseFloat(style.borderBottomWidth)).toBeGreaterThan(0);
});

test("when offline, the notice states that creating events is not available", async () => {
	const enNotice = await mountOffline();
	const enText =
		enNotice.shadowRoot?.querySelector("[data-offline-state]")?.textContent ??
		"";
	expect(enText).toMatch(
		/\b(cannot|can't|can not|unable to)\b[^.]*\bcreat|\b(creat\w*|new\s+(events?|plans?))\b[^.]*\b(need\w*|requir\w*|not\s+available|unavailable|connection|online)\b/i,
	);

	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	expect(await initLocale()).toBe("es");

	const esNotice = await mountOffline();
	const esText =
		esNotice.shadowRoot?.querySelector("[data-offline-state]")?.textContent ??
		"";
	expect(esText).toMatch(
		/\bno\b[^.]*\bcrear\b|\b(crear|nuev[oa]s?\s+(eventos?|planes?)|(eventos?|planes?)\s+nuevos?)\b[^.]*\b(necesita|requiere|conexi[oó]n)\b/i,
	);
});
