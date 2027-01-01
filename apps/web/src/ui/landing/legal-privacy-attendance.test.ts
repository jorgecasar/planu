import { render, type TemplateResult } from "lit";
import { describe, expect, it } from "vitest";
import { privacyPage } from "./legal.js";

function mount(template: TemplateResult): HTMLElement {
	const host = document.createElement("div");
	render(template, host);
	return host;
}

function mainText(host: HTMLElement): string {
	return host.textContent?.replace(/\s+/g, " ").trim().toLowerCase() ?? "";
}

describe("privacy policy (HU-1324 attendance)", () => {
	it("says the other members of a shared plan see the answer", () => {
		const text = mainText(mount(privacyPage()));

		expect(text).toMatch(/member/);
		expect(text).toMatch(/answer|going|attendance/);
	});

	it("says the other members of a shared plan also see the number of companions", () => {
		const text = mainText(mount(privacyPage()));

		expect(text).toMatch(/companion|guest/);
		expect(text).toMatch(/number|how many/);
	});
});
