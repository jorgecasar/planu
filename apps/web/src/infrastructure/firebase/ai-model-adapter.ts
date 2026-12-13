import type { FirebaseApp } from "firebase/app";
import type { AiModelPort } from "../../application/ports/ai-model.js";
import type { InferenceModeName } from "../../domain/ai-policy.js";
import { toSdkParts } from "../ai-parts.js";

const ON_DEVICE_ONLY = "only_on_device" satisfies InferenceModeName;

/**
 * `AiModelPort` over Firebase AI Logic, always on the device. No
 * `inCloudParams` on purpose: see `createAiModelSession()`.
 */
export function createAiModelAdapter(app: FirebaseApp): AiModelPort {
	return {
		async build({ inputs, responseConstraint }) {
			// Dynamic import: the AI SDK weighs hundreds of kB and most sessions
			// never use it. It must not be part of the startup bundle.
			// Always `only_on_device`: nothing leaves the machine, so nothing to
			// attest. The cloud has its own adapter (`cloud-ai-adapter.ts`).
			const { getAI, getGenerativeModel, GoogleAIBackend } = await import(
				"firebase/ai"
			);
			const ai = getAI(app, { backend: new GoogleAIBackend() });
			const model = getGenerativeModel(ai, {
				// Fixed here, not taken from the caller: the SDK's cloud fallback must
				// stay closed whatever a caller passes (ADR 0003).
				mode: ON_DEVICE_ONLY,
				onDeviceParams: {
					createOptions: {
						expectedInputs: inputs.map((type) => ({ type })),
					},
					promptOptions: { responseConstraint },
				},
			});
			return {
				initializeDeviceModel: (onProgress) =>
					model.initializeDeviceModel(onProgress),
				generateContent: ({ contents }) =>
					model.generateContent({
						contents: contents.map(({ role, parts }) => ({
							role,
							parts: toSdkParts(parts),
						})),
					}),
			};
		},
	};
}
