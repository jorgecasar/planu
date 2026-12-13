import { z } from "zod";
import { credentialsSchema } from "../domain/auth-schemas.js";
import type { SessionPort } from "./ports/session.js";

/**
 * Validates the address and asks for a password reset link. Resolves the
 * same way whether or not an account exists for it: the port swallows
 * "user not found" so this can't be used to enumerate registered emails.
 */
export async function requestPasswordReset(
	session: SessionPort,
	values: Record<string, string>,
): Promise<void> {
	const parsed = z
		.object({ email: credentialsSchema().shape.email })
		.safeParse(values);
	if (!parsed.success) throw parsed.error;

	await session.sendPasswordResetEmail(parsed.data.email);
}
