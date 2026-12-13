/**
 * Grants or revokes the `admin` custom claim that opens the admin panel
 * (ADR 0025). Out of band on purpose: no callable can grant it, so a stolen
 * admin session cannot mint more admins. Run with the project owner's
 * `gcloud` session, never from the browser.
 *
 *   PLANU_ACCESS_TOKEN=$(gcloud auth print-access-token) \
 *     node scripts/set-admin.js person@example.com            grant
 *   ... node scripts/set-admin.js person@example.com --revoke revoke
 *
 * It uses the Identity Toolkit REST API with the token of the administrator's
 * `gcloud` session and the project as quota project: the Admin SDK does not
 * send that header, so a user token is refused with 403. The account has to
 * exist already (it must have signed in once). The claim reaches the browser
 * when the token refreshes: signing in again, or within an hour. A revoked
 * admin is refused by the callables at once (they check the live claims).
 */
import { pathToFileURL } from "node:url";

const PROJECT = "planu-app";
const BASE = `https://identitytoolkit.googleapis.com/v1/projects/${PROJECT}`;

/** The account's claims JSON with `admin` set or removed, others kept. */
export function mergeAdmin(customAttributes, grant) {
	const claims = JSON.parse(customAttributes || "{}");
	if (grant) claims.admin = true;
	else delete claims.admin;
	return JSON.stringify(claims);
}

async function call(fetchImpl, token, path, body) {
	const response = await fetchImpl(`${BASE}/${path}`, {
		method: "POST",
		headers: {
			Authorization: `Bearer ${token}`,
			"x-goog-user-project": PROJECT,
			"Content-Type": "application/json",
		},
		body: JSON.stringify(body),
	});
	const text = await response.text();
	if (!response.ok) {
		throw new Error(`${path} failed: ${response.status} ${text.slice(0, 200)}`);
	}
	return JSON.parse(text);
}

/** Returns the uid of the account that was changed. */
export async function setAdmin({ email, revoke, token, fetchImpl = fetch }) {
	const found = await call(fetchImpl, token, "accounts:lookup", {
		email: [email],
	});
	const user = found.users?.[0];
	if (!user) {
		throw new Error(
			`No account for ${email}: it has to exist, so the person must have signed in once`,
		);
	}
	await call(fetchImpl, token, "accounts:update", {
		localId: user.localId,
		customAttributes: mergeAdmin(user.customAttributes, !revoke),
	});
	return user.localId;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
	const [email, flag] = process.argv.slice(2);
	const token = process.env.PLANU_ACCESS_TOKEN;
	if (!email?.includes("@") || (flag && flag !== "--revoke") || !token) {
		console.error(
			"Usage: PLANU_ACCESS_TOKEN=$(gcloud auth print-access-token) node scripts/set-admin.js <email> [--revoke]",
		);
		process.exit(2);
	}
	const uid = await setAdmin({ email, revoke: flag === "--revoke", token });
	console.log(
		`${flag === "--revoke" ? "Revoked" : "Granted"} admin for uid ${uid}`,
	);
}
