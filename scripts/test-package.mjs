// The shipped allowlist, script include order and host commands must stay in sync.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { files, prerequisites, root } from "./package-files.mjs";
import { loadScript } from "./load-app-script.mjs";

const read = file => readFileSync(join(root, file), "utf8");
const windows = read("content/zotero.css");
for (const [, path] of windows.matchAll(/url\("([^"]+)"\)/g)) {
	assert.ok(files.includes("content/" + path), "Use packaged icons. Zotero 8 blocks stylesheet access to " + path);
}
for (const directory of ["content", "src"]) {
	const names = readdirSync(join(root, directory)).filter(name => name.endsWith(".js"));
	for (const name of names) assert.ok(files.includes(directory + "/" + name), "Unpackaged " + name);
}
const context = vm.createContext({});
loadScript(context, "bootstrap.js");
const host = Array.from(context.hostScripts, name => "src/" + name + ".js");
const html = read("content/canvas.html");
const page = [...html.matchAll(/<script src="([^"]+)"/g)].map(([, name]) => "content/" + name);
const includes = [...host, ...page, "content/preferences.js"].sort();
assert.deepEqual(includes, files.filter(file => /^(?:content|src)\/.+\.js$/.test(file)));
for (const [file, names] of Object.entries(prerequisites)) {
	const prefix = file.split("/")[0] + "/";
	for (const name of names) {
		const order = file.startsWith("src/") ? host : page;
		assert.ok(order.indexOf(prefix + name + ".js") < order.indexOf(file), name + " before " + file);
	}
}
console.log("ok - the package loads every runtime script in order and uses its own toolbar icons");

// The page is intentionally offline. Only the privileged script fetches
// local resource files for Zotero's own PDF renderer.
for (const name of [...page, ...host]) {
	const source = read(name);
	assert.doesNotMatch(source, /https?:\/\/(?!www\.w3\.org\/(?:2000\/svg|1999\/xhtml))/, name);
	assert.doesNotMatch(source, /(?:\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b)/, name);
}
loadScript(context, "src/plugin.js");
const commands = context.PaperCanvas.makeHost(null, {});
const source = page.map(read).join("\n");
for (const command of Object.keys(commands)) {
	assert.ok(source.includes("host." + command + "("), "Unused host command " + command);
}
console.log("ok - local PDF resources and the minimal set of page commands");
