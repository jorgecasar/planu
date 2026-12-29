import { afterAll, afterEach, expect, test, vi } from "vitest";
import { initLocale } from "../../i18n/localization.js";
import "./events-view.js";

type ErrorViewProbe = HTMLElement & {
	updateComplete: Promise<boolean>;
	eventsSnapshot:
		| { status: "error"; events: unknown[]; errorCode?: string }
		| undefined;
	user: { uid: string } | null | undefined;
};

const mounted: ErrorViewProbe[] = [];

async function mountErrorView(errorCode?: string): Promise<ErrorViewProbe> {
	const view = document.createElement(
		"planu-events-view",
	) as unknown as ErrorViewProbe;
	view.eventsSnapshot = {
		status: "error",
		events: [],
		...(errorCode ? { errorCode } : {}),
	};
	view.user = { uid: "u1" };
	document.body.append(view);
	mounted.push(view);
	await view.updateComplete;
	return view;
}

afterEach(() => {
	for (const el of mounted.splice(0)) el.remove();
});

afterAll(() => {
	vi.restoreAllMocks();
});

test("the load error does not display technical error codes", async () => {
	const view = await mountErrorView("MARKER_ERR_HU1168");

	const alert = view.shadowRoot?.querySelector('wa-callout[role="alert"]');
	expect(alert).not.toBeNull();
	expect(alert?.textContent ?? "").not.toContain("MARKER_ERR_HU1168");
	expect(view.shadowRoot?.textContent ?? "").not.toContain("MARKER_ERR_HU1168");
});

test("the load error offers a control to reload in English and Spanish", async () => {
	const enView = await mountErrorView("MARKER_ERR_HU1168");
	const enControl = enView.shadowRoot
		?.querySelector('wa-callout[role="alert"]')
		?.querySelector("wa-button, button, a");
	expect(enControl).not.toBeNull();
	expect(enControl?.textContent?.trim() ?? "").toMatch(/reload/i);

	vi.spyOn(navigator, "languages", "get").mockReturnValue(["es-ES"]);
	expect(await initLocale()).toBe("es");

	const esView = await mountErrorView("MARKER_ERR_HU1168");
	const esControl = esView.shadowRoot
		?.querySelector('wa-callout[role="alert"]')
		?.querySelector("wa-button, button, a");
	expect(esControl).not.toBeNull();
	expect(esControl?.textContent?.trim() ?? "").toMatch(/recargar/i);
});
