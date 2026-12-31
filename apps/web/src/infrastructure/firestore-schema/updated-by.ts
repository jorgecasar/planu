/**
 * Every write of a plan is signed with its writer (HU-1356). With no session
 * there is nothing to sign with, and the rules reject the write.
 */
export function writtenBy(uid: string | undefined) {
	return uid ? { updatedBy: uid } : {};
}
