/**
 * The rejected-writes store over this device (HU-1550). Loaded with the data
 * services, the only place saves come from, so startup does not carry it.
 */

import type { ErrorReporterPort } from "../application/ports/error-reporter.js";
import type { EventRepositoryPort } from "../application/ports/event-repository.js";
import {
	createRejectedWrites,
	type RejectedWrite,
	type RejectedWritesController,
	type RejectedWritesStorage,
} from "../application/rejected-writes.js";

/** `undefined` when the browser blocks it: rejected writes then live in memory. */
function deviceStorage(): RejectedWritesStorage | undefined {
	try {
		return globalThis.localStorage;
	} catch {
		// Blocked storage throws on access.
		return undefined;
	}
}

/** Sends again what the person wrote, the same way the editor saves. */
async function save(
	repository: EventRepositoryPort | undefined,
	entry: RejectedWrite,
): Promise<void> {
	if (!repository) throw new Error("The event repository is not ready");
	if (entry.operation === "update" && entry.editingId) {
		await repository.update(entry.editingId, entry.values);
	} else {
		await repository.create(entry.values, entry.ownerUid);
	}
}

export function createDeviceRejectedWrites(
	errorReporter: ErrorReporterPort,
	repository: () => EventRepositoryPort | undefined,
): RejectedWritesController {
	const storage = deviceStorage();
	return createRejectedWrites({
		...(storage ? { storage } : {}),
		errorReporter,
		retrySave: (entry) => save(repository(), entry),
	});
}
