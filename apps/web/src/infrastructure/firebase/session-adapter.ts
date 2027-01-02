import { FirebaseError } from "firebase/app";
import {
	type Auth,
	createUserWithEmailAndPassword,
	deleteUser,
	EmailAuthProvider,
	signOut as firebaseSignOut,
	GoogleAuthProvider,
	reauthenticateWithCredential,
	reload,
	sendEmailVerification,
	sendPasswordResetEmail,
	signInWithEmailAndPassword,
	signInWithPopup,
	type User,
	updateProfile,
	verifyBeforeUpdateEmail,
} from "firebase/auth";
import type {
	SessionPort,
	SessionUser,
} from "../../application/ports/session.js";
import {
	SessionError,
	type SessionErrorCode,
} from "../../domain/session-error.js";

/**
 * What the domain needs from Firebase's `User`, and nothing more.
 *
 * `getIdTokenResult` delegates to `user`'s real method: it's the only way
 * `SessionUser` can carry the `premium` claim (T23) without its signature
 * knowing about `firebase/auth`.
 */
/**
 * `providerData[0]` and not `providerId` on the user itself: Firebase's own
 * top-level `providerId` is always `"firebase"` — the umbrella, not the one
 * that actually authenticated this session. An account with no provider
 * entry (should never happen for a signed-in user) maps to `"unknown"`
 * rather than guessing.
 */
function providerOf(user: User): SessionUser["provider"] {
	const id = user.providerData[0]?.providerId;
	return id === "password" || id === "google.com" ? id : "unknown";
}

export function toSessionUser(user: User): SessionUser {
	return {
		uid: user.uid,
		email: user.email,
		displayName: user.displayName,
		photoURL: user.photoURL,
		emailVerified: user.emailVerified,
		getIdTokenResult: () => user.getIdTokenResult(),
		provider: providerOf(user),
	};
}

/**
 * From Firebase code to domain code. Three distinct codes collapse into
 * `invalid-credential` on purpose: distinguishing them would let someone
 * find out which emails are registered. See `domain/auth-errors.test.ts`,
 * which tests the message, and this file's test, which tests the collapse.
 */
const CODIGOS: Record<string, SessionErrorCode> = {
	"auth/invalid-credential": "invalid-credential",
	"auth/user-not-found": "invalid-credential",
	"auth/wrong-password": "invalid-credential", // NOSONAR S2068: a Firebase error code, not a credential
	"auth/invalid-email": "invalid-email",
	// What `verifyBeforeUpdateEmail()` raises for a malformed target address:
	// to the person it is the same mistake as at sign-up.
	"auth/invalid-new-email": "invalid-email",
	"auth/missing-new-email": "invalid-email",
	"auth/user-disabled": "user-disabled",
	"auth/email-already-in-use": "email-already-in-use",
	"auth/weak-password": "weak-password",
	"auth/popup-closed-by-user": "popup-closed",
	// Declining on Google's consent screen is the same choice.
	"auth/user-cancelled": "popup-closed",
	"auth/popup-blocked": "popup-blocked",
	"auth/network-request-failed": "network-error",
	"auth/too-many-requests": "too-many-requests",
	"auth/requires-recent-login": "requires-recent-login",
};

/**
 * Translates any failure into a `SessionError`. It never lets a
 * `FirebaseError` through to the domain — neither its `.code` nor its raw
 * message.
 */
export function toSessionError(cause: unknown): SessionError {
	// Pass through unchanged: a `SessionError` thrown deliberately by this
	// adapter — see `reauthenticate()`'s missing-password check — is already
	// domain vocabulary, and re-wrapping it here would flatten its real code
	// to "unknown" because it isn't a `FirebaseError`.
	if (cause instanceof SessionError) return cause;
	if (cause instanceof FirebaseError) {
		return new SessionError(CODIGOS[cause.code] ?? "unknown");
	}
	return new SessionError("unknown");
}

/**
 * The one session adapter: the rest of the application knows `SessionPort`,
 * not `Auth`.
 */
/** What the adapter needs from outside to leave no data behind (ADR 0030). */
export interface SessionAdapterOptions {
	/** Closes Firestore and removes the local copy of the person's data. */
	clearLocalData?: () => Promise<void>;
	/** Runs on an explicit sign out, while the session still has its rights. */
	beforeSignOut?: (uid: string) => Promise<void>;
}

export class FirebaseSessionAdapter implements SessionPort {
	readonly #auth: Auth;
	readonly #clearLocalData: SessionAdapterOptions["clearLocalData"];

	readonly #beforeSignOut: SessionAdapterOptions["beforeSignOut"];

	constructor(auth: Auth, options: SessionAdapterOptions = {}) {
		this.#auth = auth;
		this.#clearLocalData = options.clearLocalData;
		this.#beforeSignOut = options.beforeSignOut;
	}

