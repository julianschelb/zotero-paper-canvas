// Exercise the versioned interface with a stand-in peer, independent of
// the other plugin. Native integration runs test actual paired installers.
import assert from "node:assert/strict";
import vm from "node:vm";
import { loadScript } from "./load-app-script.mjs";

const source = { id: 8, isRegularItem: () => true };
const observerID = "citation-graph@julianschelb.github.io";
const view = { tabID: "one" };

function setup(other) {
	const actions = [];
	const observers = new Set();
	const button = {
		setAttribute(name, value) { this[name] = value; },
		removeAttribute(name) { delete this[name]; }
	};
	const list = { root: {} };
	const win = { document: { getElementById: () => button } };
	const layout = {
		sizes: { top: 1, boards: { 1: "BONE" } }, layout: "beside",
		save() { actions.push("save"); },
		setReader(reader) { this.reader = reader; }
	};
	const pane = { view, layout, win, close() { actions.push("close"); this.layout.root = null; } };
	const Zotero = {
		CitationGraph: other,
		Reader: { openPreview() {} },
		Items: { get: ids => ids.map(id => id === source.id ? source : null) },
		Plugins: {
			addObserver(obs) { observers.add(obs); },
			removeObserver(obs) { assert.ok(observers.delete(obs)); }
		}
	};
	class Reader {
		constructor() { actions.push("reader"); }
		openPaper(item, page) { actions.push(["open", item.id, page]); }
		showElsewhere(item) { actions.push(["outside", item.id]); }
		destroy() { actions.push("destroy"); }
		mount() {
			this.reader = {
				select: ([item], attachment) => actions.push(["select", item.id, attachment]),
				setKept: kept => actions.push(["keep", kept])
			};
		}
		chosen(item) { actions.push(["chosen", item.id]); }
	}
	const plugin = {
		_libraryPanes: new Map([[view, pane]]), _libraryReaders: new Map(),
		_canvasLists: new Map([[view, list]]), _toolbarButtons: new Set(),
		companionChanged() { actions.push("changed"); },
		createPDFButton() { actions.push("button"); },
		chooseBoardFor(papers, window) {
			assert.equal(window, win);
			assert.deepEqual(papers, [source]);
			return true;
		}
	};
	const context = vm.createContext({ Zotero, PaperCanvasLibraryReader: Reader });
	loadScript(context, "src/companion.js");
	const companion = new context.PaperCanvasCompanion(plugin);
	assert.equal(observers.size, 1);
	companion.watch(view, pane);
	function change(next) {
		Zotero.CitationGraph = next;
		for (const obs of observers) obs[next ? "startup" : "shutdown"]({ id: observerID });
	}
	function stop() {
		companion.unwatch(view);
		companion.stop();
		assert.equal(observers.size, 0, "observer removed");
		assert.equal(plugin._libraryReaders.size, 0, "no reader left");
	}
	return { actions, button, change, companion, layout, list, pane, plugin, stop, win };
}

// Paper Canvas starts alone and hands the existing PDF to its peer on disable.
{
	const { actions, change, companion, pane, plugin, stop, win } = setup();
	assert.equal(companion.available, false);
	assert.equal(companion.ownsPDF, true);
	assert.equal(companion.send([source.id], win), false);
	assert.equal(companion.show(pane), true);
	const resumed = [];
	change({ companion: {
		version: 1, ownsPDF: false,
		changed(resume) { resumed.push(resume.get(view)); },
		receive: ([id], target) => id === source.id && target === win
	} });
	assert.equal(companion.available, true);
	assert.equal(companion.send([source.id], win), true);
	assert.equal(companion.receive([source.id], win), true);
	for (const ids of [null, [], [9], ["8"], [1.5]]) assert.equal(companion.receive(ids, win), false);
	assert.equal(companion.receive([source.id], { closed: true }), false);
	plugin._libraryReaders.get(view).reader = { subject: source, attachment: 91, kept: true };
	plugin._shuttingDown = true;
	stop();
	assert.deepEqual(actions, ["reader", "changed", "destroy"]);
	assert.equal(resumed[0].paper, source);
	assert.equal(resumed[0].attachment, 91);
	assert.equal(resumed[0].kept, true);
}
console.log("ok - first plugin owns the reader, validates paper IDs and passes on a kept PDF");

// When the other side runs the reader, the frame has a forwarding object.
// Switching panels keeps only shared divider positions and the layout choice.
{
	const calls = [];
	const peer = {
		version: 1, ownsPDF: true,
		openPaper: (v, item, page) => calls.push([v.tabID, item.id, page]),
		showElsewhere: (v, item) => calls.push([v.tabID, item.id]),
		yieldPanel: () => ({ top: 90, left: 420, wide: 240, list: 200, rows: 4, layout: "below" }),
		useLayout(v, layout) { assert.equal(v, view); calls.push(layout); }
	};
	const { actions, companion, layout, pane, plugin, change, stop } = setup({ companion: peer });
	assert.equal(companion.ownsPDF, false);
	const forwarded = plugin._libraryReaders.get(view);
	forwarded.openPaper(source, 3);
	forwarded.showElsewhere(source);
	assert.equal(companion.show(pane), true);
	assert.deepEqual(calls, [["one", 8, 3], ["one", 8], layout]);
	assert.equal(layout.layout, "below");
	assert.equal(layout.sizes.top, 90);
	assert.equal(layout.sizes.boards[1], "BONE");
	layout.root = {};
	const shared = companion.yieldPanel(view);
	assert.equal(shared.list, 200);
	assert.equal(Object.hasOwn(shared, "boards"), false);
	assert.equal(companion.activeLayout(view), null);
	change(null);
	assert.equal(companion.ownsPDF, true);
	assert.notEqual(plugin._libraryReaders.get(view), forwarded);
	companion.restore(view, { paper: source, attachment: 99, kept: true });
	stop();
	assert.deepEqual(actions, ["save", "close", "changed", "reader", "button", ["select", 8, 99], ["chosen", 8], ["keep", true], "destroy"]);
}
console.log("ok - one forwarded reader, divider handover, live promotion and restoration");

// Versions without the protocol retain the library. Standalone tabs stay available.
for (const legacy of [{}, { companion: { version: 2 } }]) {
	const { actions, button, change, companion, list, pane, stop } = setup(legacy);
	assert.equal(companion.available, false);
	assert.equal(companion.ownsPDF, false);
	assert.equal(companion.show(pane), false);
	assert.equal(button.disabled, true);
	assert.equal(list.root.hidden, true);
	assert.match(button.tooltiptext, /Update Citation Graph/);
	change(null);
	assert.equal(button.disabled, false);
	assert.equal(list.root.hidden, false);
	assert.equal(button.tooltiptext, undefined);
	pane.layout.root = {};
	change(legacy);
	assert.equal(button.disabled, true);
	assert.equal(companion.ownsPDF, false);
	stop();
	assert.deepEqual(actions, ["changed", "reader", "button", "changed", "close", "destroy"]);
}
console.log("ok - old or unknown protocol keeps only one panel and one PDF button");
