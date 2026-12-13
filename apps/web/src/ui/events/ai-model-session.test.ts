import { expect, test, vi } from "vitest";
import type { AiModelPort } from "../../application/ports/ai-model.js";
import type { SessionUser } from "../../application/ports/session.js";
import type { ModelLike, TokenClaims } from "./ai-model-session.js";
import {
	claimsOf,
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

test("un fallo al leer el claim de premium no rompe la resolución del modo", async () => {
	vi.stubEnv("VITE_AI_CLOUD_FALLBACK", "true");
	try {
		const model = fakeModel();
		const claims: TokenClaims = {
			getIdTokenResult: async () => {
				throw new Error("token caducado");
			},
		};
		const session = createAiModelSession({
			getUser: () => claims,
			buildModel: async () => model,
		});

		await expect(session.generate([{ text: "x" }])).resolves.toMatchObject({
			text: "{}",
		});
	} finally {
		vi.unstubAllEnvs();
	}
});

test("sin la nube abierta, no se llega ni a mirar el claim de premium", async () => {
	const model = fakeModel();
	const getIdTokenResult = vi.fn();
	const session = createAiModelSession({
		getUser: () => ({ getIdTokenResult }),
		buildModel: async () => model,
	});

	await session.generate([{ text: "x" }]);

	expect(getIdTokenResult).not.toHaveBeenCalled();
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
	vi.stubEnv("VITE_AI_CLOUD_FALLBACK", "true");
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

		expect(getIdTokenResult).toHaveBeenCalledTimes(1);
	} finally {
		vi.unstubAllEnvs();
	}
});

const cloudResponse = {
	text: () => "{}",
	inferenceSource: "in_cloud",
	usageMetadata: {
		promptTokenCount: 10,
		candidatesTokenCount: 5,
		totalTokenCount: 15,
	},
};

test("reports the usage of a cloud generation", async () => {
	const onUsage = vi.fn();
	const session = createAiModelSession({
		...baseOptions(async () =>
			fakeModel({ generateContent: async () => ({ response: cloudResponse }) }),
		),
		onUsage,
	});

	await session.generate([{ text: "hola" }]);

	expect(onUsage).toHaveBeenCalledWith(
		expect.objectContaining({
			model: "gemini-2.5-flash-lite",
			promptTokenCount: 10,
			candidatesTokenCount: 5,
			totalTokenCount: 15,
			durationMs: expect.any(Number),
		}),
		undefined,
	);
});

test("does not report an on-device generation", async () => {
	const onUsage = vi.fn();
	const session = createAiModelSession({
		...baseOptions(async () => fakeModel()),
		onUsage,
	});

	await session.generate([{ text: "hola" }]);

	expect(onUsage).not.toHaveBeenCalled();
});

test("a failing or rejecting usage report never breaks the generation", async () => {
	const generate = async () => ({ response: cloudResponse });
	for (const onUsage of [
		() => {
			throw new Error("boom");
		},
		async () => {
			throw new Error("boom");
		},
	]) {
		const session = createAiModelSession({
			...baseOptions(async () => fakeModel({ generateContent: generate })),
			onUsage,
		});
		await expect(session.generate([{ text: "hola" }])).resolves.toMatchObject({
			source: "in_cloud",
		});
	}
});

test("the port session records cloud usage under the user's uid", async () => {
	const record = vi.fn(async () => {});
	const session = createPortModelSession({
		getAiModel: () => ({
			build: async () =>
				fakeModel({
					generateContent: async () => ({ response: cloudResponse }),
				}),
		}),
		getUser: () => ({ uid: "u1" }) as SessionUser,
		request: { inputs: ["text"], responseConstraint: {} },
		onInferenceMode: () => {},
		getAiUsage: () => ({ record }),
	});

	await session.generate([{ text: "hola" }]);

	expect(record).toHaveBeenCalledWith(
		expect.objectContaining({ userId: "u1", totalTokenCount: 15 }),
	);
});

test("the port session does not fail when recording rejects", async () => {
	const session = createPortModelSession({
		getAiModel: () => ({
			build: async () =>
				fakeModel({
					generateContent: async () => ({ response: cloudResponse }),
				}),
		}),
		getUser: () => ({ uid: "u1" }) as SessionUser,
		request: { inputs: ["text"], responseConstraint: {} },
		onInferenceMode: () => {},
		getAiUsage: () => ({
			record: async () => {
				throw new Error("denied");
			},
		}),
	});

	await expect(session.generate([{ text: "x" }])).resolves.toMatchObject({
		source: "in_cloud",
	});
});

test("the usage is recorded for the user who started the generation, not whoever is signed in when it ends", async () => {
	const record = vi.fn(async () => {});
	let current = { uid: "u1" } as SessionUser;
	const session = createPortModelSession({
		getAiModel: () => ({
			build: async () =>
				fakeModel({
					generateContent: async () => {
						// The account changes while the request is in flight.
						current = { uid: "u2" } as SessionUser;
						return { response: cloudResponse };
					},
				}),
		}),
		getUser: () => current,
		request: { inputs: ["text"], responseConstraint: {} },
		onInferenceMode: () => {},
		getAiUsage: () => ({ record }),
	});

	await session.generate([{ text: "hola" }]);

	expect(record).toHaveBeenCalledWith(
		expect.objectContaining({ userId: "u1" }),
	);
	expect(record).not.toHaveBeenCalledWith(
		expect.objectContaining({ userId: "u2" }),
	);
});
