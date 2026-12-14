/**
 * Which model a cloud generation uses (ADR 0026). NO model name lives in the
 * code: Remote Config holds the catalog (`cloud_ai_models`, JSON: model id ->
 * USD per 1M tokens), the model for this user (`cloud_ai_model`) and the
 * fallback (`cloud_ai_fallback_model`). The code validates only the SHAPE, so
 * adding or retiring a model needs no deploy. The region is fixed in code
 * (gemini-vertex.ts): a configured id can only pick a Gemini model.
 */

/** Remote Config parameter: the model id chosen for this user. */
export const MODEL_PARAMETER = "cloud_ai_model";
/** Remote Config parameter: the model for the one retry and the last resort. */
export const FALLBACK_PARAMETER = "cloud_ai_fallback_model";
/** Remote Config parameter: JSON map of model id -> {"in", "out"}. */
export const CATALOG_PARAMETER = "cloud_ai_models";

export const MODEL_ID_PATTERN = /^gemini-[a-z0-9][a-z0-9.-]{0,60}$/;
export const MAX_CATALOG_ENTRIES = 10;
/** Sanity ceiling, USD per 1M tokens: catches a typo, not a pricing policy. */
export const MAX_PRICE_PER_MILLION = 100;

export interface CatalogEntry {
	/** USD per 1M input tokens. */
	in: number;
	/** USD per 1M output tokens. */
	out: number;
}

export type Catalog = ReadonlyMap<string, CatalogEntry>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const validPrice = (value: unknown): value is number =>
	typeof value === "number" &&
	Number.isFinite(value) &&
	value >= 0 &&
	value <= MAX_PRICE_PER_MILLION;

/**
 * The catalog from the raw parameter, or undefined when ANYTHING is wrong
 * (bad JSON, bad shape, too many entries, bad id or price). All or nothing:
 * a half-valid catalog is not trusted. Never throws.
 */
export function parseCatalog(raw: unknown): Catalog | undefined {
	if (typeof raw !== "string") return undefined;
	let json: unknown;
	try {
		json = JSON.parse(raw);
	} catch {
		return undefined;
	}
	if (!isRecord(json)) return undefined;
	const entries = Object.entries(json);
	if (entries.length === 0 || entries.length > MAX_CATALOG_ENTRIES) {
		return undefined;
	}
	const catalog = new Map<string, CatalogEntry>();
	for (const [id, entry] of entries) {
		if (!MODEL_ID_PATTERN.test(id) || !isRecord(entry)) return undefined;
		if (!validPrice(entry["in"]) || !validPrice(entry["out"])) return undefined;
		catalog.set(id, { in: entry["in"], out: entry["out"] });
	}
	return catalog;
}

export interface PlannedModel {
	model: string;
	/** From the Remote Config catalog; estimates only, never verified. */
	price: CatalogEntry;
}

export interface ModelPlan extends PlannedModel {
	/** For the one retry when `model` answers 404; absent when none applies. */
	fallback?: PlannedModel;
}

/**
 * The model to call, or undefined when none is available. Chosen = the
 * configured model if it is a key of a valid catalog, else the fallback if it
 * is. The fallback of the plan is the configured fallback only when it is in
 * the catalog and differs from the chosen model. Never throws.
 */
export function planModels(
	rawModel: unknown,
	rawFallback: unknown,
	rawCatalog: unknown,
): ModelPlan | undefined {
	const catalog = parseCatalog(rawCatalog);
	if (!catalog) return undefined;
	const pick = (id: unknown): PlannedModel | undefined => {
		const price = typeof id === "string" ? catalog.get(id) : undefined;
		return price && typeof id === "string" ? { model: id, price } : undefined;
	};
	const chosen = pick(rawModel);
	const fallback = pick(rawFallback);
	if (chosen) {
		return fallback && fallback.model !== chosen.model
			? { ...chosen, fallback }
			: chosen;
	}
	return fallback;
}
