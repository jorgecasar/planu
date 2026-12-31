import type { Plugin } from "vite";

const TOKEN_VARIABLE = "VITE_WEBMCP_ORIGIN_TRIAL_TOKEN";
const EXPECTED_ORIGIN = "https://planu-app.web.app:443";
const EXPECTED_FEATURE = "WebMCP";

// Token layout: version (1), signature (64), payload length (4, big-endian), JSON.
const LENGTH_OFFSET = 1 + 64;
const PAYLOAD_OFFSET = LENGTH_OFFSET + 4;

// Never pass the token, or anything decoded from it, into the message.
function brokenToken(reason: string): Error {
	return new Error(`${TOKEN_VARIABLE} is broken: ${reason}.`);
}

function decodeBase64(token: string): Uint8Array {
	let binary: string;
	try {
		binary = atob(token);
	} catch {
		throw brokenToken("it is not base64");
	}
	// atob tolerates missing padding and inner whitespace; the round trip does not.
	if (btoa(binary) !== token) throw brokenToken("it is not strict base64");
	return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function readPayload(bytes: Uint8Array): Uint8Array {
	if (bytes.length < PAYLOAD_OFFSET) {
		throw brokenToken("it is shorter than the token header");
	}
	const declared = new DataView(bytes.buffer).getUint32(LENGTH_OFFSET);
	const payload = bytes.subarray(PAYLOAD_OFFSET);
	if (payload.length !== declared) {
		throw brokenToken("the payload does not match its declared length");
	}
	return payload;
}

function parsePayload(payload: Uint8Array): Record<string, unknown> {
	let parsed: unknown;
	try {
		const json = new TextDecoder("utf-8", { fatal: true }).decode(payload);
		parsed = JSON.parse(json);
	} catch {
		throw brokenToken("the payload is not valid JSON");
	}
	if (typeof parsed !== "object" || parsed === null) {
		throw brokenToken("the payload is not a JSON object");
	}
	return parsed as Record<string, unknown>;
}

/**
 * Stops the build on a token the browser would silently ignore. A blank one is
 * fine: the trial stays off. The signature is not checked.
 */
export function assertOriginTrialToken(token?: string): void {
	const content = token?.trim();
	if (!content) return;
	const payload = parsePayload(readPayload(decodeBase64(content)));
	if (payload["origin"] !== EXPECTED_ORIGIN) {
		throw brokenToken(`its origin is not ${EXPECTED_ORIGIN}`);
	}
	if (payload["feature"] !== EXPECTED_FEATURE) {
		throw brokenToken(`its feature is not ${EXPECTED_FEATURE}`);
	}
}

/**
 * Turns on the WebMCP origin trial (ADR 0039) by adding its token to app.html.
 * The token comes from the build environment; without one, no tag is added.
 * The landing (index.html) offers no tools, so it gets none.
 */
export function originTrialMeta(token?: string): Plugin {
	const content = token?.trim();
	return {
		name: "planu-origin-trial",
		transformIndexHtml(_html, { path }) {
			if (!content || path !== "/app.html") return [];
			return [
				{
					tag: "meta",
					attrs: { "http-equiv": "origin-trial", content },
					injectTo: "head",
				},
			];
		},
	};
}
