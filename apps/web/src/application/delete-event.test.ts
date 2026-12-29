import { afterEach, expect, test, vi } from "vitest";
import type { EventRepositoryPort } from "./ports/event-repository.js";

/**
 * Loaded dynamically: the use case does not exist yet until the coder builds
 * it. Concatenating the specifier keeps TypeScript from failing typecheck on a
 * missing module, and `@vite-ignore` stops Vite from failing transform.
 */
const DELETE_EVENT_MODULE = "./" + "delete-event.js";

interface PendingDeletion {
	readonly id: string;
	readonly ownerUid: string;
}

interface PendingEventDeletion {
	readonly pending: PendingDeletion | null;
	readonly failed: boolean;
	isHidden(id: string): boolean;
	schedule(id: string, ownerUid: string): void;
	undo(): boolean;
	flush(): Promise<void>;
	dispose(): void;
	subscribe(listener: () => void): () => void;
	clearError(): void;
}

interface DeleteEventModule {
	UNDO_DELETE_DELAY_MS: number;
	createPendingEventDeletion: (
		repository: Pick<EventRepositoryPort, "delete">,
		options?: { delayMs?: number },
	) => PendingEventDeletion;
	pendingEventDeletionContext: unknown;
}

const MARKER_PLAN_1 = "MARKER_PLAN_1_HU1181";
const MARKER_PLAN_2 = "MARKER_PLAN_2_HU1181";
const MARKER_OWNER = "MARKER_OWNER_HU1181";

function fakeRepository() {
	return {
		delete: vi.fn<(id: string, ownerUid: string) => Promise<void>>(
			async () => {},
		),
	};
}

afterEach(() => {
	vi.useRealTimers();
});

test("UNDO_DELETE_DELAY_MS lasts a few seconds and pendingEventDeletionContext is exported", async () => {
	const mod = (await import(/* @vite-ignore */ DELETE_EVENT_MODULE).catch(
		() => ({}),
	)) as Partial<DeleteEventModule>;
	expect(mod).toMatchObject({
		createPendingEventDeletion: expect.any(Function),
		pendingEventDeletionContext: expect.anything(),
	});
	const loaded = mod as DeleteEventModule;
	expect(loaded.UNDO_DELETE_DELAY_MS).toBeGreaterThanOrEqual(3000);
	expect(loaded.UNDO_DELETE_DELAY_MS).toBeLessThanOrEqual(10_000);
});

test("scheduling a deletion hides the plan and waits for the undo window before calling repository.delete", async () => {
	vi.useFakeTimers();
	const mod = (await import(/* @vite-ignore */ DELETE_EVENT_MODULE).catch(
		() => ({}),
	)) as Partial<DeleteEventModule>;
	expect(mod).toHaveProperty("createPendingEventDeletion");
	const { createPendingEventDeletion } = mod as DeleteEventModule;
	const repo = fakeRepository();
	const deletion = createPendingEventDeletion(repo, { delayMs: 5000 });

	deletion.schedule(MARKER_PLAN_1, MARKER_OWNER);

	expect(deletion.pending).toEqual({
		id: MARKER_PLAN_1,
		ownerUid: MARKER_OWNER,
	});
	expect(deletion.isHidden(MARKER_PLAN_1)).toBe(true);
	expect(repo.delete).not.toHaveBeenCalled();

	await vi.advanceTimersByTimeAsync(4999);
	expect(repo.delete).not.toHaveBeenCalled();
	expect(deletion.pending).toEqual({
		id: MARKER_PLAN_1,
		ownerUid: MARKER_OWNER,
	});

	await vi.advanceTimersByTimeAsync(1);
	expect(repo.delete).toHaveBeenCalledTimes(1);
	expect(repo.delete).toHaveBeenCalledWith(MARKER_PLAN_1, MARKER_OWNER);
	expect(deletion.pending).toBeNull();
});

test("undoing before the timer expires cancels the deletion and restores the plan", async () => {
	vi.useFakeTimers();
	const mod = (await import(/* @vite-ignore */ DELETE_EVENT_MODULE).catch(
		() => ({}),
	)) as Partial<DeleteEventModule>;
	expect(mod).toHaveProperty("createPendingEventDeletion");
	const { createPendingEventDeletion } = mod as DeleteEventModule;
	const repo = fakeRepository();
	const deletion = createPendingEventDeletion(repo, { delayMs: 5000 });

	expect(deletion.undo()).toBe(false);

	deletion.schedule(MARKER_PLAN_1, MARKER_OWNER);
	await vi.advanceTimersByTimeAsync(2000);

	expect(deletion.undo()).toBe(true);
	expect(deletion.pending).toBeNull();
	expect(deletion.isHidden(MARKER_PLAN_1)).toBe(false);

	await vi.advanceTimersByTimeAsync(10_000);
	expect(repo.delete).not.toHaveBeenCalled();
});

