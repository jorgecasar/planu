import type { LookupAddress } from "node:dns";
import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import type { PageTransport, ResolvedAddress } from "./read-page.js";

/** Every address of a name, as the system resolver gives them. */
export async function resolveHost(
	hostname: string,
): Promise<ResolvedAddress[]> {
	const addresses = await lookup(hostname, { all: true, verbatim: true });
	return addresses.map((a) => ({
		address: a.address,
		family: a.family === 6 ? 6 : 4,
	}));
}

type LookupCallback = (
	error: NodeJS.ErrnoException | null,
	address: string | LookupAddress[],
	family?: number,
) => void;

/**
 * A `lookup` that always answers the address already validated: the socket
 * cannot reach anything a second, rebinding DNS answer would point at. TLS
 * still checks the certificate against the hostname of the URL.
 */
function pinnedLookup({ address, family }: ResolvedAddress) {
	return (
		_hostname: string,
		options: { all?: boolean } | number | undefined,
		callback: LookupCallback,
	): void => {
		if (typeof options === "object" && options?.all) {
			callback(null, [{ address, family }]);
		} else {
			callback(null, address, family);
		}
	};
}

/**
 * Node's http/https: no proxy, no shared agent (no pooled sockets, no
 * cookies), no redirects followed, and the request destroyed on abort.
 */
export const nodePageTransport: PageTransport = {
	get({ url, address, headers, signal }) {
		const client = url.protocol === "https:" ? https : http;
		return new Promise((resolve, reject) => {
			const request = client.request(
				url,
				{
					method: "GET",
					headers,
					agent: false,
					signal,
					lookup: pinnedLookup(address) as never,
				},
				(response) => {
					const flat: Record<string, string | undefined> = {};
					for (const [name, value] of Object.entries(response.headers)) {
						flat[name.toLowerCase()] = Array.isArray(value)
							? value.join(", ")
							: value;
					}
					resolve({
						status: response.statusCode ?? 0,
						headers: flat,
						body: response,
					});
				},
			);
			request.on("error", reject);
			request.end();
		});
	},
};
