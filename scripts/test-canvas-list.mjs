// Some library windows construct their tree container before a view or
// selection exists. A late initial selection need not fire a select event.
import assert from "node:assert/strict";
import vm from "node:vm";
import { loadScript } from "./load-app-script.mjs";

const schedules = new Map(), listeners = new Set(), renders = [];
const tree = { parentElement: {} };
const view = { getElement: () => tree, getCollectionTreeRows: () => [] };
let timer = 0;
const win = {
	document: {},
	setTimeout(task) { schedules.set(++timer, task); return timer; },
	clearTimeout(id) { schedules.delete(id); }
};
const context = vm.createContext({
	PaperCanvasBoards: { list: async libraryID => [{ name: "Library " + libraryID }] },
	Zotero: { logError(error) { throw error; } }
});
loadScript(context, "src/canvasList.js");
class List extends context.PaperCanvasCanvasList {
	build() { this.root = { remove() {} }; }
	render() { renders.push(this.boards[0]?.name); }
}
async function advance() {
	for (const [id, task] of [...schedules]) {
		schedules.delete(id);
		task();
	}
	await new Promise(resolve => setImmediate(resolve));
}

const list = new List({}, win, view);
await advance();
view.collectionsView = {
	onSelect: {
		addListener(fn) { listeners.add(fn); },
		removeListener(fn) { listeners.delete(fn); }
	}
};
await advance();
assert.equal(listeners.size, 1, "subscribe to a late tree");
assert.equal(list.libraryID, null, "wait for the actual library");
view.getCollectionTreeRows = () => [{ ref: { libraryID: 2 } }];
await advance();
assert.equal(list.libraryID, 2, "show the selection even when the tree sent no event on load");
assert.equal(renders.at(-1), "Library 2");
assert.equal(schedules.size, 0, "stop polling when ready");
view.getCollectionTreeRows = () => [{ ref: { libraryID: 4 } }];
for (const notify of listeners) await notify();
assert.equal(list.libraryID, 4);
list.destroy();
assert.equal(listeners.size, 0);
delete view.collectionsView;
const closing = new List({}, win, view);
closing.destroy();
assert.equal(schedules.size, 0, "no pending work when the window closes during startup");
console.log("ok - the list follows late tree creation and a silent first library selection");

// Older Zotero versions use an event name and a single selected row.
delete view.getCollectionTreeRows;
view.getCollectionTreeRow = () => ({ ref: { libraryID: 8 } });
view.collectionsView = {
	addListener(event, fn) { assert.equal(event, "select"); listeners.add(fn); },
	removeListener(event, fn) { assert.equal(event, "select"); listeners.delete(fn); }
};
const legacy = new List({}, win, view);
await advance();
assert.equal(legacy.libraryID, 8);
assert.equal(listeners.size, 1);
assert.equal(schedules.size, 0);
legacy.destroy();
assert.equal(listeners.size, 0);
console.log("ok - the single-row API follows library changes without a startup delay");
