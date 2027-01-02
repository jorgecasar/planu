import { type Context, ContextProvider, type ContextType } from "@lit/context";
import { type FirebaseApp, getApps, initializeApp } from "firebase/app";
import {
	type Auth,
	browserLocalPersistence,
	connectAuthEmulator,
	initializeAuth,
	onAuthStateChanged,
	type User,
} from "firebase/auth";
import type { Firestore } from "firebase/firestore";
import type { FirebaseStorage } from "firebase/storage";
import { css, html, LitElement, type ReactiveElement } from "lit";
import { customElement } from "lit/decorators.js";
import {
	accountExportContext,
	type EventsSnapshot,
	eventReminderContext,
	eventRepositoryContext,
	eventsContext,
	eventsInterestContext,
	imageStoreContext,
	installContext,
	notificationPermissionContext,
	notificationSettingsContext,
	sessionContext,
	userContext,
} from "../../application/context.js";
import { accountDataContext } from "../../application/ports/account-data.js";
import { adminApiContext } from "../../application/ports/admin-api.js";
import { aiModelContext } from "../../application/ports/ai-model.js";
import {
	analyticsContext,
	noopAnalytics,
} from "../../application/ports/analytics.js";
import { cloudAiContext } from "../../application/ports/cloud-ai.js";
import { errorReporterContext } from "../../application/ports/error-reporter.js";
import { eventAttendanceContext } from "../../application/ports/event-attendance.js";
import type { NotificationSettingsPort } from "../../application/ports/notification-settings.js";
import { pageReaderContext } from "../../application/ports/page-reader.js";
import {
	type PushRegistrationPort,
	pushRegistrationContext,
} from "../../application/ports/push-registration.js";
import { rejectedWritesContext } from "../../application/ports/rejected-writes.js";
import { shareLinkPreviewContext } from "../../application/ports/share-link-preview.js";
import { sharingContext } from "../../application/ports/sharing.js";
import { suggestedInfoContext } from "../../application/ports/suggested-info.js";
import { usernameContext } from "../../application/ports/username.js";
import { syncPushRegistration } from "../../application/push-registration.js";
import type { RejectedWritesController } from "../../application/rejected-writes.js";
import { appConsent } from "../../domain/consent.js";
import {
	DATABASE_ID,
	EMULATORS,
	firebaseConfig,
	localBackends,
} from "../config.js";
import type { createDeviceRejectedWrites } from "../device-rejected-writes.js";
import {
	catchInstallPrompt,
	loadInstallPort,
} from "../install/install-loader.js";
import { createSentryErrorReporter } from "../sentry/error-reporter.js";
import { createAdminApiAdapter } from "./admin-api-adapter.js";
import { createAiModelAdapter } from "./ai-model-adapter.js";
import { createAnalyticsAdapter } from "./analytics-adapter.js";
import { startAppCheckAtStartup } from "./app-check.js";
import type { EventsController } from "./events-controller.js";
import { FirebaseSessionAdapter, toSessionUser } from "./session-adapter.js";

export interface CoreServices {
	app: FirebaseApp;
	auth: Auth;
}

export interface DataServices {
	firestore: Firestore;
	storage: FirebaseStorage;
}

/**
 * Registers a provider on `host` for a context whose value never changes.
 * Constructing it is what attaches it as a controller of the host, so the
 * return value needs no storing; returning it keeps the call from being a
 * bare `new` used only for its side effect.
 */
function provide<C extends Context<unknown, unknown>>(
	host: ReactiveElement,
	context: C,
	initialValue: ContextType<C>,
): ContextProvider<C> {
	return new ContextProvider(host, { context, initialValue });
}

/** One shared array, so the pre-Firestore snapshot compares equal by reference. */
const NO_EVENTS: EventsSnapshot["events"] = [];

let core: CoreServices | undefined;
let data: Promise<DataServices> | undefined;
/** Whose copy the running Firestore was started for; null once it is closed. */
let dataOwner: string | null | undefined;

/**
 * The bare minimum to decide where the user goes: the app and Auth.
 *
 * Firestore and Storage are left out on purpose. They used to be loaded here
 * and entered the startup of every session, including those that only see
 * the login: they were the bulk of the 180 KiB of unused JavaScript that
 * Lighthouse measured.
 */
