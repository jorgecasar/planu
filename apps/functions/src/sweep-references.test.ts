import {
	FieldPath,
	FieldValue,
	type Firestore,
} from "firebase-admin/firestore";
import { describe, expect, it } from "vitest";
import { sweepReferences } from "./sweep-references.js";

type Data = Record<string, unknown>;
type Filter = readonly [field: string, op: string, value: unknown];

function isDelete(value: unknown): boolean {
	return value instanceof FieldValue && !("elements" in (value as object));
}

function isArrayRemove(
	value: unknown,
): value is FieldValue & { elements: unknown[] } {
	return value instanceof FieldValue && "elements" in (value as object);
}

function setPath(
	target: Data,
	segments: readonly string[],
	value: unknown,
): void {
	if (segments.length === 0) return;
	const [head, ...rest] = segments as [string, ...string[]];
	if (rest.length === 0) {
		if (isDelete(value)) {
			delete target[head];
			return;
		}
		if (isArrayRemove(value)) {
			const current = target[head];
			const elements = (value as unknown as { elements: unknown[] }).elements;
			target[head] = Array.isArray(current)
				? current.filter((item) => !elements.includes(item))
				: current;
			return;
		}
		target[head] = value;
		return;
	}
	const child =
		target[head] !== null &&
		typeof target[head] === "object" &&
		!Array.isArray(target[head])
			? { ...(target[head] as Data) }
			: {};
	setPath(child, rest, value);
	target[head] = child;
}

function fakeFirestore(initial: Record<string, Data> = {}) {
	const docs = new Map<string, Data>(
		Object.entries(initial).map(([path, data]) => [
			path,
			structuredClone(data),
		]),
	);

	const applyUpdate = (
		path: string,
		patch: ReadonlyArray<readonly [string[], unknown]>,
	) => {
		const next = { ...(docs.get(path) ?? {}) };
		for (const [segments, value] of patch) {
			setPath(next, segments, value);
		}
		docs.set(path, next);
	};

	const ref = (path: string) => ({
		path,
		id: path.split("/").at(-1) as string,
		async delete() {
			docs.delete(path);
		},
		async set(data: Data) {
			docs.set(path, structuredClone(data));
		},
		async update(...args: unknown[]) {
			if (
				args.length === 1 &&
				typeof args[0] === "object" &&
				args[0] !== null &&
				!(args[0] instanceof FieldPath)
			) {
				const patch = Object.entries(args[0] as Data).map(
					([field, value]) => [field.split("."), value] as const,
				);
				applyUpdate(path, patch);
				return;
			}
			const patch: Array<readonly [string[], unknown]> = [];
			for (let i = 0; i < args.length; i += 2) {
				const field = args[i];
				const value = args[i + 1];
				const segments =
					field instanceof FieldPath
						? [...(field as unknown as { segments: string[] }).segments]
						: (field as string).split(".");
				patch.push([segments, value]);
			}
			applyUpdate(path, patch);
		},
		async get() {
			const data = docs.get(path);
			return {
				exists: data !== undefined,
				id: path.split("/").at(-1) as string,
				ref: ref(path),
				data: () => (data ? structuredClone(data) : undefined),
				get: (field: string) => data?.[field],
			};
		},
	});

	const query = (
		collection: string,
		filters: readonly Filter[],
		max: number,
	) => ({
		where: (field: string, op: string, value: unknown) =>
			query(collection, [...filters, [field, op, value]], max),
		select: () => query(collection, filters, max),
		limit: (n: number) => query(collection, filters, n),
		async get() {
			const depth = collection.split("/").length + 1;
			const snapshots = [...docs.entries()]
				.filter(
					([path]) =>
						path.startsWith(`${collection}/`) &&
						path.split("/").length === depth,
				)
				.filter(([, data]) =>
					filters.every(([field, op, value]) => {
						if (op === "==") return data[field] === value;
						if (op === "array-contains") {
							const current = data[field];
							return Array.isArray(current) && current.includes(value);
						}
						throw new Error(`Unsupported query operator: ${op}`);
					}),
				)
				.sort(([a], [b]) => a.localeCompare(b))
				.slice(0, max)
				.map(([path, data]) => ({
					id: path.split("/").at(-1) as string,
					ref: ref(path),
					exists: true,
					data: () => structuredClone(data),
					get: (field: string) => data[field],
				}));
			return {
				docs: snapshots,
				size: snapshots.length,
				empty: snapshots.length === 0,
			};
		},
	});

	const firestore = {
		collection: (name: string) => ({
			...query(name, [], Number.POSITIVE_INFINITY),
			doc: (id: string) => ref(`${name}/${id}`),
		}),
		doc: (path: string) => ref(path),
	};

	return {
		firestore: firestore as unknown as Firestore,
		docs,
	};
}

const GONE = "gone-user";
const OWNER = "owner-user";
const OTHER = "other-user";

describe("sweepReferences — updatedBy", () => {
	it("removes the deleted account's uid from updatedBy on a plan of another person the account still belongs to, and keeps the membership sweep intact", async () => {
		const { firestore, docs } = fakeFirestore({
			"events/shared": {
				userId: OWNER,
				updatedBy: GONE,
				memberIds: [OWNER, GONE, OTHER],
				roles: { [OWNER]: "owner", [GONE]: "editor", [OTHER]: "reader" },
			},
			"events/untouched": {
				userId: OWNER,
				updatedBy: OTHER,
				memberIds: [OWNER, OTHER],
				roles: { [OWNER]: "owner", [OTHER]: "reader" },
			},
		});

		await sweepReferences(GONE, { firestore });

		const shared = docs.get("events/shared");
		expect(shared?.["updatedBy"]).toBeUndefined();
		expect(shared?.["memberIds"]).toEqual([OWNER, OTHER]);
		expect(shared?.["roles"]).toEqual({ [OWNER]: "owner", [OTHER]: "reader" });

		const untouched = docs.get("events/untouched");
		expect(untouched?.["updatedBy"]).toBe(OTHER);
		expect(untouched?.["memberIds"]).toEqual([OWNER, OTHER]);
		expect(untouched?.["roles"]).toEqual({
			[OWNER]: "owner",
			[OTHER]: "reader",
		});
	});

	it("removes the deleted account's uid from updatedBy on a plan of another person the account had already left", async () => {
		const { firestore, docs } = fakeFirestore({
			"events/already-left": {
				userId: OWNER,
				updatedBy: GONE,
				memberIds: [OWNER, OTHER],
				roles: { [OWNER]: "owner", [OTHER]: "reader" },
			},
		});

		await sweepReferences(GONE, { firestore });

		const plan = docs.get("events/already-left");
		expect(plan?.["updatedBy"]).toBeUndefined();
		expect(plan?.["memberIds"]).toEqual([OWNER, OTHER]);
		expect(plan?.["roles"]).toEqual({ [OWNER]: "owner", [OTHER]: "reader" });
	});
});
