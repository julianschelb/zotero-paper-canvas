// The same drop crosses the browser boundary in a full tab and a library panel.
import assert from "node:assert/strict";
import vm from "node:vm";
import { loadScript } from "./load-app-script.mjs";

const paper = { id: 11, libraryID: 1, isRegularItem: () => true };
const items = new Map([
	[paper.id, paper],
	[12, { isRegularItem: () => false, topLevelItem: paper }],
	[13, { ...paper, id: 13, libraryID: 2 }],
	[14, { ...paper, id: 14, deleted: true }]
]);
const context = vm.createContext({ Zotero: { Items: { get: ids => ids.map(id => items.get(id)) } } });
loadScript(context, "src/plugin.js");
const plugin = context.PaperCanvas;
const board = { libraryID: 1, id: "B011", name: "Chapters" };
const external = "application/x-zotero-paper-v1";
const received = [];
plugin.post = (frame, message) => received.push(structuredClone(message));
plugin.companion = { available: true };

for (const panel of [false, true]) {
	const handlers = {};
	const iframe = plugin.createFrame({
		createXULElement: () => ({
			contentDocument: { documentURI: plugin.PAGE }, contentWindow: {},
			setAttribute() {}, addEventListener(type, handler) { handlers[type] = handler; },
			getBoundingClientRect: () => ({ left: 100, top: 10 })
		})
	});
	const libraryPane = panel ? new context.PaperCanvasLibraryPane(plugin) : null;
	const entry = { ...plugin.canvasFields(board), iframe, libraryPane };
	if (panel) libraryPane.canvas = entry;
	const host = plugin.makeHost(null, entry);
	plugin.attachHost(iframe, host, entry.session);
	plugin.canvasReady(entry);

	function drop(value, type = external, source = null) {
		handlers.drop({
			clientX: 123, clientY: 87, type: "drop", preventDefault() {}, stopPropagation() {},
			dataTransfer: { types: [type], getData: () => value, mozSourceNode: source }
		});
	}

	drop("11");
	assert.deepEqual(received.splice(0), [{ pc: "libraryDrop", ids: ["11"], x: 23, y: 77 }]);
	for (const value of ["", "11,13", "1.1e1", "12", "13", "14", "-11", "99"]) drop(value);
	drop("11", external, { ownerDocument: { documentURI: "https://example.org/" } });
	plugin.companion.available = false;
	drop("11");
	assert.equal(received.length, 0, "ignore malformed and unavailable transfers");
	drop("11,12,13,14", "zotero/item");
	assert.deepEqual(received.splice(0), [{ pc: "libraryDrop", ids: ["11"], x: 23, y: 77 }]);
	plugin.companion.available = true;
	entry.closed = true;
	drop("11");
	assert.equal(received.length, 0);
}
console.log("ok - native selections and a single companion paper are limited to the board library");

// A graph tab can call the chooser while the library is in the background.
const view = { tabID: "library" };
const win = {
	ZoteroPane: { libraryView: view },
	Zotero_Tabs: { selectedID: "another-plugin", select(id) { this.selectedID = id; } }
};
const page = { ...plugin.canvasFields(board), win, canvasShown: true };
const pane = { view, libraryID: board.libraryID, win, table: {}, showBoard: async () => page, open() {} };
page.libraryPane = pane;
plugin._libraryPanes.set(view, pane);
await plugin.addToBoard(board, [paper], win);
assert.equal(win.Zotero_Tabs.selectedID, "library");
assert.deepEqual(received.splice(0), [{ pc: "libraryDrop", ids: ["11"] }]);

// The legacy plugin has the only library panel. A new board still opens in a tab.
pane.table = null;
pane.libraryID = null;
plugin.companion.legacy = true;
let opened = false;
plugin.openCanvas = async () => {
	opened = true;
	plugin._tabs.set("tab", { ...plugin.canvasFields(board), win, canvasShown: true });
	return "tab";
};
await plugin.addToBoard(board, [paper], win);
assert.equal(opened, true);
assert.deepEqual(received.splice(0), [{ pc: "libraryDrop", ids: ["11"] }]);
console.log("ok - sending a paper presents the board in the right library tab or opens a separate tab");

// A second drop must not invalidate an in-flight metadata load for the first.
const browser = vm.createContext({ window: { PCPageTools: {} } });
loadScript(browser, "content/boardView.js");
let generation = 0;
const shown = [];
const app = {
	...browser.window.PCBoardView, settings: { board }, byID: new Map(),
	async refresh() {
		const current = ++generation;
		if (current === 2) await new Promise(resolve => setImmediate(resolve));
		else await Promise.resolve();
		if (current === generation) this.byID = new Map([["11", {}], ["12", {}]]);
	},
	view: { canvas: {
		active: true,
		addLibraryPapers(ids) { shown.push(...ids.filter(id => app.byID.has(id))); }
	} }
};
await Promise.all([app.dropLibraryPapers(["11"]), app.dropLibraryPapers(["12"])]);
assert.deepEqual(shown, ["11", "12"]);
console.log("ok - rapid consecutive drops keep both edits");
