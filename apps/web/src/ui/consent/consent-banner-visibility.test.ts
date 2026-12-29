import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import { afterEach, expect, test } from "vitest";
import { createConsentStore } from "../../domain/consent.js";
import type { PlanuConsentBanner } from "./consent-banner.js";
import "./consent-banner.js";

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const memoryStorage = () => {
	const data = new Map<string, string>();
	return {
		getItem: (k: string) => data.get(k) ?? null,
		setItem: (k: string, v: string) => void data.set(k, v),
		removeItem: (k: string) => void data.delete(k),
	};
};

const mounted: HTMLElement[] = [];

afterEach(() => {
	for (const el of mounted.splice(0)) el.remove();
	window.scrollTo(0, 0);
});

test("the privacy notice is visible inside the viewport without scrolling", async () => {
	const spacer = document.createElement("div");
	spacer.style.height = `${Math.max(window.innerHeight * 2, 1600)}px`;

	const banner = document.createElement(
		"planu-consent-banner",
	) as PlanuConsentBanner;
	banner.consent = createConsentStore(memoryStorage());

	document.body.append(spacer, banner);
	mounted.push(spacer, banner);
	await banner.updateComplete;
	window.scrollTo(0, 0);

	const section = banner.shadowRoot?.querySelector("section");
	expect(section).not.toBeNull();

	const rect = section?.getBoundingClientRect();
	expect(rect?.height ?? 0).toBeGreaterThan(0);
	expect(rect?.top ?? -1).toBeGreaterThanOrEqual(0);
	expect(rect?.bottom ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(
		window.innerHeight,
	);
});
