import type { DocData, Migration, Patch } from "./types.js";

const PREVIOUS_ROLE = "reader";
const CURRENT_ROLE = "viewer";

const isRoleMap = (roles: unknown): roles is Record<string, unknown> =>
	typeof roles === "object" && roles !== null && !Array.isArray(roles);

/** The `roles` patch an event needs, or `null` when there is nothing to do. */
const rolesPatch = ({ roles }: DocData): Patch | null => {
	if (!isRoleMap(roles) || !Object.values(roles).includes(PREVIOUS_ROLE)) {
		return null;
	}
	return {
		roles: Object.fromEntries(
			Object.entries(roles).map(([uid, role]) => [
				uid,
				role === PREVIOUS_ROLE ? CURRENT_ROLE : role,
			]),
		),
	};
};

/**
 * Events may hold the role value "reader" for members who joined by link,
 * while `firestore.rules` knows "viewer" and "editor". Only those values are
 * rewritten; every other role and field is left as it is.
 */
const linkMemberRole: Migration = {
	id: "0003-link-member-role",
	description: "Renames the event role value 'reader' to 'viewer'",
	async up(ctx) {
		for await (const doc of ctx.scan("events")) {
			const patch = rolesPatch(doc.data);
			if (patch) {
				await ctx.update(doc.path, patch);
			}
		}
	},
	async down(ctx) {
		await ctx.restoreBackups();
	},
};

export default linkMemberRole;
