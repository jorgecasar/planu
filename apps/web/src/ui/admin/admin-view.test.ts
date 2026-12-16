import { afterEach, expect, test, vi } from "vitest";
import {
	type AdminAiUsage,
	AdminApiError,
	type AdminApiPort,
} from "../../application/ports/admin-api.js";
import type { PlanuAdminView } from "./admin-view.js";
import "./admin-view.js";

const REPORT: AdminAiUsage = {
	days: 30,
	currency: "USD",
	users: [
		{
			user: "ab12cd34",
			deleted: false,
			generations: 3,
			totalTokens: 1500,
			cost: 0.25,
			unpriced: 0,
		},
		{
			user: "deleted accounts",
			deleted: true,
			generations: 2,
			totalTokens: 500,
			cost: 0.05,
			unpriced: 1,
		},
	],
	pricing: [{ model: "m", priced: true, verified: false }],
	truncated: false,
};

afterEach(() => {
	document.body.replaceChildren();
});

function api(overrides: Partial<AdminApiPort> = {}): AdminApiPort {
	return {
		setPremium: vi.fn(async (_e: string, premium: boolean) => ({ premium })),
		aiUsage: vi.fn(async () => REPORT),
		...overrides,
	};
}

async function mount(port: AdminApiPort | undefined) {
	const el = document.createElement("planu-admin-view") as PlanuAdminView;
	Object.assign(el, { api: port });
	document.body.append(el);
	await el.updateComplete;
	return el;
}

const q = <T extends Element>(el: PlanuAdminView, selector: string) =>
	el.shadowRoot?.querySelector(selector) as T;

async function typeEmail(el: PlanuAdminView, value: string) {
	const input = q<HTMLInputElement>(el, "wa-input[name=email]");
	input.value = value;
	input.dispatchEvent(new Event("input"));
	await el.updateComplete;
}

test("loads the last 30 days on open and lists each user with totals", async () => {
	const port = api();
	const el = await mount(port);

	await vi.waitFor(() => expect(q(el, "table")).not.toBeNull());

	expect(port.aiUsage).toHaveBeenCalledWith(30);
	const rows = el.shadowRoot?.querySelectorAll("tbody tr") ?? [];
	expect(rows).toHaveLength(2);
	expect(rows[0]?.textContent).toContain("ab12cd34");
	const footer = q(el, "tfoot").textContent ?? "";
	expect(footer).toContain("5"); // generations
	expect(footer).toContain("2,000"); // tokens
	expect(footer).toMatch(/0[.,]30/); // cost
});

test("changing the window asks for that many days", async () => {
	const port = api();
	const el = await mount(port);
	await vi.waitFor(() => expect(q(el, "table")).not.toBeNull());

	const days = q<HTMLInputElement>(el, "wa-input[name=days]");
	days.value = "7";
	days.dispatchEvent(new Event("input"));
	q<HTMLFormElement>(el, "form.usage-form").requestSubmit();

	await vi.waitFor(() => expect(port.aiUsage).toHaveBeenLastCalledWith(7));
});

test("says when the report is truncated and when some generations have no price", async () => {
	const el = await mount(
		api({ aiUsage: async () => ({ ...REPORT, truncated: true }) }),
	);
	await vi.waitFor(() => expect(q(el, "table")).not.toBeNull());

	const notes = el.shadowRoot?.querySelectorAll("wa-callout") ?? [];
	const text = [...notes].map((n) => n.textContent).join(" ");
	expect(text).toMatch(/truncated|partial/i);
	expect(text).toMatch(/price/i);
});

test("a failing report shows an alert and no table", async () => {
	const el = await mount(
		api({
			aiUsage: async () => {
				throw new AdminApiError("not-allowed", { cause: new Error("x") });
			},
		}),
	);

	await vi.waitFor(() =>
		expect(el.shadowRoot?.querySelector(".usage [role=alert]")).not.toBeNull(),
	);
	expect(q(el, "table")).toBeNull();
});

test("granting premium asks for confirmation first and nothing is sent before it", async () => {
	const port = api();
	const el = await mount(port);
	await typeEmail(el, "Ana@Example.com");

	q<HTMLElement>(el, "wa-button.grant").click();
	await el.updateComplete;

	expect(q<HTMLElement & { open: boolean }>(el, "wa-dialog").open).toBe(true);
	expect(q(el, "wa-dialog").textContent).toContain("Ana@Example.com");
	expect(port.setPremium).not.toHaveBeenCalled();
});

test("confirming sends the change and announces success in a live region", async () => {
	const port = api();
	const el = await mount(port);
	await typeEmail(el, "ana@example.com");
	q<HTMLElement>(el, "wa-button.grant").click();
	await el.updateComplete;

	q<HTMLElement>(el, "wa-button.confirm").click();

	await vi.waitFor(() =>
		expect(q(el, "[role=status].premium-result").textContent).toContain(
			"ana@example.com",
		),
	);
	expect(port.setPremium).toHaveBeenCalledExactlyOnceWith(
		"ana@example.com",
		true,
	);
	expect(q<HTMLElement & { open: boolean }>(el, "wa-dialog").open).toBe(false);
});

test("revoking sends premium=false", async () => {
	const port = api();
	const el = await mount(port);
	await typeEmail(el, "ana@example.com");
	q<HTMLElement>(el, "wa-button.revoke").click();
	await el.updateComplete;
	q<HTMLElement>(el, "wa-button.confirm").click();

	await vi.waitFor(() =>
		expect(port.setPremium).toHaveBeenCalledWith("ana@example.com", false),
	);
});

test("cancelling the confirmation sends nothing", async () => {
	const port = api();
	const el = await mount(port);
	await typeEmail(el, "ana@example.com");
	q<HTMLElement>(el, "wa-button.grant").click();
	await el.updateComplete;

	q<HTMLElement>(el, "wa-button.cancel").click();

	await vi.waitFor(() =>
		expect(q<HTMLElement & { open: boolean }>(el, "wa-dialog").open).toBe(
			false,
		),
	);
	expect(port.setPremium).not.toHaveBeenCalled();
});

test("an address that is not an email is refused without opening the dialog", async () => {
	const el = await mount(api());
	await typeEmail(el, "not-an-email");

	q<HTMLElement>(el, "wa-button.grant").click();
	await el.updateComplete;

	expect(q<HTMLElement & { open: boolean }>(el, "wa-dialog").open).toBe(false);
	expect(q(el, "[role=alert].premium-result")).not.toBeNull();
});

test("an unknown account is reported as an error", async () => {
	const el = await mount(
		api({
			setPremium: async () => {
				throw new AdminApiError("not-found", { cause: new Error("x") });
			},
		}),
	);
	await typeEmail(el, "nobody@example.com");
	q<HTMLElement>(el, "wa-button.grant").click();
	await el.updateComplete;
	q<HTMLElement>(el, "wa-button.confirm").click();

	await vi.waitFor(() =>
		expect(q(el, "[role=alert].premium-result").textContent).toMatch(
			/no account/i,
		),
	);
});
