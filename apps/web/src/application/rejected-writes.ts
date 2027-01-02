import type { PlanuEvent, StoredEvent } from "../domain/event.js";
import type { ErrorReporterPort } from "./ports/error-reporter.js";
import {
	type RejectedWrite,
	type RejectedWriteOperation,
	type RejectedWritesPort,
	REJECTED_WRITES_STORAGE_KEY as STORAGE_KEY,
} from "./ports/rejected-writes.js";

export {
	formatRejectedWriteText,
	type RejectedWrite,
	type RejectedWriteOperation,
	type RejectedWritesPort,
	rejectedWritesContext,
} from "./ports/rejected-writes.js";

export interface PendingWrite {
	ownerUid: string;
	operation: RejectedWriteOperation;
	editingId?: string;
	values: PlanuEvent;
}

/** `localStorage`'s shape: only what is used. */
export interface RejectedWritesStorage {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
}

export interface RejectedWritesController extends RejectedWritesPort {
	setOwner(uid: string | null | undefined): void;
	trackPending(entry: PendingWrite): string;
	confirmPending(pendingId: string): void;
	recordRejected(pendingId: string, error: unknown): void;
	reconcileAfterReopen(
		ownerUid: string,
		serverEvents: readonly StoredEvent[],
	): void;
	/** Forgets every write, on sign-out (ADR 0030). */
	clear(): void;
}

export interface RejectedWritesDeps {
	storage?: RejectedWritesStorage;
	errorReporter?: ErrorReporterPort;
	retrySave?: (entry: RejectedWrite) => Promise<void>;
	now?: () => number;
}

/** Fixed tag: never anything taken from the plan or the account. */
const REPORT_CONTEXT = "rejected-event-write";

type Status = "pending" | "rejected";

interface Entry extends Omit<RejectedWrite, "failedAt"> {
	readonly status: Status;
	readonly failedAt?: number;
}

function memoryStorage(): RejectedWritesStorage {
	const map = new Map<string, string>();
	return {
		getItem: (key) => map.get(key) ?? null,
		setItem: (key, value) => void map.set(key, value),
		removeItem: (key) => void map.delete(key),
	};
}

function encodeDates(this: unknown, key: string, value: unknown): unknown {
	const raw = (this as Record<string, unknown>)[key];
	return raw instanceof Date ? { $date: raw.getTime() } : value;
}

function decodeDates(_key: string, value: unknown): unknown {
	const stamp = (value as { $date?: unknown } | null)?.$date;
	return typeof stamp === "number" ? new Date(stamp) : value;
}

function readEntries(storage: RejectedWritesStorage): Entry[] {
	try {
		const parsed: unknown = JSON.parse(
			storage.getItem(STORAGE_KEY) ?? "[]",
			decodeDates,
		);
		return Array.isArray(parsed) ? (parsed as Entry[]) : [];
	} catch {
		// Blocked or corrupt storage: keep working from memory only.
		return [];
	}
}

function writeEntries(storage: RejectedWritesStorage, entries: Entry[]) {
	try {
		if (entries.length === 0) storage.removeItem(STORAGE_KEY);
		else storage.setItem(STORAGE_KEY, JSON.stringify(entries, encodeDates));
	} catch {
		// Full or blocked storage: the entries stay in memory for this session.
	}
}

function errorCode(error: unknown): string | undefined {
	const code = (error as { code?: unknown } | null)?.code;
	return typeof code === "string" ? code : undefined;
}

function sameTime(a: Date | null | undefined, b: Date | null | undefined) {
	return (a?.getTime() ?? null) === (b?.getTime() ?? null);
}

/** Whether the server holds what the person wrote. */
function holds(server: StoredEvent, values: PlanuEvent): boolean {
	return (
		server.title === values.title &&
		(server.description ?? "") === (values.description ?? "") &&
		(server.location ?? "") === (values.location ?? "") &&
		sameTime(server.startDate, values.startDate) &&
		sameTime(server.endDate, values.endDate)
	);
}

function landed(entry: Entry, serverEvents: readonly StoredEvent[]): boolean {
	if (entry.operation === "update") {
		const server = serverEvents.find((event) => event.id === entry.editingId);
		return server !== undefined && holds(server, entry.values);
	}
	return serverEvents.some((event) => holds(event, entry.values));
}

