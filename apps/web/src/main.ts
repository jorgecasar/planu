import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "./ui/styles/theme-planu.css";
import "./ui/styles/fonts.css";

import { ContextRoot } from "@lit/context";
import {
	bufferStartupFailure,
	captureStartupErrors,
} from "./domain/startup-buffer.js";
import { initLocale } from "./i18n/localization.js";
import { localizeDocumentDescription } from "./ui/document-description.js";
import { captureShareLink } from "./ui/share-link-fragment.js";
import {
	consumeSharedParam,
	expectSharedImage,
} from "./ui/shared-image-inbox.js";
import { showStartupFailure } from "./ui/startup-failure.js";

// The very first thing, and synchronous: from here on any error stays
// captured even if the Sentry SDK takes seconds to load.
captureStartupErrors();

// A share link's token leaves the address before anything that could record it
// (analytics, observability) is even loaded.
captureShareLink(location, history);
// A second link in the same tab only changes the fragment, with no reload.
// Registered here so it runs before any SDK's own listener.
addEventListener("popstate", () => captureShareLink(location, history));

// The language is set before the components are registered: if the
// application painted first and changed afterward, the user would see the
// jump from English to their language. `document.documentElement.lang`
// matters for screen readers and for the browser's automatic translation.
//
// This `await` comes before the import()s on purpose, and cannot be
// parallelized with them: an import() **executes** the module as it loads
// it, and executing `app-shell.js` registers the components, which would
// render in whatever language was in effect at that moment. Getting ahead
// of just the download is what `modulepreload` is for, not import().
const locale = await initLocale();
document.documentElement.lang = locale;
localizeDocumentDescription();

// These two do go in parallel: they are independent of each other —
// `app-shell` does not import the provider; index.html's markup is what
// links them— and chaining them with `await` added a network round trip to
// the critical path. But parallel loading means either chunk can finish
// evaluating first, and both `<planu-app>` and `<planu-firebase-provider>`
// are already present in the static markup — so whichever one's module
// resolves first upgrades its element immediately. If `app-shell` wins,
// `<planu-app>`'s `@consume({subscribe: true})` for `userContext` dispatches
// its one-shot `context-request` before `firebase-provider`'s
// `ContextProvider` has attached its listener, and `@lit/context` never
// retries a request that finds no provider — the session stays stuck on
// `undefined` forever, with no error and no network call. `ContextRoot` is
// the library's own fix for a consumer connecting before its provider: it
// buffers any unanswered subscribing request and replays it once a matching
// provider announces itself. Attaching it here, before either import()
// starts, means it is listening no matter which chunk wins the race.
new ContextRoot().attach(document.body);

// An image or text shared to the app (Web Share Target): the service worker kept
// it for a few seconds and redirected to "New event" with a flag (`/app` with
// the flag, from a worker older than #764). The flag goes from the address at
// once, before any redirect to the login could drop it, and the item is read
// (and deleted from the cache) whether or not anyone signs in.
if (consumeSharedParam(location, history)) {
	expectSharedImage(
		import("./infrastructure/shared-image.js").then((m) => m.takeShared()),
	);
}

try {
	const [{ initializeFirebase }] = await Promise.all([
		import("./infrastructure/firebase/firebase-provider.js"),
		import("./ui/app-shell.js"),
	]);

	// With the application already up: observability must not compete for the
	// first paint. Inside, it also waits for the browser to be idle.
	// The lazy imports here call through the module, without destructuring it:
	// Vite wraps a destructured `await import()` in code of its own, and this
	// entry chunk is the first one everyone downloads (#795).
	(
		await import("./infrastructure/firebase/observability.js")
	).startObservability(initializeFirebase().app);

	// The service worker (ADR 0030) is for the deployed app only: in dev it
	// would cache files the dev server changes all the time.
	if (import.meta.env.PROD) {
		void (
			await import("./infrastructure/service-worker/start.js")
		).startServiceWorker({
			container: navigator.serviceWorker,
			host: document.body,
			loadNotice: async () => document.createElement("planu-update-notice"),
			reload: () => location.reload(),
			// Out of sight and nothing half done: the update costs nothing now,
			// and the next opening is already the new version.
			onReady(apply) {
				void import("./infrastructure/service-worker/apply-when-safe.js").then(
					(module) => module.applyWhenSafe(apply),
				);
			},
			// An installed app can stay open for days and the browser only looks
			// for a new version on a navigation.
			watch(check) {
				document.addEventListener("visibilitychange", () => {
					if (document.visibilityState === "visible") check();
				});
				setInterval(check, 30 * 60 * 1000);
			},
		});
	}
} catch (error) {
	// Without a failure path the page stays blank. Report and show a message.
	console.error(error);
	// Kept (sanitized) and sent only if error tracking starts with consent.
	bufferStartupFailure(error);
	showStartupFailure();
}