	/** Never rejects, and bounded: signing out must not hang on it. */
	async #leave(): Promise<void> {
		const uid = this.#auth.currentUser?.uid;
		if (!uid) return;
		await Promise.race([
			this.#beforeSignOut?.(uid).catch(reportError),
			new Promise<void>((resolve) => setTimeout(resolve, 3000)),
		]);
	}

	/** Never rejects: ending a session must not depend on the browser's storage. */
	async #clearLocal(): Promise<void> {
		// `clearLocalCache` already logs what it could not do.
		// Bounded too: a cleanup that never answers must not keep the person
		// signed in. `clearLocalCache` has its own, shorter limits inside.
		await Promise.race([
			this.#clearLocalData?.().catch(() => {}),
			new Promise<void>((resolve) => setTimeout(resolve, 8000)),
		]);
	}

	async signIn(email: string, password: string): Promise<void> {
		try {
			await signInWithEmailAndPassword(this.#auth, email, password);
		} catch (cause) {
			throw toSessionError(cause);
		}
	}

	async signUp(email: string, password: string): Promise<void> {
		try {
			const credential = await createUserWithEmailAndPassword(
				this.#auth,
				email,
				password,
			);

			// Until they verify, this account cannot be published to the
			// directory and nobody will be able to invite them to an event:
			// registering with someone else's address is trivial, so the
			// directory demands a checked email. Google accounts arrive verified
			// and never come through here.
			//
			// A failure here does not invalidate the sign-up, which already
			// happened; the profile offers to resend.
			await sendEmailVerification(credential.user).catch(() => {});
		} catch (cause) {
			throw toSessionError(cause);
		}
	}

	async signInWithGoogle(): Promise<void> {
		try {
			// The resolver arrives here and not in `initializeAuth`, because it
			// drags in gapi and the authentication iframe: 137 KiB from three
			// third-party origins. They used to download on every visit; now
			// only after this click. The dynamic import — of the same module
			// already imported statically above — is what isolates that chunk
			// of the SDK into its own fragment: importing the name statically
			// would have put it in the main bundle.
			const { browserPopupRedirectResolver } = await import("firebase/auth");
			await signInWithPopup(
				this.#auth,
				new GoogleAuthProvider(),
				browserPopupRedirectResolver,
			);
		} catch (cause) {
			throw toSessionError(cause);
		}
	}

	async reauthenticate(password?: string): Promise<void> {
		const user = this.#auth.currentUser;
		if (!user) throw new SessionError("unknown");

		try {
			const provider = providerOf(user);
			if (provider === "password") {
				if (!user.email || !password) {
					throw new SessionError("invalid-credential");
				}
				await reauthenticateWithCredential(
					user,
					EmailAuthProvider.credential(user.email, password),
				);
				return;
			}

			// `SessionUser.provider`'s own doc says "unknown" is the session an
			// adapter can't classify, treated as "no self-service deletion
			// available" rather than guessing a flow. Before this check it fell
			// through here just like Google, attempting a popup for an account
			// that may not have that provider linked at all.
			if (provider === "unknown") {
				throw new SessionError("unknown");
			}

			// Google: same isolated-chunk reasoning as signInWithGoogle() above —
			// the popup resolver only downloads once someone actually needs it.
			const { browserPopupRedirectResolver, reauthenticateWithPopup } =
				await import("firebase/auth");
			await reauthenticateWithPopup(
				user,
				new GoogleAuthProvider(),
				browserPopupRedirectResolver,
			);
		} catch (cause) {
			throw toSessionError(cause);
		}
	}

	async deleteAccount(expectedUid: string): Promise<void> {
		const user = this.#auth.currentUser;
		// Not a silent `return`: that would report success without deleting
		// anything. It can genuinely happen — the session got invalidated in
		// another tab while the deletion was in flight — and the caller needs
		// to tell that apart from a real deletion, so it doesn't announce the
		// account as gone while the Auth record still exists.
		// A different uid means another tab signed in as someone else
		// meanwhile: `currentUser` is no longer the account whose data was
		// just deleted, and deleting it would delete the wrong person (#154).
		if (!user || user.uid !== expectedUid) {
			throw new SessionError("unknown");
		}

		try {
			await deleteUser(user);
		} catch (cause) {
			throw toSessionError(cause);
		}
		// Firestore is closed so the databases can really go. The page may stay
		// open, but the provider reloads it before another person can use it.
		await this.#clearLocal();
	}

	async changeEmail(newEmail: string): Promise<void> {
		const user = this.#auth.currentUser;
		// Same reasoning as `deleteAccount()`: a silent return would report a
		// link as sent when nothing was sent.
		if (!user) throw new SessionError("unknown");

		try {
			// Not `updateEmail()`: that switches straight away to an address
			// nobody has proven they own. This one only mails the new address,
			// and the switch — with `email_verified` set — happens on click.
			await verifyBeforeUpdateEmail(user, newEmail);
		} catch (cause) {
			throw toSessionError(cause);
		}
	}

	async updateDisplayName(displayName: string): Promise<SessionUser> {
		const user = this.#auth.currentUser;
		if (!user) throw new SessionError("unknown");

		try {
			await updateProfile(user, { displayName });
		} catch (cause) {
			throw toSessionError(cause);
		}
		return toSessionUser(user);
	}

	async signOut(): Promise<void> {
		await this.#leave();
		// Before the session ends: the local copy is the signed-in person's, and
		// the page leaves for the landing with a full load right after.
		await this.#clearLocal();
		await firebaseSignOut(this.#auth);
	}

	async sendVerificationEmail(): Promise<void> {
		const user = this.#auth.currentUser;
		if (!user) return;
		try {
			await sendEmailVerification(user);
		} catch (cause) {
			throw toSessionError(cause);
		}
	}

	async sendPasswordResetEmail(email: string): Promise<void> {
		try {
			await sendPasswordResetEmail(this.#auth, email);
		} catch (cause) {
			// Same outcome as success: the caller must not learn whether the
			// address has an account.
			if (
				cause instanceof FirebaseError &&
				cause.code === "auth/user-not-found"
			)
				return;
			throw toSessionError(cause);
		}
	}

	async refreshEmailVerification(): Promise<SessionUser | null> {
		const user = this.#auth.currentUser;
		if (!user) return null;

		try {
			// The rules read the token's `email_verified`, not the reloaded record.
			await reload(user);
			await user.getIdToken(true);
		} catch (cause) {
			throw toSessionError(cause);
		}

		return toSessionUser(user);
	}
}
