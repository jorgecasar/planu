/**
 * Keeps `invitedByName` on an invitation equal to the sender name of the
 * account that wrote it (HU-1498): the client's value is only a proposal.
 */

const MAX_NAME_LENGTH = 200;

export interface SenderNameDeps {
	getDisplayName(uid: string): Promise<string | undefined>;
	setSenderName(name: string): Promise<void>;
}

/** Writes only on a difference, so its own write does not loop the trigger. */
export async function handleSenderName(
	doc: Record<string, unknown> | undefined,
	deps: SenderNameDeps,
): Promise<void> {
	if (!doc || !("invitedByName" in doc)) return;
	const invitedBy = doc["invitedBy"];
	if (typeof invitedBy !== "string" || invitedBy.trim() === "") return;
	const name = (await deps.getDisplayName(invitedBy)) ?? "";
	const senderName = name.slice(0, MAX_NAME_LENGTH);
	if (doc["invitedByName"] !== senderName) {
		await deps.setSenderName(senderName);
	}
}
