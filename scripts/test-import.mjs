// Rebuild the board store with throwaway files for each import. Mutating
// anything outside Paper Canvas is an immediate failure, including prefs.
import assert from "node:assert/strict";
import { posix } from "node:path";
import vm from "node:vm";
import { loadScript } from "./load-app-script.mjs";

const source = "/data/citation-graph/";
const target = "/data/paper-canvas/";
const snapshot = text => JSON.stringify({
	view: "desk", graph: { x: 42 }, timeline: { y: 1 }, selected: ["BOOK"],
	desk: { canvas: {
		version: 1, cards: [{ id: 7, kind: "note", text, x: 2, y: 4, w: 200, h: 150 }], links: []
	} }
});
const index = boards => JSON.stringify({ version: 1, boards });
const named = { name: "Chapters", id: "BONE", libraryID: 1 };
const oldItems = { type: "items", itemIDs: [66, 73], libraryID: 1 };
const stack = "1-S00000000abcd";

function environment(originals = {}, existing = {}, prefs = {}) {
	const defaults = {};
	const strip = key => key.replace(/^extensions\.zotero\./, "");
	const collection = { name: "Discussion", key: "SHELF", libraryID: 1 };
	const Zotero = {
		DataDirectory: { dir: "/data" },
		Libraries: { get: () => ({ name: "Reading group" }) },
		Items: { getByLibraryAndKey: () => ({ getField: () => "Materials" }) },
		Collections: { get: () => collection, getByLibraryAndKey: () => collection },
		Prefs: {
			get: key => prefs[key] ?? defaults[key],
			set(key, value) {
				assert.ok(key.startsWith("papercanvas."), key);
				prefs[key] = value;
			}
		},
		debug() {},
		logError(error) { throw error; }
	};
	const files = new Map();
	const add = (prefix, items) => {
		for (const [file, value] of Object.entries(items)) files.set(prefix + file, value);
	};
	add(source, originals);
	add(target, existing);
	const check = path => assert.ok(path.startsWith(target), path);
	const IOUtils = {
		exists: path => files.has(path) || [...files.keys()].some(file => file.startsWith(path + "/")),
		getChildren: path => [...files.keys()].filter(file => posix.dirname(file) === path),
		readUTF8: path => files.get(path),
		makeDirectory: check,
		writeUTF8(path, json) {
			check(path);
			if (!path.endsWith("index.json")) assert.ok(!files.has(path), "A board would be replaced");
			files.set(path, json);
		},
		move(from, to) {
			check(from);
			check(to);
			files.set(to, files.get(from));
			files.delete(from);
		}
	};
	const context = vm.createContext({
		PaperCanvas: { dir: target }, IOUtils, Zotero,
		PathUtils: { join: posix.join, filename: posix.basename },
		Services: { prefs: { prefHasUserValue: key => Object.hasOwn(prefs, strip(key)) } },
		pref(key, value) { defaults[strip(key)] = value; }
	});
	for (const name of ["prefs", "src/boards", "src/importBoards"]) loadScript(context, name + ".js");
	return { files, prefs, boards: context.PaperCanvasBoards, importer: context.PaperCanvasImport };
}

// By default the list is open. An actual closed preference must win on first import.
{
	const { files, prefs, importer, boards } = environment({
		"boards/index.json": index([named, { ...named, id: "BEMPTY", name: "Empty" }]),
		"boards/1-BONE.json": snapshot("imported")
	}, {
		"boards/index.json": index([named]),
		"boards/1-BONE.json": snapshot("already here")
	}, {
		"citationgraph.canvasList": "closed",
		"citationgraph.openCanvasTabs": '[[1,"BONE"],[1,"BGONE"]]'
	});
	const first = importer.firstStart();
	assert.equal(await importer.run(), await first, "two clicks start one import");
	assert.equal(await first, "2 canvases imported.");
	assert.equal(prefs["papercanvas.canvasList"], "closed");
	const [[library, id]] = JSON.parse(prefs["papercanvas.openCanvasTabs"]);
	assert.equal(library, 1);
	assert.notEqual(id, named.id);
	assert.equal((await boards.get(library, id)).name, "Chapters 2");
	assert.equal(files.get(target + "boards/1-BONE.json"), snapshot("already here"));
	assert.equal(files.get(source + "boards/1-BONE.json"), snapshot("imported"));
	const copy = boards.boardFile({ libraryID: library, id });
	const stored = JSON.parse(files.get(copy));
	assert.equal(stored.desk.canvas.cards[0].text, "imported");
	assert.deepEqual(Object.keys(stored), ["view", "desk"]);

	// Source changes, board renames and subsequent deletion do not create a second copy.
	files.set(source + "boards/1-BONE.json", snapshot("later edit"));
	await boards.rename(library, id, "Revision");
	await boards.reset();
	assert.equal(await importer.firstStart(), "");
	assert.equal(await importer.run(), "0 canvases imported, 2 already imported.");
	assert.deepEqual(JSON.parse(files.get(copy)), stored);
	await boards.remove(library, id);
	assert.equal(await importer.run(), "0 canvases imported, 2 already imported.");
	assert.equal(await boards.get(library, id), null);
}
console.log("ok - list state, tab mapping, storage collisions, retries after rename, edit and deletion");

