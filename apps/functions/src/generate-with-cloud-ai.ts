import { logger } from "firebase-functions";
import { HttpsError } from "firebase-functions/v2/https";
import { type LimitWindow, type Slot, slotsFor } from "./cloud-ai-limits.js";
import type { PlannedModel } from "./cloud-ai-model.js";
import { asError } from "./log-error.js";
import type { ModelSource } from "./remote-config-model.js";
import { ImageError, type InlineImage } from "./shrink-image.js";

const LIMIT_NAMES: Record<LimitWindow, string> = {
	hour: "hourly",
	day: "daily",
	week: "weekly",
	month: "monthly",
};

/** Text plus base64 image data, in characters/bytes, per call. */
export const MAX_PAYLOAD_BYTES = 4 * 1024 * 1024;

const MAX_PARTS = 8;
const IMAGE_TYPES: ReadonlySet<string> = new Set([
	"image/jpeg",
	"image/png",
	"image/webp",
]);

export type CloudPart =
	| { text: string }
	| { inlineData: { mimeType: string; data: string } };

export interface TokenUsage {
	promptTokenCount: number;
	candidatesTokenCount: number;
	totalTokenCount: number;
}

/** The only thing this file needs from the model: no SDK, no network in tests. */
export interface GeminiClient {
	generate(input: {
		model: string;
		parts: CloudPart[];
		responseSchema?: object;
	}): Promise<{ text: string; usage: TokenUsage }>;
}

export interface UsageRecord extends TokenUsage {
	userId: string;
	model: string;
	durationMs: number;
}

export interface UsageStore {
	/**
	 * Atomically takes one slot in EVERY window (hour, day, week, month), or
	 * none: returns the window that is full, undefined when taken. Taken BEFORE
	 * the model is called.
	 */
	reserve(userId: string, slots: Slot[]): Promise<LimitWindow | undefined>;
	/** Gives the slots back (the model failed, nothing was spent). */
	release(userId: string, slots: Slot[]): Promise<void>;
	record(record: UsageRecord): Promise<void>;
}

export interface GenerateDeps {
	gemini: GeminiClient;
	usage: UsageStore;
	/** Which model this user gets (ADR 0026); no model name lives in code. */
	models: ModelSource;
	/** Shrinks an inline image (ADR 0028); throws `ImageError` when unreadable. */
	shrinkImage: (image: InlineImage) => Promise<InlineImage>;
	now?: () => Date;
}

export interface GenerateRequest {
	auth?: { uid: string; token: Record<string, unknown> } | undefined;
	data: unknown;
}

export interface GenerateResult {
	text: string;
	usage: TokenUsage & {
		model: string;
		/** From the Remote Config catalog (ADR 0026); never verified. */
		price: {
			inputPerMillion: number;
			outputPerMillion: number;
			verified: false;
		};
	};
}

/** A retired or unknown model: the API answers 404 / NOT_FOUND. */
export function isModelNotFound(error: unknown): boolean {
	if (typeof error !== "object" || error === null) return false;
	const { status, code } = error as { status?: unknown; code?: unknown };
	return (
		status === 404 ||
		code === 404 ||
		status === "NOT_FOUND" ||
		code === "NOT_FOUND"
	);
}

/** The model refused to answer (safety filter): retrying the same input is pointless. */
export class ModelBlockedError extends Error {
	constructor(readonly reason: string) {
		super(`The model blocked the request (${reason})`);
		this.name = "ModelBlockedError";
	}
}

const hasValue = (value: unknown, ...wanted: unknown[]): boolean =>
	wanted.includes(value);

/** The precise code for a model failure; `internal` when it is not a known one. */
export function modelFailureCode(
	error: unknown,
): "resource-exhausted" | "unavailable" | "failed-precondition" | "internal" {
	if (error instanceof ModelBlockedError) return "failed-precondition";
	if (typeof error !== "object" || error === null) return "internal";
	const { status, code, name } = error as {
		status?: unknown;
		code?: unknown;
		name?: unknown;
	};
	if (
		hasValue(status, 429, "RESOURCE_EXHAUSTED") ||
		hasValue(code, 429, "RESOURCE_EXHAUSTED")
	) {
		return "resource-exhausted";
	}
	if (
		hasValue(status, 503, 504, "UNAVAILABLE", "DEADLINE_EXCEEDED") ||
		hasValue(code, 503, 504, "UNAVAILABLE", "DEADLINE_EXCEEDED") ||
		hasValue(name, "TimeoutError", "AbortError")
	) {
		return "unavailable";
	}
	return "internal";
}

/** `yyyymmdd` of the UTC day, the key of the per-day counter. */
export function utcDayKey(date: Date): string {
	return date.toISOString().slice(0, 10).replaceAll("-", "");
}

