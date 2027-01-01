import { afterEach, describe, expect, test, vi } from "vitest";

interface ConfigWithFunctionsPort {
	functionsEmulatorPort: () => number | undefined;
}

afterEach(() => {
	vi.unstubAllEnvs();
});

describe("functionsEmulatorPort", () => {
	test("returns the port from VITE_EMULATOR_FUNCTIONS_PORT when valid", async () => {
		vi.stubEnv("VITE_EMULATOR_FUNCTIONS_PORT", "5901");

		const mod = await import("./config.js");

		expect(mod).toHaveProperty("functionsEmulatorPort", expect.any(Function));
		expect(
			(mod as unknown as ConfigWithFunctionsPort).functionsEmulatorPort(),
		).toBe(5901);
	});

	test("returns undefined when VITE_EMULATOR_FUNCTIONS_PORT is unset or empty", async () => {
		vi.stubEnv("VITE_EMULATOR_FUNCTIONS_PORT", "");

		const mod = await import("./config.js");

		expect(mod).toHaveProperty("functionsEmulatorPort", expect.any(Function));
		expect(
			(mod as unknown as ConfigWithFunctionsPort).functionsEmulatorPort(),
		).toBeUndefined();
	});

	test.each(["not-a-port", "0", "-1", "65536", "5001.5"])(
		"returns undefined when VITE_EMULATOR_FUNCTIONS_PORT is invalid (%s)",
		async (raw) => {
			vi.stubEnv("VITE_EMULATOR_FUNCTIONS_PORT", raw);

			const mod = await import("./config.js");

			expect(mod).toHaveProperty("functionsEmulatorPort", expect.any(Function));
			expect(
				(mod as unknown as ConfigWithFunctionsPort).functionsEmulatorPort(),
			).toBeUndefined();
		},
	);
});
