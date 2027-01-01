import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "./profile-view.js";

import { type Context, ContextProvider } from "@lit/context";
import axe from "axe-core";
import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import xliff from "../../../xliff/es.xlf?raw";
import { eventsContext, userContext } from "../../application/context.js";
import type { SessionUser } from "../../application/ports/session.js";
import {
	type SharingPort,
	sharingContext,
} from "../../application/ports/sharing.js";
import type { StoredEvent } from "../../domain/event.js";
import { getLocale, initLocale } from "../../i18n/localization.js";
import { deepQueryAll } from "../deep-query.js";
import type { PlanuProfileView } from "./profile-view.js";

document.documentElement.classList.add("wa-theme-planu", "wa-light");

const ALL_SOURCES = import.meta.glob<string>(
	["../../**/*.ts", "!../../**/*.test.ts", "!../../generated/**"],
	{
		query: "?raw",
		import: "default",
		eager: true,
	},
);

/**
 * Contract for the report-problem port (`application/ports/report-problem.ts`):
 * - `reportProblemContext`: Lit context providing `ReportProblemPort | undefined`
 * - `ReportProblemPort.send(payload)`: resolves `{ kind: "ok" } | { kind: "limit-reached" }`,
 *   or rejects on unexpected failures.
 */
const REPORT_PROBLEM_PORT = "../../application/ports/report-problem.js";

type ProblemAnswers = {
	action: string;
	actual: string;
	expected: string;
};

type IdeaAnswers = {
	goal: string;
	reason: string;
	done?: string;
};

type ReportProblemPayload =
	| {
			type: "problem";
			answers: ProblemAnswers;
			browser: string;
			screenSize: string;
			language: string;
	  }
	| {
			type: "idea";
			answers: IdeaAnswers;
			browser: string;
			screenSize: string;
			language: string;
	  };

type ReportProblemResult = { kind: "ok" } | { kind: "limit-reached" };

interface ReportProblemPort {
	send(payload: ReportProblemPayload): Promise<ReportProblemResult>;
}

interface ReportProblemPortModule {
	reportProblemContext: Context<unknown, ReportProblemPort | undefined>;
}

type FieldControl = HTMLElement & {
	value: string;
	updateComplete?: Promise<unknown>;
};

const MARKER_UID = "MARKER_UID_HU1358";
const MARKER_EMAIL = "marker-hu1358@example.invalid";
const MARKER_NAME = "MARKER_NAME_HU1358";
const MARKER_PLAN_ID = "MARKER_PLAN_ID_HU1358";
const MARKER_PLAN_TITLE = "MARKER_PLAN_TITLE_HU1358";
const MARKER_PLAN_DESC = "MARKER_PLAN_DESC_HU1358";
const MARKER_PLAN_LOC = "MARKER_PLAN_LOC_HU1358";
const MARKER_ACTION = "MARKER_ACTION_HU1358";
const MARKER_ACTUAL = "MARKER_ACTUAL_HU1358";
const MARKER_EXPECTED = "MARKER_EXPECTED_HU1358";
const MARKER_GOAL = "MARKER_GOAL_HU1358";
const MARKER_REASON = "MARKER_REASON_HU1358";
const MARKER_DONE = "MARKER_DONE_HU1358";

