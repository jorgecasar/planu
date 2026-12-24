import { describe, expect, it } from "vitest";
import { isBlockedAddress, parsePageUrl, UrlReadError } from "./url-safety.js";

describe("isBlockedAddress", () => {
	it.each([
		"0.0.0.0",
		"0.1.2.3",
		"10.0.0.1",
		"10.255.255.255",
		"100.64.0.1",
		"100.127.255.254",
		"127.0.0.1",
		"127.53.1.1",
		"169.254.169.254",
		"169.254.0.1",
		"172.16.0.1",
		"172.31.255.255",
		"192.0.0.8",
		"192.0.2.1",
		"192.168.1.1",
		"198.18.0.1",
		"198.19.255.255",
		"198.51.100.7",
		"203.0.113.9",
		"224.0.0.1",
		"239.255.255.250",
		"240.0.0.1",
		"255.255.255.255",
	])("blocks the IPv4 %s", (ip) => {
		expect(isBlockedAddress(ip)).toBe(true);
	});

	it.each([
		"::",
		"::1",
		"fe80::1",
		"febf::1",
		"fc00::1",
		"fd12:3456:789a::1",
		"ff02::1",
		"::ffff:127.0.0.1",
		"::ffff:7f00:1",
		"::ffff:169.254.169.254",
		"::ffff:10.0.0.1",
		"::127.0.0.1",
		"64:ff9b::a9fe:a9fe",
		"64:ff9b::10.0.0.1",
		"2001:db8::1",
		"2002:7f00:1::",
		"2002:a9fe:a9fe::1",
		"fd00:ec2::254",
	])("blocks the IPv6 %s", (ip) => {
		expect(isBlockedAddress(ip)).toBe(true);
	});

	it.each([
		"8.8.8.8",
		"1.1.1.1",
		"93.184.216.34",
		"172.32.0.1",
		"172.15.255.255",
		"100.128.0.1",
		"169.255.0.1",
		"2606:4700:4700::1111",
		"2a00:1450:4003:80f::200e",
		"::ffff:8.8.8.8",
		"64:ff9b::808:808",
	])("lets the public %s through", (ip) => {
		expect(isBlockedAddress(ip)).toBe(false);
	});

	it.each([
		"",
		"localhost",
		"999.1.1.1",
		"1.2.3",
		"01.2.3.4",
		"1:2:3:4:5:6:7:8:9",
		"fe80::1%eth0",
		"not an ip",
	])("blocks what is not a plain IP: %j", (ip) => {
		expect(isBlockedAddress(ip)).toBe(true);
	});
});

describe("parsePageUrl", () => {
	const reason = (raw: unknown): string | undefined => {
		try {
			parsePageUrl(raw);
		} catch (error) {
			return error instanceof UrlReadError ? error.reason : "other";
		}
		return undefined;
	};

	it("accepts http and https on their default ports", () => {
		expect(parsePageUrl("https://example.com/a?b=1").href).toBe(
			"https://example.com/a?b=1",
		);
		expect(parsePageUrl("  http://example.com  ").href).toBe(
			"http://example.com/",
		);
		expect(parsePageUrl("https://example.com:443/").href).toBe(
			"https://example.com/",
		);
	});

	it("drops the fragment, which never reaches the server", () => {
		expect(parsePageUrl("https://example.com/a#tickets").href).toBe(
			"https://example.com/a",
		);
	});

	it.each([
		undefined,
		42,
		"",
		"example.com",
		"ftp://example.com/",
		"file:///etc/passwd",
		"javascript:alert(1)",
		"data:text/html,hi",
		"gopher://example.com/",
		"https://user:pass@example.com/",
		"https://user@example.com/",
		"https://example.com:8080/",
		"http://example.com:22/",
		`https://example.com/${"a".repeat(2100)}`,
	])("rejects %j as invalid-url", (raw) => {
		expect(reason(raw)).toBe("invalid-url");
	});

	it.each([
		"http://127.0.0.1/",
		"http://[::1]/",
		"http://169.254.169.254/latest/meta-data/",
		"http://[::ffff:169.254.169.254]/",
		"http://0x7f000001/",
		"http://2130706433/",
		"http://10.1.2.3/",
	])("rejects the literal private address %s as blocked-address", (raw) => {
		expect(reason(raw)).toBe("blocked-address");
	});

	it.each([
		"http://localhost/",
		"http://foo.localhost/",
		"http://metadata.google.internal/",
		"http://printer.local/",
		"http://intranet/",
	])("rejects the internal name %s as blocked-address", (raw) => {
		expect(reason(raw)).toBe("blocked-address");
	});
});
