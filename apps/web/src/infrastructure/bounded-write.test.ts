import { describe, expect, test, vi } from "vitest";

interface BoundedWriteObserver {
	onLateRejection?: (error: unknown) => void;
	onLateSuccess?: () => void;
}

interface BoundedWriteModule {
	boundedWrite: (
		write: Promise<void>,
		online: () => boolean,
		graceMs: number,
		observer?: BoundedWriteObserver,
	) => Promise<void>;
}

const BOUNDED_WRITE_MODULE = "./" + "bounded-write.js";

function deferred(): {
	promise: Promise<void>;
	resolve: () => void;
	reject: (reason: unknown) => void;
} {
	let resolve: () => void = () => {};
	let reject: (reason: unknown) => void = () => {};
	const promise = new Promise<void>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

describe("boundedWrite late settlement reporting (HU-1550)", () => {
	test("calls onLateRejection without unhandledrejection when an offline write is rejected later", async () => {
		await expect(
			import(/* @vite-ignore */ BOUNDED_WRITE_MODULE),
		).resolves.toHaveProperty("boundedWrite");
		const { boundedWrite } = (await import(
			/* @vite-ignore */ BOUNDED_WRITE_MODULE
		)) as BoundedWriteModule;

		const unhandled = vi.fn();
		window.addEventListener("unhandledrejection", unhandled);
		try {
			const write = deferred();
			const onLateRejection = vi.fn();
			const serverError = Object.assign(new Error("permission-denied"), {
				code: "permission-denied",
			});

			await expect(
				boundedWrite(write.promise, () => false, 4000, { onLateRejection }),
			).resolves.toBeUndefined();
			expect(onLateRejection).not.toHaveBeenCalled();

			write.reject(serverError);
			await vi.waitFor(() => {
				expect(onLateRejection).toHaveBeenCalledWith(serverError);
			});
			await new Promise((resolve) => setTimeout(resolve, 20));
			expect(unhandled).not.toHaveBeenCalled();
		} finally {
			window.removeEventListener("unhandledrejection", unhandled);
		}
	});

	test("calls onLateRejection without unhandledrejection when an online write exceeds graceMs and is rejected later", async () => {
		await expect(
			import(/* @vite-ignore */ BOUNDED_WRITE_MODULE),
		).resolves.toHaveProperty("boundedWrite");
		const { boundedWrite } = (await import(
			/* @vite-ignore */ BOUNDED_WRITE_MODULE
		)) as BoundedWriteModule;

		const unhandled = vi.fn();
		window.addEventListener("unhandledrejection", unhandled);
		try {
			const write = deferred();
			const onLateRejection = vi.fn();
			const serverError = Object.assign(new Error("failed-precondition"), {
				code: "failed-precondition",
			});

			await expect(
				boundedWrite(write.promise, () => true, 15, { onLateRejection }),
			).resolves.toBeUndefined();
			expect(onLateRejection).not.toHaveBeenCalled();

			write.reject(serverError);
			await vi.waitFor(() => {
				expect(onLateRejection).toHaveBeenCalledWith(serverError);
			});
			await new Promise((resolve) => setTimeout(resolve, 20));
			expect(unhandled).not.toHaveBeenCalled();
		} finally {
			window.removeEventListener("unhandledrejection", unhandled);
		}
	});

	test("propagates immediate online rejection without calling onLateRejection, and reports late rejection after graceMs", async () => {
		await expect(
			import(/* @vite-ignore */ BOUNDED_WRITE_MODULE),
		).resolves.toHaveProperty("boundedWrite");
		const { boundedWrite } = (await import(
			/* @vite-ignore */ BOUNDED_WRITE_MODULE
		)) as BoundedWriteModule;

		const immediateObserver = vi.fn();
		const immediateError = new Error("immediate-refusal");
		await expect(
			boundedWrite(Promise.reject(immediateError), () => true, 1000, {
				onLateRejection: immediateObserver,
			}),
		).rejects.toThrow("immediate-refusal");
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(immediateObserver).not.toHaveBeenCalled();

		const lateWrite = deferred();
		const lateObserver = vi.fn();
		const lateError = new Error("late-refusal");
		await expect(
			boundedWrite(lateWrite.promise, () => true, 15, {
				onLateRejection: lateObserver,
			}),
		).resolves.toBeUndefined();
		lateWrite.reject(lateError);
		await vi.waitFor(() => {
			expect(lateObserver).toHaveBeenCalledWith(lateError);
		});
	});

	test("calls onLateSuccess and not onLateRejection when an offline write is later confirmed", async () => {
		await expect(
			import(/* @vite-ignore */ BOUNDED_WRITE_MODULE),
		).resolves.toHaveProperty("boundedWrite");
		const { boundedWrite } = (await import(
			/* @vite-ignore */ BOUNDED_WRITE_MODULE
		)) as BoundedWriteModule;

		const write = deferred();
		const onLateSuccess = vi.fn();
		const onLateRejection = vi.fn();

		await expect(
			boundedWrite(write.promise, () => false, 4000, {
				onLateSuccess,
				onLateRejection,
			}),
		).resolves.toBeUndefined();
		expect(onLateSuccess).not.toHaveBeenCalled();

		write.resolve();
		await vi.waitFor(() => {
			expect(onLateSuccess).toHaveBeenCalledTimes(1);
		});
		expect(onLateRejection).not.toHaveBeenCalled();
	});
});