export function initializeFirebase(): CoreServices {
	if (core) return core;

	const app = getApps()[0] ?? initializeApp(firebaseConfig);

	// `initializeAuth` and not `getAuth`: the latter installs the
	// `browserPopupRedirectResolver` by default, which checks for a pending
	// redirect when Auth starts up. That check downloaded gapi and the
	// authentication iframe —137 KiB from three third-party origins— on
	// **every** visit, even if nobody pressed the Google button. It was the
	// longest dependency chain on the page: 4.7 s. The resolver is now passed
	// in `signInWithPopup` itself, so only whoever uses that sign-in pays for it.
	//
	// `persistence` is `browserLocalPersistence` only, **not**
	// `[indexedDBLocalPersistence, browserLocalPersistence]` as this line first
	// shipped. That combination is exactly what made `/app` stick on "Checking
	// your session" with no error and no network call — a silent hang inside
	// the SDK's own persistence resolution, documented in
	// `docs/spec-ci-e2e-reliability.md` as an unconfirmed hypothesis at the
	// time (firebase-js-sdk#8626, #8545, #5874) and confirmed here with a
	// controlled A/B: same build, same throttled network, only this line
	// changed — 0/25 hangs with `browserLocalPersistence` alone versus 9/25
	// with IndexedDB in the mix. `browserLocalPersistence` still avoids
	// `getAuth`'s resolver, so the LCP win stays; only the fragile backend goes.
	const auth = initializeAuth(app, {
		persistence: browserLocalPersistence,
	});

	if (localBackends()) {
		connectAuthEmulator(auth, `http://localhost:${EMULATORS.auth}`, {
			disableWarnings: true,
		});
	}

	core = { app, auth };
	return core;
}

/**
 * Tells Sentry (if the person consented) that this client has no App Check
 * token. Lazy, like the other Sentry calls here: a static import adds a chunk
 * to sign-in.
 */
function reportAppCheckFailure(reason: "start" | "token"): void {
	void import("../sentry/index.js")
		.then(({ recordAppCheckFailure }) => recordAppCheckFailure(reason))
		.catch(() => {});
}

/**
 * Removes the local copy when the session ends. It closes the Firestore that is
 * running, if any, so the databases can be dropped right away.
 */
async function clearLocalData(): Promise<void> {
	// Not forever: Firestore may be the very thing that is stuck.
	const services = await Promise.race([
		data?.catch(() => undefined),
		new Promise<undefined>((resolve) => setTimeout(resolve, 2000)),
	]);
	if (services) dataOwner = null;
	const { clearLocalCache } = await import("../local-cache.js");
	await clearLocalCache({
		errorReporter: createSentryErrorReporter(),
		terminate:
			services &&
			(() =>
				import("firebase/firestore").then((sdk) =>
					sdk.terminate(services.firestore),
				)),
	});
}

/**
 * Loads Firestore and Storage on demand, only once.
 *
 * `connectXEmulator` only allows one call, and before any operation, which is
 * why the promise is memoized instead of the result.
 */
export function loadDataServices(
	app: FirebaseApp,
	ownerUid: string,
): Promise<DataServices> {
	dataOwner ??= ownerUid;
	data ??= (async () => {
		// Already started by the provider; shared and memoized, so this only
		// guarantees the order for any caller that gets here first.
		await startAppCheckAtStartup(app, undefined, {
			onFailure: reportAppCheckFailure,
		});
		// A rejection is memoized just like a success: without clearing the
		// reference, a transient failure of the dynamic import would leave the
		// application without data until the whole page is reloaded.
		const [firestoreModule, storageModule] = await Promise.all([
			import("firebase/firestore"),
			import("firebase/storage"),
		]);
		const { connectFirestoreEmulator } = firestoreModule;

		// ADR 0030: a copy left by someone else goes before this person can read
		// it, and the copy is kept in IndexedDB for every tab so events can be read
		// and edited without a connection.
		const cache = await import("../local-cache.js");
		const usable = await cache.prepareLocalCache(ownerUid, {
			errorReporter: createSentryErrorReporter(),
		});
		const firestore = cache.openFirestore(
			firestoreModule,
			app,
			DATABASE_ID,
			usable,
		);
		const storage = storageModule.getStorage(app);

		if (localBackends()) {
			connectFirestoreEmulator(firestore, "localhost", EMULATORS.firestore);
			storageModule.connectStorageEmulator(
				storage,
				"localhost",
				EMULATORS.storage,
			);
		}

		return { firestore, storage };
	})().catch((cause: unknown) => {
		data = undefined;
		throw cause;
	});

	return data;
}

/**
 * Publishes the Firebase services and the current session through context.
 * Wraps the rest of the application.
 */
