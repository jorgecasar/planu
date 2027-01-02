import { expect, test, vi } from "vitest";
import { handlePush, type PushScope } from "./push.js";

const ORIGIN = "https://planu.test";
const LARGE_ICON_PATH = "/icons/icon-192.png";
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

type Listener = (event: never) => void;

function fakePushScope(navigatorOverride?: Navigator) {
	const listeners = new Map<string, Listener[]>();
	const showNotification = vi.fn(
		async (_title: string, _options: NotificationOptions) => {},
	);
	const scope: PushScope = {
		addEventListener(type, listener) {
			listeners.set(type, [...(listeners.get(type) ?? []), listener]);
		},
		clients: {
			matchAll: vi.fn(async () => []),
			openWindow: vi.fn(async () => undefined),
		},
		registration: { showNotification },
		location: { origin: ORIGIN },
		...(navigatorOverride ? { navigator: navigatorOverride } : {}),
	};

	const dispatchPush = async (payload?: unknown): Promise<void> => {
		const pending: Promise<unknown>[] = [];
		const event = {
			data:
				payload === undefined
					? null
					: {
							json: () => payload,
						},
			waitUntil: (promise: Promise<unknown>) => void pending.push(promise),
		};
		for (const listener of listeners.get("push") ?? []) {
			listener(event as never);
		}
		await Promise.all(pending);
	};

	return { scope, showNotification, dispatchPush };
}

interface PngInspection {
	ok: boolean;
	status: number;
	contentType: string;
	hasPngSignature: boolean;
	width: number;
	height: number;
	cornerAlphas: readonly [number, number, number, number];
	transparentRatio: number;
	opaqueRatio: number;
	fillRatioInBounds: number;
	centroidX: number;
	centroidY: number;
	maxChroma: number;
	luminanceRange: number;
}

const EMPTY_INSPECTION: Omit<PngInspection, "ok" | "status" | "contentType"> = {
	hasPngSignature: false,
	width: 0,
	height: 0,
	cornerAlphas: [0, 0, 0, 0],
	transparentRatio: 0,
	opaqueRatio: 0,
	fillRatioInBounds: 0,
	centroidX: 0,
	centroidY: 0,
	maxChroma: 0,
	luminanceRange: 0,
};

async function inspectPngAsset(path: string): Promise<PngInspection> {
	const response = await fetch(path);
	const contentType = response.headers.get("content-type") ?? "";
	if (!response.ok) {
		return {
			...EMPTY_INSPECTION,
			ok: false,
			status: response.status,
			contentType,
		};
	}

	const buffer = await response.arrayBuffer();
	const bytes = new Uint8Array(buffer);
	const hasPngSignature =
		bytes.length >= PNG_SIGNATURE.length &&
		PNG_SIGNATURE.every((expected, index) => bytes[index] === expected);

	if (!hasPngSignature) {
		return {
			...EMPTY_INSPECTION,
			ok: true,
			status: response.status,
			contentType,
		};
	}

	const bitmap = await createImageBitmap(
		new Blob([buffer], { type: "image/png" }),
	);
	try {
		const { width, height } = bitmap;
		const canvas = document.createElement("canvas");
		canvas.width = width;
		canvas.height = height;
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("2D canvas context unavailable");
		ctx.clearRect(0, 0, width, height);
		ctx.drawImage(bitmap, 0, 0);

		const { data } = ctx.getImageData(0, 0, width, height);
		const alphaAt = (x: number, y: number): number =>
			data[(y * width + x) * 4 + 3] ?? 0;
		const cornerAlphas: [number, number, number, number] = [
			alphaAt(0, 0),
			alphaAt(width - 1, 0),
			alphaAt(0, height - 1),
			alphaAt(width - 1, height - 1),
		];

		let transparentCount = 0;
		let opaqueCount = 0;
		let minX = width;
		let maxX = -1;
		let minY = height;
		let maxY = -1;
		let sumX = 0;
		let sumY = 0;
		let maxChroma = 0;
		let minLum = 255;
		let maxLum = 0;

		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				const offset = (y * width + x) * 4;
				const r = data[offset] ?? 0;
				const g = data[offset + 1] ?? 0;
				const b = data[offset + 2] ?? 0;
				const a = data[offset + 3] ?? 0;

				if (a === 0) transparentCount++;
				if (a >= 200) {
					opaqueCount++;
					if (x < minX) minX = x;
					if (x > maxX) maxX = x;
					if (y < minY) minY = y;
					if (y > maxY) maxY = y;
					sumX += x;
					sumY += y;

					const chroma = Math.max(r, g, b) - Math.min(r, g, b);
					if (chroma > maxChroma) maxChroma = chroma;
					const lum = (r + g + b) / 3;
					if (lum < minLum) minLum = lum;
					if (lum > maxLum) maxLum = lum;
				}
			}
		}

		const totalPixels = width * height;
		const boundsArea =
			opaqueCount > 0 ? (maxX - minX + 1) * (maxY - minY + 1) : 0;

		return {
			ok: true,
			status: response.status,
			contentType,
			hasPngSignature: true,
			width,
			height,
			cornerAlphas,
			transparentRatio: transparentCount / totalPixels,
			opaqueRatio: opaqueCount / totalPixels,
			fillRatioInBounds: boundsArea > 0 ? opaqueCount / boundsArea : 0,
			centroidX: opaqueCount > 0 ? sumX / opaqueCount / width : 0,
			centroidY: opaqueCount > 0 ? sumY / opaqueCount / height : 0,
			maxChroma,
			luminanceRange: opaqueCount > 0 ? maxLum - minLum : 0,
		};
	} finally {
		bitmap.close();
	}
}

