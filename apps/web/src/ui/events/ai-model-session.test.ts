import { expect, test, vi } from "vitest";
import type {
	AiModelPort,
	EventPart,
} from "../../application/ports/ai-model.js";
import type { CloudAiPort } from "../../application/ports/cloud-ai.js";
import type { SessionUser } from "../../application/ports/session.js";
import type { ModelAvailability } from "../../domain/ai-availability.js";
import type { ModelLike, TokenClaims } from "./ai-model-session.js";
import {
	claimsOf,
	cloudReachable,
	createAiModelSession,
	createPortModelSession,
} from "./ai-model-session.js";

/** A fake model: there is no SDK to simulate, only the shape the session uses. */
function fakeModel(
	overrides: Partial<{
		generateContent: ModelLike["generateContent"];
		initializeDeviceModel: ModelLike["initializeDeviceModel"];
	}> = {},
): ModelLike {
	return {
		initializeDeviceModel: vi.fn(
			overrides.initializeDeviceModel ?? (async () => {}),
		),
		generateContent: vi.fn(
			overrides.generateContent ??
				(async () => ({
					response: { text: () => "{}", inferenceSource: "on_device" },
				})),
		),
	};
}

const baseOptions = (buildModel: (mode: string) => Promise<ModelLike>) => ({
	getUser: () => null,
	buildModel,
});

test("genera a partir de las partes y devuelve dónde se resolvió", async () => {
	const model = fakeModel({
		generateContent: async () => ({
			response: {
				text: () => '{"title":"Cena"}',
				inferenceSource: "on_device",
			},
		}),
	});
	const session = createAiModelSession(baseOptions(async () => model));

	const result = await session.generate([{ text: "hola" }]);

	expect(result.text).toBe('{"title":"Cena"}');
	expect(result.source).toBe("on_device");
	expect(model.generateContent).toHaveBeenCalledWith({
		contents: [{ role: "user", parts: [{ text: "hola" }] }],
	});
});

test("el modelo se construye una sola vez, no una por llamada", async () => {
	const model = fakeModel();
	const buildModel = vi.fn(async () => model);
	const session = createAiModelSession(baseOptions(buildModel));

	await session.generate([{ text: "uno" }]);
	await session.generate([{ text: "dos" }]);
	await session.warmUp(() => {});

	expect(buildModel).toHaveBeenCalledTimes(1);
});

test("un fallo al construir el modelo no envenena la sesión entera", async () => {
	// The bug that slipped through in T23: a memoised rejection left the AI
	// dead until the page was reloaded, even if the cause was transient.
	let intentos = 0;
	const model = fakeModel();
	const buildModel = async () => {
		intentos++;
		if (intentos === 1) throw new Error("red floja");
		return model;
	};
	const session = createAiModelSession(baseOptions(buildModel));

	await expect(session.generate([{ text: "x" }])).rejects.toThrow("red floja");
	// The second attempt, with the network recovered, does generate.
	await expect(session.generate([{ text: "x" }])).resolves.toMatchObject({
		text: "{}",
	});
	expect(intentos).toBe(2);
});

test("un fallo al descargar el modelo no impide reintentar el calentamiento", async () => {
	let intentos = 0;
	const model = fakeModel({
		initializeDeviceModel: async () => {
			intentos++;
			if (intentos === 1) throw new Error("descarga interrumpida");
		},
	});
	const session = createAiModelSession(baseOptions(async () => model));

	await expect(session.warmUp(() => {})).rejects.toThrow(
		"descarga interrumpida",
	);
	await expect(session.warmUp(() => {})).resolves.toBeUndefined();
	expect(intentos).toBe(2);
});

test("warmUp llamado dos veces a la vez sólo descarga una", async () => {
	const model = fakeModel();
	const session = createAiModelSession(baseOptions(async () => model));

	await Promise.all([session.warmUp(() => {}), session.warmUp(() => {})]);

	expect(model.initializeDeviceModel).toHaveBeenCalledTimes(1);
});

test("el progreso de descarga llega como porcentaje, no como fracción", async () => {
	const vistos: number[] = [];
	const model = fakeModel({
		initializeDeviceModel: async (onProgress) => {
			onProgress(0.5);
		},
	});
	const session = createAiModelSession(baseOptions(async () => model));

	await session.warmUp((percent) => vistos.push(percent));

	expect(vistos).toEqual([50]);
});

test("se avisa del modo de inferencia resuelto", async () => {
	const model = fakeModel();
	let visto: string | undefined;

	const session = createAiModelSession({
		...baseOptions(async () => model),
		onInferenceMode: (mode) => {
			visto = mode;
		},
	});

	await session.generate([{ text: "x" }]);

	// The lock in ai-policy forces this mode today; what matters is that
	// whatever was actually resolved gets reported, not guessed at in the
	// template.
	expect(visto).toBe("only_on_device");
});

test("el modo resuelto es el que recibe quien construye el modelo", async () => {
	const model = fakeModel();
	let recibido: string | undefined;

	const session = createAiModelSession({
		getUser: () => null,
		buildModel: async (mode) => {
			recibido = mode;
			return model;
		},
	});

	await session.generate([{ text: "x" }]);

	expect(recibido).toBe("only_on_device");
});