@customElement("planu-firebase-provider")
export class PlanuFirebaseProvider extends LitElement {
	// native.css resets `*` to `box-sizing: inherit` and inheritance follows the
	// flat tree. This root has no such rule, so its `<slot>` kept the initial
	// `content-box` and handed it to the whole app, `wa-*` hosts included.
	static override styles = css`
		slot {
			box-sizing: inherit;
		}
	`;

	readonly #core = initializeFirebase();

	readonly #user = new ContextProvider(this, {
		context: userContext,
		// undefined = still checking. Not the same as "no session".
		initialValue: undefined,
	});

	// `AccountDataPort`, built once both Firestore and Storage are ready —
	// see `#provideDataServices()`. This is the one place allowed to import
	// `infrastructure/firebase/account-data-adapter.js`, so components like
	// `profile-view.ts` never construct it themselves.
	readonly #accountData = new ContextProvider(this, {
		context: accountDataContext,
	});

	readonly #accountExport = new ContextProvider(this, {
		context: accountExportContext,
	});

	readonly #notificationSettings = new ContextProvider(this, {
		context: notificationSettingsContext,
	});

	readonly #eventReminder = new ContextProvider(this, {
		context: eventReminderContext,
	});

	readonly #eventAttendance = new ContextProvider(this, {
		context: eventAttendanceContext,
	});

	readonly #pushRegistration = new ContextProvider(this, {
		context: pushRegistrationContext,
	});
	/** Kept for sign out; `undefined` until Firestore loads. */
	#push: PushRegistrationPort | undefined;
	/** Tail of the push syncs: they run one at a time, in the order asked. */
	#pushSync: Promise<void> = Promise.resolve();
	/** Sign-outs started, so an older sync can tell it must not run. */
	#signOuts = 0;

	// `SharingPort`, built once both Firestore is ready — see
	// `#provideDataServices()`. This is the one place allowed to import
	// `infrastructure/firebase/sharing-adapter.js`, so components like
	// `share-dialog.ts` and `profile-view.ts` never construct it themselves.
	readonly #sharing = new ContextProvider(this, { context: sharingContext });

	// Built with the sharing adapter, one per session: it is bound to a uid.
	readonly #username = new ContextProvider(this, { context: usernameContext });

	// `noopAnalytics` up front: analytics doesn't depend on the session, so
	// there's no "still checking" state to distinguish, unlike `#user`.
	readonly #analytics = new ContextProvider(this, {
		context: analyticsContext,
		initialValue: noopAnalytics,
	});

	readonly #eventRepository = new ContextProvider(this, {
		context: eventRepositoryContext,
	});

	readonly #imageStore = new ContextProvider(this, {
		context: imageStoreContext,
	});

	// The live listing, kept apart from `#eventRepository`: that port is
	// per-operation on purpose (see its own doc comment), and observing a
	// collection is this provider's job, same as `onAuthStateChanged` below.
	// `EventsController` owns the query and the `Timestamp`→`Date` mapping;
	// this class only turns its `.snapshot` into `eventsContext`'s value, and
	// — unlike every other context here — also has to be told when that
	// subscription is actually wanted; see `eventsContext`'s own doc comment
	// in `context.ts` for why, and `#eventsInterest` below for how.
	//
	// It is created inside `#provideDataServices()`, not here: its module
	// imports `firebase/firestore`, and a static import would drag that SDK
	// into startup. Until then `#uid` and `#interested` are kept here and
	// replayed onto it, so nothing is lost.
	#eventsController: EventsController | undefined;
	#uid: string | undefined;
	#interested = false;
	readonly #events = new ContextProvider(this, { context: eventsContext });
	#lastPublishedEvents: EventsSnapshot | undefined;

	#unsubscribe: (() => void) | undefined;

	/** Saves the server refused after the person stopped waiting (HU-1550). */
	readonly #rejectedWritesValue = new ContextProvider(this, {
		context: rejectedWritesContext,
	});
	/** `undefined` until Firestore loads, like the saves it watches. */
	#rejectedWrites: RejectedWritesController | undefined;
	/** Whose queued saves from an earlier visit were already checked. */
	#reconciledFor: string | undefined;
	readonly #errorReporter = createSentryErrorReporter();

	constructor() {
		super();
		provide(this, aiModelContext, createAiModelAdapter(this.#core.app));
		const errorReporter = this.#errorReporter;
		provide(this, errorReporterContext, errorReporter);
		// Loaded on first use: neither port is needed to start the app.
		const cloud = () => import("./cloud-ai-adapter.js");
		provide(this, cloudAiContext, {
			generate: async (input) =>
				(await cloud())
					.createCloudAiAdapter(this.#core.app, undefined, errorReporter)
					.generate(input),
		});
		provide(this, pageReaderContext, {
			read: async (url) =>
				(await cloud()).createPageReaderAdapter(this.#core.app).read(url),
		});
		provide(this, shareLinkPreviewContext, {
			preview: async (eventId, token) =>
				(await cloud())
					.createShareLinkPreviewAdapter(this.#core.app)
					.preview(eventId, token),
		});
		const suggestedInfo = async () =>
			(await cloud()).createSuggestedInfoAdapter(
				this.#core.app,
				undefined,
				() => this.#openFirestore(),
			);
		provide(this, suggestedInfoContext, {
			readCached: async (url) => (await suggestedInfo()).readCached(url),
			requestGeneration: async (eventId) =>
				(await suggestedInfo()).requestGeneration(eventId),
		});
		provide(this, adminApiContext, createAdminApiAdapter(this.#core.app));
		// Install invitation (#781): the event is caught now, the code loads later.
		catchInstallPrompt(window);
		provide(this, installContext, loadInstallPort);
		provide(this, notificationPermissionContext, () =>
			import("../notifications/browser-permission.js").then((module) =>
				module.createBrowserPermission(window),
			),
		);
		provide(
			this,
			sessionContext,
			new FirebaseSessionAdapter(this.#core.auth, {
				clearLocalData,
				beforeSignOut: async (uid) => {
					this.#signOuts += 1;
					const push = this.#push;
					if (!push) return;
					await this.#queuePushSync(() =>
						syncPushRegistration(push, { session: "signed-out", uid }),
					);
				},
			}),
		);
		// A stable function, not a DOM event: `events-view.ts` calls this from
		// its own `disconnectedCallback()`, which runs *after* it has already
		// been detached from the tree — a bubbling event dispatched at that
		// point would have no parent left to bubble through. Provided once, as
		// an `initialValue`, since the function itself never changes.
		provide(this, eventsInterestContext, (interested: boolean) => {
			this.#interested = interested;
			this.#eventsController?.setInterested(interested);
			this.#publishEvents();
		});
	}

	/** The same Firestore as the rest of the app, started for this session. */
	async #openFirestore(): Promise<Firestore> {
		const uid = this.#core.auth.currentUser?.uid;
		if (!uid) throw new Error("Firestore needs a session");
		return (await loadDataServices(this.#core.app, uid)).firestore;
	}

	override connectedCallback(): void {
		super.connectedCallback();
		// No espera a que haya sesión: T31 mide activación desde la visita, no
		// sólo tras registrarse. `isSupported()` es asíncrono —de ahí la
		// promesa— y nunca lanza; ver createAnalyticsAdapter.
		void createAnalyticsAdapter(this.#core.app, appConsent()).then(
			(adapter) => {
				this.#analytics.setValue(adapter);
			},
		);
		// App Check first: the first Auth call must already carry a token. It
		// never rejects and does nothing in dev/tests/without a key.
		void startAppCheckAtStartup(this.#core.app, undefined, {
			onFailure: reportAppCheckFailure,
		}).then(() => {
			if (this.isConnected) this.#watchSession();
		});
	}

	#watchSession(): void {
		this.#unsubscribe?.();
		this.#unsubscribe = onAuthStateChanged(
			this.#core.auth,
			(user: User | null) => {
				// The context exposes the domain type: whoever consumes it shouldn't
				// need to know this comes from Firebase.
				this.#user.setValue(user ? toSessionUser(user) : null);
				this.#rejectedWrites?.setOwner(user?.uid);
				// The uid alone is enough to decide the listing's state (see
				// `EventsController.snapshot`): with no Firestore yet, it already
				// distinguishes "loading" from "logged out and nothing to show".
				this.#uid = user?.uid;
				this.#eventsController?.setUid(user?.uid);
				this.#publishEvents();
				// There is only data to read when there is a session, so this is the
				// exact moment to bring in Firestore and Storage.
				if (user) void this.#provideDataServices(user);
				// No session: nothing of anyone's may stay on this device (ADR 0030).
				// Covers a session that lapsed while the page was closed.
				else {
					// In memory too, or the next save would write it back.
					this.#rejectedWrites?.clear();
					void clearLocalData();
				}
			},
		);
	}

	/**
	 * Pushes `EventsController`'s current snapshot into `eventsContext`, but
	 * only when it actually changed: `EventsController.snapshot` memoizes its
	 * own `events` array (see there), so comparing by reference here is
	 * enough to skip a republish — and the render it would otherwise force on
	 * every consumer of `eventsContext` — triggered by something unrelated,
	 * such as `willUpdate()` running because `createAnalyticsAdapter()`'s
	 * promise resolved.
	 *
	 * Called explicitly wherever this provider changes something the snapshot
	 * depends on (`setUid`, `setFirestore`, and `eventsInterestContext`'s
	 * callback above), and again from `willUpdate()`: `CollectionController`
	 * calls `requestUpdate()` on this element whenever `onSnapshot` delivers
	 * new data or an error, and that is the only signal for those two
	 * asynchronous cases.
	 */
	#publishEvents(): void {
		// Same answer `EventsController` gives before it has Firestore: with a
		// uid it is still loading, without one there is nothing to wait for.
		const snapshot: EventsSnapshot = this.#eventsController?.snapshot ?? {
			status: this.#uid ? "loading" : "ready",
			events: NO_EVENTS,
		};
		// Before the early return: the server's word may come with the same list.
		this.#reconcileQueuedWrites(snapshot);
		const last = this.#lastPublishedEvents;
		if (
			last &&
			last.status === snapshot.status &&
			last.events === snapshot.events
		) {
			return;
		}
		this.#lastPublishedEvents = snapshot;
		this.#events.setValue(snapshot);
	}

	/**
	 * Saves queued offline in an earlier visit have no promise left to settle:
	 * once the server's list arrives, the ones it does not hold were refused.
	 */
	#reconcileQueuedWrites(snapshot: EventsSnapshot): void {
		const uid = this.#uid;
		if (!uid || this.#reconciledFor === uid) return;
		const writes = this.#rejectedWrites;
		if (!writes || !this.#eventsController?.confirmedByServer) return;
		this.#reconciledFor = uid;
		writes.reconcileAfterReopen(uid, snapshot.events);
	}

	/** One store per page, opened only while `uid` is still the session. */
	#openRejectedWrites(
		create: typeof createDeviceRejectedWrites,
		uid: string,
	): RejectedWritesController | undefined {
		// Signed out while loading: what is stored is about to be removed.
		if (this.#rejectedWrites || this.#uid !== uid) return this.#rejectedWrites;
		const writes = create(
			this.#errorReporter,
			() => this.#eventRepository.value,
		);
		writes.setOwner(uid);
		this.#rejectedWrites = writes;
		this.#rejectedWritesValue.setValue(writes);
		return writes;
	}

	override willUpdate(): void {
		this.#publishEvents();
	}

	/**
	 * Without this `catch` the failure was invisible: an unhandled rejected
	 * promise, the contexts never got filled in, and the view kept waiting for
	 * data that was never going to arrive, without saying anything.
	 */
	async #provideDataServices(user: User): Promise<void> {
		// Firestore cannot start again in this page: whoever signs in after it was
		// closed, or after another person's session lapsed, gets a clean start.
		if (dataOwner !== undefined && dataOwner !== user.uid) {
			await clearLocalData();
			location.reload();
			return;
		}
		try {
			const [
				{ firestore, storage },
				{ FirebaseEventRepository },
				{ FirebaseImageStore },
				{ createAccountDataAdapter },
				exportModule,
				{ createSharingAdapter, createUsernameAdapter },
				{ EventsController },
				{ createDeviceRejectedWrites },
			] = await Promise.all([
				loadDataServices(this.#core.app, user.uid),
				import("./event-repository.js"),
				import("./image-store.js"),
				import("./account-data-adapter.js"),
				import("./account-export-adapter.js"),
				import("./sharing-adapter.js"),
				import("./events-controller.js"),
				import("../device-rejected-writes.js"),
			]);
			// Read at write time: it is the uid the rules will compare.
			const writerUid = () => this.#core.auth.currentUser?.uid;
			this.#eventRepository.setValue(
				new FirebaseEventRepository(
					firestore,
					undefined,
					undefined,
					writerUid,
					this.#openRejectedWrites(createDeviceRejectedWrites, user.uid),
				),
			);
			this.#imageStore.setValue(new FirebaseImageStore(storage));
			this.#accountData.setValue(createAccountDataAdapter(firestore, storage));
			const settings =
				exportModule.createNotificationSettingsAdapter(firestore);
			this.#notificationSettings.setValue(settings);
			this.#eventReminder.setValue(
				exportModule.createEventReminderAdapter(firestore),
			);
			this.#eventAttendance.setValue(
				exportModule.createEventAttendanceAdapter(firestore),
			);
			const push = exportModule.createPushRegistrationAdapter(
				this.#core.app,
				firestore,
			);
			this.#push = push;
			this.#pushRegistration.setValue(push);
			// The rules refuse an unverified account. Not awaited: nothing needs it.
			if (user.emailVerified) {
				void this.#syncPushOnSignIn(push, settings, user.uid).catch(
					reportError,
				);
			}
			const sharing = createSharingAdapter(
				this.#core.app,
				firestore,
				(...write) => {
					// Lazy, like `main.ts`: a static import adds a chunk to sign-in.
					void import("../sentry/index.js")
						.then(({ recordBackgroundWrite }) =>
							recordBackgroundWrite(...write),
						)
						.catch(() => {});
				},
				writerUid,
			);
			this.#sharing.setValue(sharing);
			this.#username.setValue(
				createUsernameAdapter(this.#core.app, firestore, user.uid),
			);
			this.#accountExport.setValue(
				exportModule.createAccountExportAdapter(
					firestore,
					() => this.#core.auth.currentUser?.email ?? null,
					// Read when exporting: the address may get verified meanwhile.
					() =>
						this.#core.auth.currentUser?.emailVerified
							? sharing.getShareLinkStatus
							: undefined,
				),
			);
			// Created once, however many times the session changes; it replays
			// what the provider already knows.
			this.#eventsController ??= new EventsController(this);
			this.#eventsController.setUid(this.#uid);
			this.#eventsController.setInterested(this.#interested);
			this.#eventsController.setFirestore(firestore);
			this.#publishEvents();

			// Publishing the directory entry is what lets other people find this
			// user by email when inviting them. It is not essential to using the
			// application, so its failure does not propagate: denying someone
			// their own data because they could not be listed would be
			// disproportionate.
			//
			// Converted explicitly, not passed through as `User`: the domain type
			// carries fields Firebase's own doesn't — `provider`, for T32 — and
			// the two happened to structurally match well enough that TypeScript
			// never caught the shortcut until this one didn't.
			const sessionUser = toSessionUser(user);
			await sharing.publishDirectoryEntry(sessionUser).catch(() => {});
			// Offers made before this address had an account become invitations (GH-280).
			await sharing.claimPendingOffers(sessionUser).catch(() => {});
		} catch {
			// The session survives without data services; announced by event only.
			this.dispatchEvent(
				new CustomEvent("planu-data-services-failed", {
					bubbles: true,
					composed: true,
				}),
			);
		}
	}

	/** A failed sync reaches its caller and does not block the next one. */
	#queuePushSync(sync: () => Promise<void>): Promise<void> {
		const run = this.#pushSync.then(sync);
		this.#pushSync = run.catch(() => {});
		return run;
	}

	/** A token may have changed, or been unlinked by the last sign out. */
	async #syncPushOnSignIn(
		push: PushRegistrationPort,
		settings: NotificationSettingsPort,
		uid: string,
	): Promise<void> {
		const signOuts = this.#signOuts;
		// Loaded outside the queue, so signing out never waits on it.
		// Lazy: a static import of the domain module adds `zod` to sign-in.
		const [loaded, { createBrowserPermission }, { wantsPushToken }] =
			await Promise.all([
				settings.load(uid),
				import("../notifications/browser-permission.js"),
				import("../../domain/notification-settings.js"),
			]);
		await this.#queuePushSync(async () => {
			// The session may have ended or changed hands while waiting.
			const stale =
				!this.isConnected ||
				signOuts !== this.#signOuts ||
				this.#core.auth.currentUser?.uid !== uid;
			if (stale) return;
			await syncPushRegistration(push, {
				session: "active",
				uid,
				keepToken: wantsPushToken(loaded),
				permission: createBrowserPermission(window).state(),
				vapidKey: import.meta.env.VITE_FIREBASE_VAPID_KEY,
			});
		});
	}

	override disconnectedCallback(): void {
		super.disconnectedCallback();
		this.#unsubscribe?.();
		this.#unsubscribe = undefined;
	}

	override render() {
		return html`<slot></slot>`;
	}
}

declare global {
	interface HTMLElementTagNameMap {
		"planu-firebase-provider": PlanuFirebaseProvider;
	}
}
