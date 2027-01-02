import { render, type TemplateResult } from "lit";
import { describe, expect, it } from "vitest";
import { header, hero, landingTemplate } from "./landing.js";

function serializeValue(value: unknown): string {
	if (
		value === null ||
		value === undefined ||
		typeof value === "symbol" ||
		typeof value === "boolean"
	) {
		return "";
	}
	if (typeof value === "string" || typeof value === "number") {
		return String(value);
	}
	if (Array.isArray(value)) {
		return value.map(serializeValue).join("");
	}
	if (
		typeof value === "object" &&
		"strings" in value &&
		"values" in value &&
		Array.isArray((value as TemplateResult).strings) &&
		Array.isArray((value as TemplateResult).values)
	) {
		return serializeTemplate(value as TemplateResult);
	}
	return "";
}

function serializeTemplate(template: TemplateResult): string {
	let out = "";
	for (let i = 0; i < template.strings.length; i++) {
		out += template.strings[i] ?? "";
		if (i < template.values.length) {
			out += serializeValue(template.values[i]);
		}
	}
	return out;
}

function parseDocument(template: TemplateResult): Document {
	return new DOMParser().parseFromString(
		serializeTemplate(template),
		"text/html",
	);
}

function mount(template: ReturnType<typeof hero>): HTMLElement {
	const host = document.createElement("div");
	render(template, host);
	return host;
}

describe("landing hero and header", () => {
	it("has exactly one primary action, to the sign-up tab", () => {
		const host = mount(hero());
		const primary = host.querySelectorAll("a.wa-button.wa-brand");

		expect(primary).toHaveLength(1);
		expect(primary[0]?.textContent?.trim()).toBe("Create your account");
		expect(primary[0]?.getAttribute("href")).toBe("/app/login?mode=signup");
	});

	it("does not offer the retired 'Start planning' action", () => {
		const host = mount(hero());

		expect(host.textContent).not.toContain("Start planning");
		expect(host.querySelector('a[href="/app"]')).toBeNull();
	});

	it("states the category and the privacy promise in the h1", () => {
		const host = mount(hero());
		const heading = host.querySelector("h1")?.textContent?.trim() ?? "";

		expect(heading).toMatch(/\bplans\b/i);
		expect(heading).not.toMatch(/\bevents?\b/i);
		expect(heading).toContain("Share them only with the people you choose.");
	});

	it("claims nothing about price or ads", () => {
		const text = mount(hero()).textContent ?? "";

		expect(text).not.toMatch(/\bfree\b|\bno ads\b|gratis|sin anuncios/i);
	});

	it("puts 'Sign in' in the header as a plain link, not a second primary", () => {
		const host = mount(header());
		const signIn = host.querySelector("a.wa-button");

		expect(signIn?.textContent?.trim()).toBe("Sign in");
		expect(signIn?.getAttribute("href")).toBe("/app/login");
		expect(signIn?.classList.contains("wa-plain")).toBe(true);
		expect(signIn?.classList.contains("wa-brand")).toBe(false);
	});
});

describe("landing document theme and metadata (HU-1451)", () => {
	it("uses wa-auto instead of wa-light on <html> while keeping theme and palette classes", () => {
		const doc = parseDocument(landingTemplate());
		const classes = doc.documentElement.classList;

		expect(classes.contains("wa-auto")).toBe(true);
		expect(classes.contains("wa-light")).toBe(false);
		expect(classes.contains("wa-dark")).toBe(false);
		expect(classes.contains("wa-theme-planu")).toBe(true);
		expect(classes.contains("wa-palette-default")).toBe(true);
	});

	it("declares color-scheme light dark in <head>", () => {
		const doc = parseDocument(landingTemplate());
		const meta = doc.head.querySelector('meta[name="color-scheme"]');

		expect(meta).not.toBeNull();
		expect(meta?.getAttribute("content")?.trim()).toBe("light dark");
	});

	it("adds no executable JavaScript to the landing page", () => {
		const doc = parseDocument(landingTemplate());
		const executableScripts = Array.from(doc.querySelectorAll("script")).filter(
			(script) => script.getAttribute("type") !== "application/ld+json",
		);

		expect(executableScripts).toHaveLength(0);
	});

	it("places dark theme-color before default if theme-color is declared", () => {
		const doc = parseDocument(landingTemplate());
		const metas = Array.from(
			doc.head.querySelectorAll('meta[name="theme-color"]'),
		);

		if (metas.length > 0) {
			const darkIndex = metas.findIndex(
				(meta) => meta.getAttribute("media") === "(prefers-color-scheme: dark)",
			);
			expect(darkIndex).toBe(0);
			expect(metas[darkIndex]?.getAttribute("content")?.trim()).toBeTruthy();
		} else {
			expect(metas).toHaveLength(0);
		}
	});
});
