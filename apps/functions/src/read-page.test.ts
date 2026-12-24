import { HttpsError } from "firebase-functions/v2/https";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_LIMITS } from "./cloud-ai-limits.js";
import {
	handleReadPageRequest,
	MAX_PAGE_BYTES,
	type PageResponse,
	type ReadPageDeps,
	USER_AGENT,
} from "./read-page.js";

const NOW = new Date("2026-12-20T10:15:00Z");
const user = { uid: "u1", token: {} };
const PUBLIC = { address: "93.184.216.34", family: 4 as const };

async function* chunks(...parts: string[]): AsyncIterable<Uint8Array> {
	for (const part of parts) yield new TextEncoder().encode(part);
}

const html = (body: string, headers: PageResponse["headers"] = {}) =>
	({
		status: 200,
		headers: { "content-type": "text/html; charset=utf-8", ...headers },
		body: chunks(body),
	}) satisfies PageResponse;

const redirect = (location: string, status = 302): PageResponse => ({
	status,
	headers: { location },
	body: chunks(),
});

function deps(over: Partial<ReadPageDeps> = {}): ReadPageDeps {
	return {
		resolve: vi.fn(async () => [PUBLIC]),
		transport: {
			get: vi.fn(async () =>
				html("<title>Cena</title><p>Cena el sábado a las 21:00</p>"),
			),
		},
		usage: { reserve: vi.fn(async () => undefined) },
		models: { limits: vi.fn(async () => ({ ...DEFAULT_LIMITS })) },
		now: () => NOW,
		...over,
	};
}

async function failure(
	promise: Promise<unknown>,
): Promise<{ code: string; reason?: unknown } | undefined> {
	try {
		await promise;
	} catch (error) {
		if (!(error instanceof HttpsError)) return { code: "other" };
		const details = error.details as { reason?: unknown } | undefined;
		return { code: error.code, reason: details?.reason };
	}
	return undefined;
}

const read = (url: unknown, d: ReadPageDeps) =>
	handleReadPageRequest({ auth: user, data: { url } }, d);

describe("who may call", () => {
	it("rejects an unauthenticated call before touching the network", async () => {
		const d = deps();
		expect(
			await failure(
				handleReadPageRequest({ data: { url: "https://example.com" } }, d),
			),
		).toEqual({ code: "unauthenticated" });
		expect(d.resolve).not.toHaveBeenCalled();
		expect(d.usage.reserve).not.toHaveBeenCalled();
	});

	it("rejects a malformed request", async () => {
		const d = deps();
		expect(
			await failure(handleReadPageRequest({ auth: user, data: "x" }, d)),
		).toEqual({ code: "invalid-argument", reason: "invalid-url" });
	});
});

describe("the happy path", () => {
	it("returns the final URL, the title and the readable text", async () => {
		const d = deps();
		expect(await read("https://example.com/evento", d)).toEqual({
			url: "https://example.com/evento",
			title: "Cena",
			text: "Cena el sábado a las 21:00",
		});
	});

	it("connects to the address it validated, with a clear User-Agent and no credentials", async () => {
		const d = deps();
		await read("https://example.com/evento", d);

		expect(d.resolve).toHaveBeenCalledWith("example.com");
		const call = vi.mocked(d.transport.get).mock.calls[0]?.[0];
		expect(call?.url.href).toBe("https://example.com/evento");
		expect(call?.address).toEqual(PUBLIC);
		expect(call?.headers["user-agent"]).toBe(USER_AGENT);
		expect(USER_AGENT).toMatch(/planu/i);
		const names = Object.keys(call?.headers ?? {}).map((h) => h.toLowerCase());
		expect(names).not.toContain("cookie");
		expect(names).not.toContain("authorization");
		expect(call?.headers["accept-encoding"]).toBe("identity");
	});

	it("reads text/plain as is", async () => {
		const d = deps({
			transport: {
				get: vi.fn(async () => ({
					status: 200,
					headers: { "content-type": "text/plain" },
					body: chunks("Fiesta ", "<b>el lunes</b>"),
				})),
			},
		});
		expect(await read("https://example.com/a.txt", d)).toEqual({
			url: "https://example.com/a.txt",
			title: "",
			text: "Fiesta <b>el lunes</b>",
		});
	});

	it("decodes the charset the server declares", async () => {
		const latin1 = Uint8Array.from([0x63, 0x61, 0x66, 0xe9]); // "café"
		const d = deps({
			transport: {
				get: vi.fn(async () => ({
					status: 200,
					headers: { "content-type": "text/plain; charset=ISO-8859-1" },
					body: (async function* () {
						yield latin1;
					})(),
				})),
			},
		});
		expect((await read("https://example.com/", d)).text).toBe("café");
	});
});

