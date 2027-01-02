/**
 * The step between `shell-deferred` and the WebMCP element. A chunk carries the
 * preload list of what it imports, and the element's is long: from here it
 * weighs in a chunk only downloaded with `document.modelContext`.
 */
import("./webmcp-element.js").then((m) => m.mountWebMcp()).catch(reportError);

export {};
