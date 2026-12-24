/**
 * What a URL the server is asked to read may point at (issue #778). The
 * function fetches pages on behalf of users, so it must never become a way
 * into the network it runs in (SSRF): only http/https on default ports, and
 * never an address that is not public.
 */

/** Stable reasons the client can show a message for. */
export type UrlReadReason =
	"invalid-url" | "blocked-address" | "too-large" | "unreadable" | "timeout";

export class UrlReadError extends Error {
	constructor(readonly reason: UrlReadReason) {
		super(`The page could not be read (${reason})`);
		this.name = "UrlReadError";
	}
}

const MAX_URL_LENGTH = 2048;

/** [first, prefix length] of every IPv4 range that is not public. */
const BLOCKED_V4: ReadonlyArray<readonly [string, number]> = [
	["0.0.0.0", 8], // "this network"
	["10.0.0.0", 8], // private
	["100.64.0.0", 10], // carrier-grade NAT
	["127.0.0.0", 8], // loopback
	["169.254.0.0", 16], // link-local, cloud metadata (169.254.169.254)
	["172.16.0.0", 12], // private
	["192.0.0.0", 24], // IETF protocol assignments
	["192.0.2.0", 24], // documentation
	["192.88.99.0", 24], // 6to4 relay anycast
	["192.168.0.0", 16], // private
	["198.18.0.0", 15], // benchmarking
	["198.51.100.0", 24], // documentation
	["203.0.113.0", 24], // documentation
	["224.0.0.0", 4], // multicast
	["240.0.0.0", 4], // reserved, broadcast
];

/** Strict dotted decimal: four parts, 0-255, no leading zeros. */
function parseIPv4(ip: string): number | undefined {
	const parts = ip.split(".");
	if (parts.length !== 4) return undefined;
	let value = 0;
	for (const part of parts) {
		if (!/^(0|[1-9]\d{0,2})$/.test(part)) return undefined;
		const n = Number(part);
		if (n > 255) return undefined;
		value = value * 256 + n;
	}
	return value;
}

const V4_RANGES = BLOCKED_V4.map(([first, bits]) => {
	const base = parseIPv4(first) ?? 0;
	const size = 2 ** (32 - bits);
	return [base, base + size] as const;
});

const isBlockedV4 = (value: number): boolean =>
	V4_RANGES.some(([from, to]) => value >= from && value < to);

/** The eight 16-bit groups of an IPv6 address, or undefined. */
function parseIPv6(ip: string): number[] | undefined {
	if (!/^[0-9a-f:.]+$/i.test(ip)) return undefined;
	let text = ip;
	if (text.includes(".")) {
		// A trailing dotted IPv4 (`::ffff:1.2.3.4`) becomes its two hex groups.
		const lastColon = text.lastIndexOf(":");
		const v4 = parseIPv4(text.slice(lastColon + 1));
		if (v4 === undefined) return undefined;
		const high = Math.floor(v4 / 65536).toString(16);
		const low = (v4 % 65536).toString(16);
		text = `${text.slice(0, lastColon + 1)}${high}:${low}`;
	}
	const halves = text.split("::");
	if (halves.length > 2) return undefined;
	const groups = (half: string | undefined): number[] | undefined => {
		if (!half) return [];
		const out: number[] = [];
		for (const group of half.split(":")) {
			if (!/^[0-9a-f]{1,4}$/i.test(group)) return undefined;
			out.push(Number.parseInt(group, 16));
		}
		return out;
	};
	const head = groups(halves[0]);
	const rest = groups(halves[1]);
	if (!head || !rest) return undefined;
	const known = head.length + rest.length;
	if (halves.length === 1) return known === 8 ? head : undefined;
	if (known > 7) return undefined;
	return [...head, ...Array<number>(8 - known).fill(0), ...rest];
}

const embeddedV4 = (high: number, low: number): number => high * 65536 + low;

