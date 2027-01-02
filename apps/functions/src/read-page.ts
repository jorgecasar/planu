import { TextDecoder } from "node:util";
import { logger } from "firebase-functions";
import {
	type FunctionsErrorCode,
	HttpsError,
} from "firebase-functions/v2/https";
import { slotsFor } from "./cloud-ai-limits.js";
import type { UsageStore } from "./generate-with-cloud-ai.js";
import { htmlToText, MAX_TEXT_CHARS } from "./html-to-text.js";
import { asError } from "./log-error.js";
import type { ModelSource } from "./remote-config-model.js";
import {
	isBlockedAddress,
	literalAddress,
	parsePageUrl,
	UrlReadError,
	type UrlReadReason,
} from "./url-safety.js";

/**
 * Bytes of body read at most; a page past this is `too-large`. Uncompressed,
 * ticket and city-guide sites run from 300 KB to 1.2 MB (measured 2026-12-23:
 * Meetup 292 KB, Ticketmaster 546 KB, Eventbrite 892 KB, esMadrid 1155 KB).
 */
export const MAX_PAGE_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const READ_TIMEOUT_MS = 8_000;
export const USER_AGENT =
	"planu-link-reader/1.0 (+https://planu-app.web.app; reads one page a user shared to create a plan)";

const REDIRECTS: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);
const READABLE_TYPES: ReadonlySet<string> = new Set([
	"text/html",
	"text/plain",
]);

export interface ResolvedAddress {
	address: string;
	family: 4 | 6;
}

export interface PageResponse {
	status: number;
	/** Lower-case header names. */
	headers: Record<string, string | undefined>;
	body: AsyncIterable<Uint8Array>;
}

/**
 * One GET to `url`, connecting to `address` and nowhere else (no DNS of its
 * own: that is what defeats DNS rebinding), never following redirects, and
 * giving up when `signal` aborts.
 */
export interface PageTransport {
	get(input: {
		url: URL;
		address: ResolvedAddress;
		headers: Record<string, string>;
		signal: AbortSignal;
	}): Promise<PageResponse>;
}

export interface ReadPageDeps {
	/** Every address the name resolves to. */
	resolve(hostname: string): Promise<ResolvedAddress[]>;
	transport: PageTransport;
	usage: Pick<UsageStore, "reserve">;
	models: Pick<ModelSource, "limits">;
	now?: () => Date;
	timeoutMs?: number;
}

export interface ReadPageRequest {
	auth?: { uid: string; token: Record<string, unknown> } | undefined;
	data: unknown;
}

export interface ReadPageResult {
	/** Where the page ended up after redirects. */
	url: string;
	title: string;
	text: string;
}

const CODES: Record<UrlReadReason, FunctionsErrorCode> = {
	"invalid-url": "invalid-argument",
	"blocked-address": "invalid-argument",
	"too-large": "failed-precondition",
	unreadable: "failed-precondition",
	timeout: "deadline-exceeded",
};

export const toHttpsError = (reason: UrlReadReason): HttpsError =>
	new HttpsError(CODES[reason], `The page could not be read (${reason})`, {
		reason,
	});

const fail = (reason: UrlReadReason): never => {
	throw new UrlReadError(reason);
};

/** The one address to connect to; every address of the name must be public. */
async function addressFor(
	url: URL,
	resolve: ReadPageDeps["resolve"],
): Promise<ResolvedAddress> {
	const literal = literalAddress(url.hostname);
	if (literal !== undefined) {
		// parsePageUrl already refused a non-public literal.
		return { address: literal, family: literal.includes(":") ? 6 : 4 };
	}
	let addresses: ResolvedAddress[];
	try {
		addresses = await resolve(url.hostname);
	} catch {
		return fail("unreadable");
	}
	// ALL of them: a name with one public and one private address could
	// otherwise be steered to the private one.
	if (addresses.some((a) => isBlockedAddress(a.address))) {
		return fail("blocked-address");
	}
	return addresses[0] ?? fail("unreadable");
}

function decoderFor(contentType: string): TextDecoder {
	const charset = /charset\s*=\s*"?([\w.:-]+)/i.exec(contentType)?.[1];
	try {
		return new TextDecoder(charset ?? "utf-8");
	} catch {
		return new TextDecoder("utf-8");
	}
}

async function readBody(response: PageResponse): Promise<Uint8Array> {
	const declared = Number(response.headers["content-length"]);
	if (Number.isFinite(declared) && declared > MAX_PAGE_BYTES) {
		fail("too-large");
	}
	const parts: Uint8Array[] = [];
	let size = 0;
	for await (const chunk of response.body) {
		size += chunk.byteLength;
		// Checked while streaming: a missing or lying Content-Length changes nothing.
		if (size > MAX_PAGE_BYTES) fail("too-large");
		parts.push(chunk);
	}
	const body = new Uint8Array(size);
	let offset = 0;
	for (const part of parts) {
		body.set(part, offset);
		offset += part.byteLength;
	}
	return body;
}

