// Generates the PNG icons of the installable app (ADR 0030) from
// apps/web/public/logo.svg with `sharp`, which the workspace already has.
// Usage: node scripts/generate-pwa-icons.js
import { mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const PAPER = "#fff9f2";
const SOURCE = fileURLToPath(
	new URL("../apps/web/public/logo.svg", import.meta.url),
);
const OUT = new URL("../apps/web/public/icons/", import.meta.url);

mkdirSync(OUT, { recursive: true });

/** The logo on the paper colour; `ratio` is the share of the canvas it fills. */
async function icon(size, ratio, name) {
	const logo = await sharp(SOURCE, { density: 512 })
		.resize(Math.round(size * ratio), Math.round(size * ratio))
		.png()
		.toBuffer();
	await sharp({
		create: { width: size, height: size, channels: 4, background: PAPER },
	})
		.composite([{ input: logo, gravity: "centre" }])
		.png({ compressionLevel: 9 })
		.toFile(fileURLToPath(new URL(name, OUT)));
	console.log(`✓ ${name}`);
}

const BADGE_SIZE = 96;
const BADGE_MARGIN = 6;
// Width of the ticket in the 64-unit viewBox once tilted 8°, rounded corners
// included: 24·cos8° + 16·sin8° + 24.
const TICKET_WIDTH = 50;

/**
 * The logo keeping only the ticket (`t`) or only its line and smile (`d`), in
 * white. The cutouts are bolder and the dots sparser than in the logo, so they
 * survive the 24px of the status bar.
 */
function badgeLayer(svg, keep) {
	const drop = keep === "t" ? "d" : "t";
	return svg
		.replace(
			/<style>[\s\S]*?<\/style>/,
			"<style>.t{fill:#fff}.d{fill:none;stroke:#fff;stroke-width:5;stroke-linecap:round}</style>",
		)
		.replace(/<circle[^>]*>/g, "")
		.replace(new RegExp(`<path class="${drop}"[^>]*>`, "g"), "")
		.replace('stroke-dasharray=".1 6.2"', 'stroke-dasharray=".1 8.56"');
}

/** Renders a layer with the ticket centred and BADGE_MARGIN around it. */
function renderBadgeLayer(svg) {
	const scaled = Math.round(
		(64 * (BADGE_SIZE - 2 * BADGE_MARGIN)) / TICKET_WIDTH,
	);
	const offset = Math.round((scaled - BADGE_SIZE) / 2);
	return sharp(Buffer.from(svg), { density: 512 })
		.resize(scaled, scaled)
		.extract({
			left: offset,
			top: offset,
			width: BADGE_SIZE,
			height: BADGE_SIZE,
		})
		.png()
		.toBuffer();
}

/**
 * The push notification badge (HU-973). Android only reads its alpha channel: a
 * white ticket on transparency, with the dotted line and the smile as holes.
 */
async function badge() {
	const svg = readFileSync(SOURCE, "utf8");
	const [ticket, cutout] = await Promise.all(
		["t", "d"].map((keep) => renderBadgeLayer(badgeLayer(svg, keep))),
	);
	await sharp({
		create: {
			width: BADGE_SIZE,
			height: BADGE_SIZE,
			channels: 4,
			background: { r: 0, g: 0, b: 0, alpha: 0 },
		},
	})
		.composite([{ input: ticket }, { input: cutout, blend: "dest-out" }])
		.png({ compressionLevel: 9 })
		.toFile(fileURLToPath(new URL("badge-96.png", OUT)));
	console.log("✓ badge-96.png");
}

await icon(192, 0.9, "icon-192.png");
await icon(512, 0.9, "icon-512.png");
// Maskable: the system may crop to an 80% circle, so the logo stays inside it.
await icon(512, 0.6, "icon-maskable-512.png");
// iOS ignores the manifest icons: it takes this one and rounds the corners.
await icon(180, 0.9, "apple-touch-icon.png");
await badge();
