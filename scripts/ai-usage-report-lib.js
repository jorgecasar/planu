/**
 * Pure part of `scripts/ai-usage-report.js` (ADR 0024): parsing Firestore REST
 * documents, aggregating them and the what-if arithmetic. No network, no
 * files, so it is tested from `apps/web/arch/ai-usage-report.test.ts`.
 *
 * Prices come from the ONE table in `apps/web/src/domain/ai-pricing.ts`
 * (loaded as TypeScript: Node >= 24 strips the types). Every cost here is an
 * ESTIMATE in USD, the currency of the price list.
 */
import { createHash } from "node:crypto";
import {
	CLOUD_AI_PRICE_NOTE,
	estimateCost,
} from "../apps/web/src/domain/ai-pricing.ts";

export const PERIODS = ["day", "week", "month"];
const DELETED = "deleted accounts";

const number = (value) => {
	if (!value) return undefined;
	const raw = value.integerValue ?? value.doubleValue;
	const parsed = Number(raw);
	return raw === undefined || !Number.isFinite(parsed) ? undefined : parsed;
};

/** One Firestore REST document as a plain row, or undefined if unusable. */
export function parseDocument(doc) {
	const fields = doc?.fields;
	if (!fields) return undefined;
	const createdAt = new Date(fields.createdAt?.timestampValue ?? Number.NaN);
	const promptTokens = number(fields.promptTokenCount);
	const candidatesTokens = number(fields.candidatesTokenCount);
	const totalTokens = number(fields.totalTokenCount);
	const userId = fields.userId?.stringValue;
	const model = fields.model?.stringValue;
	if (
		Number.isNaN(createdAt.getTime()) ||
		promptTokens === undefined ||
		candidatesTokens === undefined ||
		totalTokens === undefined ||
		!userId ||
		!model
	) {
		return undefined;
	}
	return {
		userId,
		model,
		promptTokens,
		candidatesTokens,
		totalTokens,
		createdAt,
	};
}

const two = (n) => String(n).padStart(2, "0");

/** UTC period key: `2026-12-13`, ISO week `2026-W50`, or `2026-12`. */
export function periodKey(date, period) {
	const y = date.getUTCFullYear();
	if (period === "month") return `${y}-${two(date.getUTCMonth() + 1)}`;
	if (period === "day") {
		return `${y}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())}`;
	}
	// ISO 8601 week: the week belongs to the year of its Thursday.
	const day = new Date(Date.UTC(y, date.getUTCMonth(), date.getUTCDate()));
	const weekday = day.getUTCDay() || 7;
	day.setUTCDate(day.getUTCDate() + 4 - weekday);
	const yearStart = Date.UTC(day.getUTCFullYear(), 0, 1);
	const week = Math.ceil(((day.getTime() - yearStart) / 86_400_000 + 1) / 7);
	return `${day.getUTCFullYear()}-W${two(week)}`;
}

/** A short hash prefix: enough to tell users apart, useless to find one. */
export function userLabel(userId) {
	if (userId === "deleted") return DELETED;
	return createHash("sha256").update(userId).digest("hex").slice(0, 8);
}

const costOf = (row) =>
	estimateCost({
		model: row.model,
		promptTokens: row.promptTokens,
		candidatesTokens: row.candidatesTokens,
	});

/** Rows per (period, user): generations, tokens, estimated cost. */
export function aggregate(rows, period) {
	const groups = new Map();
	for (const row of rows) {
		const key = `${periodKey(row.createdAt, period)}|${userLabel(row.userId)}`;
		let group = groups.get(key);
		if (!group) {
			group = {
				period: periodKey(row.createdAt, period),
				user: userLabel(row.userId),
				generations: 0,
				totalTokens: 0,
				cost: 0,
				unpriced: 0,
			};
			groups.set(key, group);
		}
		group.generations += 1;
		group.totalTokens += row.totalTokens;
		const cost = costOf(row);
		if (cost === undefined) group.unpriced += 1;
		else group.cost += cost;
	}
	return [...groups.values()].sort(
		(a, b) => a.period.localeCompare(b.period) || a.user.localeCompare(b.user),
	);
}

/** Rows per model (ADR 0026, A/B tests): generations, users, tokens, cost. */
export function byModel(rows) {
	const groups = new Map();
	for (const row of rows) {
		let group = groups.get(row.model);
		if (!group) {
			group = {
				model: row.model,
				generations: 0,
				users: new Set(),
				totalTokens: 0,
				cost: 0,
				unpriced: 0,
			};
			groups.set(row.model, group);
		}
		group.generations += 1;
		if (row.userId !== "deleted") group.users.add(row.userId);
		group.totalTokens += row.totalTokens;
		const cost = costOf(row);
		if (cost === undefined) group.unpriced += 1;
		else group.cost += cost;
	}
	return [...groups.values()]
		.map(({ users, ...rest }) => ({ ...rest, users: users.size }))
		.sort((a, b) => a.model.localeCompare(b.model));
}

/**
 * Free quota of `free` generations per user and `period`: the first ones of
 * each user-period (by time) are on us. Deleted accounts are many people, so
 * they are not a "user" here and are left out.
 */