function isBlockedV6(g: number[]): boolean {
	const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = g;
	const upperZero = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0;
	// ::ffff:a.b.c.d (IPv4-mapped): as safe as the IPv4 address it carries.
	if (upperZero && g5 === 0xffff) return isBlockedV4(embeddedV4(g6, g7));
	// 64:ff9b::a.b.c.d (NAT64): same.
	if (
		g0 === 0x64 &&
		g1 === 0xff9b &&
		g2 === 0 &&
		g3 === 0 &&
		g4 === 0 &&
		g5 === 0
	) {
		return isBlockedV4(embeddedV4(g6, g7));
	}
	// 2002:a.b.c.d::/48 (6to4): same, for the IPv4 address in groups 1-2.
	if (g0 === 0x2002) return isBlockedV4(embeddedV4(g1, g2));
	// Only global unicast (2000::/3) is public. That excludes ::, ::1,
	// IPv4-compatible ::a.b.c.d, fc00::/7, fe80::/10, ff00::/8 and the rest.
	if (g0 < 0x2000 || g0 > 0x3fff) return true;
	// Exceptions inside 2000::/3.
	if (g0 === 0x2001 && g1 < 0x0200) return true; // IETF assignments, Teredo
	if (g0 === 0x2001 && g1 === 0x0db8) return true; // documentation
	if (g0 === 0x3fff && g1 < 0x1000) return true; // documentation (3fff::/20)
	return false;
}

/**
 * True unless `ip` is a plain, public IPv4 or IPv6 address. Anything that is
 * not an IP (a name, a zone id, a malformed literal) is blocked too.
 */
export function isBlockedAddress(ip: string): boolean {
	const v4 = parseIPv4(ip);
	if (v4 !== undefined) return isBlockedV4(v4);
	if (!ip.includes(":")) return true;
	const v6 = parseIPv6(ip);
	return v6 ? isBlockedV6(v6) : true;
}

/** Names that only mean something inside a network. */
const INTERNAL_SUFFIXES = [
	".localhost",
	".local",
	".internal",
	".lan",
	".home.arpa",
	".intranet",
	".corp",
];

function isInternalName(hostname: string): boolean {
	const name = hostname.toLowerCase().replace(/\.$/, "");
	if (name === "localhost" || !name.includes(".")) return true;
	return INTERNAL_SUFFIXES.some((suffix) => name.endsWith(suffix));
}

/** An IP literal from a URL hostname (`[::1]` → `::1`), or undefined. */
export function literalAddress(hostname: string): string | undefined {
	if (hostname.startsWith("[") && hostname.endsWith("]")) {
		return hostname.slice(1, -1);
	}
	return parseIPv4(hostname) === undefined ? undefined : hostname;
}

/**
 * The URL to fetch, or a `UrlReadError`: `invalid-url` for anything that is
 * not plain http/https on a default port without credentials,
 * `blocked-address` for a literal non-public IP or an internal name. Names
 * still have to be resolved and checked before connecting.
 */
export function parsePageUrl(raw: unknown): URL {
	if (typeof raw !== "string") throw new UrlReadError("invalid-url");
	const text = raw.trim();
	if (text.length === 0 || text.length > MAX_URL_LENGTH) {
		throw new UrlReadError("invalid-url");
	}
	let url: URL;
	try {
		url = new URL(text);
	} catch {
		throw new UrlReadError("invalid-url");
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") {
		throw new UrlReadError("invalid-url");
	}
	if (url.username || url.password || url.port !== "") {
		throw new UrlReadError("invalid-url");
	}
	if (url.href.length > MAX_URL_LENGTH) throw new UrlReadError("invalid-url");
	url.hash = "";

	const literal = literalAddress(url.hostname);
	if (literal !== undefined) {
		if (isBlockedAddress(literal)) throw new UrlReadError("blocked-address");
	} else if (isInternalName(url.hostname)) {
		throw new UrlReadError("blocked-address");
	}
	return url;
}
