import { expect, test, vi } from "vitest";
import type { WorkerContainer } from "./register.js";
import { startServiceWorker } from "./start.js";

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

test("con una versión nueva en espera monta el aviso, con apply enlazado", async () => {
	const host = document.createElement("div");
	const notice = document.createElement("div") as HTMLElement & {
		apply?: () => void;
	};
	const loadNotice = vi.fn(async () => notice);

	await startServiceWorker({
		container: fakeContainer(),
		host,
		loadNotice,
		reload: () => {},
	});

	expect(loadNotice).toHaveBeenCalledOnce();
	expect(host.contains(notice)).toBe(true);
	expect(typeof notice.apply).toBe("function");
});

test("sin versión en espera no carga el aviso", async () => {
	const container = fakeContainer();
	const registration = await container.register("/sw.js", { scope: "/app/" });
	registration.waiting = null;
	const host = document.createElement("div");
	const loadNotice = vi.fn();

	await startServiceWorker({
		container: { ...container, register: async () => registration },
		host,
		loadNotice,
		reload: () => {},
	});

	expect(loadNotice).not.toHaveBeenCalled();
});
