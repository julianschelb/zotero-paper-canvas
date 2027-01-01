/* Offline driver. Only scripts/zotero-test.mjs installs this into a disposable profile. */
/* global Zotero, Services, IOUtils, PathUtils, Components */
/* exported PaperCanvasDev */
"use strict";

var PaperCanvasDev = {
	plugin: null,
	report: null,

	get win() {
		return Zotero.getMainWindow();
	},

	get out() {
		return PathUtils.join(Zotero.DataDirectory.dir, "paper-canvas", "dev");
	},

	async run(plugin, scenarioPath, fixture) {
		this.plugin = plugin;
		const canonical = path => path.replace(/^\/private\/tmp\//, "/tmp/");
		const expected = String(plugin.pref("devDataDir", ""));
		if (!expected || canonical(expected) !== canonical(Zotero.DataDirectory.dir) ||
			canonical(PathUtils.profileDir) !== canonical(PathUtils.join(PathUtils.parent(expected), "profile")) ||
			PathUtils.filename(expected) !== "data" || Zotero.Prefs.get("sync.autoSync") !== false) {
			throw new Error("Scenarios require isolated sibling profile and data folders, devDataDir and sync disabled.");
		}
		this.fixture = fixture;
		this.report = { scenario: PathUtils.filename(scenarioPath), version: plugin.version, zotero: Zotero.version,
			started: new Date().toISOString(), steps: [], errors: [], requests: { http: 0, channels: 0 } };
		await IOUtils.makeDirectory(this.out, { ignoreExisting: true });
		const scope = { Zotero, Services, IOUtils, PathUtils };
		const url = Services.io.newFileURI(Zotero.File.pathToFile(scenarioPath)).spec;
		try {
			const audit = { Zotero, Services, IOUtils };
			const auditURL = Services.io.newFileURI(Zotero.File.pathToFile(PathUtils.join(
				PathUtils.parent(PathUtils.parent(scenarioPath)), "audit.js"))).spec;
			Services.scriptloader.loadSubScriptWithOptions(auditURL, { target: audit, allowUnsafeURL: true });
			Services.scriptloader.loadSubScriptWithOptions(url, { target: scope, allowUnsafeURL: true });
			await this.until(() => this.win?.ZoteroPane && this.win.Zotero_Tabs && plugin._libraryPanes?.size, 20000, "main window");
			await this.wait(1500);
			this.audit = audit.startAudit(this);
			await this.finishWithin(600000, scope.scenario(this));
			await this.ok("no outstanding edits or requests");
		}
		catch (error) {
			this.fail("scenario", error);
			this.report.stack = String(error.stack || "");
			await this.shot("failure-audit", { scale: 1 }).catch(() => {});
		}
		finally {
			this.audit?.stop();
		}
		this.report.finished = new Date().toISOString();
		// The Windows launcher can return early. Only expose the completed report.
		const report = PathUtils.join(this.out, "report.json");
		await IOUtils.writeJSON(report, this.report, { tmpPath: report + ".tmp" });
		Services.startup.quit(Services.startup.eForceQuit);
	},

	/**
	 * Stops waiting for a scenario that hangs. The launcher would otherwise end Zotero
	 * without a report, and nothing would show which step was underway.
	 */
	async finishWithin(limit, scenario) {
		let timer;
		const hung = new Promise((resolve, reject) => {
			timer = setTimeout(async () => {
				try {
					await this.shot("failure-hung", { scale: 1 });
				}
				catch {
					// The window may be gone. The report matters more than the picture.
				}
				reject(new Error(`still running after ${Math.round(limit / 60000)} minutes`));
			}, limit);
		});
		try {
			return await Promise.race([scenario, hung]);
		}
		finally {
			clearTimeout(timer);
		}
	},

	// ------------------------------------------------------------------ report
	// A detail read from the page belongs to another compartment and cannot be
	// written with the report. The run would then never end. Keep a plain copy.
	async ok(name, detail) {
		const audit = await this.audit.check(name);
		let plain = null;
		try {
			plain = detail === undefined ? undefined : JSON.parse(JSON.stringify(detail));
		}
		catch (error) {
			plain = "detail could not be copied: " + error.message;
		}
		this.report.steps.push({ name, ok: true, detail: plain, audit });
	},

	fail(name, error) {
		this.report.steps.push({ name, ok: false, error: String((error && error.message) || error) });
	},

	/** Runs one step; stop at the first discrepancy so the screenshot shows the fault. */
	async step(name, fn) {
		try {
			let detail = await fn();
			await this.ok(name, detail === undefined ? null : detail);
			return detail;
		}
		catch (e) {
			this.fail(name, e);
			throw e;
		}
	},

	wait(ms) {
		return new Promise(resolve => setTimeout(resolve, ms));
	},

	/** Waits until fn() is truthy (polling), returns its value; throws after the timeout. */
	async until(fn, timeout = 15000, what = "condition") {
		let end = Date.now() + timeout;
		// A page that is still loading makes fn() throw. Only an error of the
		// last attempt explains why the condition never held.
		let thrown = null;
		while (Date.now() < end) {
			try {
				let value = await fn();
				if (value) return value;
				thrown = null;
			}
			catch (e) {
				thrown = e;
			}
			await this.wait(150);
		}
		throw new Error(`timed out waiting for ${what}` + (thrown ? `: ${thrown.message || thrown}` : ""));
	},

	// ------------------------------------------------------------------ window and pages
	async resize(width, height) {
		this.win.resizeTo(width, height);
		await this.wait(600);
	},

	/** Capture the main window or a visible section of it, in window coordinates. */
	async shot(name, { scale = 2, element = null } = {}) {
		let win = this.win;
		let canvas = win.document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
		const { x = 0, y = 0, width: w = win.innerWidth, height: h = win.innerHeight } =
			element?.getBoundingClientRect() || {};
		canvas.width = Math.round(w * scale);
		canvas.height = Math.round(h * scale);
		let ctx = canvas.getContext("2d");
		ctx.scale(scale, scale);
		ctx.drawWindow(win, x, y, w, h, "rgb(255,255,255)", ctx.DRAWWINDOW_DRAW_VIEW | ctx.DRAWWINDOW_USE_WIDGET_LAYERS);
		let bytes = atob(canvas.toDataURL("image/png").split(",")[1]);
		let arr = new Uint8Array(bytes.length);
		for (let i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i);
		let file = name.endsWith(".png") ? name : `${name}.png`;
		await IOUtils.write(PathUtils.join(this.out, file), arr);
		return file;
	},

	/** The newest canvas tab: { id, iframe, win (content window), doc, page (its unwrapped window) }. */
	tab() {
		let entry = [...this.plugin._tabs.entries()].pop();
		if (!entry) return null;
		let [id, tab] = entry;
		return this.frame(tab.iframe, id);
	},

	frame(iframe, id = null) {
		return {
			id,
			iframe,
			// Read on every use: the frame shows about:blank until the page has loaded
			get win() {
				return iframe.contentWindow;
			},
			get doc() {
				return iframe.contentDocument;
			},
			get page() {
				let win = iframe.contentWindow;
				return win && (win.wrappedJSObject || win);
			}
		};
	},

	/** An object as the page can read it: a page has no access to objects of the privileged side. */
	into(frame, value) {
		return value && typeof value === "object" ? Components.utils.cloneInto(value, frame.win) : value;
	},

	/** Calls PaperCanvasPage.<name>(…) of a page; objects are cloned into the page's compartment first. */
	call(frame, name, ...args) {
		return frame.page.PaperCanvasPage[name](...args.map(a => this.into(frame, a)));
	},

	/** Synthesised mouse event on an element of a page. */
	mouse(element, type = "click", init = {}) {
		let win = element.documentGlobal || element.ownerGlobal || element.ownerDocument.defaultView;
		let rect = element.getBoundingClientRect();
		let options = Object.assign({ bubbles: !/enter|leave/.test(type), cancelable: true, view: win, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 }, init);
		element.dispatchEvent(new win.MouseEvent(type, options));
	},

	async selectCollection(collection) {
		let pane = this.win.ZoteroPane;
		let libraryView = pane.libraryView;
		this.win.Zotero_Tabs.select(libraryView ? libraryView.tabID : "zotero-pane");
		await (libraryView ? libraryView.collectionsView : pane.collectionsView).selectCollection(collection.id);
		await this.wait(600);
	},

	/** Allow papers without placing cards. This isolates the tab controls from library gestures. */
	async openCanvas(items, name = "Test canvas") {
		const { plugin, win } = this;
		const papers = plugin.topLevel(items);
		const board = await plugin.boards.create(papers[0].libraryID, name);
		const tabID = await plugin.openCanvas(board, { win });
		const entry = plugin._tabs.get(tabID);
		const frame = this.frame(entry.iframe, tabID);
		const app = await this.until(() => {
			const page = frame.page?.PaperCanvasPage?.app;
			return page?.view?.canvas && page;
		}, 15000, "canvas tab");
		plugin.allowPapers(entry, papers);
		await app.refresh("detail");
		await this.until(() => app.nodes.length === papers.length, 15000, "papers of the canvas");
		return { ...frame, app, board, entry };
	},

	/** The page of the Canvas tab in the library pane, once a board is shown there. */
	async paneCanvas(panel, board = null) {
		if (board) await panel.showBoard(board);
		const entry = await this.until(() => panel.canvas?.activeView && panel.canvas, 15000, "canvas in the library pane");
		const frame = this.frame(entry.iframe);
		const app = await this.until(() => {
			const page = frame.page?.PaperCanvasPage?.app;
			return page?.view?.canvas && page;
		}, 15000, "canvas page in the library pane");
		return { frame, app, entry };
	},

	// Keep every input local. Use Zotero's own API to create items and attachments.
	async seed({ pdfDir = null, limit = 0 } = {}) {
		const sample = await IOUtils.readJSON(this.fixture);
		let specs = limit ? sample.items.slice(0, limit) : sample.items;
		let libraryID = Zotero.Libraries.userLibraryID;
		let collection = new Zotero.Collection();
		collection.libraryID = libraryID;
		collection.name = sample.name;
		await collection.saveTx();
		let sub = new Map();
		for (let group of sample.groups) {
			if (!specs.some(s => s.group === group)) continue;
			let c = new Zotero.Collection();
			c.libraryID = libraryID;
			c.name = group;
			c.parentID = collection.id;
			await c.saveTx();
			sub.set(group, c);
		}
		let items = [];
		await Zotero.DB.executeTransaction(async () => {
			for (let spec of specs) {
				const conference = /proceedings|conference|workshop|findings|\b(acl|emnlp|naacl|coling|iclr|neurips)\b/i.test(spec.venue);
				const item = new Zotero.Item(conference ? "conferencePaper" : "journalArticle");
				item.libraryID = libraryID;
				item.setField("title", spec.title);
				item.setField("date", String(spec.year));
				item.setField("abstractNote", spec.abstract);
				item.setField(conference ? "proceedingsTitle" : "publicationTitle", spec.venue);
				item.setCreators((spec.authors || []).map((a) => {
					let [last, first] = a.split(", ");
					return { lastName: last, firstName: first || "", creatorType: "author" };
				}));
				item.setCollections([(sub.get(spec.group) || collection).id]);
				await item.save();
				items.push(item);
			}
		});
		let pdfs = 0;
		if (pdfDir) {
			for (let i = 0; i < items.length; i++) {
				let file = PathUtils.join(pdfDir, `${i}.pdf`);
				if (!(await IOUtils.exists(file))) continue;
				await Zotero.Attachments.importFromFile({ file, parentItemID: items[i].id });
				pdfs++;
			}
		}
		return { collection, items, pdfs };
	}
};
