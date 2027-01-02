import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import type { SessionUser } from "../application/ports/session.js";
import type { Connectivity } from "../domain/connectivity.js";
import "./new-plan-link.js";

const verified: SessionUser = {
	uid: "u1",
	email: "a@example.com",
	displayName: null,
	photoURL: null,
	emailVerified: true,
	provider: "password",
};

type Probe = HTMLElement & { updateComplete: Promise<unknown> };

async function mount(user: SessionUser | null, online = true): Promise<Probe> {
	const el = document.createElement("planu-new-plan-link") as Probe;
	const connectivity: Connectivity = {
		online: () => online,
		subscribe: () => () => {},
	};
	Object.assign(el, { user, connectivity });
	document.body.append(el);
	await el.updateComplete;
	return el;
}

afterEach(() => {
	document.body.replaceChildren();
});

test("a verified account gets a link to the new event page", async () => {
	const el = await mount(verified);

	const link = el.querySelector("a");
	expect(link?.getAttribute("href")).toBe("/app/events/new");
	expect(link?.textContent?.trim()).toBe("New plan");
});

test("signed out or unverified, there is nothing", async () => {
	for (const user of [null, { ...verified, emailVerified: false }]) {
		const el = await mount(user);

		expect(el.querySelector("a")).toBeNull();
	}
});

test("offline the link leads nowhere and says why", async () => {
	const el = await mount(verified, false);

	const link = el.querySelector("a");
	expect(link?.hasAttribute("href")).toBe(false);
	expect(link?.getAttribute("role")).toBe("link");
	expect(link?.getAttribute("aria-disabled")).toBe("true");
	const id = link?.getAttribute("aria-describedby") ?? "";
	expect(el.querySelector(`#${id}`)?.textContent).toMatch(/connection/);
});

test("on a phone only the icon shows, with its name and a 44px target", async () => {
	await page.viewport(390, 844);
	const el = await mount(verified);
	const link = el.querySelector("a") as HTMLAnchorElement;
	const label = link.querySelector(".label") as HTMLElement;

	expect(label.getBoundingClientRect().width).toBeLessThanOrEqual(1);
	expect(getComputedStyle(label).display).not.toBe("none");
	expect(label.textContent).toBe("New plan");
	const box = link.getBoundingClientRect();
	expect(box.width).toBeGreaterThanOrEqual(44);
	expect(box.height).toBeGreaterThanOrEqual(44);

	await page.viewport(1280, 800);
	expect(label.getBoundingClientRect().width).toBeGreaterThan(1);
});