test("flushing completes the pending deletion once and never fires a duplicate when time elapses", async () => {
	vi.useFakeTimers();
	const mod = (await import(/* @vite-ignore */ DELETE_EVENT_MODULE).catch(
		() => ({}),
	)) as Partial<DeleteEventModule>;
	expect(mod).toHaveProperty("createPendingEventDeletion");
	const { createPendingEventDeletion } = mod as DeleteEventModule;
	const repo = fakeRepository();
	const deletion = createPendingEventDeletion(repo, { delayMs: 5000 });

	deletion.schedule(MARKER_PLAN_1, MARKER_OWNER);
	await deletion.flush();

	expect(repo.delete).toHaveBeenCalledTimes(1);
	expect(repo.delete).toHaveBeenCalledWith(MARKER_PLAN_1, MARKER_OWNER);
	expect(deletion.pending).toBeNull();

	await vi.advanceTimersByTimeAsync(10_000);
	expect(repo.delete).toHaveBeenCalledTimes(1);
});

test("disposing before the timer expires leaves the plan untouched and never fires a stale deletion", async () => {
	vi.useFakeTimers();
	const mod = (await import(/* @vite-ignore */ DELETE_EVENT_MODULE).catch(
		() => ({}),
	)) as Partial<DeleteEventModule>;
	expect(mod).toHaveProperty("createPendingEventDeletion");
	const { createPendingEventDeletion } = mod as DeleteEventModule;
	const repo = fakeRepository();
	const deletion = createPendingEventDeletion(repo, { delayMs: 5000 });

	deletion.schedule(MARKER_PLAN_1, MARKER_OWNER);
	deletion.dispose();

	await vi.advanceTimersByTimeAsync(10_000);
	expect(repo.delete).not.toHaveBeenCalled();
	expect(deletion.pending).toBeNull();
	expect(deletion.isHidden(MARKER_PLAN_1)).toBe(false);
});

test("scheduling a second deletion commits the first immediately and keeps undo for the second", async () => {
	vi.useFakeTimers();
	const mod = (await import(/* @vite-ignore */ DELETE_EVENT_MODULE).catch(
		() => ({}),
	)) as Partial<DeleteEventModule>;
	expect(mod).toHaveProperty("createPendingEventDeletion");
	const { createPendingEventDeletion } = mod as DeleteEventModule;
	const repo = fakeRepository();
	const deletion = createPendingEventDeletion(repo, { delayMs: 5000 });

	deletion.schedule(MARKER_PLAN_1, MARKER_OWNER);
	deletion.schedule(MARKER_PLAN_2, MARKER_OWNER);

	expect(repo.delete).toHaveBeenCalledTimes(1);
	expect(repo.delete).toHaveBeenCalledWith(MARKER_PLAN_1, MARKER_OWNER);
	expect(deletion.pending).toEqual({
		id: MARKER_PLAN_2,
		ownerUid: MARKER_OWNER,
	});
	expect(deletion.isHidden(MARKER_PLAN_2)).toBe(true);

	expect(deletion.undo()).toBe(true);
	expect(deletion.isHidden(MARKER_PLAN_2)).toBe(false);

	await vi.advanceTimersByTimeAsync(10_000);
	expect(repo.delete).toHaveBeenCalledTimes(1);
});

test("if repository.delete rejects when the timer expires, the plan is restored and failure is reported", async () => {
	vi.useFakeTimers();
	const mod = (await import(/* @vite-ignore */ DELETE_EVENT_MODULE).catch(
		() => ({}),
	)) as Partial<DeleteEventModule>;
	expect(mod).toHaveProperty("createPendingEventDeletion");
	const { createPendingEventDeletion } = mod as DeleteEventModule;
	const repo = fakeRepository();
	repo.delete.mockRejectedValueOnce(new Error("network"));
	const deletion = createPendingEventDeletion(repo, { delayMs: 5000 });

	deletion.schedule(MARKER_PLAN_1, MARKER_OWNER);
	await vi.advanceTimersByTimeAsync(5000);

	expect(deletion.pending).toBeNull();
	expect(deletion.isHidden(MARKER_PLAN_1)).toBe(false);
	expect(deletion.failed).toBe(true);

	deletion.clearError();
	expect(deletion.failed).toBe(false);
});

test("subscribers are notified on schedule, undo and commit until unsubscribed", async () => {
	vi.useFakeTimers();
	const mod = (await import(/* @vite-ignore */ DELETE_EVENT_MODULE).catch(
		() => ({}),
	)) as Partial<DeleteEventModule>;
	expect(mod).toHaveProperty("createPendingEventDeletion");
	const { createPendingEventDeletion } = mod as DeleteEventModule;
	const repo = fakeRepository();
	const deletion = createPendingEventDeletion(repo, { delayMs: 5000 });
	const listener = vi.fn();
	const unsubscribe = deletion.subscribe(listener);

	deletion.schedule(MARKER_PLAN_1, MARKER_OWNER);
	deletion.undo();
	const callsAfterUndo = listener.mock.calls.length;
	expect(callsAfterUndo).toBeGreaterThanOrEqual(2);

	unsubscribe();
	deletion.schedule(MARKER_PLAN_2, MARKER_OWNER);
	await vi.advanceTimersByTimeAsync(5000);
	expect(listener.mock.calls.length).toBe(callsAfterUndo);
});
