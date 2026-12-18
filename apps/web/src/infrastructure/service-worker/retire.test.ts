import { expect, test, vi } from "vitest";
import { retireServiceWorkers } from "./retire.js";

function fakeCaches(names: string[]) {
	const deleted: string[] = [];
	return {
		deleted,
		api: {
			keys: async () => names,
			delete: async (name: string) => {
				deleted.push(name);
				return true;
			},
		},
	};
}

test("retira todos los registros y borra solo las cachés del shell", async () => {
	const unregister = vi.fn(async () => true);
	const { api, deleted } = fakeCaches([
		"planu-shell-abc",
		"otra-cosa",
		"planu-shell-def",
	]);

	await retireServiceWorkers(
		{ getRegistrations: async () => [{ unregister }, { unregister }] },
		api,
	);

	expect(unregister).toHaveBeenCalledTimes(2);
	expect(deleted).toEqual(["planu-shell-abc", "planu-shell-def"]);
});

test("sin soporte no hace nada ni lanza", async () => {
	await expect(
		retireServiceWorkers(undefined, undefined),
	).resolves.toBeUndefined();
});

test("un fallo al retirar no lanza y no impide borrar las cachés", async () => {
	const { api, deleted } = fakeCaches(["planu-shell-abc"]);

	await expect(
		retireServiceWorkers(
			{
				getRegistrations: async () => [
					{
						unregister: async () => {
							throw new Error("boom");
						},
					},
				],
			},
			api,
		),
	).resolves.toBeUndefined();

	expect(deleted).toEqual(["planu-shell-abc"]);
});