describe("usage limits", () => {
	it("takes a slot in its own counters, not in the AI generation ones", async () => {
		const d = deps();
		await read("https://example.com/", d);
		const slots = vi.mocked(d.usage.reserve).mock.calls[0]?.[1] ?? [];
		expect(slots.map((s) => s.key)).toEqual([
			"url_h2026122010",
			"url_d20261220",
			"url_w20261214",
			"url_m202612",
		]);
		expect(d.models.limits).toHaveBeenCalledWith("u1");
	});

	it("refuses when a window is full, without fetching", async () => {
		const d = deps({
			usage: { reserve: vi.fn(async () => "hour" as const) },
		});
		expect(await failure(read("https://example.com/", d))).toEqual({
			code: "resource-exhausted",
		});
		expect(d.transport.get).not.toHaveBeenCalled();
	});

	it("does not take a slot for a URL that is invalid", async () => {
		const d = deps();
		await failure(read("ftp://example.com/", d));
		await failure(read("http://127.0.0.1/", d));
		expect(d.usage.reserve).not.toHaveBeenCalled();
	});
});

describe("SSRF protections", () => {
	it.each([
		"file:///etc/passwd",
		"https://user:pw@example.com/",
		"https://example.com:8443/",
	])("rejects %s as invalid-url", async (url) => {
		const d = deps();
		expect(await failure(read(url, d))).toEqual({
			code: "invalid-argument",
			reason: "invalid-url",
		});
		expect(d.transport.get).not.toHaveBeenCalled();
	});

	it("rejects a name that resolves to a private address", async () => {
		const d = deps({
			resolve: vi.fn(async () => [{ address: "10.0.0.5", family: 4 as const }]),
		});
		expect(await failure(read("https://evil.example/", d))).toEqual({
			code: "invalid-argument",
			reason: "blocked-address",
		});
		expect(d.transport.get).not.toHaveBeenCalled();
	});

	it("rejects a name when ANY of its addresses is private", async () => {
		const d = deps({
			resolve: vi.fn(async () => [
				PUBLIC,
				{ address: "::ffff:169.254.169.254", family: 6 as const },
			]),
		});
		expect((await failure(read("https://evil.example/", d)))?.reason).toBe(
			"blocked-address",
		);
		expect(d.transport.get).not.toHaveBeenCalled();
	});

	it("rejects the metadata server by literal address", async () => {
		const d = deps();
		expect(
			(await failure(read("http://169.254.169.254/computeMetadata/v1/", d)))
				?.reason,
		).toBe("blocked-address");
		expect(d.resolve).not.toHaveBeenCalled();
	});

	it("re-validates every redirect", async () => {
		const resolve = vi.fn(async (host: string) =>
			host === "internal.example"
				? [{ address: "127.0.0.1", family: 4 as const }]
				: [PUBLIC],
		);
		const d = deps({
			resolve,
			transport: {
				get: vi.fn(async () => redirect("https://internal.example/admin")),
			},
		});
		expect((await failure(read("https://example.com/", d)))?.reason).toBe(
			"blocked-address",
		);
		expect(d.transport.get).toHaveBeenCalledTimes(1);
		expect(resolve).toHaveBeenCalledWith("internal.example");
	});

	it("rejects a redirect to a literal private address or another scheme", async () => {
		for (const [location, reason] of [
			["http://[::1]/", "blocked-address"],
			["http://169.254.169.254/", "blocked-address"],
			["file:///etc/passwd", "invalid-url"],
		] as const) {
			const d = deps({
				transport: { get: vi.fn(async () => redirect(location)) },
			});
			expect((await failure(read("https://example.com/", d)))?.reason).toBe(
				reason,
			);
		}
	});

	it("follows up to 3 redirects, resolving relative locations", async () => {
		const get = vi
			.fn<ReadPageDeps["transport"]["get"]>()
			.mockResolvedValueOnce(redirect("/b", 301))
			.mockResolvedValueOnce(redirect("https://www.example.com/c", 307))
			.mockResolvedValueOnce(redirect("d", 308))
			.mockResolvedValueOnce(html("<p>fin</p>"));
		const d = deps({ transport: { get } });

		const page = await read("https://example.com/a", d);
		expect(page.url).toBe("https://www.example.com/d");
		expect(page.text).toBe("fin");
		expect(get).toHaveBeenCalledTimes(4);
		expect(d.resolve).toHaveBeenCalledWith("www.example.com");
	});

	it("stops after 3 redirects", async () => {
		const d = deps({
			transport: { get: vi.fn(async () => redirect("/again")) },
		});
		expect((await failure(read("https://example.com/", d)))?.reason).toBe(
			"unreadable",
		);
		expect(d.transport.get).toHaveBeenCalledTimes(4);
	});
});

