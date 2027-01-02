import { beforeEach, expect, test, vi } from "vitest";
import { type BusyGuard, createBusyGuard } from "../../domain/busy-guard.js";
import {
	applyWhenSafe,
	type PageLike,
	resetApplyWhenSafe,
} from "./apply-when-safe.js";

type ApplyWhenSafeFn = (
	apply: () => void,
	guard?: BusyGuard,
	doc?: PageLike,
	page?: Pick<EventTarget, "addEventListener">,
) => void;

const applyWhenSafeWithPage = applyWhenSafe as ApplyWhenSafeFn;

beforeEach(() => {
	window.sessionStorage.clear();
	resetApplyWhenSafe();
});

function fakeDocument(visibilityState: DocumentVisibilityState) {
	let listener: (() => void) | undefined;
	const doc: PageLike = {
		visibilityState,
		addEventListener: (_type, fn) => {
			listener = fn;
		},
	};
	return { doc, fire: () => listener?.() };
}

test("ya en segundo plano y sin nada a medias, se aplica enseguida", () => {
	const apply = vi.fn();
	const { doc } = fakeDocument("hidden");
	applyWhenSafeWithPage(apply, createBusyGuard(), doc, new EventTarget());
	expect(apply).toHaveBeenCalledOnce();
});

test("a la vista no se aplica, y al pasar a segundo plano sí", () => {
	const apply = vi.fn();
	const { doc, fire } = fakeDocument("visible");
	applyWhenSafeWithPage(apply, createBusyGuard(), doc, new EventTarget());
	expect(apply).not.toHaveBeenCalled();
	doc.visibilityState = "hidden";
	fire();
	expect(apply).toHaveBeenCalledOnce();
});

test("con algo a medias no se aplica, y al terminar sí si sigue oculta", () => {
	const apply = vi.fn();
	const guard = createBusyGuard();
	const release = guard.hold();
	const { doc } = fakeDocument("hidden");
	applyWhenSafeWithPage(apply, guard, doc, new EventTarget());
	expect(apply).not.toHaveBeenCalled();
	release();
	expect(apply).toHaveBeenCalledOnce();
});

test("aplica una sola vez aunque se cumplan varias condiciones y no duplica vigilantes", () => {
	const apply = vi.fn();
	const guard = createBusyGuard();
	const { doc, fire } = fakeDocument("hidden");
	const page = new EventTarget();
	applyWhenSafeWithPage(apply, guard, doc, page);
	fire();
	guard.hold()();
	page.dispatchEvent(new Event("planu-navigated"));
	applyWhenSafeWithPage(apply, guard, doc, page);
	expect(apply).toHaveBeenCalledOnce();
});

test("visible tab stays as it is until in-app navigation, then applies when idle", () => {
	const apply = vi.fn();
	const { doc } = fakeDocument("visible");
	const page = new EventTarget();

	applyWhenSafeWithPage(apply, createBusyGuard(), doc, page);
	expect(apply).not.toHaveBeenCalled();

	page.dispatchEvent(new Event("planu-navigated"));
	expect(apply).toHaveBeenCalledOnce();
});

test("in-app navigation does not apply while busy, nor when released while still visible", () => {
	const apply = vi.fn();
	const guard = createBusyGuard();
	const release = guard.hold();
	const { doc } = fakeDocument("visible");
	const page = new EventTarget();

	applyWhenSafeWithPage(apply, guard, doc, page);
	page.dispatchEvent(new Event("planu-navigated"));
	expect(apply).not.toHaveBeenCalled();

	release();
	expect(apply).not.toHaveBeenCalled();

	page.dispatchEvent(new Event("planu-navigated"));
	expect(apply).toHaveBeenCalledOnce();
});

test("does not auto-apply again in the same tab for 5 minutes after an apply", () => {
	const FIVE_MINUTES_MS = 5 * 60 * 1000;
	const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
	try {
		const first = vi.fn();
		applyWhenSafeWithPage(
			first,
			createBusyGuard(),
			fakeDocument("hidden").doc,
			new EventTarget(),
		);
		expect(first).toHaveBeenCalledOnce();

		// Simulate a reload after a failed update within 5 minutes: no loop.
		resetApplyWhenSafe();
		now.mockReturnValue(1_000_000 + FIVE_MINUTES_MS - 1_000);
		const second = vi.fn();
		const page = new EventTarget();
		applyWhenSafeWithPage(
			second,
			createBusyGuard(),
			fakeDocument("hidden").doc,
			page,
		);
		page.dispatchEvent(new Event("planu-navigated"));
		expect(second).not.toHaveBeenCalled();

		// After 5 minutes have elapsed, it may auto-apply again.
		resetApplyWhenSafe();
		now.mockReturnValue(1_000_000 + FIVE_MINUTES_MS + 1);
		const third = vi.fn();
		applyWhenSafeWithPage(
			third,
			createBusyGuard(),
			fakeDocument("hidden").doc,
			new EventTarget(),
		);
		expect(third).toHaveBeenCalledOnce();
	} finally {
		now.mockRestore();
	}
});
