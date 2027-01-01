/* Test-only bootstrap. Installed in profiles created by scripts/compatibility.mjs. */
/* global Zotero, Services, IOUtils, PathUtils, ChromeUtils, testPair */
/* exported install, shutdown, uninstall, startup */
"use strict";

function install() {}
function shutdown() {}
function uninstall() {}

function startup() {
	Zotero.uiReadyPromise.then(async () => {
		const path = PathUtils.join(PathUtils.profileDir, "check.json");
		if (!await IOUtils.exists(path)) return;
		const options = await IOUtils.readJSON(path);
		const { run } = options;
		if (!/^paper-test-[a-zA-Z0-9]{6}$/.test(PathUtils.filename(run)) ||
			PathUtils.join(run, "profile") !== PathUtils.profileDir ||
			PathUtils.join(run, "data") !== Zotero.DataDirectory.dir || Zotero.Prefs.get("sync.autoSync")) return;
		const test = new Compatibility(options);
		try {
			await Zotero.Promise.delay(1700);
			test.watch();
			await test.until(() => test.view?.itemsView, "library");
			await test.view.itemsView.waitForLoad();
			if (options.test === "import") await test.importBoards();
			if (options.test === "upgrade") await test.upgrade();
			if (options.test === "pair") await testPair(test);
		}
		catch (error) {
			test.report.error = String(error);
			test.report.stack = String(error.stack);
		}
		finally {
			test.stop();
			await IOUtils.writeJSON(PathUtils.join(run, "report.json"), test.report);
			Services.startup.quit(Services.startup.eForceQuit);
		}
	});
}

class Compatibility {
	constructor(options) {
		this.options = options;
		this.win = Zotero.getMainWindow();
		this.report = { zotero: Zotero.version, steps: [], errors: [] };
		this.manager = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs").AddonManager;
	}

	get view() {
		return this.win.ZoteroPane.libraryView || this.win.ZoteroPane;
	}

	watch() {
		const errors = this.report.errors;
		this.logError = Zotero.logError;
		Zotero.logError = error => {
			errors.push(String(error));
			this.logError.call(Zotero, error);
		};
		this.console = { observe(message) {
			if (message.errorMessage && !(message.flags & 1) &&
				/citationgraph|paper-canvas|citation-graph/.test(message.sourceName)) errors.push(String(message));
		} };
		Services.console.registerListener(this.console);
		this.dialog = { observe: (window, topic) => {
			if (topic !== "domwindowopened") return;
			window.addEventListener("load", () => {
				const doc = window.document;
				if (/commonDialog|selectDialog/.test(window.location.href) || doc.querySelector("dialog")) {
					errors.push("Unexpected dialog: " + doc.title + " " + doc.documentElement.textContent.trim().slice(0, 250));
					window.close();
				}
			}, { once: true });
		} };
		Services.ww.registerNotification(this.dialog);
	}

	stop() {
		Zotero.logError = this.logError;
		Services.console.unregisterListener(this.console);
		Services.ww.unregisterNotification(this.dialog);
	}

	async until(test, what, timeout = 15000) {
		const limit = Date.now() + timeout;
		do {
			const result = await test();
			if (result) return result;
			await Zotero.Promise.delay(70);
		} while (Date.now() < limit);
		throw Error("Timed out waiting for " + what);
	}

	check(condition, message) {
		if (!condition) throw Error(message);
	}

	async step(name) {
		await Zotero.Promise.delay(125);
		await this.inspect?.();
		this.check(!this.report.errors.length, name + " raised an error");
		this.report.steps.push(name);
	}

	async add(name) {
		const file = Zotero.File.pathToFile(this.options[name]);
		const installer = await this.manager.getInstallForFile(file);
		this.check(installer.addon.id === this.options[name + "ID"], "Unexpected plugin");
		await installer.install();
		return this.ready(name);
	}

	async ready(name) {
		const key = name === "board" ? "PaperCanvas" : "CitationGraph";
		// The last collection-based release predates embedded panels.
		const early = name === "graph" && this.options.version === "0.9.2";
		const plugin = await this.until(() => (early || Zotero[key]?._libraryPanes?.size) && Zotero[key], "startup of " + key);
		this.check(String(plugin.rootURI).includes(".xpi!"), "Not an installed archive");
		if (name === "graph") this.check(plugin.version === this.options.version, "Wrong graph version");
		return plugin;
	}

	async change(name, action) {
		const addon = await this.manager.getAddonByID(this.options[name + "ID"]);
		const key = name === "board" ? "PaperCanvas" : "CitationGraph";
		await addon[action]();
		if (action === "enable") return this.ready(name);
		await this.until(() => !Zotero[key], "shutdown of " + key);
		if (action === "uninstall") {
			await this.until(async () => !await this.manager.getAddonByID(addon.id), "removal of " + key);
		}
	}