test("premium never changes the SDK mode: the SDK is always on the device", async () => {
	let recibido: string | undefined;
	const session = createAiModelSession({
		getUser: () => premiumUser,
		buildModel: async (mode) => {
			recibido = mode;
			return fakeModel();
		},
	});

	await session.generate([{ text: "x" }]);

	expect(recibido).toBe("only_on_device");
});

// --- Cloud: last resort ------------------------------------------------------

const premiumUser: TokenClaims = {
	getIdTokenResult: async () => ({ claims: { premium: true } }),
};

const cloudAnswer = {
	text: '{"title":"Cena"}',
	usage: {
		model: "gemini-2.5-flash-lite",
		promptTokenCount: 1,
		candidatesTokenCount: 2,
		totalTokenCount: 3,
	},
};

function cloudSetup(
	over: {
		user?: TokenClaims | null;
		availability?: ModelAvailability | undefined;
		cloud?: boolean;
	} = {},
) {
	const generate = vi.fn(async (_input: unknown) => cloudAnswer);
	const buildModel = vi.fn(async () => fakeModel());
	const onRoute = vi.fn();
	const prepareParts = vi.fn(async (parts: EventPart[]) => parts);
	const session = createAiModelSession({
		getUser: () => ("user" in over ? (over.user ?? null) : premiumUser),
		buildModel,
		...(over.cloud === false ? {} : { cloud: { generate } }),
		checkAvailability: async () =>
			"availability" in over ? over.availability : "unavailable",
		prepareParts,
		responseSchema: { type: "object" },
		onRoute,
	});
	return { session, generate, buildModel, onRoute, prepareParts };
}

test("a premium account whose device has no built-in AI uses the cloud", async () => {
	const { session, generate, buildModel, onRoute } = cloudSetup();

	const result = await session.generate([{ text: "hola" }]);

	expect(result).toEqual({
		text: cloudAnswer.text,
		source: "in_cloud",
		usage: cloudAnswer.usage,
	});
	expect(generate).toHaveBeenCalledWith({
		parts: [{ text: "hola" }],
		responseSchema: { type: "object" },
	});
	expect(buildModel).not.toHaveBeenCalled();
	expect(onRoute).toHaveBeenCalledWith("in_cloud");
});

test("a browser without the API at all counts as unavailable", async () => {
	const { session, generate } = cloudSetup({ availability: undefined });
	await session.generate([{ text: "x" }]);
	expect(generate).toHaveBeenCalled();
});

test("on-device first: when the device can do it, the cloud is never called", async () => {
	for (const availability of [
		"available",
		"downloadable",
		"downloading",
	] as const) {
		const { session, generate, buildModel, onRoute } = cloudSetup({
			availability,
		});

		const result = await session.generate([{ text: "x" }]);

		expect(result.source).toBe("on_device");
		expect(generate).not.toHaveBeenCalled();
		expect(buildModel).toHaveBeenCalled();
		expect(onRoute).toHaveBeenCalledWith("on_device");
	}
});

test("without the premium claim the cloud is not called, and the device is tried", async () => {
	for (const user of [
		null,
		{ getIdTokenResult: async () => ({ claims: {} }) },
		{ getIdTokenResult: async () => ({ claims: { premium: "true" } }) },
		{
			getIdTokenResult: async () => {
				throw new Error("token caducado");
			},
		},
	]) {
		const { session, generate, buildModel } = cloudSetup({ user });

		await session.generate([{ text: "x" }]);

		expect(generate).not.toHaveBeenCalled();
		expect(buildModel).toHaveBeenCalled();
	}
});

test("without a cloud port there is no cloud, whoever asks", async () => {
	const { session, buildModel } = cloudSetup({ cloud: false });
	await session.generate([{ text: "x" }]);
	expect(buildModel).toHaveBeenCalled();
});

test("images are prepared (shrunk) before they reach the cloud, and only then", async () => {
	const { session, generate, prepareParts } = cloudSetup();
	const big = [{ inlineData: { mimeType: "image/png", data: "BIG" } }];
	const small = [{ inlineData: { mimeType: "image/jpeg", data: "S" } }];
	prepareParts.mockResolvedValue(small);

	await session.generate(big);

	expect(prepareParts).toHaveBeenCalledWith(big);
	expect(generate).toHaveBeenCalledWith(
		expect.objectContaining({ parts: small }),
	);
});

test("if preparing the images fails nothing is sent", async () => {
	const { session, generate, prepareParts } = cloudSetup();
	prepareParts.mockRejectedValue(new Error("bad image"));

	await expect(session.generate([{ text: "x" }])).rejects.toThrow("bad image");
	expect(generate).not.toHaveBeenCalled();
});

test("a cloud failure reaches the caller, with no silent retry", async () => {
	const { session, generate } = cloudSetup();
	generate.mockRejectedValue(new Error("resource-exhausted"));

	await expect(session.generate([{ text: "x" }])).rejects.toThrow(
		"resource-exhausted",
	);
	expect(generate).toHaveBeenCalledTimes(1);
});

