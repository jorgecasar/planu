/**
 * Which CI suites a change needs (HU-1488). Pure on purpose: `ci-select.js`
 * does the git and process work. Anything not listed here runs everything.
 */

import { needsEverything } from "./verify-lib.js";

const SRC = "apps/web/src/";
const UI = `${SRC}ui/`;
const FUNCTIONS = "apps/functions/src/";
const LANDING_ASSETS = "apps/web/public/assets/landing/";
const FONTS = "apps/web/public/fonts/";

// Paths inside apps/web where following imports is enough to pick unit tests.
const WEB_ONLY = [SRC, "apps/web/e2e/", LANDING_ASSETS, FONTS];

// What the landing is built from.
const LANDING = [
	`${UI}landing/`,
	`${UI}styles/`,
	`${SRC}generated/`,
	LANDING_ASSETS,
	FONTS,
];

// Web files that functions tests import or read to keep their copies in step.
// The whole domain: its files import each other, so a list goes stale.
const FUNCTIONS_INPUTS = [
	`${SRC}domain/`,
	`${SRC}infrastructure/service-worker/push-alerts.ts`,
];

const FUNCTIONS_SPECS = ["share-link.spec.ts", "share-preview.spec.ts"];

// App area -> e2e specs that exercise it, including through its importers.
const AREA_SPECS = {
	[`${UI}profile/`]: [
		"a11y.spec.ts",
		"account-deletion.spec.ts",
		"attendance.spec.ts",
		"calendar-export.spec.ts",
		"dialog-focus.spec.ts",
		"profile.spec.ts",
		"reflow.spec.ts",
	],
	[`${UI}inbox/`]: [
		"a11y.spec.ts",
		"attendance.spec.ts",
		"export-answers.spec.ts",
		"inbox.spec.ts",
		"invite-actions.spec.ts",
		"sharing.spec.ts",
	],
	// Events screens import sharing, so their specs are here too.
	[`${UI}sharing/`]: [
		"a11y.spec.ts",
		"attendance.spec.ts",
		"dialog-focus.spec.ts",
		"event-page.spec.ts",
		"events.spec.ts",
		"export-answers.spec.ts",
		"home-layout.spec.ts",
		"inbox.spec.ts",
		"invite-actions.spec.ts",
		"isolation.spec.ts",
		"reflow.spec.ts",
		"share-link.spec.ts",
		"share-preview.spec.ts",
		"sharing.spec.ts",
		"views.spec.ts",
	],
	[`${UI}settings/`]: ["notification-settings.spec.ts"],
	// The app reuses the contact address of the landing.
	[`${UI}landing/`]: ["profile.spec.ts", "smoke.spec.ts"],
	[LANDING_ASSETS]: [],
};

const fullRun = () => ({
	web: "all",
	functions: true,
	lighthouse: true,
	e2e: "all",
	coverage: true,
});

const startsWithAny = (file, prefixes) =>
	prefixes.some((prefix) => file.startsWith(prefix));

// JSON under docs/ is the data model, which tests read.
const isDocs = (file) =>
	file.endsWith(".md") || (file.startsWith("docs/") && !file.endsWith(".json"));

function isUnknown(file) {
	if (isDocs(file)) return false;
	return (
		needsEverything(file) || !startsWithAny(file, [...WEB_ONLY, FUNCTIONS])
	);
}

function specsFor(file) {
	if (file.startsWith(FUNCTIONS)) return FUNCTIONS_SPECS;
	const area = Object.keys(AREA_SPECS).find((key) => file.startsWith(key));
	return area ? AREA_SPECS[area] : "all";
}

function selectE2e(files) {
	const specs = files.map(specsFor);
	if (specs.includes("all")) return "all";
	return [...new Set(specs.flat())].toSorted((a, b) => a.localeCompare(b));
}

const needsFunctions = (file) =>
	startsWithAny(file, [FUNCTIONS, ...FUNCTIONS_INPUTS]);

/** The suites to run for a GitHub event and the files it changes. */
export function selectCi({ event, changedFiles }) {
	const doubt = changedFiles.length === 0 || changedFiles.some(isUnknown);
	if (event !== "pull_request" || doubt) return fullRun();

	const code = changedFiles.filter((file) => !isDocs(file));
	const web = code.some((file) => startsWithAny(file, WEB_ONLY));
	return {
		web: web ? "changed" : "none",
		functions: code.some(needsFunctions),
		lighthouse: code.some((file) => startsWithAny(file, LANDING)),
		e2e: selectE2e(code),
		coverage: false,
	};
}
