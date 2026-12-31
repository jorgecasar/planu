import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "../styles/theme-planu.css";
import "../styles/fonts.css";
import { expect, test, vi } from "vitest";
import "./events-view.js";

document.documentElement.classList.add("wa-theme-planu", "wa-light");

type ViewProbe = HTMLElement & {
	updateComplete: Promise<unknown>;
	eventsSnapshot: unknown;
	user: unknown;
};
type FilterHost = HTMLElement & { updateComplete: Promise<unknown> };
type DrawerHost = HTMLElement & { open: boolean };
type CheckboxHost = HTMLElement & { updateComplete?: Promise<unknown> };

const settle = (): Promise<void> =>
	new Promise((resolve) => {
		setTimeout(resolve, 0);
	});

const stored = (
	id: string,
	uid: string,
	tags: string[],
): Record<string, unknown> => ({
	id,
	title: `Plan ${id}`,
	description: "",
	location: "",
	startDate: null,
	endDate: null,
	imageUrl: "",
	userId: uid,
	memberIds: [uid],
	roles: {},
	allDay: true,
	tags,
	createdAt: null,
});

async function mountView(
	uid: string,
	events: Record<string, unknown>[],
): Promise<ViewProbe> {
	const view = document.createElement(
		"planu-events-view",
	) as unknown as ViewProbe;
	view.eventsSnapshot = { status: "ready", events };
	view.user = { uid };
	document.body.append(view);
	await view.updateComplete;
	const filters = view.shadowRoot?.querySelector<FilterHost>(
		"planu-event-filters",
	);
	await filters?.updateComplete;
	return view;
}

async function openFiltersDrawer(view: ViewProbe): Promise<{
	filters: FilterHost;
	drawer: DrawerHost;
}> {
	const filters = view.shadowRoot?.querySelector<FilterHost>(
		"planu-event-filters",
	);
	if (!filters) throw new Error("planu-event-filters not found");
	await filters.updateComplete;
	const drawer = filters.shadowRoot?.querySelector<DrawerHost>("wa-drawer");
	if (!drawer) throw new Error("wa-drawer not found");
	const shown = new Promise((resolve) => {
		drawer.addEventListener("wa-after-show", resolve, { once: true });
	});
	filters.shadowRoot
		?.querySelector<HTMLElement>("wa-button.filters-toggle")
		?.click();
	await shown;
	await filters.updateComplete;
	return { filters, drawer };
}

async function toggleTag(
	view: ViewProbe,
	filters: FilterHost,
	tag: string,
): Promise<void> {
	const host = filters.shadowRoot?.querySelector<CheckboxHost>(
		`wa-checkbox[value="${tag}"]`,
	);
	if (!host) throw new Error(`Tag checkbox "${tag}" not found`);
	await host.updateComplete;
	host.shadowRoot?.querySelector("input")?.click();
	await settle();
	await filters.updateComplete;
	await view.updateComplete;
	await filters.updateComplete;
}

function drawerButtonByLabel(
	drawer: DrawerHost,
	label: string,
): HTMLElement | null {
	const buttons = drawer.querySelectorAll<HTMLElement>("wa-button, button");
	for (const button of buttons) {
		if (button.textContent?.replace(/\s+/g, " ").trim() === label) {
			return button;
		}
	}
	return null;
}

async function visibleCardIds(view: ViewProbe): Promise<string[]> {
	await view.updateComplete;
	const groups = view.shadowRoot?.querySelector<
		HTMLElement & { updateComplete: Promise<unknown> }
	>("planu-event-groups");
	if (!groups) return [];
	await groups.updateComplete;
	return [
		...(groups.shadowRoot?.querySelectorAll<
			HTMLElement & { event: { id: string } }
		>("planu-event-card") ?? []),
	].map((card) => card.event.id);
}

test("the filters drawer button shows «See N plans», updates live, and closes the drawer", async () => {
	const uid = "MARKER_HU1257_EN_PLURAL";
	const view = await mountView(uid, [
		stored("a", uid, ["music"]),
		stored("b", uid, ["music"]),
		stored("c", uid, ["art"]),
	]);
	try {
		const { filters, drawer } = await openFiltersDrawer(view);
		expect(drawerButtonByLabel(drawer, "See 3 plans")).not.toBeNull();

		await toggleTag(view, filters, "music");
		const seeTwo = drawerButtonByLabel(drawer, "See 2 plans");
		expect(seeTwo).not.toBeNull();
		expect(drawerButtonByLabel(drawer, "See 3 plans")).toBeNull();

		seeTwo?.click();
		await vi.waitFor(() => expect(drawer.open).toBe(false));
		expect(await visibleCardIds(view)).toEqual(["a", "b"]);
	} finally {
		view.remove();
	}
});

test("with one matching plan, the filters drawer button uses singular «See 1 plan»", async () => {
	const uid = "MARKER_HU1257_EN_SINGULAR";
	const view = await mountView(uid, [
		stored("a", uid, ["music"]),
		stored("b", uid, ["art"]),
	]);
	try {
		const { filters, drawer } = await openFiltersDrawer(view);
		await toggleTag(view, filters, "art");

		const seeOne = drawerButtonByLabel(drawer, "See 1 plan");
		expect(seeOne).not.toBeNull();
		expect(drawerButtonByLabel(drawer, "See 1 plans")).toBeNull();

		seeOne?.click();
		await vi.waitFor(() => expect(drawer.open).toBe(false));
		expect(await visibleCardIds(view)).toEqual(["b"]);
	} finally {
		view.remove();
	}
});

test("with no matching plans, the filters drawer button offers «Remove filters» and clears active filters", async () => {
	const uid = "MARKER_HU1257_EN_EMPTY";
	const view = await mountView(uid, [
		stored("a", uid, ["music"]),
		stored("b", uid, ["art"]),
	]);
	try {
		const { filters, drawer } = await openFiltersDrawer(view);
		await toggleTag(view, filters, "music");
		await toggleTag(view, filters, "art");

		const removeFilters = drawerButtonByLabel(drawer, "Remove filters");
		expect(removeFilters).not.toBeNull();
		expect(drawerButtonByLabel(drawer, "See 0 plans")).toBeNull();

		removeFilters?.click();
		await settle();
		await filters.updateComplete;
		await view.updateComplete;
		await filters.updateComplete;

		expect(await visibleCardIds(view)).toEqual(["a", "b"]);
		expect(drawerButtonByLabel(drawer, "Remove filters")).toBeNull();
		expect(drawerButtonByLabel(drawer, "See 2 plans")).not.toBeNull();
	} finally {
		view.remove();
	}
});
