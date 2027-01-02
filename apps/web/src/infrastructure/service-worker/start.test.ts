import { expect, test, vi } from "vitest";
import type { ErrorReporterPort } from "../../application/ports/error-reporter.js";
import type { WorkerContainer } from "./register.js";
import { startServiceWorker } from "./start.js";

const CONTEXT_TAG = /^[a-z][a-z0-9-]+$/;

type SilentStartOptions = {
	container: WorkerContainer | undefined;
	reload(): void;
	watch?(check: () => void): void;
	onReady?(apply: () => void): void;
	errorReporter?: ErrorReporterPort | undefined;
};

const start = startServiceWorker as (
	options: SilentStartOptions,
) => Promise<void>;

function fakeContainer(): WorkerContainer {
	const registration = {
		waiting: { state: "installed", postMessage() {}, addEventListener() {} },
		installing: null,
		addEventListener() {},
		update: async () => {},
	};
	return {
		controller: {},
		register: async () => registration,
		addEventListener() {},
	};
}

test("the update notice module is gone", () => {
	const noticeModules = import.meta.glob("../../ui/update-notice.ts");
	expect(Object.keys(noticeModules)).toEqual([]);
});

test("calls onReady with apply and appends nothing to the page", async () => {
	const onReady = vi.fn();
	const before = document.body.childElementCount;
	const error = vi.spyOn(console, "error").mockImplementation(() => {});
	try {
		await expect(
			start({
				container: fakeContainer(),
				reload: () => {},
				onReady,
			}),
		).resolves.toBeUndefined();

		expect(error).not.toHaveBeenCalled();
		expect(onReady).toHaveBeenCalledOnce();
		expect(typeof onReady.mock.calls[0]?.[0]).toBe("function");
		expect(document.body.childElementCount).toBe(before);
		expect(document.querySelector("planu-update-notice")).toBeNull();
	} finally {
		error.mockRestore();
	}
});

test("does not call onReady when no version is waiting", async () => {
	const container = fakeContainer();
	const registration = await container.register("/sw.js", { scope: "/app/" });
	registration.waiting = null;
	const onReady = vi.fn();

	await start({
		container: { ...container, register: async () => registration },
		reload: () => {},
		onReady,
	});

	expect(onReady).not.toHaveBeenCalled();
});

test("forwards errorReporter so unexpected registration failures are reported", async () => {
	const cause = new Error("unexpected sw start failure");
	const container: WorkerContainer = {
		controller: null,
		register: async () => {
			throw cause;
		},
		addEventListener() {},
	};
	const report = vi.fn<ErrorReporterPort["report"]>();
	const error = vi.spyOn(console, "error").mockImplementation(() => {});
	try {
		await start({
			container,
			reload: () => {},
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

test("does not report when service workers are unsupported", async () => {
	const report = vi.fn<ErrorReporterPort["report"]>();

	await start({
		container: undefined,
		reload: () => {},
		errorReporter: { report },
	});

	expect(report).not.toHaveBeenCalled();
});
