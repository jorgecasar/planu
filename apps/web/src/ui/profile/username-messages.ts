import { msg } from "@lit/localize";
import type { UsernameRejectionReason } from "../../domain/username.js";

/** Factories: `msg()` must run at render time, in the current locale. */
const REJECTIONS: Record<UsernameRejectionReason, () => string> = {
	"too-short": () => msg("Use at least 3 characters."),
	"too-long": () => msg("Use 30 characters at most."),
	"invalid-characters": () =>
		msg("Use only letters, numbers, dots and underscores."),
	"leading-separator": () => msg("Do not start with a dot or an underscore."),
	"trailing-separator": () => msg("Do not end with a dot or an underscore."),
	"consecutive-separators": () =>
		msg("Do not put two dots or underscores together."),
	"reserved-name": () => msg("This username is reserved."),
};

export const rejectionMessage = (reason: UsernameRejectionReason): string =>
	REJECTIONS[reason]();

export const refusalMessage = (kind: "taken" | "daily-limit"): string =>
	kind === "taken"
		? msg("This username is already taken.")
		: msg("You have reached the daily limit for changing your username.");

export const unexpectedMessage = (): string =>
	msg("Something went wrong. Please try again.");
