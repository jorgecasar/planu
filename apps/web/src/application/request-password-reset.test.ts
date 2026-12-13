import { expect, test, vi } from "vitest";
import { ZodError } from "zod";
import type { SessionPort } from "./ports/session.js";
import { requestPasswordReset } from "./request-password-reset.js";

function fakePort(): Pick<SessionPort, "sendPasswordResetEmail"> {
	return { sendPasswordResetEmail: vi.fn().mockResolvedValue(undefined) };
}

test("with a valid email, asks the port to send the reset link", async () => {
	const session = fakePort();

	await requestPasswordReset(session as SessionPort, {
		email: "ana@example.com",
	});

	expect(session.sendPasswordResetEmail).toHaveBeenCalledWith(
		"ana@example.com",
	);
});

test("with an invalid email, rejects without touching the port", async () => {
	const session = fakePort();

	await expect(
		requestPasswordReset(session as SessionPort, { email: "nope" }),
	).rejects.toBeInstanceOf(ZodError);

	expect(session.sendPasswordResetEmail).not.toHaveBeenCalled();
});
