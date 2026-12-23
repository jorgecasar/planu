import { LitElement } from "lit";
import { afterEach, expect, test, vi } from "vitest";
import type { SessionUser } from "../../application/ports/session.js";
import type {
	ReceivedInvite,
	SharingPort,
} from "../../application/ports/sharing.js";
import { ReceivedInvitesController } from "./received-invites-controller.js";

const USER = { uid: "u1" } as SessionUser;

class Host extends LitElement {
	sharing: SharingPort | undefined;
	user: SessionUser | null | undefined;
	seen: (ReceivedInvite[] | undefined)[] = [];

	constructor() {
		super();
		new ReceivedInvitesController(
			this,
			() => [this.sharing, this.user],
			(invites) => this.seen.push(invites),
		);
	}
}
customElements.define("test-received-invites-host", Host);

function port() {
	const stop = vi.fn();
	let push: (invites: ReceivedInvite[]) => void = () => {};
	const watchReceivedInvites = vi.fn(
		(_uid: string, next: (invites: ReceivedInvite[]) => void) => {
			push = next;
			return stop;
		},
	);
	return {
		sharing: { watchReceivedInvites } as unknown as SharingPort,
		watchReceivedInvites,
		stop,
		push: (invites: ReceivedInvite[]) => push(invites),
	};
}

async function mount(sharing: SharingPort | undefined, user = USER) {
	const el = document.createElement("test-received-invites-host") as Host;
	Object.assign(el, { sharing, user });
	document.body.append(el);
	await el.updateComplete;
	return el;
}

afterEach(() => document.body.replaceChildren());

test("sin puerto o sin sesión no escucha y dice que no sabe nada", async () => {
	const el = await mount(undefined);
	expect(el.seen).toEqual([undefined]);

	const fake = port();
	const anonymous = await mount(fake.sharing, null as unknown as SessionUser);
	expect(fake.watchReceivedInvites).not.toHaveBeenCalled();
	expect(anonymous.seen).toEqual([undefined]);
});

test("escucha las de la cuenta y pasa cada respuesta tal cual", async () => {
	const fake = port();
	const el = await mount(fake.sharing);
	expect(fake.watchReceivedInvites).toHaveBeenCalledWith(
		"u1",
		expect.any(Function),
	);

	fake.push([]);
	expect(el.seen.at(-1)).toEqual([]);
});

test("no vuelve a escuchar en cada actualización, sólo al cambiar de cuenta", async () => {
	const fake = port();
	const el = await mount(fake.sharing);
	el.requestUpdate();
	await el.updateComplete;
	expect(fake.watchReceivedInvites).toHaveBeenCalledTimes(1);

	el.user = { uid: "u2" } as SessionUser;
	el.requestUpdate();
	await el.updateComplete;
	expect(fake.stop).toHaveBeenCalledOnce();
	expect(fake.watchReceivedInvites).toHaveBeenLastCalledWith(
		"u2",
		expect.any(Function),
	);
});

test("al salir de la página deja de escuchar, y al volver escucha otra vez", async () => {
	const fake = port();
	const el = await mount(fake.sharing);

	el.remove();
	expect(fake.stop).toHaveBeenCalledOnce();
	expect(el.seen.at(-1)).toBeUndefined();

	document.body.append(el);
	await el.updateComplete;
	expect(fake.watchReceivedInvites).toHaveBeenCalledTimes(2);
});
