import { expect, test } from "vitest";
import {
	type AccountExportSource,
	buildAccountExport,
} from "./account-export.js";

const NOW = new Date("2026-12-31T10:00:00.000Z");

type ReportSource = {
	issueNumber: number;
	date: Date;
	type: string;
	status: string;
	comment: string;
};

type SourceWithReports = AccountExportSource & { reports?: ReportSource[] };
type ExportReport = {
	issueNumber: number;
	date: string;
	type: string;
	status: string;
	comment: string;
};
type ExportWithReports = ReturnType<typeof buildAccountExport> & {
	reports?: ExportReport[];
};

const source = (over: Partial<SourceWithReports> = {}): SourceWithReports => ({
	uid: "me",
	email: "me@example.com",
	displayName: "Me",
	profile: { displayName: "Me", photoURL: "" },
	directoryEntry: { displayName: "Me", photoURL: "" },
	events: [],
	sentInvites: [],
	receivedInvites: [],
	notificationSettings: null,
	eventReminders: [],
	...over,
});

test("the export includes every report with issue number, date, type, status and comment", () => {
	const out = buildAccountExport(
		source({
			reports: [
				{
					issueNumber: 101,
					date: new Date("2026-12-01T08:30:00.000Z"),
					type: "problem",
					status: "open",
					comment: "MARKER_HU1572_COMMENT_A",
				},
				{
					issueNumber: 202,
					date: new Date("2026-12-15T12:00:00.000Z"),
					type: "suggestion",
					status: "closed",
					comment: "MARKER_HU1572_COMMENT_B",
				},
			],
		}),
		NOW,
	) as ExportWithReports;

	expect(out.reports).toEqual([
		{
			issueNumber: 101,
			date: "2026-12-01T08:30:00.000Z",
			type: "problem",
			status: "open",
			comment: "MARKER_HU1572_COMMENT_A",
		},
		{
			issueNumber: 202,
			date: "2026-12-15T12:00:00.000Z",
			type: "suggestion",
			status: "closed",
			comment: "MARKER_HU1572_COMMENT_B",
		},
	]);
});

test("a report without comment is exported with an empty comment, and an account without reports gets an empty list", () => {
	const withEmptyComment = buildAccountExport(
		source({
			reports: [
				{
					issueNumber: 303,
					date: new Date("2026-12-20T09:00:00.000Z"),
					type: "problem",
					status: "open",
					comment: "",
				},
			],
		}),
		NOW,
	) as ExportWithReports;
	const withNoReports = buildAccountExport(source(), NOW) as ExportWithReports;

	expect(withEmptyComment.reports).toEqual([
		{
			issueNumber: 303,
			date: "2026-12-20T09:00:00.000Z",
			type: "problem",
			status: "open",
			comment: "",
		},
	]);
	expect(withNoReports.reports).toEqual([]);
});
