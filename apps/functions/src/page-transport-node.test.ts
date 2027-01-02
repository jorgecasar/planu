import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, expect, it } from "vitest";
import { nodePageTransport } from "./page-transport-node.js";

let server: Server;
let port: number;
let seen: { host?: string | undefined; headers: IncomingHttpHeaders }[];

beforeEach(async () => {
	seen = [];
	server = createServer((req, res) => {
		seen.push({ host: req.headers.host, headers: req.headers });
		if (req.url === "/redirect") {
			res.writeHead(302, { location: "/elsewhere" }).end();
			return;
		}
		res.writeHead(200, { "content-type": "text/html" }).end("<p>hola</p>");
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	port = (server.address() as AddressInfo).port;
});

afterEach(async () => {
	await new Promise((done) => server.close(done));
});

const read = async (body: AsyncIterable<Uint8Array>) => {
	let text = "";
	for await (const chunk of body) text += new TextDecoder().decode(chunk);
	return text;
};

it("connects to the pinned address, never resolving the name itself", async () => {
	// `.invalid` never resolves: reaching the server proves the pin was used.
	const response = await nodePageTransport.get({
		url: new URL(`http://pinned.invalid:${port}/page`),
		address: { address: "127.0.0.1", family: 4 },
		headers: { "user-agent": "planu-test" },
		signal: new AbortController().signal,
	});

	expect(response.status).toBe(200);
	expect(response.headers["content-type"]).toBe("text/html");
	expect(await read(response.body)).toBe("<p>hola</p>");
	expect(seen[0]?.host).toBe(`pinned.invalid:${port}`);
	expect(seen[0]?.headers["user-agent"]).toBe("planu-test");
	expect(seen[0]?.headers.cookie).toBeUndefined();
});

it("does not follow redirects", async () => {
	const response = await nodePageTransport.get({
		url: new URL(`http://pinned.invalid:${port}/redirect`),
		address: { address: "127.0.0.1", family: 4 },
		headers: {},
		signal: new AbortController().signal,
	});
	expect(response.status).toBe(302);
	expect(response.headers["location"]).toBe("/elsewhere");
	expect(seen).toHaveLength(1);
});

it("rejects when aborted", async () => {
	const controller = new AbortController();
	controller.abort();
	await expect(
		nodePageTransport.get({
			url: new URL(`http://pinned.invalid:${port}/page`),
			address: { address: "127.0.0.1", family: 4 },
			headers: {},
			signal: controller.signal,
		}),
	).rejects.toThrow();
});
