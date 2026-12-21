import { describe, expect, test } from "vitest";
import {
	afterInstall,
	currentOffer,
	INSTALL_SNOOZE_MS,
	installState,
	MANIFEST_VERSION,
	parseInstallMemory,
	platformOf,
	REINSTALL_GRACE_MS,
	reinstallDue,
	reinstalled,
	serializeInstallMemory,
	shouldInvite,
	trackManifest,
} from "./install-state.js";

const DAY = 24 * 60 * 60 * 1000;

describe("installState", () => {
	test("en modo standalone está instalada, aunque el navegador ofrezca instalar", () => {
		expect(
			installState({ standalone: true, ios: false, promptReady: true }),
		).toBe("installed");
		expect(
			installState({ standalone: true, ios: true, promptReady: false }),
		).toBe("installed");
	});

	test("con el evento de instalación guardado se puede instalar", () => {
		expect(
			installState({ standalone: false, ios: false, promptReady: true }),
		).toBe("installable");
	});

	test("en iOS sin standalone sólo caben los pasos a mano", () => {
		expect(
			installState({ standalone: false, ios: true, promptReady: false }),
		).toBe("ios-manual");
	});

	test("sin evento ni iOS (Firefox de escritorio) no hay nada que ofrecer", () => {
		expect(
			installState({ standalone: false, ios: false, promptReady: false }),
		).toBe("not-installable");
	});
});

describe("platformOf", () => {
	test("reconoce iPhone, iPad (también el que se presenta como Mac) y Android", () => {
		expect(platformOf("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)", 5)).toBe(
			"ios",
		);
		expect(platformOf("Mozilla/5.0 (iPad; CPU OS 16_0)", 5)).toBe("ios");
		expect(platformOf("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)", 5)).toBe(
			"ios",
		);
		expect(platformOf("Mozilla/5.0 (Linux; Android 14; Pixel 8)", 5)).toBe(
			"android",
		);
	});

	test("un Mac sin pantalla táctil o un PC son «other»", () => {
		expect(platformOf("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)", 0)).toBe(
			"other",
		);
		expect(platformOf("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", 0)).toBe(
			"other",
		);
	});
});

describe("shouldInvite", () => {
	const now = 100 * DAY;

	test("invita si se puede instalar o en iOS, y nada más", () => {
		expect(shouldInvite("installable", {}, now)).toBe(true);
		expect(shouldInvite("ios-manual", {}, now)).toBe(true);
		expect(shouldInvite("installed", {}, now)).toBe(false);
		expect(shouldInvite("not-installable", {}, now)).toBe(false);
	});

	test("cerrada, calla 14 días y vuelve después", () => {
		expect(INSTALL_SNOOZE_MS).toBe(14 * DAY);
		expect(
			shouldInvite("installable", { dismissedAt: now - 13 * DAY }, now),
		).toBe(false);
		expect(
			shouldInvite("installable", { dismissedAt: now - 14 * DAY }, now),
		).toBe(true);
	});

	test("tras instalar no vuelve a invitar nunca", () => {
		expect(shouldInvite("installable", { installed: true }, now)).toBe(false);
		expect(shouldInvite("ios-manual", { installed: true }, now)).toBe(false);
	});
});

describe("versión del manifiesto", () => {
	const now = 100 * DAY;

	test("la app instalada recuerda la primera versión que ve", () => {
		expect(trackManifest({}, 3, now)).toEqual({ seen: 3 });
		expect(trackManifest({ seen: 3 }, 3, now)).toEqual({ seen: 3 });
	});

	test("si la servida difiere, apunta desde cuándo y no lo mueve después", () => {
		const first = trackManifest({ seen: 2 }, 3, now);
		expect(first).toEqual({ seen: 2, since: now });
		expect(trackManifest(first, 3, now + DAY)).toEqual(first);
	});

	test("si vuelven a coincidir, olvida desde cuándo", () => {
		expect(trackManifest({ seen: 3, since: now }, 3, now + DAY)).toEqual({
			seen: 3,
		});
	});

	test("avisa de reinstalar a los 3 días de diferencia, no antes", () => {
		expect(REINSTALL_GRACE_MS).toBe(3 * DAY);
		const memory = { seen: 2, since: now };
		expect(reinstallDue(memory, 3, now + 2 * DAY)).toBe(false);
		expect(reinstallDue(memory, 3, now + 3 * DAY)).toBe(true);
		expect(reinstallDue({ seen: 3 }, 3, now + 30 * DAY)).toBe(false);
		expect(reinstallDue({}, 3, now)).toBe(false);
	});

	test("cerrado el aviso, calla 14 días", () => {
		const memory = {
			seen: 2,
			since: now,
			reinstallDismissedAt: now + 3 * DAY,
		};
		expect(reinstallDue(memory, 3, now + 10 * DAY)).toBe(false);
		expect(reinstallDue(memory, 3, now + 17 * DAY)).toBe(true);
	});

	test("al instalar se da por vista la versión servida y no se invita más", () => {
		expect(afterInstall({ seen: 1, since: now, dismissedAt: now }, 3)).toEqual({
			seen: 3,
			installed: true,
			dismissedAt: now,
		});
	});

	test("reinstalada a mano, se da por vista la servida y se olvida el aviso", () => {
		expect(
			reinstalled({ seen: 1, since: now, reinstallDismissedAt: now }, 3),
		).toEqual({ seen: 3 });
	});

	test("la versión que lleva el código es un entero positivo", () => {
		expect(Number.isInteger(MANIFEST_VERSION)).toBe(true);
		expect(MANIFEST_VERSION).toBeGreaterThan(0);
	});
});

describe("memoria guardada", () => {
	test("ida y vuelta sin perder nada", () => {
		const memory = {
			dismissedAt: 5,
			installed: true,
			seen: 2,
			since: 7,
			reinstallDismissedAt: 9,
		};
		expect(parseInstallMemory(serializeInstallMemory(memory))).toEqual(memory);
	});

	test("lo que no se entiende se ignora en vez de romper", () => {
		expect(parseInstallMemory(null)).toEqual({});
		expect(parseInstallMemory("{no es json")).toEqual({});
		expect(parseInstallMemory("[]")).toEqual({});
		expect(
			parseInstallMemory('{"dismissedAt":"ayer","installed":1,"seen":2}'),
		).toEqual({ seen: 2 });
	});
});

describe("currentOffer", () => {
	const now = 100 * DAY;

	test("invitación con botón, con los pasos de iOS, o nada", () => {
		expect(currentOffer("installable", {}, 3, now)).toBe("invite");
		expect(currentOffer("ios-manual", {}, 3, now)).toBe("ios-steps");
		expect(currentOffer("not-installable", {}, 3, now)).toBeUndefined();
		expect(
			currentOffer("installable", { dismissedAt: now }, 3, now),
		).toBeUndefined();
	});

	test("en la app instalada sólo el aviso de reinstalar, cuando toca", () => {
		expect(currentOffer("installed", { seen: 3 }, 3, now)).toBeUndefined();
		expect(
			currentOffer("installed", { seen: 2, since: now - 3 * DAY }, 3, now),
		).toBe("reinstall");
	});
});
