import { type Neighbours, neighbourIds } from "../../domain/neighbour-ids.js";
import { deepQueryAll } from "../deep-query.js";
import type { PlanuEventCard } from "./event-card.js";

const CARDS = "planu-event-card";

/** The ids of the cards beside `id`, in the order they are on screen. */
export function captureNeighbours(root: ParentNode, id: string): Neighbours {
	const ids = deepQueryAll<PlanuEventCard>(root, CARDS).map((c) => c.event.id);
	return neighbourIds(ids, id);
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