// Named entries can point to an older collection file until their first save.
{
	const { importer, boards } = environment({
		"boards/index.json": index([
			{ ...named, legacy: "1-CSHELF" },
			{ ...named, id: "BDROPPED", legacy: "1-CDELETED", hidden: true },
			{ ...named, id: "../escape" }, { ...named, id: "BDAMAGED" }
		]),
		"boards/1-BDAMAGED.json": "{",
		"desks/1-CSHELF.json": snapshot("fallback"),
		"desks/1-CDELETED.json": snapshot("discarded"),
		"desks/1-CEMPTY.json": JSON.stringify({ desk: { notes: [] } }),
		// Linking two nodes in a graph writes desk.links even without a board.
		"desks/1-CLINKS.json": JSON.stringify({ view: "graph", desk: { links: [{ a: "ONE", b: "TWO" }] } }),
		"desks/1-CSHELF.json.bak": snapshot("backup")
	});
	assert.equal(await importer.firstStart(), "1 canvas imported, 1 unreadable.");
	assert.equal((await boards.list(1)).length, 1);
	assert.equal(JSON.parse(await boards.currentState(named)).desk.canvas.cards[0].text, "fallback");
}
console.log("ok - a named board and its older file yield one board, hidden entries stay hidden");

// Selection IDs, collection IDs and group libraries were three separate scopes.
{
	const { prefs, boards, importer } = environment({
		"desks/1-CSHELF.json": snapshot("shelf"),
		["desks/" + stack + ".json"]: JSON.stringify({ view: "desk", desk: { cards: { KEY: {} } } }),
		"desks/2-library.json": snapshot("group"),
		"desks/3-library.json": JSON.stringify({ view: "graph", desk: { notes: [{ text: "keep me" }] } })
	}, {}, {
		"papercanvas.canvasList": "closed", "citationgraph.canvasList": "open",
		"citationgraph.selectionDesks": JSON.stringify([[JSON.stringify(oldItems), stack]]),
		"citationgraph.openTabs": JSON.stringify([
			oldItems, { type: "collection", id: 7 }, { type: "library", libraryID: 2 }, { type: "library", libraryID: 3 }
		])
	});
	assert.equal(await importer.firstStart(), "4 canvases imported.");
	assert.equal(prefs["papercanvas.canvasList"], "closed", "retain a user setting");
	assert.equal((await boards.get(1, "LCSHELF")).name, "Discussion");
	assert.equal((await boards.get(1, "LS00000000abcd")).name, "Materials");
	assert.equal((await boards.get(2, "Llibrary")).name, "Reading group");
	assert.deepEqual(JSON.parse(prefs["papercanvas.openCanvasTabs"]), [[1, "LCSHELF"], [1, "LS00000000abcd"], [2, "Llibrary"]]);
	assert.equal(await importer.run(), "0 canvases imported, 4 already imported.");
}
{
	const { importer, files } = environment();
	assert.equal(await importer.firstStart(), "0 canvases imported.");
	assert.equal(files.size, 0, "an empty install creates no board files");
	files.set(source + "boards/index.json", index([named]));
	assert.equal(await importer.firstStart(), "");
	assert.equal(await importer.run(), "1 canvas imported.", "manual import still works after a clean install");
}
console.log("ok - selected papers, collections, group libraries, manual import and an empty installation");

// A disk error after writing the cards must not leave the list only in memory.
{
	const { files, prefs, importer, boards } = environment({
		"boards/index.json": index([named]),
		"boards/1-BONE.json": snapshot("keep")
	}, {}, { "citationgraph.openCanvasTabs": '[[1,"BONE"]]' });
	const writeIndex = boards.writeIndex;
	boards.writeIndex = () => { throw Error("No space"); };
	assert.match(await importer.firstStart(), /Try again/);
	assert.ok(!prefs["papercanvas.imported"]);
	boards.writeIndex = writeIndex;
	await importer.run();
	await boards.reset();
	assert.equal((await boards.list(1)).length, 1, "the retry committed the index");
	assert.equal(prefs["papercanvas.openCanvasTabs"], '[[1,"BONE"]]');
	assert.equal(await importer.run(), "0 canvases imported, 1 already imported.");
	assert.equal([...files.keys()].filter(file => file.startsWith(target + "boards/1-")).length, 1);
}
console.log("ok - retry a failed import index write before marking the first import complete");