describe("what the response may be", () => {
	it.each([
		"application/json",
		"application/pdf",
		"image/png",
		"application/octet-stream",
		undefined,
	])("rejects the content type %s as unreadable", async (type) => {
		const d = deps({
			transport: {
				get: vi.fn(async () => ({
					status: 200,
					headers: { "content-type": type },
					body: chunks("{}"),
				})),
			},
		});
		expect((await failure(read("https://example.com/", d)))?.reason).toBe(
			"unreadable",
		);
	});

	it("rejects a compressed body it did not ask for", async () => {
		const d = deps({
			transport: {
				get: vi.fn(async () =>
					html("<p>x</p>", { "content-encoding": "gzip" }),
				),
			},
		});
		expect((await failure(read("https://example.com/", d)))?.reason).toBe(
			"unreadable",
		);
	});

	it.each([404, 500, 403])("rejects HTTP %i as unreadable", async (status) => {
		const d = deps({
			transport: {
				get: vi.fn(async () => ({ ...html("<p>x</p>"), status })),
			},
		});
		expect((await failure(read("https://example.com/", d)))?.reason).toBe(
			"unreadable",
		);
	});

	it("rejects a page without readable text", async () => {
		const d = deps({
			transport: {
				get: vi.fn(async () => html("<script>app()</script><div></div>")),
			},
		});
		expect((await failure(read("https://example.com/", d)))?.reason).toBe(
			"unreadable",
		);
	});

	it("rejects a declared length over the limit before reading", async () => {
		const d = deps({
			transport: {
				get: vi.fn(async () =>
					html("<p>x</p>", { "content-length": String(MAX_PAGE_BYTES + 1) }),
				),
			},
		});
		expect(await failure(read("https://example.com/", d))).toEqual({
			code: "failed-precondition",
			reason: "too-large",
		});
	});

	it("stops reading a body that grows past the limit while streaming", async () => {
		let served = 0;
		const big = "x".repeat(64 * 1024);
		const d = deps({
			transport: {
				get: vi.fn(async () => ({
					status: 200,
					headers: { "content-type": "text/html" },
					body: (async function* () {
						for (;;) {
							served++;
							yield new TextEncoder().encode(big);
						}
					})(),
				})),
			},
		});
		expect((await failure(read("https://example.com/", d)))?.reason).toBe(
			"too-large",
		);
		expect(served).toBeLessThanOrEqual(MAX_PAGE_BYTES / big.length + 2);
	});

	it("maps a network failure to unreadable", async () => {
		const d = deps({
			transport: {
				get: vi.fn(async () => {
					throw Object.assign(new Error("connect ECONNREFUSED"), {
						code: "ECONNREFUSED",
					});
				}),
			},
		});
		expect((await failure(read("https://example.com/", d)))?.reason).toBe(
			"unreadable",
		);
	});

	it("maps a name that does not resolve to unreadable", async () => {
		const d = deps({
			resolve: vi.fn(async () => {
				throw Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" });
			}),
		});
		expect((await failure(read("https://nope.example/", d)))?.reason).toBe(
			"unreadable",
		);
	});
});

describe("time limit", () => {
	it("aborts a page that takes too long and answers timeout", async () => {
		let aborted = false;
		const d = deps({
			timeoutMs: 20,
			transport: {
				get: vi.fn(
					({ signal }) =>
						new Promise<PageResponse>((_, reject) => {
							signal.addEventListener("abort", () => {
								aborted = true;
								reject(new DOMException("aborted", "AbortError"));
							});
						}),
				),
			},
		});
		expect(await failure(read("https://example.com/", d))).toEqual({
			code: "deadline-exceeded",
			reason: "timeout",
		});
		expect(aborted).toBe(true);
	});

	it("also covers a body that trickles in", async () => {
		const d = deps({
			timeoutMs: 20,
			transport: {
				get: vi.fn(async () => ({
					status: 200,
					headers: { "content-type": "text/html" },
					body: (async function* () {
						yield new TextEncoder().encode("<p>a");
						await new Promise((r) => setTimeout(r, 200));
						yield new TextEncoder().encode("b</p>");
					})(),
				})),
			},
		});
		expect((await failure(read("https://example.com/", d)))?.reason).toBe(
			"timeout",
		);
	});
});
