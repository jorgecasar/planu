import { msg, str } from "@lit/localize";
import { html } from "lit";
import { CONTACT_EMAIL } from "../landing/contact.js";

/**
 * Only what describes the device: nothing about the person or their plans.
 * The person reads it all in their mail client before sending.
 */
const reportBody = (): string =>
	[
		msg("What happened?"),
		"",
		"",
		msg(str`Browser: ${navigator.userAgent}`),
		msg(str`Screen size: ${window.screen.width} × ${window.screen.height}`),
		msg(str`Language: ${navigator.language}`),
	].join("\r\n");

const reportHref = (): string => {
	const subject = encodeURIComponent(msg("A problem in planu"));
	return `mailto:${CONTACT_EMAIL}?subject=${subject}&body=${encodeURIComponent(reportBody())}`;
};

/** A factory: `msg()` must run at render time, in the current locale. */
export const reportProblemLink = () =>
	html`<div class="pages">
		<a href=${reportHref()}>${msg("Report a problem")}</a>
	</div>`;
