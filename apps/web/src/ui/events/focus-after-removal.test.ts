import { afterEach, expect, test } from "vitest";
import {
	captureNeighbours,
	focusNeighbour,
	untilDialogsClosed,
	untilRemoved,
} from "./focus-after-removal.js";

afterEach(() => {
	document.body.replaceChildren();
});

/** A stand-in for `planu-event-card`: an id, and a record of `focusEntry`. */
function card(id: string): HTMLElement & { focused: boolean } {
	const el = document.createElement(
		"planu-event-card",
	) as unknown as HTMLElement & {
		event: { id: string };
		focused: boolean;
		focusEntry(): void;
	};
	el.event = { id };
	el.focused = false;
	el.focusEntry = () => {
		el.focused = true;
	};
	return el;
}

/** The cards sit one shadow root deep, like inside a view of the list. */
function list(...ids: string[]): {
	root: HTMLElement;
	cards: ReturnType<typeof card>[];
} {
	const root = document.createElement("div");
	const group = document.createElement("section");
	const cards = ids.map(card);
	group.attachShadow({ mode: "open" }).append(...cards);
	root.append(group);
	document.body.append(root);
	return { root, cards };
}

test("captureNeighbours reads the order of the cards across shadow roots", () => {
	const { root } = list("a", "b", "c");
	expect(captureNeighbours(root, "b")).toEqual({
		next: "c",
		previous: "a",
	});
});

test("focuses the card that was next", () => {
	const { root, cards } = list("a", "c");
	focusNeighbour(root, { next: "c", previous: "a" }, () => {
		throw new Error("no fallback expected");
	});
	expect(cards.map((c) => c.focused)).toEqual([false, true]);
});

test("falls back to the previous card when there was no next", () => {
	const { root, cards } = list("a");
	focusNeighbour(root, { next: undefined, previous: "a" }, () => {
		throw new Error("no fallback expected");
	});
	expect(cards[0]?.focused).toBe(true);
});

test("uses the fallback when neither neighbour is still on screen", () => {
	const { root } = list("z");
	let fell = false;
	focusNeighbour(root, { next: "c", previous: "a" }, () => {
		fell = true;
	});
	expect(fell).toBe(true);
});

test("untilRemoved resolves true once the card has left the screen", async () => {
	const { root, cards } = list("a", "b");
	setTimeout(() => cards[0]?.remove(), 30);
	expect(await untilRemoved(root, "a")).toBe(true);
});

test("untilRemoved gives up with false if the card never leaves", async () => {
	const { root } = list("a");
	expect(await untilRemoved(root, "a", 5)).toBe(false);
});

/** Gives `card` a shadow root holding an open `<dialog>`, like a wa-dialog does. */
function openDialogIn(card: HTMLElement | undefined): HTMLDialogElement {
	if (!card) throw new Error("no card");
	const shadow = card.attachShadow({ mode: "open" });
	const dialog = document.createElement("dialog");
	dialog.setAttribute("open", "");
	shadow.append(dialog);
	return dialog;
}

test("untilDialogsClosed waits for an open dialog inside a shadow root", async () => {
	const { root, cards } = list("a");
	const dialog = openDialogIn(cards[0]);
	setTimeout(() => dialog.removeAttribute("open"), 30);
	expect(await untilDialogsClosed(root)).toBe(true);
});

test("untilDialogsClosed gives up with false if a dialog stays open", async () => {
	const { root, cards } = list("a");
	openDialogIn(cards[0]);
	expect(await untilDialogsClosed(root, 5)).toBe(false);
});