const USER: SessionUser = {
	uid: MARKER_UID,
	email: MARKER_EMAIL,
	displayName: MARKER_NAME,
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

const SAMPLE_EVENT: StoredEvent = {
	id: MARKER_PLAN_ID,
	title: MARKER_PLAN_TITLE,
	description: MARKER_PLAN_DESC,
	location: MARKER_PLAN_LOC,
	startDate: null,
	endDate: null,
	imageUrl: "",
	userId: MARKER_UID,
	memberIds: [MARKER_UID],
	roles: {},
	allDay: true,
	isPublic: false,
	tags: [],
	createdAt: null,
};

const FAKE_SHARING = {
	watchReceivedInvites: () => () => {},
} as unknown as SharingPort;

const hosts: HTMLElement[] = [];

afterEach(async () => {
	for (const host of hosts.splice(0)) host.remove();
	vi.restoreAllMocks();
	await initLocale();
	await page.viewport(1280, 800);
});

function fakeReportPort(
	impl: (
		payload: ReportProblemPayload,
	) => Promise<ReportProblemResult> = async () => ({
		kind: "ok",
	}),
): ReportProblemPort & { send: ReturnType<typeof vi.fn> } {
	return {
		send: vi.fn(impl),
	};
}

async function mountProfileView(
	reportContext: Context<unknown, ReportProblemPort | undefined>,
	port: ReportProblemPort,
): Promise<{
	host: HTMLDivElement;
	profile: PlanuProfileView;
}> {
	const host = document.createElement("div");
	new ContextProvider(host, { context: userContext, initialValue: USER });
	new ContextProvider(host, {
		context: sharingContext,
		initialValue: FAKE_SHARING,
	});
	new ContextProvider(host, {
		context: eventsContext,
		initialValue: { status: "ready", events: [SAMPLE_EVENT] },
	});
	new ContextProvider(host, {
		context: reportContext,
		initialValue: port,
	});
	const profile = document.createElement(
		"planu-profile-view",
	) as PlanuProfileView;
	host.append(profile);
	document.body.append(host);
	hosts.push(host);
	await profile.updateComplete;
	return { host, profile };
}

function findTrigger(host: HTMLElement): HTMLElement | undefined {
	return deepQueryAll<HTMLElement>(host, "wa-button, button, a").find((el) =>
		/problem.*idea|idea.*problem|problema.*idea|idea.*problema/i.test(
			el.textContent?.trim() ?? "",
		),
	);
}

function findTypeOption(
	host: HTMLElement,
	type: "problem" | "idea",
): HTMLElement | undefined {
	return deepQueryAll<HTMLElement>(
		host,
		`wa-radio[value="${type}"], input[type="radio"][value="${type}"], wa-button[value="${type}"], button[value="${type}"], [data-report-type="${type}"]`,
	)[0];
}

function findField(host: HTMLElement, name: string): FieldControl | undefined {
	return deepQueryAll<FieldControl>(
		host,
		`wa-textarea[name="${name}"], textarea[name="${name}"], wa-input[name="${name}"], input[name="${name}"]`,
	)[0];
}

function findReportForm(host: HTMLElement): HTMLFormElement | undefined {
	return deepQueryAll<HTMLFormElement>(host, "form").find((form) => {
		const inReportDialog =
			form.closest("wa-dialog") !== null ||
			form.closest("planu-report-problem-form") !== null ||
			form.querySelector(
				'[name="action"], [name="goal"], [value="problem"], [data-report-type="problem"]',
			) !== null;
		return inReportDialog;
	});
}

function findReportContainer(host: HTMLElement): HTMLElement | undefined {
	const form = findReportForm(host);
	if (form) return form.closest<HTMLElement>("wa-dialog") ?? form;
	return deepQueryAll<HTMLElement>(
		host,
		"planu-report-problem-form, wa-dialog[open]",
	)[0];
}

function findSubmitButton(host: HTMLElement): HTMLElement | undefined {
	const container = findReportContainer(host);
	if (!container) return undefined;
	return deepQueryAll<HTMLElement>(
		container,
		'wa-button[type="submit"], button[type="submit"]',
	)[0];
}

function collectVisibleText(root: ParentNode): string {
	const parts: string[] = [];
	const visit = (node: Node): void => {
		if (node.nodeType === Node.TEXT_NODE) {
			const text = node.textContent?.trim();
			if (text) parts.push(text);
			return;
		}
		if (node.nodeType !== Node.ELEMENT_NODE) return;
		const el = node as HTMLElement;
		if (el.tagName === "STYLE" || el.tagName === "SCRIPT") return;
		const label = el.getAttribute("label");
		if (label) parts.push(label);
		if (el.shadowRoot) {
			for (const child of el.shadowRoot.childNodes) visit(child);
		}
		for (const child of el.childNodes) visit(child);
	};
	visit(root);
	return parts.join(" ");
}

async function openReportForm(host: HTMLElement): Promise<HTMLElement | null> {
	const trigger = findTrigger(host);
	if (!trigger) return null;
	trigger.click();
	let container: HTMLElement | undefined;
	await vi.waitFor(() => {
		container = findReportContainer(host);
		if (!container || !findTypeOption(host, "problem")) {
			throw new Error("report form not open yet");
		}
	});
	return container ?? null;
}

async function selectType(
	host: HTMLElement,
	type: "problem" | "idea",
): Promise<void> {
	const option = findTypeOption(host, type);
	if (!option) throw new Error(`Type option ${type} not found`);
	option.click();
	const group = option.closest<FieldControl>("wa-radio-group");
	if (group?.updateComplete) await group.updateComplete;
	const expectedField = type === "problem" ? "action" : "goal";
	await vi.waitFor(() => {
		if (!findField(host, expectedField)) {
			throw new Error(`Field ${expectedField} not rendered yet`);
		}
	});
}

async function fillField(
	host: HTMLElement,
	name: string,
	value: string,
): Promise<void> {
	const field = findField(host, name);
	if (!field) throw new Error(`Field ${name} not found`);
	field.value = value;
	field.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
	field.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
	if (field.updateComplete) await field.updateComplete;
}

async function submitReport(host: HTMLElement): Promise<void> {
	const submit = findSubmitButton(host);
	if (!submit) throw new Error("Submit button not found");
	submit.click();
	await new Promise((resolve) => setTimeout(resolve, 20));
}

async function loadReportProblemPort(): Promise<
	Partial<ReportProblemPortModule> | undefined
> {
	try {
		return (await import(
			/* @vite-ignore */ REPORT_PROBLEM_PORT
		)) as Partial<ReportProblemPortModule>;
	} catch {
		return undefined;
	}
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

test("My account offers a trigger to report a problem or an idea (not mailto) that opens a form choosing which one first", async () => {
	const portModule = await loadReportProblemPort();
	expect(portModule).toBeDefined();
	expect(portModule).toHaveProperty("reportProblemContext");
	const reportProblemContext = portModule?.reportProblemContext;
	if (!reportProblemContext) return;

	const port = fakeReportPort();
	const { host } = await mountProfileView(reportProblemContext, port);

	const mailtoLinks = deepQueryAll<HTMLElement>(
		host,
		'a[href^="mailto:"], wa-button[href^="mailto:"]',
	);
	expect(mailtoLinks).toEqual([]);

	const trigger = findTrigger(host);
	expect(trigger).toBeDefined();
	if (!trigger) return;

	const container = await openReportForm(host);
	expect(container).not.toBeNull();
	expect(findTypeOption(host, "problem")).toBeDefined();
	expect(findTypeOption(host, "idea")).toBeDefined();
	// Before choosing problem or idea, the specific questions are not shown yet.
	expect(findField(host, "action")).toBeUndefined();
	expect(findField(host, "goal")).toBeUndefined();
});

test("for a problem, asks what you were doing, what happened, and what you expected, all three required", async () => {
	const portModule = await loadReportProblemPort();
	expect(portModule).toBeDefined();
	expect(portModule).toHaveProperty("reportProblemContext");
	const reportProblemContext = portModule?.reportProblemContext;
	if (!reportProblemContext) return;

	const port = fakeReportPort();
	const { host } = await mountProfileView(reportProblemContext, port);

	await openReportForm(host);
	await selectType(host, "problem");

	const action = findField(host, "action");
	const actual = findField(host, "actual");
	const expected = findField(host, "expected");
	expect(action).toBeDefined();
	expect(actual).toBeDefined();
	expect(expected).toBeDefined();

	// Missing any required field must prevent sending.
	await fillField(host, "action", MARKER_ACTION);
	await fillField(host, "actual", MARKER_ACTUAL);
	await fillField(host, "expected", "   ");
	await submitReport(host);
	expect(port.send).not.toHaveBeenCalled();

	await fillField(host, "expected", MARKER_EXPECTED);
	await fillField(host, "actual", "");
	await submitReport(host);
	expect(port.send).not.toHaveBeenCalled();

	await fillField(host, "actual", MARKER_ACTUAL);
	await fillField(host, "action", "");
	await submitReport(host);
	expect(port.send).not.toHaveBeenCalled();

	// With all three filled, it sends the problem report.
	await fillField(host, "action", MARKER_ACTION);
	await submitReport(host);
	await vi.waitFor(() => {
		if (port.send.mock.calls.length === 0) {
			throw new Error("send not called yet");
		}
	});
	expect(port.send).toHaveBeenCalledTimes(1);
	expect(port.send).toHaveBeenCalledWith(
		expect.objectContaining({
			type: "problem",
			answers: {
				action: MARKER_ACTION,
				actual: MARKER_ACTUAL,
				expected: MARKER_EXPECTED,
			},
		}),
	);
});

test("for an idea, asks goal and reason (required) and how you would know it is done (optional)", async () => {
	const portModule = await loadReportProblemPort();
	expect(portModule).toBeDefined();
	expect(portModule).toHaveProperty("reportProblemContext");
	const reportProblemContext = portModule?.reportProblemContext;
	if (!reportProblemContext) return;

	const port = fakeReportPort();
	const { host } = await mountProfileView(reportProblemContext, port);

	await openReportForm(host);
	await selectType(host, "idea");

	expect(findField(host, "goal")).toBeDefined();
	expect(findField(host, "reason")).toBeDefined();
	expect(findField(host, "done")).toBeDefined();

	// Missing required reason blocks submission.
	await fillField(host, "goal", MARKER_GOAL);
	await fillField(host, "reason", "");
	await submitReport(host);
	expect(port.send).not.toHaveBeenCalled();

	// Missing required goal blocks submission.
	await fillField(host, "goal", "");
	await fillField(host, "reason", MARKER_REASON);
	await submitReport(host);
	expect(port.send).not.toHaveBeenCalled();

	// Leaving optional `done` empty is allowed.
	await fillField(host, "goal", MARKER_GOAL);
	await fillField(host, "reason", MARKER_REASON);
	await fillField(host, "done", "");
	await submitReport(host);
	await vi.waitFor(() => {
		if (port.send.mock.calls.length === 0) {
			throw new Error("send not called yet");
		}
	});
	expect(port.send).toHaveBeenCalledTimes(1);
	const firstPayload = port.send.mock.calls[0]?.[0] as ReportProblemPayload;
	expect(firstPayload.type).toBe("idea");
	expect(firstPayload.answers).toMatchObject({
		goal: MARKER_GOAL,
		reason: MARKER_REASON,
	});

	// Providing optional `done` sends it as well.
	const port2 = fakeReportPort();
	const second = await mountProfileView(reportProblemContext, port2);
	await openReportForm(second.host);
	await selectType(second.host, "idea");
	await fillField(second.host, "goal", MARKER_GOAL);
	await fillField(second.host, "reason", MARKER_REASON);
	await fillField(second.host, "done", MARKER_DONE);
	await submitReport(second.host);
	await vi.waitFor(() => {
		if (port2.send.mock.calls.length === 0) {
			throw new Error("send not called yet");
		}
	});
	expect(port2.send).toHaveBeenCalledWith(
		expect.objectContaining({
			type: "idea",
			answers: {
				goal: MARKER_GOAL,
				reason: MARKER_REASON,
				done: MARKER_DONE,
			},
		}),
	);
});

test("all answers together allow at most 2000 characters", async () => {
	const portModule = await loadReportProblemPort();
	expect(portModule).toBeDefined();
	expect(portModule).toHaveProperty("reportProblemContext");
	const reportProblemContext = portModule?.reportProblemContext;
	if (!reportProblemContext) return;

	const port = fakeReportPort();
	const { host } = await mountProfileView(reportProblemContext, port);

	await openReportForm(host);
	await selectType(host, "problem");

	await fillField(host, "action", "a".repeat(700));
	await fillField(host, "actual", "b".repeat(700));
	await fillField(host, "expected", "c".repeat(601));
	await submitReport(host);
	expect(port.send).not.toHaveBeenCalled();

	// Exactly 2000 characters across all answers is accepted.
	await fillField(host, "expected", "c".repeat(600));
	await submitReport(host);
	await vi.waitFor(() => {
		if (port.send.mock.calls.length === 0) {
			throw new Error("send not called yet");
		}
	});
	expect(port.send).toHaveBeenCalledTimes(1);
});

test("device is not asked; browser, screen size, and language are sent automatically without email, name, or plan data", async () => {
	const portModule = await loadReportProblemPort();
	expect(portModule).toBeDefined();
	expect(portModule).toHaveProperty("reportProblemContext");
	const reportProblemContext = portModule?.reportProblemContext;
	if (!reportProblemContext) return;
	await page.viewport(1280, 800);

	const port = fakeReportPort();
	const { host } = await mountProfileView(reportProblemContext, port);

	await openReportForm(host);
	await selectType(host, "problem");

	expect(findField(host, "browser")).toBeUndefined();
	expect(findField(host, "screenSize")).toBeUndefined();
	expect(findField(host, "device")).toBeUndefined();
	expect(findField(host, "language")).toBeUndefined();

	await fillField(host, "action", MARKER_ACTION);
	await fillField(host, "actual", MARKER_ACTUAL);
	await fillField(host, "expected", MARKER_EXPECTED);
	await submitReport(host);
	await vi.waitFor(() => {
		if (port.send.mock.calls.length === 0) {
			throw new Error("send not called yet");
		}
	});

	const payload = port.send.mock.calls[0]?.[0] as ReportProblemPayload;
	expect(payload.browser).toMatch(/chrome|chromium|mozilla/i);

	const screenPattern = new RegExp(
		`(${window.innerWidth}\\s*[x×]\\s*${window.innerHeight}|${window.screen.width}\\s*[x×]\\s*${window.screen.height})`,
		"i",
	);
	expect(payload.screenSize).toMatch(screenPattern);

	const langPattern = new RegExp(
		`\\b${escapeRegExp(getLocale())}\\b|${escapeRegExp(navigator.language)}`,
		"i",
	);
	expect(payload.language).toMatch(langPattern);

	const serialized = JSON.stringify(payload);
	for (const forbidden of [
		MARKER_UID,
		MARKER_EMAIL,
		MARKER_NAME,
		MARKER_PLAN_ID,
		MARKER_PLAN_TITLE,
		MARKER_PLAN_DESC,
		MARKER_PLAN_LOC,
	]) {
		expect(serialized).not.toContain(forbidden);
	}
});

test("before sending, the form shows what will be sent: answers, browser, screen size, language, account link for follow-up, and no email or name", async () => {
	const portModule = await loadReportProblemPort();
	expect(portModule).toBeDefined();
	expect(portModule).toHaveProperty("reportProblemContext");
	const reportProblemContext = portModule?.reportProblemContext;
	if (!reportProblemContext) return;
	await page.viewport(1280, 800);

	const port = fakeReportPort();
	const { host } = await mountProfileView(reportProblemContext, port);

	const container = await openReportForm(host);
	expect(container).not.toBeNull();
	await selectType(host, "problem");

	await fillField(host, "action", MARKER_ACTION);
	await fillField(host, "actual", MARKER_ACTUAL);
	await fillField(host, "expected", MARKER_EXPECTED);

	const formContainer = findReportContainer(host);
	expect(formContainer).toBeDefined();
	if (!formContainer) return;

	const previewText = collectVisibleText(formContainer);
	expect(port.send).not.toHaveBeenCalled();

	// Browser, screen size, and language are shown before sending.
	expect(previewText).toMatch(/chrome|chromium|mozilla/i);
	const screenPattern = new RegExp(
		`(${window.innerWidth}\\s*[x×]\\s*${window.innerHeight}|${window.screen.width}\\s*[x×]\\s*${window.screen.height})`,
		"i",
	);
	expect(previewText).toMatch(screenPattern);
	const langPattern = new RegExp(
		`\\b${escapeRegExp(getLocale())}\\b|${escapeRegExp(navigator.language)}`,
		"i",
	);
	expect(previewText).toMatch(langPattern);

	// Explains that it is linked to the account to tell you how it turns out,
	// and that no email or name is sent.
	expect(previewText).toMatch(/account/i);
	expect(previewText).toMatch(/email/i);
	expect(previewText).toMatch(/name/i);
	expect(previewText).not.toContain(MARKER_EMAIL);
	expect(previewText).not.toContain(MARKER_NAME);
});

test("the form warns not to write personal data", async () => {
	const portModule = await loadReportProblemPort();
	expect(portModule).toBeDefined();
	expect(portModule).toHaveProperty("reportProblemContext");
	const reportProblemContext = portModule?.reportProblemContext;
	if (!reportProblemContext) return;

	const port = fakeReportPort();
	const { host } = await mountProfileView(reportProblemContext, port);

	await openReportForm(host);
	await selectType(host, "problem");

	const formContainer = findReportContainer(host);
	expect(formContainer).toBeDefined();
	if (!formContainer) return;

	expect(collectVisibleText(formContainer)).toMatch(
		/personal data|personal information/i,
	);
});

test("confirms when the report is sent", async () => {
	const portModule = await loadReportProblemPort();
	expect(portModule).toBeDefined();
	expect(portModule).toHaveProperty("reportProblemContext");
	const reportProblemContext = portModule?.reportProblemContext;
	if (!reportProblemContext) return;

	const port = fakeReportPort(async () => ({ kind: "ok" }));
	const { host } = await mountProfileView(reportProblemContext, port);

	await openReportForm(host);
	await selectType(host, "problem");
	await fillField(host, "action", MARKER_ACTION);
	await fillField(host, "actual", MARKER_ACTUAL);
	await fillField(host, "expected", MARKER_EXPECTED);
	await submitReport(host);

	await vi.waitFor(() => {
		const status = deepQueryAll<HTMLElement>(host, '[role="status"]')[0];
		if (!(status?.textContent ?? "").trim()) {
			throw new Error("confirmation status not shown yet");
		}
	});

	const status = deepQueryAll<HTMLElement>(host, '[role="status"]')[0];
	expect((status?.textContent ?? "").trim().length).toBeGreaterThan(0);
	const alerts = deepQueryAll<HTMLElement>(
		findReportContainer(host) ?? host,
		'[role="alert"]',
	);
	expect(alerts).toEqual([]);
});

test("when the daily limit is reached, explains it and keeps what was written", async () => {
	const portModule = await loadReportProblemPort();
	expect(portModule).toBeDefined();
	expect(portModule).toHaveProperty("reportProblemContext");
	const reportProblemContext = portModule?.reportProblemContext;
	if (!reportProblemContext) return;

	const port = fakeReportPort(async () => ({ kind: "limit-reached" }));
	const { host } = await mountProfileView(reportProblemContext, port);

	await openReportForm(host);
	await selectType(host, "problem");
	await fillField(host, "action", MARKER_ACTION);
	await fillField(host, "actual", MARKER_ACTUAL);
	await fillField(host, "expected", MARKER_EXPECTED);
	await submitReport(host);

	await vi.waitFor(() => {
		const container = findReportContainer(host) ?? host;
		const alert = deepQueryAll<HTMLElement>(container, '[role="alert"]')[0];
		if (!(alert?.textContent ?? "").trim()) {
			throw new Error("limit alert not shown yet");
		}
	});

	const container = findReportContainer(host) ?? host;
	const alert = deepQueryAll<HTMLElement>(container, '[role="alert"]')[0];
	expect(alert?.textContent ?? "").toMatch(/limit|too many|try again later/i);
	expect(findField(host, "action")?.value).toBe(MARKER_ACTION);
	expect(findField(host, "actual")?.value).toBe(MARKER_ACTUAL);
	expect(findField(host, "expected")?.value).toBe(MARKER_EXPECTED);
});

test("when sending fails, explains the error and keeps what was written", async () => {
	const portModule = await loadReportProblemPort();
	expect(portModule).toBeDefined();
	expect(portModule).toHaveProperty("reportProblemContext");
	const reportProblemContext = portModule?.reportProblemContext;
	if (!reportProblemContext) return;

	const port = fakeReportPort(async () => {
		throw new Error("MARKER_NETWORK_ERR_HU1358");
	});
	const { host } = await mountProfileView(reportProblemContext, port);

	await openReportForm(host);
	await selectType(host, "problem");
	await fillField(host, "action", MARKER_ACTION);
	await fillField(host, "actual", MARKER_ACTUAL);
	await fillField(host, "expected", MARKER_EXPECTED);
	await submitReport(host);

	await vi.waitFor(() => {
		const container = findReportContainer(host) ?? host;
		const alert = deepQueryAll<HTMLElement>(container, '[role="alert"]')[0];
		if (!(alert?.textContent ?? "").trim()) {
			throw new Error("failure alert not shown yet");
		}
	});

	const container = findReportContainer(host) ?? host;
	const alert = deepQueryAll<HTMLElement>(container, '[role="alert"]')[0];
	expect((alert?.textContent ?? "").trim().length).toBeGreaterThan(0);
	expect(findField(host, "action")?.value).toBe(MARKER_ACTION);
	expect(findField(host, "actual")?.value).toBe(MARKER_ACTUAL);
	expect(findField(host, "expected")?.value).toBe(MARKER_EXPECTED);
	expect(findSubmitButton(host)?.hasAttribute("disabled")).toBe(false);
});

test("the UI uses a port in application/ports and does not import firebase", async () => {
	const portModule = await loadReportProblemPort();
	expect(portModule).toBeDefined();
	expect(portModule).toHaveProperty("reportProblemContext");

	const profileFirebaseImporters = Object.entries(ALL_SOURCES)
		.filter(([path]) => path.includes("/ui/profile/"))
		.filter(([, source]) =>
			/(?:from|import)\s*\(?\s*["']firebase(?:\/|["'])/.test(source),
		)
		.map(([path]) => path);
	expect(profileFirebaseImporters).toEqual([]);
});

test("texts use msg(), are translated to Spanish in es.xlf, and the form has no axe violations", async () => {
	const portModule = await loadReportProblemPort();
	expect(portModule).toBeDefined();
	expect(portModule).toHaveProperty("reportProblemContext");
	const reportProblemContext = portModule?.reportProblemContext;
	if (!reportProblemContext) return;

	const enView = await mountProfileView(reportProblemContext, fakeReportPort());
	const enTrigger = findTrigger(enView.host);
	expect(enTrigger).toBeDefined();
	const enTriggerText = enTrigger?.textContent?.trim() ?? "";

	await openReportForm(enView.host);
	await selectType(enView.host, "problem");
	const enContainer = findReportContainer(enView.host);
	expect(enContainer).toBeDefined();
	const enFormText = enContainer ? collectVisibleText(enContainer) : "";

	const enAxe = await axe.run(enView.host, {
		runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
	});
	expect(enAxe.violations.map(({ id }) => id)).toEqual([]);

	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	expect(await initLocale()).toBe("es");

	const esView = await mountProfileView(reportProblemContext, fakeReportPort());
	const esTrigger = findTrigger(esView.host);
	expect(esTrigger).toBeDefined();
	const esTriggerText = esTrigger?.textContent?.trim() ?? "";
	expect(esTriggerText).toMatch(/contar un problema o una idea/i);
	expect(esTriggerText).not.toBe(enTriggerText);
	expect(xliff).toMatch(
		/<target>[^<]*Contar un problema o una idea[^<]*<\/target>/i,
	);

	await openReportForm(esView.host);
	await selectType(esView.host, "problem");
	const esContainer = findReportContainer(esView.host);
	expect(esContainer).toBeDefined();
	const esFormText = esContainer ? collectVisibleText(esContainer) : "";
	expect(esFormText).not.toBe(enFormText);
	expect(esFormText).toMatch(/datos personales/i);

	const esAxe = await axe.run(esView.host, {
		runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
	});
	expect(esAxe.violations.map(({ id }) => id)).toEqual([]);
});
