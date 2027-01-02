// Same sheets `main.ts` loads. Without `theme-planu.css` the probes resolve to
// the Web Awesome defaults, so every assertion here fails on its own.
import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "./theme-planu.css";
import { afterEach, beforeEach, expect, test } from "vitest";

let probe: HTMLElement;

beforeEach(() => {
	probe = document.createElement("div");
	document.body.append(probe);
});

afterEach(() => {
	probe.remove();
	document.documentElement.classList.remove(
		"wa-theme-planu",
		"wa-light",
		"wa-dark",
	);
});

function token(name: string): string {
	return getComputedStyle(probe).getPropertyValue(name).trim();
}

function themed(...classes: string[]): void {
	document.documentElement.classList.add("wa-theme-planu", ...classes);
}

test("light: brand fill and heading font come from the planu theme", () => {
	themed("wa-light");
	expect(token("--wa-color-brand-fill-loud")).toBe("#c8402b");
	expect(token("--wa-font-family-heading")).toMatch(/^"?Fredoka"?,/);
	expect(token("--wa-font-family-body")).toMatch(/^"?Nunito"?,/);
	expect(token("--wa-font-weight-heading")).toBe("600");
	expect(token("--wa-color-surface-default")).toBe("#fff9f2");
	expect(token("--wa-color-focus")).toBe("#5b3e96");
	expect(token("--wa-focus-ring-color")).toBe("");
	probe.style.color = "var(--wa-color-brand-fill-loud)";
	expect(getComputedStyle(probe).color).toBe("rgb(200, 64, 43)");
});

test("dark: the AA-checked brand values win over the light ones", () => {
	themed("wa-dark");
	expect(token("--wa-color-brand-fill-loud")).toBe("#ff8a70");
	expect(token("--wa-color-brand-fill-quiet")).toBe("#4a1e17");
	expect(token("--wa-color-brand-on-quiet")).toBe("#ffd9d0");
	expect(token("--wa-color-brand-on-loud")).toBe("#2a0d07");
	expect(token("--wa-color-surface-default")).toBe("#1a1220");
	expect(token("--wa-color-focus")).toBe("#bba5f4");
	expect(token("--wa-focus-ring-color")).toBe("");
});

test("the scales are the planu ones", () => {
	themed("wa-light");
	expect(token("--wa-space-scale")).toBe("1.125");
	expect(token("--wa-border-radius-scale")).toBe("1.6");
});
