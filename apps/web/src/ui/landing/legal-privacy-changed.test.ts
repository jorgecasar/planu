import { render, type TemplateResult } from "lit";
import { describe, expect, it } from "vitest";
import { privacyPage } from "./legal.js";

function mount(template: TemplateResult): HTMLElement {
	const host = document.createElement("div");
	render(template, host);
	return host;
}

function sectionText(host: HTMLElement, heading: string): string {
	const prose = host.querySelector(".wa-prose");
	if (!prose) return "";
	const children = Array.from(prose.children);
	const start = children.findIndex(
		(el) => el.tagName === "H2" && el.textContent?.trim() === heading,
	);
	if (start === -1) return "";
	const parts: string[] = [];
	for (let i = start + 1; i < children.length; i++) {
		const el = children[i];
		if (!el || el.tagName === "H2") break;
		parts.push(el.textContent ?? "");
	}
	return parts.join(" ").replace(/\s+/g, " ").trim();
}

describe("privacy policy (HU-1316)", () => {
	it("mentions shared plans that change or are cancelled in Notifications", () => {
		const text = sectionText(
			mount(privacyPage()),
			"Push notifications",
		).toLowerCase();

		expect(text).toContain("shared plan");
		expect(text).toContain("change");
		expect(text).toContain("cancel");
	});
});
