import type { EventRepositoryPort } from "./ports/event-repository.js";

export { pendingEventDeletionContext } from "./context.js";

/** How long a deletion can be undone. */
export const UNDO_DELETE_DELAY_MS = 6000;

export interface PendingDeletion {
	readonly id: string;
	readonly ownerUid: string;
}

/**
 * A deletion that waits before reaching the repository (issue #1181). Nothing
 * is written while it waits, so closing the app keeps the plan whole; once the
 * time is up, the repository deletes it atomically.
 */
export function createPendingEventDeletion(
	repository: Pick<EventRepositoryPort, "delete">,
	{ delayMs = UNDO_DELETE_DELAY_MS }: { delayMs?: number } = {},
) {
	let pending: PendingDeletion | null = null;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let failed = false;
	const hidden = new Set<string>();
	const listeners = new Set<() => void>();
	const notify = () => {
		for (const listener of listeners) listener();
	};

	/** Ends the wait and hands back what was waiting. */
	const take = (): PendingDeletion | null => {
		const taken = pending;
		clearTimeout(timer);
		pending = null;
		return taken;
	};

	const flush = async (): Promise<void> => {
		const deletion = take();
		if (!deletion) return;
		notify();
		try {
			await repository.delete(deletion.id, deletion.ownerUid);
		} catch {
			// Reported to the person through `failed`; the plan is shown again.
			hidden.delete(deletion.id);
			failed = true;
			notify();
		}
	};

	/** Gives the waiting plan back, without writing anything. */
	const undo = (): boolean => {
		const deletion = take();
		if (!deletion) return false;
		hidden.delete(deletion.id);
		notify();
		return true;
	};

	return {
		get pending() {
			return pending;
		},
		get failed() {
			return failed;
		},
		isHidden: (id: string) => hidden.has(id),
		/** A newer deletion completes the one already waiting. */
		schedule(id: string, ownerUid: string): void {
			if (hidden.has(id)) return;
			void flush();
			failed = false;
			pending = { id, ownerUid };
			hidden.add(id);
			timer = setTimeout(() => void flush(), delayMs);
			notify();
		},
		undo,
		flush,
		/** Listeners go first: whoever disposes hears nothing more from it. */
		dispose(): void {
			listeners.clear();
			undo();
		},
		subscribe(listener: () => void): () => void {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		clearError(): void {
			failed = false;
			notify();
		},
	};
}

export type PendingEventDeletion = ReturnType<
	typeof createPendingEventDeletion
>;