	async originals() {
		const result = {};
		for (const name of ["boards", "desks"]) {
			const folder = PathUtils.join(Zotero.DataDirectory.dir, "citation-graph", name);
			if (!await IOUtils.exists(folder)) continue;
			for (const file of (await IOUtils.getChildren(folder)).sort()) {
				result[file] = Array.from(await IOUtils.read(file)).join(",");
			}
		}
		return JSON.stringify(result);
	}

	async importBoards() {
		const { state, expected } = this.options;
		if (state !== "absent") {
			const graph = await this.ready("graph");
			// Older releases restore their own board and graph tabs asynchronously.
			if (state === "enabled") {
				await this.until(() => graph._tabs.size >= 2 && [...graph._tabs.values()].every(entry =>
					entry.iframe?.contentWindow?.wrappedJSObject?.CitationGraphPage?.app?.view), "old tabs restored");
			}
			await Zotero.Promise.delay(1500);
			if (state === "disabled") {
				await this.change("graph", "disable");
				for (const [key, value] of Object.entries(this.options.session)) Zotero.Prefs.set("citationgraph." + key, value);
				const addon = await this.manager.getAddonByID(this.options.graphID);
				this.check(addon && !addon.isActive, "Graph must still be installed and disabled");
			}
		}
		await Zotero.Promise.delay(700);
		const before = await this.originals();
		const plugin = await this.add("board");
		const boards = () => plugin.boards.list(Zotero.Libraries.userLibraryID);
		const [board] = await boards();
		this.check(board && (await boards()).length === 1, "First import: " + plugin.importSummary);
		this.check(plugin.importSummary.startsWith("1 canvas imported"), "Missing summary");
		this.check(plugin.pref("canvasList") === "closed", "List did not stay closed");
		await this.step("Start with a closed list and import one board");

		const tab = await this.until(() => [...plugin._tabs.values()].find(entry => entry.board?.id === board.id), "open tab");
		const app = await this.until(() => tab.iframe.contentWindow.wrappedJSObject?.PaperCanvasPage?.app, "page");
		await this.until(() => app.view?.canvas?.cards.length === 3, "three cards");
		const canvas = app.view.canvas;
		const note = canvas.cards.find(card => card.id === expected.noteID);
		this.check(note?.text === expected.text && canvas.cards[0].x === expected.x, "Missing text or position");
		this.check(canvas.links[0]?.label === "Verify statement", "Missing link");
		await this.step("Reopen the original tab with its papers, note, positions and link");

		note.text = expected.updated || "A private edit";
		canvas.save({ cardsChanged: true });
		const file = plugin.boards.boardFile(board);
		const saved = async () => (await IOUtils.readJSON(file)).desk.canvas.cards.some(card => card.text === note.text);
		await this.until(saved, "saved edit");
		for (let i = 0; i < 2; i++) {
			const summary = await plugin.importBoards();
			this.check(summary.startsWith("0 canvases imported, 1 already imported"), summary);
			this.check((await boards()).length === 1 && await saved(), "Duplicate or lost local edit");
			this.check(await this.originals() === before, "An original changed");
			await this.step("Import again without overwriting either side");
		}
	}

	async upgrade() {
		const graph = await this.ready("graph");
		const { expected } = this.options;
		const store = PathUtils.join(Zotero.DataDirectory.dir, "citation-graph");
		const saved = expected.board ? PathUtils.join(store, "boards", "1-" + expected.board.id + ".json") :
			(await IOUtils.getChildren(PathUtils.join(store, "desks"))).find(file => /1-C\w+\.json$/.test(file));
		const checkBoard = async () => {
			const snapshot = await IOUtils.readJSON(saved);
			this.check(snapshot.desk.canvas.cards.find(card => card.id === expected.noteID)?.text === expected.text,
				"Missing saved note");
			this.check(snapshot.desk.canvas.links[0].label === "Verify statement", "Missing saved link");
		};
		await checkBoard();
		for (const scope of expected.scopes.filter(Boolean)) {
			const id = await graph.openGraph(scope, { win: this.win });
			const entry = graph._tabs.get(id);
			const app = await this.until(() => entry.iframe.contentWindow.wrappedJSObject?.CitationGraphPage?.app, "page");
			await this.until(() => app.view && app.nodes?.length, "saved view");
			if (scope.type === "items") this.check(app.state.view === "timeline", "Timeline lost");
			await this.step("Reopen " + scope.type);
		}
		await graph.selectItem(expected.ids[0], this.win);
		const panel = graph._libraryPanes.get(this.view);
		panel.open();
		await this.until(() => panel.layout.root?.querySelector(".cg-library-notice"), "migration notice");
		await this.step("Read the one-line migration notice");
		panel.close();
		panel.open();
		await this.until(() => panel.entry?.iframe?._cgReady, "reopened panel");
		this.check(!panel.layout.root.querySelector(".cg-library-notice"), "Notice shown twice");
		await checkBoard();
		await this.step("Reopen without another notice and check the original board");
	}
}
