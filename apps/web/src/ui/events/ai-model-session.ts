/**
 * The part of AI generation that has nothing to do with Lit or Firebase:
 * session availability, model caching, self-healing after a failure,
 * download and resolving the inference mode.
 *
 * It used to live duplicated inside `ai-event-generator.ts` only because it
 * was the sole component that needed it. T24 needs the same thing in
 * `event-editor.ts` to suggest tags, and duplicating it there would have
 * been exactly the debt a T23 review flagged as pending.
 *
 * **It does not import `firebase/*` anywhere, on purpose.** Extracting this
 * into a file that did import the SDK would have added a new coupled file —
 * `arch/boundary.test.ts` fixes the cap at 23 and it can only go down — so
 * instead of bringing `getAI`/`getGenerativeModel` in here, an already-built
 * `buildModel` is received: whoever calls it is the one who already has the
 * legitimate coupling — a component with `@consume` on Firebase contexts —
 * and only orchestration lives here, which is exactly what is
 * provider-agnostic.
 *
 * This is also what opens the seam that was missing: without it, none of
 * this could be tested without talking to Firebase for real, and
 * cancellation and self-healing after a failure were left with no test at
 * all in T23 for that exact reason.
 */

import type {
	AiModelPort,
	AiModelRequest,
	EventPart,
	ModelLike,
} from "../../application/ports/ai-model.js";
import type {
	CloudAiPort,
	CloudAiUsage,
} from "../../application/ports/cloud-ai.js";
import type { SessionUser } from "../../application/ports/session.js";
import {
	canOffer,
	checkAvailability as checkDeviceAvailability,
	type ModelAvailability,
} from "../../domain/ai-availability.js";
import {
	type InferenceModeName,
	type InferenceSourceName,
	mayUseCloud,
	resolveInferenceMode,
} from "../../domain/ai-policy.js";
import { prepareImagesForCloud } from "./downscale-image.js";

/**
 * The minimum a user session needs: the premium claim. Duck typing instead
 * of `User` from `firebase/auth`, so as not to import it here.
 */
export interface TokenClaims {
	getIdTokenResult(): Promise<{ claims: Record<string, unknown> }>;
}

export type { ModelLike };

export interface GeneratedResponse {
	text: string;
	/** The SDK says where it ended up running; the mode is only a preference. */
	source: InferenceSourceName | undefined;
	/** What the server counted: only present for a generation in the cloud. */
	usage?: CloudAiUsage;
}

export interface AiModelSessionOptions {
	/**
	 * A function, not a value: the premium claim is re-read on every model
	 * build, so the current session at that instant is needed, not the one
	 * that existed when this session was created.
	 */
	getUser: () => TokenClaims | null | undefined;
	/**
	 * Builds the model with the mode already resolved. The caller knows the
	 * SDK; this does not need to know it in order to cache, cancel and
	 * self-heal.
	 */
	buildModel: (mode: InferenceModeName) => Promise<ModelLike>;
	/** Told the resolved mode; useful for not over-promising privacy. */
	onInferenceMode?: (mode: InferenceModeName) => void;
	/**
	 * The cloud function, the last resort (ADR 0003): used only when the device
	 * has no built-in AI AND the account holds the premium claim. Absent means
	 * there is no cloud.
	 */
	cloud?: Pick<CloudAiPort, "generate">;
	/** Whether the cloud can be reached right now; absent means it can. */
	cloudAvailable?: () => boolean;
	/** JSON schema the cloud answer must follow. */
	responseSchema?: object;
	/** Told where each generation is about to run, before it starts. */
	onRoute?: (route: InferenceSourceName) => void;
	/** Overridable for tests; the browser's answer by default. */
	checkAvailability?: () => Promise<ModelAvailability | undefined>;
	/** Downscales images before they leave the device. Overridable for tests. */
	prepareParts?: (parts: EventPart[]) => Promise<EventPart[]>;
}

export interface AiModelSession {
	/** Prepares the on-device model. Memoised: calling twice does not repeat the download. */
	warmUp(onProgress: (percent: number) => void): Promise<void>;
	/** Generates from the message parts. */
	generate(parts: EventPart[]): Promise<GeneratedResponse>;
}

/**
 * Builds a model session.
 *
 * `only_on_device` waits for the download to finish instead of resolving
 * some other way, and on a problem it throws the real cause instead of
 * staying silent. There is no `inCloudParams` on purpose: reopening the
 * cloud requires adding them back and configuring App Check in whoever
 * builds the model, not changing an environment variable.
 */
