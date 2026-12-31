import { validateUsername } from "./username.js";

/** What was typed in the invite field: an address, a username, or neither. */
export type Invitee =
	| { kind: "email"; email: string }
	| { kind: "username"; username: string }
	| { kind: "invalid" };

const EMAIL_SHAPE = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;

export const parseInvitee = (typed: string): Invitee => {
	const value = typed.trim();
	if (EMAIL_SHAPE.test(value)) return { kind: "email", email: value };
	const username = value.replace(/^@/, "");
	return validateUsername(username).ok
		? { kind: "username", username }
		: { kind: "invalid" };
};
