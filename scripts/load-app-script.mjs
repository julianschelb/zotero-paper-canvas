// Reproduce Zotero's shared scope while letting tests replace unrelated services with fixtures.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import vm from "node:vm";
import { root as checkout, prerequisites } from "./package-files.mjs";

const loadedScripts = new WeakMap();

export function loadScript(context, file, root = checkout) {
	const loaded = loadedScripts.get(context) || new Set();
	loadedScripts.set(context, loaded);

	for (const name of prerequisites[file] || []) {
		const path = join(dirname(file), name + ".js");
		if (!loaded.has(path)) loadScript(context, path, root);
	}
	const source = readFileSync(join(root, file), "utf8");
	vm.runInContext(source, context, { filename: file });
	loaded.add(file);
}