export function createAiModelSession(
	options: AiModelSessionOptions,
): AiModelSession {
	/**
	 * A single instance per session: warm-up and generation share it. A
	 * rejection is **not** left memoised — if it were kept, a transient
	 * failure while building the model would leave the AI dead for the rest
	 * of the session.
	 */
	let modelPromise: Promise<ModelLike> | undefined;

	/** Same as `modelPromise`: memoised, but not on failure. */
	let warmupPromise: Promise<void> | undefined;

	/** The SDK is always on the device: the mode does not depend on the account. */
	async function inferenceMode(): Promise<InferenceModeName> {
		const mode = resolveInferenceMode();
		options.onInferenceMode?.(mode);
		return mode;
	}

	async function isPremium(): Promise<boolean> {
		const user = options.getUser();
		if (!user) return false;
		try {
			const token = await user.getIdTokenResult();
			return mayUseCloud({ premium: token.claims["premium"] === true });
		} catch {
			// An unreadable token means no premium: no billed cloud calls.
			return false;
		}
	}

	/**
	 * On-device first, always. The cloud only when there is a cloud, the
	 * account is premium and the device cannot do it at all.
	 */
	async function route(): Promise<InferenceSourceName> {
		let chosen: InferenceSourceName = "on_device";
		if (
			options.cloud &&
			(options.cloudAvailable?.() ?? true) &&
			(await isPremium())
		) {
			const availability = await (
				options.checkAvailability ?? checkDeviceAvailability
			)();
			if (!canOffer(availability)) chosen = "in_cloud";
		}
		options.onRoute?.(chosen);
		return chosen;
	}

	function model(): Promise<ModelLike> {
		modelPromise ??= inferenceMode()
			.then((mode) => options.buildModel(mode))
			.catch((cause: unknown) => {
				modelPromise = undefined;
				throw cause;
			});
		return modelPromise;
	}

	return {
		async warmUp(onProgress) {
			warmupPromise ??= (async () => {
				// Nothing to download if the cloud is going to answer.
				if ((await route()) === "in_cloud") return;
				const built = await model();
				await built.initializeDeviceModel((progress) => {
					onProgress(progress * 100);
				});
			})().catch((cause: unknown) => {
				warmupPromise = undefined;
				throw cause;
			});
			return warmupPromise;
		},

		async generate(parts) {
			if (options.cloud && (await route()) === "in_cloud") {
				const answer = await options.cloud.generate({
					parts: await (options.prepareParts ?? prepareImagesForCloud)(parts),
					...(options.responseSchema
						? { responseSchema: options.responseSchema }
						: {}),
				});
				return { text: answer.text, source: "in_cloud", usage: answer.usage };
			}
			const built = await model();
			const result = await built.generateContent({
				contents: [{ role: "user", parts }],
			});
			return {
				text: result.response.text(),
				source: result.response.inferenceSource as
					| InferenceSourceName
					| undefined,
			};
		},
	};
}

/**
 * `SessionUser.getIdTokenResult` is optional — not every adapter can
 * resolve it — and `TokenClaims` requires it. With no user or no such
 * method, there's no claim to read: cloud AI treats that the same as
 * "not premium", which is the safe default.
 */
export function claimsOf(
	user: SessionUser | null | undefined,
): TokenClaims | null {
	const getIdTokenResult = user?.getIdTokenResult;
	return getIdTokenResult ? { getIdTokenResult } : null;
}

/**
 * Whether the cloud could answer for this account: there is a cloud port and
 * the premium claim is held. Lets the entry points keep offering AI on a
 * device that has none of its own, so the cloud is reachable at all.
 */
export async function cloudReachable(
	user: SessionUser | null | undefined,
	hasCloudPort: boolean,
): Promise<boolean> {
	const claims = claimsOf(user);
	if (!hasCloudPort || !claims) return false;
	try {
		const token = await claims.getIdTokenResult();
		return mayUseCloud({ premium: token.claims["premium"] === true });
	} catch {
		// An unreadable token means no premium: the cloud is not offered.
		return false;
	}
}

export interface PortModelSessionOptions {
	/** Read on every build, so a port provided later is still picked up. */
	getAiModel: () => AiModelPort | undefined;
	/** Read on every build, for the same reason as `getAiModel` above. */
	getUser: () => SessionUser | null | undefined;
	/** Everything the port needs besides the resolved mode. */
	request: Omit<AiModelRequest, "mode">;
	onInferenceMode?: (mode: InferenceModeName) => void;
	/** Read on every generation, like the port above. */
	getCloudAi?: () => CloudAiPort | undefined;
	/** Where it is about to run: what the user is promised while they wait. */
	onRoute?: (route: InferenceSourceName) => void;
	checkAvailability?: () => Promise<ModelAvailability | undefined>;
}

/**
 * A session wired to an `AiModelPort` and a `SessionUser`: what a component
 * with those two contexts would otherwise spell out by hand. Lazy: building
 * it doesn't download anything by itself, `warmUp()`/`generate()` do.
 */
export function createPortModelSession(
	options: PortModelSessionOptions,
): AiModelSession {
	const { getCloudAi } = options;
	return createAiModelSession({
		getUser: () => claimsOf(options.getUser()),
		// Only reached with the port set: every entry point checks it first.
		buildModel: async (mode) => {
			const aiModel = options.getAiModel();
			if (!aiModel) throw new Error("AiModelPort not provided");
			return aiModel.build({ mode, ...options.request });
		},
		...(options.onInferenceMode
			? { onInferenceMode: options.onInferenceMode }
			: {}),
		...(options.onRoute ? { onRoute: options.onRoute } : {}),
		...(options.checkAvailability
			? { checkAvailability: options.checkAvailability }
			: {}),
		...(options.request.responseConstraint
			? { responseSchema: options.request.responseConstraint }
			: {}),
		// Late-bound: the port may be provided after the session exists.
		...(getCloudAi
			? {
					cloudAvailable: () => getCloudAi() !== undefined,
					cloud: {
						generate: async (input) => {
							const cloud = getCloudAi();
							if (!cloud) throw new Error("CloudAiPort not provided");
							return cloud.generate(input);
						},
					},
				}
			: {}),
	});
}