test("warming up does not download the on-device model when the cloud will answer", async () => {
	const { session, buildModel } = cloudSetup();

	await session.warmUp(() => {});

	expect(buildModel).not.toHaveBeenCalled();
});

// --- Wired to the ports -----------------------------------------------------

const request = { inputs: ["text" as const], responseConstraint: {} };

const someone: SessionUser = {
	uid: "u1",
	email: null,
	displayName: null,
	photoURL: null,
	emailVerified: true,
	provider: "unknown",
};

test("sin usuario o sin getIdTokenResult no hay claims que leer", () => {
	expect(claimsOf(undefined)).toBeNull();
	expect(claimsOf(null)).toBeNull();
	expect(claimsOf(someone)).toBeNull();

	const getIdTokenResult = async () => ({ claims: {} });
	expect(claimsOf({ ...someone, getIdTokenResult })).toEqual({
		getIdTokenResult,
	});
});

test("el puerto recibe el modo resuelto y la petición tal cual", async () => {
	const build = vi.fn(async () => fakeModel());
	const onInferenceMode = vi.fn();
	const session = createPortModelSession({
		getAiModel: () => ({ build }) satisfies AiModelPort,
		getUser: () => null,
		request,
		onInferenceMode,
	});

	await session.generate([{ text: "x" }]);

	expect(build).toHaveBeenCalledWith({ mode: "only_on_device", ...request });
	expect(onInferenceMode).toHaveBeenCalledWith("only_on_device");
});

test("puerto y usuario se leen al construir, no al crear la sesión", async () => {
	try {
		let aiModel: AiModelPort | undefined;
		const getIdTokenResult = vi.fn(async () => ({ claims: {} }));
		let user: SessionUser | null = null;
		const session = createPortModelSession({
			getAiModel: () => aiModel,
			getUser: () => user,
			request,
			onInferenceMode: () => {},
		});

		// Without the port the build fails, and the failure isn't memoised.
		await expect(session.generate([{ text: "x" }])).rejects.toThrow(
			"AiModelPort not provided",
		);

		aiModel = { build: async () => fakeModel() };
		user = { ...someone, getIdTokenResult };
		await session.generate([{ text: "x" }]);

		// No cloud port in this session: nothing to authorise, no claim read.
		expect(getIdTokenResult).not.toHaveBeenCalled();
	} finally {
		vi.unstubAllEnvs();
	}
});

test("if the cloud port is not there, it falls back to the device instead of failing", async () => {
	const build = vi.fn(async () => fakeModel());
	const onRoute = vi.fn();
	const session = createPortModelSession({
		getAiModel: () => ({ build }),
		getUser: () =>
			({
				...someone,
				getIdTokenResult: premiumUser.getIdTokenResult,
			}) as SessionUser,
		request,
		getCloudAi: () => undefined,
		checkAvailability: async () => "unavailable",
		onRoute,
	});

	const result = await session.generate([{ text: "x" }]);

	expect(result.source).toBe("on_device");
	expect(onRoute).toHaveBeenLastCalledWith("on_device");
	expect(build).toHaveBeenCalled();
});

test("the port session reaches the cloud port, read when it is needed", async () => {
	let cloud: CloudAiPort | undefined;
	const build = vi.fn(async () => fakeModel());
	const onRoute = vi.fn();
	const session = createPortModelSession({
		getAiModel: () => ({ build }),
		getUser: () =>
			({
				...someone,
				getIdTokenResult: premiumUser.getIdTokenResult,
			}) as SessionUser,
		request,
		getCloudAi: () => cloud,
		checkAvailability: async () => "unavailable",
		onRoute,
	});

	// Not provided yet: nothing is sent, the device is tried.
	await session.generate([{ text: "x" }]);
	expect(build).toHaveBeenCalledTimes(1);
	cloud = { generate: vi.fn(async () => cloudAnswer) };
	const result = await session.generate([{ text: "x" }]);

	expect(result.source).toBe("in_cloud");
	expect(onRoute).toHaveBeenLastCalledWith("in_cloud");
	expect(build).toHaveBeenCalledTimes(1);
});

test("cloudReachable needs a cloud port and exactly the premium claim", async () => {
	const withClaim = (claims: Record<string, unknown>): SessionUser => ({
		...someone,
		getIdTokenResult: async () => ({ claims }),
	});

	expect(await cloudReachable(withClaim({ premium: true }), true)).toBe(true);
	expect(await cloudReachable(withClaim({ premium: true }), false)).toBe(false);
	expect(await cloudReachable(withClaim({ premium: "true" }), true)).toBe(
		false,
	);
	expect(await cloudReachable(withClaim({}), true)).toBe(false);
	expect(await cloudReachable(someone, true)).toBe(false);
	expect(await cloudReachable(null, true)).toBe(false);
	expect(
		await cloudReachable(
			{
				...someone,
				getIdTokenResult: async () => {
					throw new Error("expired");
				},
			},
			true,
		),
	).toBe(false);
});
