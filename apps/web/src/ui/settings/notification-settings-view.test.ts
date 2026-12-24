import { afterEach, expect, test, vi } from "vitest";
import type { NotificationSettingsPort } from "../../application/ports/notification-settings.js";
import type { SessionUser } from "../../application/ports/session.js";
import { defaultNotificationSettings } from "../../domain/notification-settings.js";
import type { PlanuNotificationSettingsView } from "./notification-settings-view.js";
import "./notification-settings-view.js";

const USER = { uid: "ana" } as SessionUser;

afterEach(() => {
	document.body.replaceChildren();
});

function port(
	over: Partial<NotificationSettingsPort> = {},
): NotificationSettingsPort {
	return {
		load: vi.fn(async () => defaultNotificationSettings()),
		save: vi.fn(async () => {}),
		...over,
	};
}

async function mount(given: NotificationSettingsPort) {
	const el = document.createElement(
		"planu-notification-settings-view",
	) as PlanuNotificationSettingsView;
	Object.assign(el, { user: USER, port: given });
	document.body.append(el);
	await el.updateComplete;
	return el;
}

const all = (el: PlanuNotificationSettingsView, selector: string) => [
	...(el.shadowRoot?.querySelectorAll<HTMLElement>(selector) ?? []),
];

const one = <T>(el: PlanuNotificationSettingsView, selector: string) =>
	el.shadowRoot?.querySelector(selector) as unknown as HTMLElement & T;

const status = (el: PlanuNotificationSettingsView) =>
	one(el, "[role=status]")?.textContent?.trim();

const loaded = (el: PlanuNotificationSettingsView) =>
	vi.waitFor(() => expect(all(el, "wa-switch")).toHaveLength(3));

function toggle(el: PlanuNotificationSettingsView, name: string) {
	const control = one<{ checked: boolean }>(el, `wa-switch[name=${name}]`);
	control.checked = !control.checked;
	control.dispatchEvent(new Event("change"));
}

test("each alert type is a fieldset with a described switch, and two have a lead time", async () => {
	const given = port();
	const el = await mount(given);
	await loaded(el);

	expect(given.load).toHaveBeenCalledExactlyOnceWith("ana");
	expect(all(el, "fieldset > legend")).toHaveLength(3);
	expect(all(el, "fieldset wa-switch[hint]")).toHaveLength(3);
	expect(
		all(el, "fieldset wa-select").map((s) => s.getAttribute("name")),
	).toEqual(["expiringLeadMin", "startingLeadMin"]);
	expect(all(el, "wa-select[name=expiringLeadMin] wa-option")).toHaveLength(6);
});

test("changing a switch or a lead time saves everything and confirms it", async () => {
	const given = port();
	const el = await mount(given);
	await loaded(el);

	toggle(el, "expiring");
	const lead = one<{ value: string }>(el, "wa-select[name=startingLeadMin]");
	lead.value = "60";
	lead.dispatchEvent(new Event("change"));

	expect(given.save).toHaveBeenLastCalledWith("ana", {
		...defaultNotificationSettings(),
		expiring: true,
		startingLeadMin: 60,
	});
	await vi.waitFor(() => expect(status(el)).toBe("Saved."));
});

test("a failed save shows an alert and puts the stored value back", async () => {
	const el = await mount(
		port({
			save: async () => {
				throw new Error("permission-denied");
			},
		}),
	);
	await loaded(el);

	toggle(el, "invitations");

	await vi.waitFor(() => expect(one(el, "[role=alert]")).not.toBeNull());
	await el.updateComplete;
	expect(
		one<{ checked: boolean }>(el, "wa-switch[name=invitations]").checked,
	).toBe(false);
	expect(status(el)).toBe("");
});

test("a failed load shows an alert and no controls, and can be retried", async () => {
	const load = vi
		.fn(async () => defaultNotificationSettings())
		.mockRejectedValueOnce(new Error("offline"));
	const el = await mount(port({ load }));
	await vi.waitFor(() => expect(one(el, "[role=alert]")).not.toBeNull());
	expect(all(el, "wa-switch, wa-select, fieldset")).toHaveLength(0);

	one(el, "wa-button").click();

	await loaded(el);
	expect(one(el, "[role=alert]")).toBeNull();
});
