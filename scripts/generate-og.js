/**
 * Regenerates apps/web/public/assets/landing/og.png (1200 x 630, the size the
 * Open Graph tags declare) from assets already in the repo: public/logo.svg,
 * the self-hosted Fredoka and Nunito faces and the planu theme colours.
 *
 * Built from the identity of ADR 0022 (direction C "Juego sereno"). When the
 * identity changes, edit TEMPLATE below and rerun.
 *
 * Usage: node scripts/generate-og.js
 * Needs the Playwright Chromium (`npx playwright install chromium`); adds no
 * dependency. See docs/seo-landing.md.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const PUBLIC = fileURLToPath(new URL("../apps/web/public/", import.meta.url));
const OUT = `${PUBLIC}assets/landing/og.png`;
const SIZE = { width: 1200, height: 630 };

// Colours are the brand tokens of ui/styles/theme-planu.css (light theme).
const INK = "#2b1f3a";
const BRAND = "#a93221";
const SOFT = "#fff9f2";

const font = (name, file) =>
	`@font-face{font-family:"${name}";font-weight:400 700;src:url("data:font/woff2;base64,${readFileSync(`${PUBLIC}fonts/${file}`).toString("base64")}") format("woff2")}`;

const logo = readFileSync(`${PUBLIC}logo.svg`, "utf8");

const TEMPLATE = `<!doctype html><html><head><meta charset="utf-8"><style>
${font("Fredoka", "fredoka-latin.woff2")}
${font("Nunito", "nunito-latin.woff2")}
html,body{margin:0;width:${SIZE.width}px;height:${SIZE.height}px}
body{background:${SOFT};display:flex;align-items:center;gap:56px;padding:0 96px;box-sizing:border-box}
svg{width:240px;height:240px;flex:none}
h1{font:600 150px/1 Fredoka,sans-serif;color:${BRAND};margin:0}
p{font:400 44px/1.25 Nunito,sans-serif;color:${INK};margin:12px 0 0}
</style></head><body>${logo}<div><h1>planu</h1><p>The private event planner</p></div></body></html>`;

const browser = await chromium.launch();
try {
	const page = await browser.newPage({ viewport: SIZE });
	await page.setContent(TEMPLATE);
	await page.evaluate(() => document.fonts.ready);
	writeFileSync(OUT, await page.screenshot({ type: "png" }));
	console.log(`✓ ${OUT}`);
} finally {
	await browser.close();
}
