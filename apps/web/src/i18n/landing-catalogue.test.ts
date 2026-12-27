/**
 * The app's Spanish catalogue must not carry the text of the prerendered
 * public pages (HU-1060): the app never renders them.
 *
 * With only that catalogue loaded, their long paragraphs have no translation
 * and therefore come out exactly as in English.
 */

import { configureLocalization, msg } from "@lit/localize";
import { render, type TemplateResult } from "lit";
import { beforeAll, describe, expect, it } from "vitest";
import {
	sourceLocale,
	targetLocales,
} from "../generated/locales/locale-codes.js";
import { landingTemplate } from "../ui/landing/landing.js";
import {
	accessibilityPage,
	privacyPage,
	termsPage,
} from "../ui/landing/legal.js";

const { setLocale } = configureLocalization({
	sourceLocale,
	targetLocales,
	loadLocale: (locale) => import(`../generated/locales/${locale}.js`),
});

/** Long enough to be page prose, not a label the app may share. */
const PROSE_LENGTH = 80;

function prose(template: () => TemplateResult, selector: string): string[] {
	const host = document.createElement("div");
	render(template(), host);
	return Array.from(host.querySelectorAll(selector), (element) =>
		(element.textContent ?? "").replace(/\s+/g, " ").trim(),
	).filter((text) => text.length > PROSE_LENGTH);
}

const PAGES = [
	{ name: "privacy", template: privacyPage, selector: ".wa-prose p" },
	{ name: "terms", template: termsPage, selector: ".wa-prose p" },
	{
		name: "accessibility",
		template: accessibilityPage,
		selector: ".wa-prose p, .wa-prose li",
	},
	{ name: "landing", template: landingTemplate, selector: "p:not(:has(a))" },
];

describe("the app's Spanish catalogue (HU-1060)", () => {
	const english = new Map<string, string[]>();

	beforeAll(async () => {
		for (const { name, template, selector } of PAGES) {
			english.set(name, prose(template, selector));
		}
		await setLocale("es");
	});

	it("still translates the app's own messages", () => {
		expect(msg("Delete account")).toBe("Borrar cuenta");
	});

	it.each(PAGES)(
		"holds no paragraph of the $name page",
		({ name, template, selector }) => {
			const source = english.get(name) ?? [];

			expect(source.length).toBeGreaterThan(0);
			expect(prose(template, selector)).toEqual(source);
		},
	);
});
