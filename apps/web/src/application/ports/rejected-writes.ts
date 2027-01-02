import { createContext } from "@lit/context";
import type { PlanuEvent } from "../../domain/event.js";

export type RejectedWriteOperation = "create" | "update";

/** Holds plan content on the device: it goes with the local copy (ADR 0030). */
export const REJECTED_WRITES_STORAGE_KEY = "planu.rejected-writes";

/** A save the server refused after the person had stopped waiting (HU-1550). */
export interface RejectedWrite {
	readonly id: string;
	readonly ownerUid: string;
	readonly operation: RejectedWriteOperation;
	readonly editingId?: string;
	/** What the person wrote, kept until they discard it. */
	readonly values: PlanuEvent;
	readonly errorCode?: string;
	readonly failedAt: number;
}

/** What the notice consumes: the signed-in person's rejected writes. */
export interface RejectedWritesPort {
	readonly items: readonly RejectedWrite[];
	subscribe(listener: () => void): () => void;
	retry(id: string): Promise<boolean>;
	discard(id: string): void;
}

/**
 * Apart from the store, so the shell's notice does not carry it. A string
 * key, not a `Symbol`: it must match even if the module loads twice.
 */
export const rejectedWritesContext = createContext<
	RejectedWritesPort | undefined
>("planu-rejected-writes");

function formatDate(date: Date | null | undefined): string {
	return date ? date.toLocaleString() : "";
}

/** What the person wrote, as plain text they can paste somewhere else. */
export function formatRejectedWriteText(entry: RejectedWrite): string {
	const { title, startDate, endDate, location, description } = entry.values;
	const when = [formatDate(startDate), formatDate(endDate)]
		.filter(Boolean)
		.join(" – ");
	return [title, when, location, description]
		.filter((line) => line && line.trim() !== "")
		.join("\n");
}
