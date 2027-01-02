/** Sizes and cuts for limits that are expressed in UTF-8 bytes. */

const encoder = new TextEncoder();

export function utf8ByteLength(text: string): number {
	return encoder.encode(text).length;
}

/** The longest prefix of `text` within `maxBytes`, never splitting a character. */
export function truncateUtf8(text: string, maxBytes: number): string {
	// A UTF-16 code unit takes at most 3 bytes, so no larger buffer is needed.
	const size = Math.max(0, Math.min(maxBytes, text.length * 3));
	// `encodeInto` only writes whole characters; `read` counts UTF-16 units.
	const { read } = encoder.encodeInto(text, new Uint8Array(size));
	return text.slice(0, read);
}
