/**
 * Everything a report may carry (HU-1501). All but the comment come from these
 * lists or a checked format, so only they can reach GitHub.
 */
import { HttpsError } from "firebase-functions/v2/https";

const KINDS = ["problem", "idea"] as const;
const SCREENS = [
	"Lista de planes",
	"Calendario",
	"Un plan",
	"Crear o editar un plan",
	"Compartir e invitaciones",
	"Avisos",
	"Mi cuenta",
	"Entrar o registrarme",
	"La web",
	"Otra",
] as const;
const PROBLEM_TYPES = [
	"No se guarda",
	"No carga o se queda en blanco",
	"Se ve mal",
	"Un botón no hace nada",
	"Sale un error",
	"Va muy lento",
	"Hace algo que no esperaba",
	"Otra cosa",
] as const;
const BROWSERS = ["Chrome", "Firefox", "Safari", "Edge", "Other"] as const;
const DEVICES = ["mobile", "tablet", "desktop", "other"] as const;

const FIELDS = new Set([
	"kind",
	"screen",
	"problemType",
	"browser",
	"device",
	"appVersion",
	"comment",
]);
const APP_VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const MAX_COMMENT_LENGTH = 2000;

export type ReportKind = (typeof KINDS)[number];

export interface Report {
	kind: ReportKind;
	screen: (typeof SCREENS)[number];
	problemType: (typeof PROBLEM_TYPES)[number] | undefined;
	browser: (typeof BROWSERS)[number];
	device: (typeof DEVICES)[number];
	appVersion: string;
	hasComment: boolean;
}

function invalid(message: string): HttpsError {
	return new HttpsError("invalid-argument", message);
}

function oneOf<T extends string>(list: readonly T[], value: unknown): T {
	const found = list.find((option) => option === value);
	if (found === undefined) throw invalid("A value is not one of the options");
	return found;
}

function knownFields(data: unknown): Record<string, unknown> {
	const record = (data ?? {}) as Record<string, unknown>;
	if (Object.keys(record).some((name) => !FIELDS.has(name))) {
		throw invalid("Unknown field");
	}
	return record;
}

function parseVersion(value: unknown): string {
	if (typeof value !== "string" || !APP_VERSION.test(value)) {
		throw invalid("Invalid app version");
	}
	return value;
}

/** Only a problem has a type: an idea must not carry one. */
function parseProblemType(
	kind: ReportKind,
	value: unknown,
): Report["problemType"] {
	if (kind === "problem") return oneOf(PROBLEM_TYPES, value);
	if (value !== undefined) throw invalid("An idea has no problem type");
	return undefined;
}

/** An idea needs a comment: the lists cannot say what it is. */
function parseHasComment(kind: ReportKind, value: unknown = ""): boolean {
	if (typeof value !== "string" || value.length > MAX_COMMENT_LENGTH) {
		throw invalid("Invalid comment");
	}
	const hasComment = value.trim() !== "";
	if (kind === "idea" && !hasComment) throw invalid("An idea needs a comment");
	return hasComment;
}

export function parseReport(data: unknown): Report {
	const fields = knownFields(data);
	const kind = oneOf(KINDS, fields["kind"]);
	return {
		kind,
		screen: oneOf(SCREENS, fields["screen"]),
		problemType: parseProblemType(kind, fields["problemType"]),
		browser: oneOf(BROWSERS, fields["browser"]),
		device: oneOf(DEVICES, fields["device"]),
		appVersion: parseVersion(fields["appVersion"]),
		hasComment: parseHasComment(kind, fields["comment"]),
	};
}
