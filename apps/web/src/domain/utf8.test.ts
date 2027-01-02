import { describe, expect, test } from "vitest";

type Utf8ByteLength = (text: string) => number;
type TruncateUtf8 = (text: string, maxBytes: number) => string;

const MODULE = "./utf8.js";

async function loadUtf8(): Promise<{
	utf8ByteLength?: Utf8ByteLength;
	truncateUtf8?: TruncateUtf8;
}> {
	try {
		return (await import(/* @vite-ignore */ MODULE)) as {
			utf8ByteLength?: Utf8ByteLength;
			truncateUtf8?: TruncateUtf8;
		};
	} catch {
		// Module does not exist yet before implementation.
		return {};
	}
}

describe("utf8ByteLength", () => {
	test.each<[string, number]>([
		["", 0],
		["hello", 5],
		["ñ", 2],
		["café", 5],
		["¡Hola!", 7],
		["€", 3],
		["10€", 5],
		["東京", 6],
		["🎉", 4],
		["a🎉b", 6],
		["Café 10€ 🎉", 16],
	])("returns UTF-8 byte length of %j as %d", async (text, expectedBytes) => {
		const { utf8ByteLength } = await loadUtf8();
		expect(utf8ByteLength).toBeDefined();
		if (!utf8ByteLength) return;

		expect(utf8ByteLength(text)).toBe(expectedBytes);
	});
});

describe("truncateUtf8", () => {
	test("returns the original text unchanged when it fits within maxBytes", async () => {
		const { truncateUtf8 } = await loadUtf8();
		expect(truncateUtf8).toBeDefined();
		if (!truncateUtf8) return;

		expect(truncateUtf8("", 10)).toBe("");
		expect(truncateUtf8("hello", 10)).toBe("hello");
		expect(truncateUtf8("hello", 5)).toBe("hello");
		expect(truncateUtf8("café", 5)).toBe("café");
		expect(truncateUtf8("🎉", 4)).toBe("🎉");
	});

	test("returns an empty string when maxBytes is zero or negative", async () => {
		const { truncateUtf8 } = await loadUtf8();
		expect(truncateUtf8).toBeDefined();
		if (!truncateUtf8) return;

		expect(truncateUtf8("hello", 0)).toBe("");
		expect(truncateUtf8("hello", -5)).toBe("");
	});

	test("truncates ASCII text at the exact byte boundary", async () => {
		const { truncateUtf8 } = await loadUtf8();
		expect(truncateUtf8).toBeDefined();
		if (!truncateUtf8) return;

		expect(truncateUtf8("abcdef", 3)).toBe("abc");
	});

	test("never splits multi-byte UTF-8 characters or surrogate pairs", async () => {
		const { truncateUtf8, utf8ByteLength } = await loadUtf8();
		expect(truncateUtf8).toBeDefined();
		expect(utf8ByteLength).toBeDefined();
		if (!truncateUtf8 || !utf8ByteLength) return;

		// 2-byte character: "café" = 1+1+1+2 = 5 bytes
		expect(truncateUtf8("café", 4)).toBe("caf");
		expect(truncateUtf8("café", 3)).toBe("caf");

		// 3-byte character: "a€b" = 1+3+1 = 5 bytes
		expect(truncateUtf8("a€b", 3)).toBe("a");
		expect(truncateUtf8("a€b", 4)).toBe("a€");

		// 4-byte surrogate pair: "a🎉b" = 1+4+1 = 6 bytes
		expect(truncateUtf8("a🎉b", 4)).toBe("a");
		expect(truncateUtf8("a🎉b", 5)).toBe("a🎉");
		expect(truncateUtf8("🎉🎉", 3)).toBe("");
		expect(truncateUtf8("🎉🎉", 4)).toBe("🎉");
		expect(truncateUtf8("🎉🎉", 7)).toBe("🎉");
		expect(truncateUtf8("🎉🎉", 8)).toBe("🎉🎉");

		expect(utf8ByteLength(truncateUtf8("a🎉b", 4))).toBeLessThanOrEqual(4);
	});

	test("handles large multi-byte strings without exceeding maxBytes", async () => {
		const { truncateUtf8, utf8ByteLength } = await loadUtf8();
		expect(truncateUtf8).toBeDefined();
		expect(utf8ByteLength).toBeDefined();
		if (!truncateUtf8 || !utf8ByteLength) return;

		const input = "é".repeat(5000);
		const truncated = truncateUtf8(input, 1001);

		expect(truncated).toBe("é".repeat(500));
		expect(utf8ByteLength(truncated)).toBe(1000);
	});
});