export function freeQuota(rows, { period, free }) {
	const byUserPeriod = new Map();
	for (const row of [...rows].sort((a, b) => a.createdAt - b.createdAt)) {
		if (row.userId === "deleted") continue;
		const key = `${periodKey(row.createdAt, period)}|${row.userId}`;
		const list = byUserPeriod.get(key) ?? [];
		list.push(row);
		byUserPeriod.set(key, list);
	}
	let freeGenerations = 0;
	let beyondFreeGenerations = 0;
	let freeCost = 0;
	let beyondFreeCost = 0;
	for (const list of byUserPeriod.values()) {
		list.forEach((row, index) => {
			const cost = costOf(row) ?? 0;
			if (index < free) {
				freeGenerations += 1;
				freeCost += cost;
			} else {
				beyondFreeGenerations += 1;
				beyondFreeCost += cost;
			}
		});
	}
	const userPeriods = byUserPeriod.size;
	return {
		period,
		free,
		userPeriods,
		freeGenerations,
		freeCost,
		beyondFreeGenerations,
		beyondFreeCost,
		costPerUserPeriod: userPeriods === 0 ? 0 : freeCost / userPeriods,
	};
}

/** Monthly subscription of `price` USD: per-user average cost and margin. */
export function subscription(rows, { price }) {
	const perUser = new Map();
	for (const row of rows) {
		if (row.userId === "deleted") continue;
		const month = periodKey(row.createdAt, "month");
		const entry = perUser.get(row.userId) ?? { months: new Map() };
		entry.months.set(
			month,
			(entry.months.get(month) ?? 0) + (costOf(row) ?? 0),
		);
		perUser.set(row.userId, entry);
	}
	const users = [];
	let userMonths = 0;
	let totalCost = 0;
	for (const [userId, { months }] of perUser) {
		const cost = [...months.values()].reduce((a, b) => a + b, 0);
		userMonths += months.size;
		totalCost += cost;
		users.push({
			user: userLabel(userId),
			months: months.size,
			avgMonthlyCost: cost / months.size,
			avgMonthlyMargin: price - cost / months.size,
		});
	}
	users.sort((a, b) => a.user.localeCompare(b.user));
	return {
		price,
		users,
		userMonths,
		totalCost,
		totalMargin: price * userMonths - totalCost,
	};
}

/** Validated CLI flags. Nothing has a default: absent means "not asked". */
export function parseArgs(argv) {
	const options = {};
	for (let i = 0; i < argv.length; i += 2) {
		const flag = argv[i];
		const value = argv[i + 1];
		if (flag === "--free") {
			const n = Number(value);
			if (!Number.isInteger(n) || n < 0) {
				throw new Error("--free must be a whole number >= 0");
			}
			options.free = n;
		} else if (flag === "--period") {
			if (!PERIODS.includes(value)) {
				throw new Error("--period must be day, week or month");
			}
			options.period = value;
		} else if (flag === "--price") {
			const n = Number(value);
			if (value === undefined || value === "" || !Number.isFinite(n) || n < 0) {
				throw new Error("--price must be a number >= 0 (USD per month)");
			}
			options.price = n;
		} else {
			throw new Error(`Unknown option ${flag}`);
		}
	}
	if (options.free !== undefined && options.period === undefined) {
		throw new Error("--free needs --period day|week|month");
	}
	if (options.period !== undefined && options.free === undefined) {
		throw new Error("--period needs --free <generations>");
	}
	return options;
}

const usd = (n) => `$${n.toFixed(4)}`;

/** The report as text. */
export function formatReport(rows, options) {
	const lines = [
		"AI usage report (cloud generations, UTC periods)",
		`All costs are an ESTIMATE in USD. ${CLOUD_AI_PRICE_NOTE}.`,
		`Generations: ${rows.length}`,
		"",
	];
	let unpriced = 0;
	for (const period of PERIODS) {
		const table = aggregate(rows, period);
		unpriced = table.reduce((sum, r) => sum + r.unpriced, 0);
		lines.push(`Per ${period} and user`);
		lines.push("period\tuser\tgenerations\ttokens\tcost (USD, estimate)");
		for (const r of table) {
			lines.push(
				`${r.period}\t${r.user}\t${r.generations}\t${r.totalTokens}\t${usd(r.cost)}`,
			);
		}
		lines.push("");
	}
	lines.push(
		"Per model (deleted accounts are not counted as users)",
		"model\tgenerations\tusers\ttokens\tcost (USD, estimate)",
	);
	for (const r of byModel(rows)) {
		lines.push(
			`${r.model}\t${r.generations}\t${r.users}\t${r.totalTokens}\t${usd(r.cost)}${r.unpriced > 0 ? ` (${r.unpriced} unpriced: cost incomplete)` : ""}`,
		);
	}
	lines.push("");
	if (unpriced > 0) {
		lines.push(
			`${unpriced} generations used a model without a price: their tokens are counted, their cost is not.`,
			"",
		);
	}
	if (options.free !== undefined) {
		const f = freeQuota(rows, { period: options.period, free: options.free });
		lines.push(
			`What if: ${f.free} free generations per user per ${f.period}`,
			`  user-${f.period}s with usage: ${f.userPeriods} (deleted accounts excluded)`,
			`  free generations: ${f.freeGenerations}, estimated cost on us: ${usd(f.freeCost)}`,
			`  average cost per user-${f.period}: ${usd(f.costPerUserPeriod)}`,
			`  beyond the quota: ${f.beyondFreeGenerations} generations, ${usd(f.beyondFreeCost)}`,
			"",
		);
	}
	if (options.price !== undefined) {
		const s = subscription(rows, { price: options.price });
		lines.push(
			`What if: monthly subscription of ${usd(s.price)} USD (deleted accounts excluded)`,
			"user\tmonths\tavg monthly cost\tavg monthly margin",
		);
		for (const u of s.users) {
			lines.push(
				`${u.user}\t${u.months}\t${usd(u.avgMonthlyCost)}\t${usd(u.avgMonthlyMargin)}`,
			);
		}
		lines.push(
			`  user-months: ${s.userMonths}, estimated cost ${usd(s.totalCost)}, margin ${usd(s.totalMargin)}`,
			"",
		);
	}
	return lines.join("\n");
}
