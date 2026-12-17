import { afterEach, expect, test } from "vitest";
import { deepQueryAll } from "./deep-query.js";

afterEach(() => {
	document.body.replaceChildren();
});

function host(html: string): HTMLElement {
	const el = document.createElement("div");
	el.attachShadow({ mode: "open" }).innerHTML = html;
	return el;
}

test("finds matches in the light DOM and inside nested shadow roots, in order", () => {
	const inner = host('<p class="hit" id="b"></p>');
	const outer = host('<p class="hit" id="a"></p>');
	outer.shadowRoot?.append(inner);
	const tail = document.createElement("p");
	tail.className = "hit";
	tail.id = "c";
	document.body.append(outer, tail);

	const ids = deepQueryAll(document.body, ".hit").map((e) => e.id);

	expect(ids).toEqual(["a", "b", "c"]);
});

test("returns nothing when there is no match", () => {
	document.body.append(host("<span></span>"));
	expect(deepQueryAll(document.body, ".hit")).toEqual([]);
});
