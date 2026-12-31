import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "./profile-view.js";

import { ContextProvider } from "@lit/context";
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
import { CONTACT_EMAIL } from "../landing/contact.js";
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

const MARKER_UID = "MARKER_UID_HU1318";
const MARKER_EMAIL = "marker-hu1318@example.invalid";
const MARKER_NAME = "MARKER_NAME_HU1318";
const MARKER_PLAN_ID = "MARKER_PLAN_ID_HU1318";
const MARKER_PLAN_TITLE = "MARKER_PLAN_TITLE_HU1318";
const MARKER_PLAN_DESC = "MARKER_PLAN_DESC_HU1318";
const MARKER_PLAN_LOC = "MARKER_PLAN_LOC_HU1318";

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
	await page.viewport(1280, 800);
});

async function mountProfileView(): Promise<{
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
	const profile = document.createElement(
		"planu-profile-view",
	) as PlanuProfileView;
	host.append(profile);
	document.body.append(host);
	hosts.push(host);
	await profile.updateComplete;
	return { host, profile };
}

function findReportLink(host: HTMLElement): HTMLElement | undefined {
	return deepQueryAll<HTMLElement>(
		host,
		'a[href^="mailto:"], wa-button[href^="mailto:"]',
	)[0];
}

function parseMailto(link: HTMLElement): {
	url: URL;
	label: string;
	subject: string;
	body: string;
	rawHref: string;
} {
	const rawHref = link.getAttribute("href") ?? "";
	const url = new URL(rawHref);
	return {
		url,
		label: link.textContent?.trim() ?? "",
		subject: url.searchParams.get("subject") ?? "",
		body: url.searchParams.get("body") ?? "",
		rawHref,
	};
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

test("My account offers a Report a problem link that opens an email to CONTACT_EMAIL with a subject", async () => {
	const { host } = await mountProfileView();
	const link = findReportLink(host);

	expect(link).toBeDefined();
	if (!link) return;

	const { url, label, subject } = parseMailto(link);
	expect(label).toMatch(/problem/i);
	expect(url.protocol).toBe("mailto:");
	expect(url.pathname).toBe(CONTACT_EMAIL);
	expect(subject.trim().length).toBeGreaterThan(0);
});

test("the mailto body asks what happened and includes browser, screen size, and language before sending", async () => {
	await page.viewport(1280, 800);
	const { host } = await mountProfileView();
	const link = findReportLink(host);

	expect(link).toBeDefined();
	if (!link) return;

	const { body } = parseMailto(link);
	expect(body.trim().length).toBeGreaterThan(0);
	expect(body).toMatch(/what happened|what went wrong|describe|\?/i);
	expect(body).toMatch(/chrome|chromium|mozilla/i);

	const screenPattern = new RegExp(
		`(${window.innerWidth}\\s*[x×]\\s*${window.innerHeight}|${window.screen.width}\\s*[x×]\\s*${window.screen.height})`,
		"i",
	);
	expect(body).toMatch(screenPattern);

	const langPattern = new RegExp(
		`\\b${escapeRegExp(getLocale())}\\b|${escapeRegExp(navigator.language)}`,
		"i",
	);
	expect(body).toMatch(langPattern);
});

test("the mailto link omits user identifiers, user email, and plan data", async () => {
	const { host } = await mountProfileView();
	const link = findReportLink(host);

	expect(link).toBeDefined();
	if (!link) return;

	const { rawHref, subject, body } = parseMailto(link);
	const combined = `${rawHref}\n${subject}\n${body}`;
	for (const forbidden of [
		MARKER_UID,
		MARKER_EMAIL,
		MARKER_NAME,
		MARKER_PLAN_ID,
		MARKER_PLAN_TITLE,
		MARKER_PLAN_DESC,
		MARKER_PLAN_LOC,
	]) {
		expect(combined).not.toContain(forbidden);
	}
});

test("CONTACT_EMAIL is defined once in ui/landing/contact.ts and imported rather than copied", () => {
	const duplicates = Object.entries(ALL_SOURCES)
		.filter(([path]) => !path.endsWith("/landing/contact.ts"))
		.filter(([, source]) => source.includes(CONTACT_EMAIL))
		.map(([path]) => path);
	expect(duplicates).toEqual([]);

	const nonLandingImporters = Object.entries(ALL_SOURCES)
		.filter(([path]) => !path.includes("/landing/"))
		.filter(([, source]) =>
			/import\s*\{[^}]*\bCONTACT_EMAIL\b[^}]*\}\s*from\s*["'][^"']*landing\/contact\.js["']/.test(
				source,
			),
		)
		.map(([path]) => path);
	expect(nonLandingImporters.length).toBeGreaterThan(0);
});

test("texts use msg(), are translated to Spanish in es.xlf, and the account screen has no axe violations", async () => {
	const enView = await mountProfileView();
	const enLink = findReportLink(enView.host);
	expect(enLink).toBeDefined();
	if (!enLink) return;

	const en = parseMailto(enLink);
	const enAxe = await axe.run(enView.host, {
		runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
	});
	expect(enAxe.violations.map(({ id }) => id)).toEqual([]);

	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	expect(await initLocale()).toBe("es");

	const esView = await mountProfileView();
	const esLink = findReportLink(esView.host);
	expect(esLink).toBeDefined();
	if (!esLink) return;

	const es = parseMailto(esLink);
	expect(es.label).toMatch(/contar un problema/i);
	expect(es.label).not.toBe(en.label);
	expect(es.subject.trim().length).toBeGreaterThan(0);
	expect(es.subject).not.toBe(en.subject);
	expect(es.body.trim().length).toBeGreaterThan(0);
	expect(es.body).not.toBe(en.body);
	expect(xliff).toMatch(/<target>[^<]*Contar un problema[^<]*<\/target>/i);

	const esAxe = await axe.run(esView.host, {
		runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
	});
	expect(esAxe.violations.map(({ id }) => id)).toEqual([]);
});
