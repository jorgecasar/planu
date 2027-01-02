import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
	accountComment,
	callGithub,
	ISSUES_URL,
	reportLimitPrefix,
} from "./report-trail.js";

const MARKER_UID_HU1369 = "MARKER_UID_HU1369";
const MARKER_CREDENTIAL_HU1369 = "MARKER_CREDENTIAL_HU1369";

describe("report trail (HU-1369)", () => {
	it("uses the private reports repo and never the public planu repo", () => {
		expect(ISSUES_URL).toBe(
			"https://api.github.com/repos/jorgecasar/planu-reports/issues",
		);
		expect(ISSUES_URL).not.toContain("jorgecasar/planu/issues");
	});

	it("builds the account comment as exact server-owned text carrying the uid", () => {
		expect(accountComment(MARKER_UID_HU1369)).toBe(
			`Account: ${MARKER_UID_HU1369}`,
		);
	});

	it("builds a per-account daily limit prefix from a hash, not the raw uid", () => {
		const digest = createHash("sha256").update(MARKER_UID_HU1369).digest("hex");
		const prefix = reportLimitPrefix(MARKER_UID_HU1369);
		expect(prefix).toBe(`report_${digest}_`);
		expect(prefix).not.toContain(MARKER_UID_HU1369);
	});

	it("calls GitHub with the server credential and returns the response", async () => {
		const fetchMock = vi.fn<typeof globalThis.fetch>(
			async () =>
				new Response(JSON.stringify([{ id: 1, body: "x" }]), { status: 200 }),
		);

		const response = await callGithub(
			`${ISSUES_URL}/101/comments?per_page=100&page=1`,
			{ token: MARKER_CREDENTIAL_HU1369, fetch: fetchMock },
			{ method: "GET" },
		);

		expect(response?.status).toBe(200);
		expect(fetchMock).toHaveBeenCalledTimes(1);
		const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
		expect(url).toBe(`${ISSUES_URL}/101/comments?per_page=100&page=1`);
		expect(init.method).toBe("GET");
		const headers = init.headers as Record<string, string>;
		expect(headers["authorization"]).toBe(`Bearer ${MARKER_CREDENTIAL_HU1369}`);
		expect(headers["accept"]).toBe("application/vnd.github+json");
		expect(headers["user-agent"]).toBe("planu-functions");
		expect(init.signal).toBeInstanceOf(AbortSignal);
	});

	it("returns undefined when GitHub cannot be reached", async () => {
		const fetchMock = vi.fn<typeof globalThis.fetch>(async () => {
			throw new Error("network down");
		});

		const response = await callGithub(
			`${ISSUES_URL}/101/comments`,
			{ token: MARKER_CREDENTIAL_HU1369, fetch: fetchMock },
			{ method: "DELETE" },
		);

		expect(response).toBeUndefined();
	});
});
