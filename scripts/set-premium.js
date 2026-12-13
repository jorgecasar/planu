/**
 * Grants or revokes the `premium` custom claim, which is what lets an account
 * use cloud AI (src/domain/ai-policy.ts). Run by an administrator, never from
 * the browser: the client cannot give itself the claim.
 *
 *   node scripts/set-premium.js person@example.com          grant
 *   node scripts/set-premium.js person@example.com --revoke revoke
 *
 * Uses Application Default Credentials of project planu-app, or the access
 * token in PLANU_ACCESS_TOKEN (`gcloud auth print-access-token`) when set. The account has
 * to exist already (it must have signed in once). The claim reaches the
 * browser when the token refreshes: signing in again, or within an hour.
 */
import { applicationDefault, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

const [email, flag] = process.argv.slice(2);
if (!email || !email.includes("@") || (flag && flag !== "--revoke")) {
	console.error("Usage: node scripts/set-premium.js <email> [--revoke]");
	process.exit(2);
}

initializeApp({
	credential: process.env.PLANU_ACCESS_TOKEN
		? {
				getAccessToken: async () => ({
					access_token: process.env.PLANU_ACCESS_TOKEN,
					expires_in: 3000,
				}),
			}
		: applicationDefault(),
	projectId: "planu-app",
});

const auth = getAuth();
const user = await auth.getUserByEmail(email);
const claims = { ...(user.customClaims ?? {}) };
if (flag === "--revoke") {
	delete claims.premium;
} else {
	claims.premium = true;
}
await auth.setCustomUserClaims(user.uid, claims);
console.log(
	`${flag === "--revoke" ? "Revoked" : "Granted"} premium for uid ${user.uid}`,
);
