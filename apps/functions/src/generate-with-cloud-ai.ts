import { logger } from "firebase-functions";
import { HttpsError } from "firebase-functions/v2/https";

/**
 * The model, pinned on purpose: changing it is a reviewed diff, never a
 * configuration drift. Served by Vertex AI through the EU multi-region
 * endpoint (see gemini-vertex.ts). Checked 2026-12-13: `gemini-2.5-flash-lite`
 * and the regional europe-* endpoints answer 404 now; `gemini-3.1-flash-lite`
 * answers 200 on `eu`.
 */
export const CLOUD_AI_MODEL = "gemini-3.1-flash-lite";

/** Cloud generations per account per UTC day (ADR 0021). */
export const DAILY_CAP = 50;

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
	 * Atomically takes one of the user's `cap` slots for the UTC `day`
	 * (yyyymmdd); false when none is left. Taken BEFORE the model is called.
	 */
	reserve(userId: string, day: string, cap: number): Promise<boolean>;
	/** Gives a slot back (the model failed, nothing was spent). */
	release(userId: string, day: string): Promise<void>;
	record(record: UsageRecord): Promise<void>;
}

export interface GenerateDeps {
	gemini: GeminiClient;
	usage: UsageStore;
	now?: () => Date;
}

export interface GenerateRequest {
	auth?: { uid: string; token: Record<string, unknown> } | undefined;
	data: unknown;
}

export interface GenerateResult {
	text: string;
	usage: TokenUsage & { model: string };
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

	// Reserved BEFORE the call, in one transaction: concurrent requests cannot
	// all pass a check and then all spend.
	const day = utcDayKey((deps.now ?? (() => new Date()))());
	if (!(await deps.usage.reserve(auth.uid, day, DAILY_CAP))) {
		throw new HttpsError(
			"resource-exhausted",
			"The daily limit of AI generations was reached",
		);
	}

	const startedAt = Date.now();
	let answer: Awaited<ReturnType<GeminiClient["generate"]>>;
	try {
		answer = await deps.gemini.generate({
			model: CLOUD_AI_MODEL,
			parts: input.parts,
			...(input.responseSchema ? { responseSchema: input.responseSchema } : {}),
		});
	} catch (cause) {
		logger.error("cloud AI call failed", cause);
		// Nothing was spent: the slot goes back. A failure to give it back is
		// only logged; the caller still gets the model's error.
		await deps.usage.release(auth.uid, day).catch((error: unknown) => {
			logger.error("could not release the AI slot", error);
		});
		throw new HttpsError("internal", "The model could not answer");
	}

	// From here the slot stays taken, even if the record below cannot be written.
	try {
		await deps.usage.record({
			userId: auth.uid,
			model: CLOUD_AI_MODEL,
			...answer.usage,
			durationMs: Date.now() - startedAt,
		});
	} catch (cause) {
		logger.error("could not record AI usage", cause);
	}

	return {
		text: answer.text,
		usage: { model: CLOUD_AI_MODEL, ...answer.usage },
	};
}
