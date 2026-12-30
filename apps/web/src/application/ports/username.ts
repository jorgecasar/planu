import { createContext } from "@lit/context";

/** What became of a claim; anything else that goes wrong rejects. */
export type UsernameClaim =
	| { kind: "ok"; username: string }
	| { kind: "taken" }
	| { kind: "daily-limit" };

/** The signed-in account's unique username (HU-1128). */
export interface UsernamePort {
	/** The current username, or `""` when none was chosen yet. */
	readUsername: () => Promise<string>;
	/** Claims `username`; the server stores it lowercased. */
	claimUsername: (username: string) => Promise<UsernameClaim>;
}

/** Published by the composition root, one per session. */
export const usernameContext = createContext<UsernamePort | undefined>(
	"username",
);