test("showNotification passes a PNG badge while keeping the large icon unchanged", async () => {
	const { scope, showNotification, dispatchPush } = fakePushScope();
	handlePush(scope);

	await dispatchPush({ data: { inviteId: "MARKER_INV_HU973" } });

	expect(showNotification).toHaveBeenCalledOnce();
	const [, options] = showNotification.mock.calls[0] ?? [];
	expect(options?.icon).toBe(LARGE_ICON_PATH);
	expect(typeof options?.badge).toBe("string");
	expect(options?.badge).toMatch(/^\/.+\.png$/);
	expect(options?.badge).not.toBe(LARGE_ICON_PATH);
});

test("showNotification still sets the badge and keeps the large icon on an empty push", async () => {
	const esNavigator = {
		languages: ["es"],
		language: "es",
	} as unknown as Navigator;
	const { scope, showNotification, dispatchPush } = fakePushScope(esNavigator);
	handlePush(scope);

	await dispatchPush();

	expect(showNotification).toHaveBeenCalledOnce();
	const [, options] = showNotification.mock.calls[0] ?? [];
	expect(options?.icon).toBe(LARGE_ICON_PATH);
	expect(typeof options?.badge).toBe("string");
	expect(options?.badge).toMatch(/^\/.+\.png$/);
	expect(options?.badge).not.toBe(LARGE_ICON_PATH);
});

test("the badge asset is a monochrome PNG silhouette on a transparent background", async () => {
	const { scope, showNotification, dispatchPush } = fakePushScope();
	handlePush(scope);

	await dispatchPush({ data: { inviteId: "MARKER_INV_HU973_BADGE" } });

	expect(showNotification).toHaveBeenCalledOnce();
	const [, options] = showNotification.mock.calls[0] ?? [];
	const badge = options?.badge;
	expect(typeof badge).toBe("string");
	expect(badge).toMatch(/^\/.+\.png$/);
	if (typeof badge !== "string") return;

	const asset = await inspectPngAsset(badge);
	expect(asset.ok).toBe(true);
	expect(asset.contentType).toMatch(/^image\/png\b/);
	expect(asset.hasPngSignature).toBe(true);
	expect(asset.width).toBeGreaterThanOrEqual(48);
	expect(asset.width).toBe(asset.height);

	// Transparent background around the silhouette (unlike the opaque large icon).
	expect(asset.cornerAlphas).toEqual([0, 0, 0, 0]);
	expect(asset.transparentRatio).toBeGreaterThan(0.15);

	// Centered, non-rectangular silhouette of the logo.
	expect(asset.opaqueRatio).toBeGreaterThan(0.1);
	expect(asset.opaqueRatio).toBeLessThan(0.85);
	expect(asset.fillRatioInBounds).toBeLessThan(0.92);
	expect(asset.centroidX).toBeGreaterThan(0.35);
	expect(asset.centroidX).toBeLessThan(0.65);
	expect(asset.centroidY).toBeGreaterThan(0.35);
	expect(asset.centroidY).toBeLessThan(0.65);

	// Strictly monochrome single-tone silhouette (achromatic, flat luminance).
	expect(asset.maxChroma).toBeLessThanOrEqual(8);
	expect(asset.luminanceRange).toBeLessThanOrEqual(16);
});

test("the large notification icon remains the full-colour icon on an opaque background", async () => {
	const { scope, showNotification, dispatchPush } = fakePushScope();
	handlePush(scope);

	await dispatchPush({ data: { inviteId: "MARKER_INV_HU973_ICON" } });

	expect(showNotification).toHaveBeenCalledOnce();
	const [, options] = showNotification.mock.calls[0] ?? [];
	expect(options?.icon).toBe(LARGE_ICON_PATH);

	const asset = await inspectPngAsset(LARGE_ICON_PATH);
	expect(asset.ok).toBe(true);
	expect(asset.contentType).toMatch(/^image\/png\b/);
	expect(asset.hasPngSignature).toBe(true);
	expect(asset.width).toBe(192);
	expect(asset.height).toBe(192);
	expect(asset.cornerAlphas).toEqual([255, 255, 255, 255]);
	expect(asset.maxChroma).toBeGreaterThan(100);
});
