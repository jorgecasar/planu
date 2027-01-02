import { expect, test } from "vitest";
import ciYml from "../../../../.github/workflows/ci.yml?raw";

test("deploy job passes VITE_FIREBASE_VAPID_KEY from repo vars", () => {
	const deploy = ciYml.split(/\n {2}deploy:\r?\n/)[1]?.split(/\n {2}\S/)[0];
	const env = deploy?.match(/\n {4}env:\r?\n([\s\S]*?)\n {4}steps:/)?.[1];

	expect(env).toMatch(/^ {6}VITE_FIREBASE_API_KEY:/m);
	expect(env).toMatch(
		/^ {6}VITE_FIREBASE_VAPID_KEY:\s*\$\{\{\s*vars\.VITE_FIREBASE_VAPID_KEY\s*\}\}\s*(?:#.*)?$/m,
	);
});
