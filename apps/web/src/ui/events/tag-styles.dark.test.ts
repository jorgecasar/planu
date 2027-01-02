import "@awesome.me/webawesome/dist/components/tag/tag.js";
import { html, render } from "lit";
import { afterEach, describe, expect, test } from "vitest";
import { contrastRatio, relativeLuminance } from "../../domain/contrast.js";
import { tagChipStyles } from "./tag-styles.js";

const AA_TEXT = 4.5;
const SAMPLED_HUES = Array.from({ length: 24 }, (_, index) => index * 15);

type UpdatableElement = HTMLElement & { updateComplete: Promise<unknown> };

const mounted: HTMLElement[] = [];

afterEach(() => {
	for (const element of mounted.splice(0)) {
		element.remove();
	}
});

function cssColorToHex(color: string): string {
	const canvas = document.createElement("canvas");
	canvas.width = 1;
	canvas.height = 1;
	const ctx = canvas.getContext("2d", { willReadFrequently: true });
	if (!ctx) {
		throw new Error("2D canvas context unavailable");
	}
	ctx.clearRect(0, 0, 1, 1);
	ctx.fillStyle = color;
	ctx.fillRect(0, 0, 1, 1);
	const [r = 0, g = 0, b = 0] = ctx.getImageData(0, 0, 1, 1).data;
	return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

async function mountTag(scheme: "light" | "dark", hue: number) {
	const host = document.createElement("div");
	host.style.colorScheme = scheme;
	document.body.append(host);
	mounted.push(host);

	const root = host.attachShadow({ mode: "open" });
	if (tagChipStyles.styleSheet) {
		root.adoptedStyleSheets = [tagChipStyles.styleSheet];
	}
	render(html`<wa-tag size="s" style=${`--hue: ${hue}`}>plan</wa-tag>`, root);
	const tag = root.querySelector<UpdatableElement>("wa-tag");
	if (!tag) {
		throw new Error("wa-tag did not render");
	}
	await tag.updateComplete;
	return tag;
}

function readTagColors(tag: HTMLElement) {
	const styles = getComputedStyle(tag);
	return {
		bg: cssColorToHex(styles.backgroundColor),
		fg: cssColorToHex(styles.color),
		border: cssColorToHex(styles.borderTopColor),
	};
}

describe("tagChipStyles color-scheme variants", () => {
	test("keeps today's light variant and meets AA contrast across the hue wheel", async () => {
		const tag = await mountTag("light", 0);

		for (const hue of SAMPLED_HUES) {
			tag.style.setProperty("--hue", String(hue));
			const { bg, fg, border } = readTagColors(tag);

			expect(bg).toBe(cssColorToHex(`oklch(0.94 0.045 ${hue})`));
			expect(fg).toBe(cssColorToHex(`oklch(0.38 0.08 ${hue})`));
			expect(border).toBe(cssColorToHex(`oklch(0.86 0.06 ${hue})`));
			expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(AA_TEXT);
		}
	});

	test("uses a dark variant under color-scheme: dark with AA contrast across the hue wheel", async () => {
		const lightTag = await mountTag("light", 0);
		const darkTag = await mountTag("dark", 0);

		for (const hue of SAMPLED_HUES) {
			lightTag.style.setProperty("--hue", String(hue));
			darkTag.style.setProperty("--hue", String(hue));

			const light = readTagColors(lightTag);
			const dark = readTagColors(darkTag);

			expect(dark.bg).not.toBe(light.bg);
			expect(dark.fg).not.toBe(light.fg);
			expect(dark.border).not.toBe(light.border);
			expect(relativeLuminance(dark.bg)).toBeLessThan(
				relativeLuminance(dark.fg),
			);
			expect(contrastRatio(dark.fg, dark.bg)).toBeGreaterThanOrEqual(AA_TEXT);
		}
	});
});