export function startOfUtcDay(date: Date): Date {
	return new Date(
		Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
	);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const invalid = (why: string): HttpsError =>
	new HttpsError("invalid-argument", why);

/** Bytes a base64 string decodes to (padding excluded). */
function decodedSize(base64: string): number {
	const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
	return Math.floor((base64.length * 3) / 4) - padding;
}

function parsePart(raw: unknown): { part: CloudPart; size: number } {
	if (!isRecord(raw)) throw invalid("Each part must be an object");
	const keys = Object.keys(raw);
	if (keys.length === 1 && typeof raw["text"] === "string") {
		return {
			part: { text: raw["text"] },
			size: Buffer.byteLength(raw["text"], "utf8"),
		};
	}
	const inline = raw["inlineData"];
	if (keys.length === 1 && isRecord(inline)) {
		const { mimeType, data } = inline;
		if (
			typeof mimeType === "string" &&
			typeof data === "string" &&
			data.length > 0 &&
			Object.keys(inline).length === 2
		) {
			if (!IMAGE_TYPES.has(mimeType)) throw invalid("Unsupported image type");
			return {
				part: { inlineData: { mimeType, data } },
				size: decodedSize(data),
			};
		}
	}
	throw invalid("A part is a text or an inline image");
}

function parseInput(data: unknown): {
	parts: CloudPart[];
	responseSchema?: object;
} {
	if (!isRecord(data)) throw invalid("The request must be an object");
	const raw = data["parts"];
	if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_PARTS) {
		throw invalid("parts must be a non-empty list");
	}
	let total = 0;
	const parts = raw.map((item) => {
		const { part, size } = parsePart(item);
		total += size;
		return part;
	});
	if (total > MAX_PAYLOAD_BYTES) throw invalid("The request is too large");

	const schema = data["responseSchema"];
	if (schema === undefined) return { parts };
	if (!isRecord(schema)) throw invalid("responseSchema must be an object");
	return { parts, responseSchema: schema };
}

/**
 * One cloud generation: the session and the `premium` claim are checked, the
 * input validated, the per-user daily cap applied, and only then the model is
 * called. The usage record is written here with the verified uid (ADR 0021);
 * a failure to write it is logged but does not fail an answer already paid for.
 */
async function shrinkParts(
	parts: CloudPart[],
	shrink: GenerateDeps["shrinkImage"],
): Promise<CloudPart[]> {
	try {
		return await Promise.all(
			parts.map(async (part) =>
				"inlineData" in part
					? { inlineData: await shrink(part.inlineData) }
					: part,
			),
		);
	} catch (error) {
		if (error instanceof ImageError) {
			throw new HttpsError("invalid-argument", "The image could not be read");
		}
		throw error;
	}
}

export async function handleCloudAiRequest(
	request: GenerateRequest,
	deps: GenerateDeps,
): Promise<GenerateResult> {
	const { auth } = request;
	if (!auth) throw new HttpsError("unauthenticated", "Sign in first");
	if (auth.token["premium"] !== true) {
		throw new HttpsError("permission-denied", "Cloud AI is a premium feature");
	}

	const input = parseInput(request.data);

	// Before the slot is taken: a request that cannot run must not cost one.
	const plan = await deps.models.modelFor(auth.uid);
	if (!plan) {
		throw new HttpsError("unavailable", "No cloud AI model is available");
	}

	// Reserved BEFORE the call, in one transaction: concurrent requests cannot
	// all pass a check and then all spend.
	const slots = slotsFor(
		(deps.now ?? (() => new Date()))(),
		await deps.models.limits(auth.uid),
	);
	const full = await deps.usage.reserve(auth.uid, slots);
	if (full) {
		throw new HttpsError(
			"resource-exhausted",
			`The ${LIMIT_NAMES[full]} limit of AI generations was reached`,
		);
	}

	// Only after the limits let it through (so a refused request costs no image
	// work); an unreadable image gives the slot back. Shrunk before the call.
	let parts: CloudPart[];
	try {
		parts = await shrinkParts(input.parts, deps.shrinkImage);
	} catch (error) {
		await deps.usage.release(auth.uid, slots).catch((cause: unknown) => {
			logger.error("could not release the AI slot", asError(cause));
		});
		throw error;
	}

	let used: PlannedModel = plan;
	const startedAt = Date.now();
	const call = (which: string) =>
		deps.gemini.generate({
			model: which,
			parts,
			...(input.responseSchema ? { responseSchema: input.responseSchema } : {}),
		});
	let answer: Awaited<ReturnType<GeminiClient["generate"]>>;
	try {
		try {
			answer = await call(plan.model);
		} catch (cause) {
			// A retired model: ONE retry with the configured fallback.
			// Any other error, or the retry failing, is final.
			if (!plan.fallback || !isModelNotFound(cause)) throw cause;
			logger.warn("configured cloud AI model not found; using the fallback");
			used = plan.fallback;
			answer = await call(used.model);
		}
	} catch (cause) {
		logger.error("cloud AI call failed", asError(cause));
		// Nothing was spent: the slot goes back. A failure to give it back is
		// only logged; the caller still gets the model's error.
		await deps.usage.release(auth.uid, slots).catch((error: unknown) => {
			logger.error("could not release the AI slot", asError(error));
		});
		const failure = modelFailureCode(cause);
		throw new HttpsError(failure, "The model could not answer");
	}

	// From here the slot stays taken, even if the record below cannot be written.
	try {
		await deps.usage.record({
			userId: auth.uid,
			model: used.model,
			...answer.usage,
			durationMs: Date.now() - startedAt,
		});
	} catch (cause) {
		logger.error("could not record AI usage", asError(cause));
	}

	return {
		text: answer.text,
		usage: {
			model: used.model,
			...answer.usage,
			price: {
				inputPerMillion: used.price.in,
				outputPerMillion: used.price.out,
				verified: false as const,
			},
		},
	};
}
