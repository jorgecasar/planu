import { type Neighbours, neighbourIds } from "../../domain/neighbour-ids.js";
import { deepQueryAll } from "../deep-query.js";
import type { PlanuEventCard } from "./event-card.js";

const CARDS = "planu-event-card";

/** The ids of the cards beside `id`, in the order they are on screen. */
export function captureNeighbours(root: ParentNode, id: string): Neighbours {
	const ids = deepQueryAll<PlanuEventCard>(root, CARDS).map((c) => c.event.id);
	return neighbourIds(ids, id);
}

/** The card whose page was opened, and the cards that were beside it. */
export type Opened = { id: string; neighbours: Neighbours };

let opened: Opened | undefined;

/**
 * An event can be deleted on its own page, where no list is on screen: its
 * neighbours are noted as the list is left.
 */
export function rememberOpened(root: ParentNode, id: string): void {
	opened = { id, neighbours: captureNeighbours(root, id) };
}

/** What the last visit noted, handed out once. */
export function takeOpened(): Opened | undefined {
	const taken = opened;
	opened = undefined;
	return taken;
}

/**
 * Resolves true once no card with `id` is on screen, false if it is still there
 * after `frames` repaints (the delete failed, or is slow). The card is gone
 * from the list only when the server write settled and the list repainted, and
 * until then its open dialog keeps the rest of the page inert: a focus move
 * made earlier is lost.
 */
export async function untilRemoved(
	root: ParentNode,
	id: string,
	frames = 600,
): Promise<boolean> {
	for (let i = 0; i < frames; i++) {
		const there = deepQueryAll<PlanuEventCard>(root, CARDS).some(
			(c) => c.event.id === id,
		);
		if (!there) return true;
		await new Promise((resolve) => requestAnimationFrame(resolve));
	}
	return false;
}

/**
 * Resolves true once no modal dialog is open under `root`, false after
 * `frames` repaints. The list can reuse the element of a deleted card for the
 * next event, so "the card is gone" may happen while its confirmation dialog is
 * still closing, and a modal dialog keeps the rest of the page inert.
 */
export async function untilDialogsClosed(
	root: ParentNode,
	frames = 600,
): Promise<boolean> {
	for (let i = 0; i < frames; i++) {
		if (deepQueryAll(root, "dialog[open]").length === 0) return true;
		await new Promise((resolve) => requestAnimationFrame(resolve));
	}
	return false;
}

/**
 * A removed card takes its focused button with it. The focus goes to the card
 * that took its place, else the one before it, else wherever `fallback` says.
 */
export function focusNeighbour(
	root: ParentNode,
	neighbours: Neighbours,
	fallback: () => void,
): void {
	const cards = deepQueryAll<PlanuEventCard>(root, CARDS);
	const byId = (id: string | undefined) =>
		id === undefined ? undefined : cards.find((c) => c.event.id === id);
	const target = byId(neighbours.next) ?? byId(neighbours.previous);
	if (target) target.focusEntry();
	else fallback();
}
