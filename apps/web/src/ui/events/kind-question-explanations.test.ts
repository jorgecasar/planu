import { ContextProvider } from "@lit/context";
import { afterEach, expect, test } from "vitest";
import {
	eventRepositoryContext,
	userContext,
} from "../../application/context.js";
import type { EventRepositoryPort } from "../../application/ports/event-repository.js";
import type { SessionUser } from "../../application/ports/session.js";
import type { StoredEvent } from "../../domain/event.js";
import "./event-page.js";
import type { PlanuEventPage } from "./event-page.js";

afterEach(() => document.body.replaceChildren());

const event = (overrides: Partial<StoredEvent> = {}): StoredEvent => ({
	id: "e1",
	title: "Festival de verano",
	description: "MARKER_DESCRIPTION_KIND_EXPLANATIONS",
	location: "Recinto ferial",
	startDate: new Date(2030, 6, 7),
	endDate: new Date(2030, 6, 10),
	imageUrl: "",
	infoUrl: "https://example.com/info",
	userId: "ana",
	memberIds: ["ana"],
	roles: {},
	allDay: true,
	isPublic: false,
	tags: ["música"],
	createdAt: null,
	...overrides,
});

async function mount(stored: StoredEvent = event()) {
	const host = document.createElement("div");
	new ContextProvider(host, {
		context: userContext,
		initialValue: {
			uid: "ana",
			emailVerified: true,
		} as SessionUser,
	});
	new ContextProvider(host, {
		context: eventRepositoryContext,
		initialValue: { update: async () => {} } as unknown as EventRepositoryPort,
	});
	document.body.append(host);
	const page = document.createElement("planu-event-page");
	page.event = stored;
	host.append(page);
	await page.updateComplete;
	return page;
}

type Question = HTMLElement & { updateComplete?: Promise<unknown> };

const question = (page: PlanuEventPage) =>
	page.shadowRoot?.querySelector<Question>("planu-kind-question") ?? null;

const answer = (page: PlanuEventPage, kind: "multiDay" | "window") =>
	question(page)?.shadowRoot?.querySelector<HTMLElement>(
		`[data-kind="${kind}"]`,
	) ?? null;

async function settle(
	page: PlanuEventPage,
	done: () => boolean,
	attempts = 200,
): Promise<void> {
	for (let attempt = 0; attempt < attempts && !done(); attempt++) {
		await page.updateComplete;
		await question(page)?.updateComplete;
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
}

const explanationFor = (page: PlanuEventPage, kind: "multiDay" | "window") => {
	const button = answer(page, kind);
	const describedBy = button?.getAttribute("aria-describedby") ?? "";
	const root = question(page)?.shadowRoot;
	if (!button || !describedBy || !root) return null;
	return root.getElementById(describedBy);
};

const isVisibleWithoutClick = (element: HTMLElement | null): boolean => {
	if (!element) return false;
	if (element.hidden) return false;
	if (element.getAttribute("aria-hidden") === "true") return false;
	return (element.textContent?.trim().length ?? 0) > 0;
};

test.each([
	{
		kind: "multiDay" as const,
		label: "Lasts all those days",
		explanation:
			"It takes up every day from start to end, with no day to choose.",
	},
	{
		kind: "window" as const,
		label: "Any day in the period",
		explanation:
			"You go one of those days: you can choose which and add opening hours.",
	},
])(
	"the $kind answer explains its effect before being chosen",
	async ({ kind, label, explanation }) => {
		const page = await mount();
		await settle(page, () => answer(page, kind) !== null);

		const button = answer(page, kind);
		const describedBy = button?.getAttribute("aria-describedby") ?? "";
		const explanationElement = explanationFor(page, kind);

		expect(button?.textContent?.trim()).toBe(label);
		expect(describedBy).not.toBe("");
		expect(explanationElement?.textContent?.trim()).toBe(explanation);
		expect(isVisibleWithoutClick(explanationElement)).toBe(true);
	},
);