function toRejectedWrite(entry: Entry): RejectedWrite {
	const { status, failedAt, ...rest } = entry;
	return { ...rest, failedAt: failedAt ?? 0 };
}

/**
 * Keeps track of saves the caller stopped waiting for, so a later refusal
 * reaches the person instead of vanishing (HU-1550). Pending saves are stored
 * on the device, so one queued offline is still checked after reopening.
 */
export function createRejectedWrites(
	deps: RejectedWritesDeps = {},
): RejectedWritesController {
	return new RejectedWritesStore(deps);
}

class RejectedWritesStore implements RejectedWritesController {
	readonly #storage: RejectedWritesStorage;
	readonly #reporter: ErrorReporterPort | undefined;
	readonly #retrySave: RejectedWritesDeps["retrySave"];
	readonly #now: () => number;
	readonly #listeners = new Set<() => void>();
	/** Pending writes this session is still watching itself. */
	readonly #watched = new Set<string>();
	#entries: Entry[];
	#owner: string | null = null;

	constructor(deps: RejectedWritesDeps) {
		this.#storage = deps.storage ?? memoryStorage();
		this.#reporter = deps.errorReporter;
		this.#retrySave = deps.retrySave;
		this.#now = deps.now ?? Date.now;
		this.#entries = readEntries(this.#storage);
	}

	get items(): readonly RejectedWrite[] {
		return this.#entries
			.filter((e) => e.status === "rejected" && e.ownerUid === this.#owner)
			.map(toRejectedWrite);
	}

	subscribe(listener: () => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	setOwner(uid: string | null | undefined): void {
		this.#owner = uid ?? null;
		this.#notify();
	}

	trackPending(entry: PendingWrite): string {
		const id = crypto.randomUUID();
		this.#watched.add(id);
		this.#save([...this.#entries, { ...entry, id, status: "pending" }]);
		return id;
	}

	confirmPending(pendingId: string): void {
		this.#watched.delete(pendingId);
		this.#remove(pendingId);
	}

	recordRejected(pendingId: string, error: unknown): void {
		this.#watched.delete(pendingId);
		this.#reject(pendingId, errorCode(error));
		this.#reporter?.report(error, REPORT_CONTEXT);
	}

	reconcileAfterReopen(
		ownerUid: string,
		serverEvents: readonly StoredEvent[],
	): void {
		const stale = this.#entries.filter(
			(e) =>
				e.status === "pending" &&
				e.ownerUid === ownerUid &&
				!this.#watched.has(e.id),
		);
		for (const entry of stale) {
			if (landed(entry, serverEvents)) this.#remove(entry.id);
			else this.#rejectAfterReopen(entry.id);
		}
	}

	async retry(id: string): Promise<boolean> {
		const entry = this.items.find((item) => item.id === id);
		if (!entry || !this.#retrySave) return false;
		try {
			await this.#retrySave(entry);
		} catch {
			// Still refused: the entry stays so the person can retry or copy it.
			return false;
		}
		this.#remove(id);
		return true;
	}

	discard(id: string): void {
		this.#remove(id);
	}

	clear(): void {
		this.#watched.clear();
		this.#save([]);
	}

	/** A write that settles after `clear()` must not persist anything again. */
	#has(id: string): boolean {
		return this.#entries.some((e) => e.id === id);
	}

	#rejectAfterReopen(id: string): void {
		this.#reject(id, undefined);
		this.#reporter?.report(
			new Error("Queued write rejected while the app was closed"),
			REPORT_CONTEXT,
		);
	}

	#reject(id: string, code: string | undefined): void {
		if (!this.#has(id)) return;
		const failedAt = this.#now();
		this.#save(
			this.#entries.map((e) =>
				e.id === id
					? {
							...e,
							status: "rejected",
							failedAt,
							...(code ? { errorCode: code } : {}),
						}
					: e,
			),
		);
	}

	#remove(id: string): void {
		if (!this.#has(id)) return;
		this.#save(this.#entries.filter((e) => e.id !== id));
	}

	#save(entries: Entry[]): void {
		this.#entries = entries;
		writeEntries(this.#storage, entries);
		this.#notify();
	}

	#notify(): void {
		for (const listener of this.#listeners) listener();
	}
}
