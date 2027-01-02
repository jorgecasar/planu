/**
 * The write functions of `firebase/firestore`, signing every write to a plan
 * the way the app does (HU-1356): `updatedBy` is the uid of the signed-in
 * writer. Without it a rejected write could be rejected only for lacking the
 * signature, and the test would stop checking what it names.
 *
 * A write that names `updatedBy` itself is left as it is; to leave it out, use
 * the functions of `firebase/firestore` directly.
 */

import {
	initializeTestEnvironment as initialize,
	type RulesTestEnvironment,
	type TestEnvironmentConfig,
} from "@firebase/rules-unit-testing";
import * as firestore from "firebase/firestore";

const writers = new WeakMap<object, string>();

/** The modular instance behind the one a test context hands out. */
const modular = (db: object): object =>
	(db as { _delegate?: object })._delegate ?? db;

/**
 * The test environment, remembering who every signed-in Firestore belongs to.
 */
export async function initializeTestEnvironment(
	config: TestEnvironmentConfig,
): Promise<RulesTestEnvironment> {
	// The callers name the project: never one that could be a real one (HU-1204).
	if (!config.projectId?.startsWith("demo-planu")) {
		throw new Error(`Not a demo-planu project: ${config.projectId}`);
	}
	const env = await initialize(config);
	const signIn = env.authenticatedContext.bind(env);
	env.authenticatedContext = (uid, claims) => {
		const context = signIn(uid, claims);
		const connect = context.firestore.bind(context);
		context.firestore = (settings) => {
			const db = connect(settings);
			writers.set(modular(db), uid);
			return db;
		};
		return context;
	};
	return env;
}

function signed<T>(ref: firestore.DocumentReference<unknown>, data: T): T {
	const writer = writers.get(ref.firestore);
	if (!writer || !/^events\/[^/]+$/.test(ref.path)) return data;
	return { updatedBy: writer, ...(data as object) } as T;
}

export const setDoc = ((
	ref: firestore.DocumentReference,
	data: firestore.DocumentData,
	options?: firestore.SetOptions,
) =>
	options === undefined
		? firestore.setDoc(ref, signed(ref, data))
		: firestore.setDoc(
				ref,
				signed(ref, data),
				options,
			)) as typeof firestore.setDoc;

export const updateDoc = ((
	ref: firestore.DocumentReference,
	data: firestore.UpdateData<firestore.DocumentData>,
) => firestore.updateDoc(ref, signed(ref, data))) as typeof firestore.updateDoc;

type Write = (...args: unknown[]) => unknown;

/** Signs the `set` and `update` of a batch or a transaction. */
function signing<T extends object>(target: T): T {
	const writer = target as unknown as { set: Write; update: Write };
	const set = writer.set.bind(target);
	const update = writer.update.bind(target);
	return Object.assign(target, {
		set: (ref: firestore.DocumentReference, data: object, ...rest: unknown[]) =>
			set(ref, signed(ref, data), ...rest),
		update: (ref: firestore.DocumentReference, data: object) =>
			update(ref, signed(ref, data)),
	});
}

export const writeBatch = ((db: firestore.Firestore) =>
	signing(firestore.writeBatch(db))) as typeof firestore.writeBatch;

export const runTransaction = ((
	db: firestore.Firestore,
	run: (transaction: firestore.Transaction) => Promise<unknown>,
	options?: firestore.TransactionOptions,
) =>
	firestore.runTransaction(
		db,
		(transaction) => run(signing(transaction)),
		options,
	)) as typeof firestore.runTransaction;
