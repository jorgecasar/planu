import type { LitElement } from "lit";
import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import "../connectivity-toast.js";
import "../install/install-toast.js";
import "../update-notice.js";
import "./event-editor.js";

const root = document.documentElement;
const { innerWidth, innerHeight } = window;
const reserved = () => root.style.getPropertyValue("--planu-bottom-bar");

afterEach(async () => {
	document.body.replaceChildren();
	root.removeAttribute("style");
	await page.viewport(innerWidth, innerHeight);
});

async function openForm() {
	await page.viewport(320, 320);
	const el = document.createElement("planu-event-editor");
	el.open = true;
	document.body.append(el);
	await vi.waitFor(() => expect(reserved()).not.toBe(""));
	return el;
}

test("a removed form frees the room, and takes it again when it is back", async () => {
	const el = await openForm();

	el.remove();
	expect(reserved()).toBe("");
	expect(root.style.scrollPaddingBlockEnd).toBe("");

	document.body.append(el);
	await vi.waitFor(() => expect(reserved()).not.toBe(""));
});

test("a save that fails far from its error brings it above the bar, every time", async () => {
	const el = await openForm();
	Object.assign(el, { user: { uid: "u1" }, eventRepository: {} });
	const find = (selector: string) => {
		const found = el.shadowRoot?.querySelector(selector);
		if (!found) throw new Error(`No ${selector}`);
		return found;
	};

	for (let press = 0; press < 2; press++) {
		window.scrollTo(0, document.body.scrollHeight);
		// The field error lands next to the title, so start with it out of view.
		expect(find('[name="title"]').getBoundingClientRect().bottom).toBeLessThan(
			0,
		);
		// Without a title, which only the schema rejects here.
		find("form").dispatchEvent(new SubmitEvent("submit", { cancelable: true }));
		await vi.waitFor(() => {
			const alert = find('[role="alert"]');
			expect(alert.getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
			// Within a pixel: the scroll position snaps to whole ones.
			expect(alert.getBoundingClientRect().bottom).toBeLessThan(
				find(".actions").getBoundingClientRect().top + 1,
			);
		});
	}
});

// All three are fixed to the bottom edge, where the bar is.
test.each([
	"planu-connectivity-toast",
	"planu-install-toast",
	"planu-update-notice",
])("%s sits above the bar", async (tag) => {
	root.style.setProperty("--wa-space-l", "24px");
	const el = document.createElement(tag) as LitElement;
	document.body.append(el);
	await el.updateComplete;
	const bottom = () => Number.parseFloat(getComputedStyle(el).bottom);
	const alone = bottom();
	// NaN ("auto") would equal NaN + 60 below.
	expect(Number.isFinite(alone)).toBe(true);

	root.style.setProperty("--planu-bottom-bar", "60px");
	expect(bottom()).toBe(alone + 60);
});
