// Generates the PNG icons of the installable app (ADR 0030) from
// apps/web/public/logo.svg with `sharp`, which the workspace already has.
// Usage: node scripts/generate-pwa-icons.js
import { mkdirSync } from "node:fs";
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

await icon(192, 0.9, "icon-192.png");
await icon(512, 0.9, "icon-512.png");
// Maskable: the system may crop to an 80% circle, so the logo stays inside it.
await icon(512, 0.6, "icon-maskable-512.png");
// iOS ignores the manifest icons: it takes this one and rounds the corners.
await icon(180, 0.9, "apple-touch-icon.png");
