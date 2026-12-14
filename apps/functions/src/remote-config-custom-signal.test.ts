import { deleteApp, initializeApp } from "firebase-admin/app";
import { getRemoteConfig } from "firebase-admin/remote-config";
import { afterAll, expect, it } from "vitest";

// The real SDK evaluating a real condition, offline: proves that a top-level
// `uid` in the evaluation context IS the custom signal `uid` (ADR 0027).
const app = initializeApp({ projectId: "planu-app" }, "custom-signal-test");

afterAll(async () => {
	await deleteApp(app);
});

it("a custom-signal condition on uid gives one account its own value", () => {
	const template = getRemoteConfig(app).initServerTemplate({
		template: {
			conditions: [
				{
					name: "vip",
					condition: {
						customSignal: {
							customSignalOperator: "STRING_EXACTLY_MATCHES",
							customSignalKey: "uid",
							targetCustomSignalValues: ["vip-uid"],
						},
					},
				},
			],
			parameters: {
				cloud_ai_limits: {
					defaultValue: { value: '{"day":50}' },
					conditionalValues: { vip: { value: '{"day":500}' } },
				},
			},
			etag: "etag-1",
			version: { versionNumber: "1" },
		} as never,
	});

	const limits = (uid: string) =>
		template
			.evaluate({ randomizationId: uid, uid })
			.getString("cloud_ai_limits");
	expect(limits("vip-uid")).toBe('{"day":500}');
	expect(limits("someone-else")).toBe('{"day":50}');
});
