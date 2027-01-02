import type { DocData, Migration } from "./types.js";

/** The zone each device corrects on next open; the owner picked it. */
const ZONE = "Europe/Madrid";

/**
 * `notificationSettings` documents created before the time zone existed never
 * stored one. Backfill the zone the owner decided on for consented settings
 * that lack it: only `timeZone` is written; switches, lead times,
 * `consentVersion` and `updatedAt` are left as they are.
 */
const needsZone = (data: DocData): boolean =>
	Number(data["consentVersion"]) > 0 && data["timeZone"] === undefined;

const notificationTimeZone: Migration = {
	id: "0002-notification-time-zone",
	description:
		"Sets timeZone 'Europe/Madrid' on consented notification settings missing it",
	async up(ctx) {
		for await (const doc of ctx.scan("notificationSettings")) {
			if (needsZone(doc.data)) {
				await ctx.update(doc.path, { timeZone: ZONE });
			}
		}
	},
	async down(ctx) {
		await ctx.restoreBackups();
	},
};

export default notificationTimeZone;
