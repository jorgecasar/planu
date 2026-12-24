import { ContextProvider } from "@lit/context";
import { afterEach, expect, test, vi } from "vitest";
import { userContext } from "../../application/context.js";
import type { StoredEvent } from "../../domain/event.js";
import { sampleEventDraft } from "../../domain/sample-event.js";
import "./event-editor.js";
import type { PlanuEventEditor } from "./event-editor.js";

const START = window.location.href;

/** Stands for the router: registered first, in the bubble phase. */
const router = vi.fn((event: Event) => event.preventDefault());

afterEach(() => {
	document.body.replaceChildren();
	window.removeEventListener("click", router);
	window.removeEventListener("popstate", router);
	window.history.replaceState(null, "", START);
	router.mockClear();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

async function mount(
	setup: (el: PlanuEventEditor) => void = () => {},
): Promise<PlanuEventEditor> {
	window.addEventListener("click", router);
	window.addEventListener("popstate", router);
	const host = document.createElement("div");
	new ContextProvider(host, {
		context: userContext,
		initialValue: { uid: "u1", email: "a@example.com" } as never,
	});
	const el = document.createElement("planu-event-editor");
	el.open = true;
	setup(el);
	host.append(el);
	document.body.append(host);
	await el.updateComplete;
	return el;
}

async function type(el: PlanuEventEditor): Promise<void> {
	el.shadowRoot
		?.querySelector('[name="title"]')
		?.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
	await el.updateComplete;
}

function link(href = "/app/elsewhere"): HTMLAnchorElement {
	const a = document.createElement("a");
	a.href = href;
	document.body.append(a);
	return a;
}

const dialog = (el: PlanuEventEditor) =>
	el.shadowRoot?.querySelector<HTMLElement & { open: boolean }>(
		"wa-dialog[data-leave]",
	);

/** `wa-button`, because the dialog itself also has `data-leave`. */
async function press(el: PlanuEventEditor, action: string): Promise<void> {
	el.shadowRoot
		?.querySelector<HTMLElement>(`wa-button[data-${action}]`)
		?.click();
	await el.updateComplete;
}

/** `open` turns false when the closing animation ends, not before. */
const closed = (el: PlanuEventEditor) =>
	vi.waitFor(() => expect(dialog(el)?.open).toBe(false));

function unload(): boolean {
	const event = new Event("beforeunload", { cancelable: true });
	window.dispatchEvent(event);
	return event.defaultPrevented;
}

test("an untouched form lets everything through", async () => {
	const el = await mount();
	link().click();
	expect(router).toHaveBeenCalledOnce();
	expect(unload()).toBe(false);
	expect(dialog(el)?.open).toBe(false);
});

test("a link click on a touched form asks before the router sees it", async () => {
	const el = await mount();
	await type(el);
	link().click();
	await el.updateComplete;

	expect(router).not.toHaveBeenCalled();
	expect(dialog(el)?.open).toBe(true);
	expect(unload()).toBe(true);
	// Enter must not lose anything: the focus is on the way back.
	await vi.waitFor(() =>
		expect(el.shadowRoot?.activeElement?.hasAttribute("data-stay")).toBe(true),
	);

	await press(el, "stay");
	await closed(el);
	expect(router).not.toHaveBeenCalled();
});

test("closing the dialog also stays, and the next exit asks again", async () => {
	const el = await mount();
	await type(el);
	link().click();
	await el.updateComplete;
	const open = dialog(el);
	if (open) open.open = false;
	// An exit during the closing animation is dropped, not left half asked.
	await new Promise(requestAnimationFrame);
	link().click();
	await closed(el);

	link().click();
	await el.updateComplete;
	expect(dialog(el)?.open).toBe(true);
	expect(router).not.toHaveBeenCalled();
});

test("leaving replays the click and stops warning", async () => {
	const el = await mount();
	await type(el);
	link().click();
	await el.updateComplete;
	await press(el, "leave");

	expect(router).toHaveBeenCalledOnce();
	expect(unload()).toBe(false);
});

test("new input after leaving warns again", async () => {
	const el = await mount();
	await type(el);
	link().click();
	await el.updateComplete;
	await press(el, "leave");
	await type(el);
	expect(unload()).toBe(true);
});

test("Back is stopped before it happens, and leaving goes there", async () => {
	const el = await mount();
	await type(el);
	const { navigation } = window as unknown as {
		navigation: EventTarget & { traverseTo(key: string): void };
	};
	const traverseTo = vi
		.spyOn(navigation, "traverseTo")
		.mockImplementation(() => {});
	// Simulated: a real one is only cancelable in a top-level page.
	const back = Object.assign(new Event("navigate", { cancelable: true }), {
		navigationType: "traverse",
		destination: { key: "before" },
	});
	navigation.dispatchEvent(back);
	await el.updateComplete;

	expect(back.defaultPrevented).toBe(true);
	expect(dialog(el)?.open).toBe(true);
	await press(el, "leave");
	expect(traverseTo).toHaveBeenCalledExactlyOnceWith("before");
});

test("without the Navigation API, Back is undone, and leaving goes back again", async () => {
	vi.stubGlobal("navigation", undefined);
	const el = await mount();
	await type(el);
	// On `window`, Chromium runs listeners in the order they were added; the
	// browsers that need this path run the capturing ones first.
	window.removeEventListener("popstate", router);
	window.addEventListener("popstate", router);
	const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
	window.history.replaceState(null, "", "/app/before");
	window.dispatchEvent(new PopStateEvent("popstate"));
	await el.updateComplete;

	expect(router).not.toHaveBeenCalled();
	expect(window.location.href).toBe(START);
	await press(el, "leave");
	expect(back).toHaveBeenCalledOnce();
});

test("the user menu asks too, and leaving selects again", async () => {
	const el = await mount();
	await type(el);
	const header = document.createElement("header");
	const menu = document.createElement("div");
	header.append(menu);
	document.body.append(header);
	const chosen = vi.fn();
	menu.addEventListener("wa-select", chosen);
	const select = new CustomEvent("wa-select", {
		detail: { item: { value: "signout" } },
		bubbles: true,
		cancelable: true,
		composed: true,
	});
	menu.dispatchEvent(select);
	await el.updateComplete;

	expect(chosen).not.toHaveBeenCalled();
	// Prevented, the menu would stay open under the dialog.
	expect(select.defaultPrevented).toBe(false);
	await press(el, "leave");
	expect(chosen).toHaveBeenCalledOnce();
});

test.each([
	["a new tab", { target: "_blank" }, {}],
	["a download", { download: "plan.ics" }, {}],
	["a modified click", {}, { metaKey: true }],
	["a fragment of this page", { href: `${START}#there` }, {}],
])("%s does not leave the form: nothing is asked", async (_name, to, init) => {
	const el = await mount();
	await type(el);
	Object.assign(link(), to).dispatchEvent(
		new MouseEvent("click", { bubbles: true, cancelable: true, ...init }),
	);
	await el.updateComplete;
	expect(router).toHaveBeenCalledOnce();
	expect(dialog(el)?.open).toBe(false);
});

test("a sync of the same event keeps warning; another event starts clean", async () => {
	const event = {
		...sampleEventDraft(),
		id: "e1",
		tags: ["music", "food"],
		imageUrl: "https://example.com/cover.png",
	} as unknown as StoredEvent;
	const el = await mount((el) => {
		el.event = event;
	});
	expect(unload()).toBe(false);

	await type(el);
	el.event = { ...event, title: "Renamed elsewhere" };
	await el.updateComplete;
	expect(unload()).toBe(true);

	el.event = { ...event, id: "e2" };
	await el.updateComplete;
	expect(unload()).toBe(false);
});

test("a removed editor no longer listens", async () => {
	const el = await mount();
	await type(el);
	el.remove();
	expect(unload()).toBe(false);
	link().click();
	expect(router).toHaveBeenCalledOnce();
});

test.each([
	["an AI draft", false, true],
	["the sample", true, false],
])("%s counts as unsaved: %s -> %s", async (_name, isSample, warns) => {
	await mount((el) => {
		el.draft = sampleEventDraft();
		el.isSample = isSample;
	});
	expect(unload()).toBe(warns);
});

test("a tag added without typing counts", async () => {
	const el = await mount((el) => {
		el.knownTags = ["music"];
	});
	el.shadowRoot
		?.querySelector<HTMLElement>(".tags li wa-button, .tags li button")
		?.click();
	await el.updateComplete;
	expect(unload()).toBe(true);
});

test("a closed editor (saved or cancelled) never warns", async () => {
	const el = await mount();
	await type(el);
	el.open = false;
	await el.updateComplete;
	expect(unload()).toBe(false);
});
