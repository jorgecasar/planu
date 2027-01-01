import { createContext } from "@lit/context";

/** What the callable `reportProblem` takes; the account travels with the call. */
export type ReportProblemPayload = {
	browser: string;
	screenSize: string;
	language: string;
} & (
	| {
			type: "problem";
			answers: { action: string; actual: string; expected: string };
	  }
	| {
			type: "idea";
			answers: { goal: string; reason: string; done?: string };
	  }
);

export type ReportProblemResult = { kind: "ok" } | { kind: "limit-reached" };

export interface ReportProblemPort {
	/** Rejects on anything but success or the daily limit. */
	send(payload: ReportProblemPayload): Promise<ReportProblemResult>;
}

/** `Symbol.for`: the same key even if the module is loaded under two URLs. */
export const reportProblemContext = createContext<
	ReportProblemPort | undefined
>(Symbol.for("planu-report-problem"));
