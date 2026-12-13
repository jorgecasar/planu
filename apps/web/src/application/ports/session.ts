/**
 * The current session, in the minimum shape the application needs today.
 *
 * Neither `Auth` nor Firebase's `User`: only the fields that `app-shell.ts`
 * (header), `profile-view.ts` (card and verification notice) and the
 * components that already consumed the session — `sharing/` and the ones
 * under `events/` — actually read (`.uid`, `.email`, `.displayName`,
 * `.photoURL`). Widening this shape is legitimate the day something else
 * needs it; not before.
 */
export interface SessionUser {
	uid: string;
	email: string | null;
	displayName: string | null;
	photoURL: string | null;
	emailVerified: boolean;
	/**
	 * Custom token claims — today only the `premium` one that `ai-policy.ts`
	 * resolves for cloud AI (T23; see `ai-model-session.ts`). Optional
	 * because not every adapter can resolve them, and because making it
	 * mandatory would leak the shape of `firebase/auth`'s `User` into this
	 * interface instead of just what a single use case needs.
	 */
	getIdTokenResult?: () => Promise<{ claims: Record<string, unknown> }>;
	/**
	 * How this session signed in. T32 needs it to know which credential
	 * `reauthenticate()` requires: a password for `"password"`, nothing for
	 * `"google.com"` — `reauthenticateWithPopup` carries its own. `"unknown"`
	 * covers a session an adapter can't classify, which the UI treats as "no
	 * self-service deletion available" rather than guessing a flow.
	 */
	provider: "password" | "google.com" | "unknown";
}

/**
 * What the application needs to manage the session. Firebase is an
 * `infrastructure/` detail: no `Auth`, `User`, or `FirebaseError` crosses
 * this boundary.
 *
 * Thin and per-operation, not a mirror of the SDK — there's no
 * `onAuthStateChanged` here because observing the session is still the
 * responsibility of whoever publishes the context, not of this port.
 *
 * Every method that fails does so with a `SessionError` from
 * `domain/session-error.ts`, never with the provider's raw error.
 */
export interface SessionPort {
	signIn(email: string, password: string): Promise<void>;

	/**
	 * Emails a password reset link. Resolves identically whether or not an
	 * account exists for `email` — the adapter swallows "user not found" —
	 * so the result can't be used to find out which addresses are
	 * registered. Rejects with `SessionError` for everything else
	 * (`"invalid-email"`, `"too-many-requests"`, `"network-error"`…).
	 */
	sendPasswordResetEmail(email: string): Promise<void>;

	/**
	 * Proves the session is fresh enough for a sensitive operation.
	 *
	 * `password` is required and used only when `SessionUser.provider` is
	 * `"password"`; for `"google.com"` the adapter reauthenticates through a
	 * popup instead and ignores it. Rejects with `SessionError`
	 * `"invalid-credential"` on a wrong password, same as `signIn`.
	 */
	reauthenticate(password?: string): Promise<void>;

	/**
	 * Deletes the Auth account itself — the last step of T32's account
	 * deletion, after every Firestore and Storage record tied to it is gone.
	 * Rejects with `SessionError` `"requires-recent-login"` if the session
	 * is too old; the caller is expected to call `reauthenticate()` and
	 * retry, not to reauthenticate on its behalf.
	 *
	 * `expectedUid` is the account the caller verified and emptied: rejects
	 * with `"unknown"`, deleting nothing, if the current session is gone or
	 * belongs to another uid by now.
	 */
	deleteAccount(expectedUid: string): Promise<void>;

	/**
	 * Creates the account and, if the provider allows it, sends the
	 * verification email. A failure to send it doesn't invalidate the
	 * sign-up, which already happened.
	 */
	signUp(email: string, password: string): Promise<void>;

	signInWithGoogle(): Promise<void>;

	signOut(): Promise<void>;

	/**
	 * Starts moving the account to `newEmail` — the way to fix an address
	 * mistyped at sign-up before verifying it, since a verification link
	 * sent to a wrong address can never be clicked. The provider mails a
	 * link to the NEW address and switches the account only once it's
	 * clicked, which also marks it verified; until then nothing about the
	 * session changes.
	 *
	 * Rejects with `SessionError` `"invalid-email"` for an address the
	 * provider refuses, and `"requires-recent-login"` if the session is too
	 * old — the caller asks the person to sign in again.
	 */
	changeEmail(newEmail: string): Promise<void>;

	/**
	 * Sets the display name on the Auth account and returns the updated user.
	 * Rejects with `SessionError` `"unknown"` if there is no session.
	 */
	updateDisplayName(displayName: string): Promise<SessionUser>;

	/** Resends the verification email to the currently signed-in account. */
	sendVerificationEmail(): Promise<void>;

	/**
	 * Refreshes the verification status against the provider and returns
	 * the updated user, or `null` if there is no longer a session.
	 *
	 * Not a plain `reload()`: it also renews the identity token, so the
	 * `email_verified` the rules read matches the returned user.
	 */
	refreshEmailVerification(): Promise<SessionUser | null>;
}
