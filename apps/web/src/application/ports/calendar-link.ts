/**
 * The secret calendar link of the signed-in account: the address a calendar
 * app polls to show their plans (ADR 0050).
 */

/** The address carries the secret and is handed out only here, once. */
export interface CreatedCalendarLink {
	url: string;
	/** The same address as `webcal:`, which opens a calendar app. */
	webcalUrl: string;
	expiresAt: string;
}

export interface CalendarLinkStatus {
	active: boolean;
	createdAt?: string;
	expiresAt?: string;
}

/** No more links today; any other failure of `create` comes through untouched. */
export class CalendarLinkDailyLimitError extends Error {
	readonly kind = "daily-limit";

	constructor(options?: ErrorOptions) {
		super("Daily calendar link limit reached", options);
		this.name = "CalendarLinkDailyLimitError";
	}
}

export interface CalendarLinkPort {
	/** Replaces any previous link. */
	create(): Promise<CreatedCalendarLink>;
	status(): Promise<CalendarLinkStatus>;
	revoke(): Promise<{ revoked: boolean }>;
}
