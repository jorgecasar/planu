import { expect, test, vi } from "vitest";
import { createBusyGuard } from "./busy-guard.js";

test("está libre hasta que algo lo retiene", () => {
	const guard = createBusyGuard();
	expect(guard.isBusy()).toBe(false);
	const release = guard.hold();
	expect(guard.isBusy()).toBe(true);
	release();
	expect(guard.isBusy()).toBe(false);
});

test("liberar dos veces la misma retención no libera la de otro", () => {
	const guard = createBusyGuard();
	const first = guard.hold();
	guard.hold();
	first();
	first();
	expect(guard.isBusy()).toBe(true);
});

test("avisa cuando se libera lo último retenido", () => {
	const guard = createBusyGuard();
	const idle = vi.fn();
	guard.onIdle(idle);
	const first = guard.hold();
	const second = guard.hold();
	first();
	expect(idle).not.toHaveBeenCalled();
	second();
	expect(idle).toHaveBeenCalledOnce();
});
