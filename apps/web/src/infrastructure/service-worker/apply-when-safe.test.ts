import { beforeEach, expect, test, vi } from "vitest";
import { createBusyGuard } from "../../domain/busy-guard.js";
import {
	applyWhenSafe,
	type PageLike,
	resetApplyWhenSafe,
} from "./apply-when-safe.js";

beforeEach(resetApplyWhenSafe);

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
	applyWhenSafe(apply, createBusyGuard(), doc);
	expect(apply).toHaveBeenCalledOnce();
});

test("a la vista no se aplica, y al pasar a segundo plano sí", () => {
	const apply = vi.fn();
	const { doc, fire } = fakeDocument("visible");
	applyWhenSafe(apply, createBusyGuard(), doc);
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
	applyWhenSafe(apply, guard, doc);
	expect(apply).not.toHaveBeenCalled();
	release();
	expect(apply).toHaveBeenCalledOnce();
});

test("aplica una sola vez aunque se cumplan varias condiciones y no duplica vigilantes", () => {
	const apply = vi.fn();
	const guard = createBusyGuard();
	const { doc, fire } = fakeDocument("hidden");
	applyWhenSafe(apply, guard, doc);
	fire();
	guard.hold()();
	applyWhenSafe(apply, guard, doc);
	expect(apply).toHaveBeenCalledOnce();
});