const HEADERS: Record<string, string> = {
	"user-agent": USER_AGENT,
	accept: "text/html,text/plain;q=0.9",
	// Uncompressed: no decompression bomb, and the byte limit is the real size.
	"accept-encoding": "identity",
};

/** Fetches `start`, re-validating every hop; resolves to the page as text. */
async function fetchPage(
	start: URL,
	deps: ReadPageDeps,
	signal: AbortSignal,
): Promise<ReadPageResult> {
	let url = start;
	for (let hop = 0; ; hop++) {
		const address = await addressFor(url, deps.resolve);
		let response: PageResponse;
		try {
			response = await deps.transport.get({
				url,
				address,
				headers: { ...HEADERS },
				signal,
			});
		} catch (cause) {
			if (signal.aborted) return fail("timeout");
			logger.info("page fetch failed", {
				code: (cause as { code?: unknown }).code ?? "unknown",
			});
			return fail("unreadable");
		}

		if (REDIRECTS.has(response.status)) {
			const location = response.headers["location"];
			if (!location || hop >= MAX_REDIRECTS) return fail("unreadable");
			let next: string;
			try {
				next = new URL(location, url).href;
			} catch {
				return fail("invalid-url");
			}
			url = parsePageUrl(next);
			continue;
		}
		if (response.status < 200 || response.status > 299) {
			return fail("unreadable");
		}

		const contentType = response.headers["content-type"] ?? "";
		const mime = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
		if (!READABLE_TYPES.has(mime)) return fail("unreadable");
		const encoding = response.headers["content-encoding"]?.trim().toLowerCase();
		if (encoding && encoding !== "identity") return fail("unreadable");

		let bytes: Uint8Array;
		try {
			bytes = await readBody(response);
		} catch (cause) {
			if (cause instanceof UrlReadError) throw cause;
			return fail(signal.aborted ? "timeout" : "unreadable");
		}
		const raw = decoderFor(contentType).decode(bytes);
		const page =
			mime === "text/html"
				? htmlToText(raw)
				: { title: "", text: raw.trim().slice(0, MAX_TEXT_CHARS) };
		if (page.text.length === 0) return fail("unreadable");
		return { url: url.href, ...page };
	}
}

/** `fetchPage` under one deadline for the whole read, redirects and body included. */
export async function fetchWithDeadline(
	url: URL,
	deps: ReadPageDeps,
): Promise<ReadPageResult> {
	const controller = new AbortController();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const deadline = new Promise<never>((_, reject) => {
		timer = setTimeout(() => {
			controller.abort();
			reject(new UrlReadError("timeout"));
		}, deps.timeoutMs ?? READ_TIMEOUT_MS);
	});
	const work = fetchPage(url, deps, controller.signal);
	// The loser of the race must not surface as an unhandled rejection.
	work.catch(() => {});
	try {
		return await Promise.race([work, deadline]);
	} finally {
		clearTimeout(timer);
		// Also on success or another failure: closes any half-read connection.
		controller.abort();
	}
}

/**
 * Reads the page at a URL the user gave, for the client's text-to-event
 * generator (issue #778): no model is called here. Sign-in is required (not
 * premium: the on-device model can use the text too); the read takes a slot
 * in its own per-window counters (`url_` keys), with the same limits as cloud
 * AI. The URL is never stored or logged.
 */
export async function handleReadPageRequest(
	request: ReadPageRequest,
	deps: ReadPageDeps,
): Promise<ReadPageResult> {
	const { auth, data } = request;
	if (!auth) throw new HttpsError("unauthenticated", "Sign in first");

	let url: URL;
	try {
		const raw =
			typeof data === "object" && data !== null
				? (data as Record<string, unknown>)["url"]
				: undefined;
		url = parsePageUrl(raw);
	} catch (error) {
		if (error instanceof UrlReadError) throw toHttpsError(error.reason);
		throw error;
	}

	const slots = slotsFor(
		(deps.now ?? (() => new Date()))(),
		await deps.models.limits(auth.uid),
	).map((slot) => ({ ...slot, key: `url_${slot.key}` }));
	const full = await deps.usage.reserve(auth.uid, slots);
	if (full) {
		throw new HttpsError(
			"resource-exhausted",
			`The ${full} limit of page reads was reached`,
		);
	}

	// The slot stays taken even if the read fails: failed reads are exactly
	// what someone probing the network would make many of.
	try {
		return await fetchWithDeadline(url, deps);
	} catch (error) {
		if (error instanceof UrlReadError) throw toHttpsError(error.reason);
		logger.error("page read failed", asError(error));
		throw new HttpsError("internal", "The page could not be read");
	}
}
