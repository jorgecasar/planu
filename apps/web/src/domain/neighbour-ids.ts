/** What sits right before and right after an item in a list of ids. */
export interface Neighbours {
	readonly next: string | undefined;
	readonly previous: string | undefined;
}

/**
 * The ids next to `id` in `ids`. Used to decide where keyboard focus goes
 * when the item that held it is removed: the one that takes its place, else
 * the one before. An id that is not there has no neighbours.
 */
export function neighbourIds(ids: readonly string[], id: string): Neighbours {
	const at = ids.indexOf(id);
	if (at < 0) return { next: undefined, previous: undefined };
	return { next: ids[at + 1], previous: ids[at - 1] };
}
