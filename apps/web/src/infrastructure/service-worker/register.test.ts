import { expect, test, vi } from "vitest";
import type { ErrorReporterPort } from "../../application/ports/error-reporter.js";
import {
	type RegistrationLike,
	registerServiceWorker,
	type WorkerContainer,
	type WorkerLike,
} from "./register.js";

const CONTEXT_TAG = /^[a-z][a-z0-9-]+$/;

/** A tiny event source standing in for the browser's service worker objects. */
class Source {
	readonly #listeners = new Map<string, Array<() => void>>();
	addEventListener(type: string, listener: () => void): void {
		this.#listeners.set(type, [...(this.#listeners.get(type) ?? []), listener]);
	}
	emit(type: string): void {
		for (const listener of this.#listeners.get(type) ?? []) listener();
	}
}

class FakeWorker extends Source implements WorkerLike {
	state = "installing";
	readonly postMessage = vi.fn();
}

class FakeRegistration extends Source implements RegistrationLike {
	waiting: FakeWorker | null = null;
	installing: FakeWorker | null = null;
	readonly update = vi.fn(async () => {});
}

class FakeContainer extends Source implements WorkerContainer {
	controller: object | null = null;
	readonly registration = new FakeRegistration();
	readonly register = vi.fn(async () => this.registration);
}

test("registers /sw.js for /app/ only", async () => {
	const container = new FakeContainer();

	await registerServiceWorker(container, {
		onUpdateReady: vi.fn(),
		reload: vi.fn(),
	});

	expect(container.register).toHaveBeenCalledWith("/sw.js", { scope: "/app" });
});

test("una app abierta comprueba si hay versión nueva cada vez que la página lo pide", async () => {
	const container = new FakeContainer();
	let check: (() => void) | undefined;

	await registerServiceWorker(container, {
		onUpdateReady: vi.fn(),
		reload: vi.fn(),
		watch(next) {
			check = next;
		},
	});
	expect(container.registration.update).not.toHaveBeenCalled();

	check?.();
	check?.();

	expect(container.registration.update).toHaveBeenCalledTimes(2);
});

test("un fallo al comprobar la versión nueva no rompe nada", async () => {
	const container = new FakeContainer();
	container.registration.update.mockRejectedValueOnce(new Error("offline"));
	let check: (() => void) | undefined;
	await registerServiceWorker(container, {
		onUpdateReady: vi.fn(),
		reload: vi.fn(),
		watch(next) {
			check = next;
		},
	});

	expect(() => check?.()).not.toThrow();
	await new Promise((resolve) => setTimeout(resolve, 10));
});

test("the first install does not announce anything: there is nothing to update", async () => {
	const container = new FakeContainer();
	const onUpdateReady = vi.fn();
	await registerServiceWorker(container, { onUpdateReady, reload: vi.fn() });

	const worker = new FakeWorker();
	container.registration.installing = worker;
	container.registration.emit("updatefound");
	worker.state = "installed";
	worker.emit("statechange");

	expect(onUpdateReady).not.toHaveBeenCalled();
});

test("a new version installed behind a running one is announced, and applying it asks it to take over", async () => {
	const container = new FakeContainer();
	container.controller = {};
	const onUpdateReady = vi.fn();
	await registerServiceWorker(container, { onUpdateReady, reload: vi.fn() });

	const worker = new FakeWorker();
	container.registration.installing = worker;
	container.registration.emit("updatefound");
	expect(onUpdateReady).not.toHaveBeenCalled();
	worker.state = "installed";
	worker.emit("statechange");

	expect(onUpdateReady).toHaveBeenCalledOnce();
	expect(worker.postMessage).not.toHaveBeenCalled();
	onUpdateReady.mock.calls[0]?.[0]();
	expect(worker.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
});

test("a version that was already waiting when the page opened is announced at once", async () => {
	const container = new FakeContainer();
	container.controller = {};
	container.registration.waiting = new FakeWorker();
	const onUpdateReady = vi.fn();

	await registerServiceWorker(container, { onUpdateReady, reload: vi.fn() });

	expect(onUpdateReady).toHaveBeenCalledOnce();
});

test("the page reloads only after the person applied the update, and only once", async () => {
	const container = new FakeContainer();
	container.controller = {};
	const reload = vi.fn();
	const onUpdateReady = vi.fn();
	container.registration.waiting = new FakeWorker();
	await registerServiceWorker(container, { onUpdateReady, reload });

	// The first visit is claimed by the worker without anyone asking: no reload.
	container.emit("controllerchange");
	expect(reload).not.toHaveBeenCalled();

	onUpdateReady.mock.calls[0]?.[0]();
	container.emit("controllerchange");
	container.emit("controllerchange");
	expect(reload).toHaveBeenCalledOnce();
});

test("a registration that fails does not break the app", async () => {
	const container = new FakeContainer();
	container.register.mockRejectedValueOnce(new Error("insecure context"));
	const error = vi.spyOn(console, "error").mockImplementation(() => {});

	await expect(
		registerServiceWorker(container, {
			onUpdateReady: vi.fn(),
			reload: vi.fn(),
		}),
	).resolves.toBeUndefined();
	error.mockRestore();
});

test("a browser without service workers does nothing", async () => {
	await expect(
		registerServiceWorker(undefined, {
			onUpdateReady: vi.fn(),
			reload: vi.fn(),
		}),
	).resolves.toBeUndefined();
});

test("reports unexpected service worker registration failures to errorReporter", async () => {
	const container = new FakeContainer();
	const cause = new Error("unexpected sw registration failure");
	container.register.mockRejectedValueOnce(cause);
	const report = vi.fn<ErrorReporterPort["report"]>();
	const error = vi.spyOn(console, "error").mockImplementation(() => {});
	try {
		await registerServiceWorker(container, {
			onUpdateReady: vi.fn(),
			reload: vi.fn(),
			errorReporter: { report },
		});

		expect(report).toHaveBeenCalledOnce();
		expect(report).toHaveBeenCalledWith(
			cause,
			expect.stringMatching(CONTEXT_TAG),
		);
	} finally {
		error.mockRestore();
	}
});

test("reports unexpected service worker update check failures to errorReporter", async () => {
	const container = new FakeContainer();
	const cause = new DOMException("invalid registration", "InvalidStateError");
	container.registration.update.mockRejectedValueOnce(cause);
	const report = vi.fn<ErrorReporterPort["report"]>();
	let check: (() => void) | undefined;

	await registerServiceWorker(container, {
		onUpdateReady: vi.fn(),
		reload: vi.fn(),
		watch(next) {
			check = next;
		},
		errorReporter: { report },
	});

	check?.();
	await vi.waitFor(() => expect(report).toHaveBeenCalledOnce());
	expect(report).toHaveBeenCalledWith(
		cause,
		expect.stringMatching(CONTEXT_TAG),
	);
});

test("does not report when service workers are unsupported (container undefined)", async () => {
	const report = vi.fn<ErrorReporterPort["report"]>();

	await registerServiceWorker(undefined, {
		onUpdateReady: vi.fn(),
		reload: vi.fn(),
		errorReporter: { report },
	});

	expect(report).not.toHaveBeenCalled();
});

test("does not report when service worker registration is blocked (SecurityError)", async () => {
	const container = new FakeContainer();
	container.register.mockRejectedValueOnce(
		new DOMException("service worker blocked", "SecurityError"),
	);
	const report = vi.fn<ErrorReporterPort["report"]>();
	const error = vi.spyOn(console, "error").mockImplementation(() => {});
	try {
		await registerServiceWorker(container, {
			onUpdateReady: vi.fn(),
			reload: vi.fn(),
			errorReporter: { report },
		});

		expect(report).not.toHaveBeenCalled();
	} finally {
		error.mockRestore();
	}
});

test("does not report expected update check failures while offline or blocked", async () => {
	const container = new FakeContainer();
	container.registration.update
		.mockRejectedValueOnce(new TypeError("Failed to fetch"))
		.mockRejectedValueOnce(new DOMException("blocked", "SecurityError"));
	const report = vi.fn<ErrorReporterPort["report"]>();
	let check: (() => void) | undefined;

	await registerServiceWorker(container, {
		onUpdateReady: vi.fn(),
		reload: vi.fn(),
		watch(next) {
			check = next;
		},
		errorReporter: { report },
	});

	vi.stubGlobal("navigator", { onLine: false });
	try {
		check?.();
		await new Promise((resolve) => setTimeout(resolve, 10));
	} finally {
		vi.unstubAllGlobals();
	}

	check?.();
	await new Promise((resolve) => setTimeout(resolve, 10));

	expect(report).not.toHaveBeenCalled();
});
