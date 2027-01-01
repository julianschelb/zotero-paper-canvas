/* Register the library panel and manage the independent board tabs. */
/* global Zotero, IOUtils, PathUtils, Localization, PaperCanvasModel, PaperCanvasDesk */
/* global PaperCanvasReader, PaperCanvasLibraryLayout, PaperCanvasLibraryPane, PaperCanvasEditors */
/* global PaperCanvasBridge, PaperCanvasPane, PaperCanvasNavigation, PaperCanvasLibraryChanges */
/* global PaperCanvasNativeColours, PaperCanvasBoards, PaperCanvasCanvases, PaperCanvasCanvasList */
/* global PaperCanvasImport, PaperCanvasCompanion */
"use strict";

var PaperCanvas = {
	// Preserve the entry points used by Zotero and other plugin components.
	...PaperCanvasBridge,
	...PaperCanvasPane,
	...PaperCanvasNavigation,
	...PaperCanvasCanvases,

	pluginID: "paper-canvas@julianschelb.github.io",
	TAB_TYPE: "papercanvas",          // no "-" allowed: Zotero splits tab types on it
	PAGE: "resource://paper-canvas/canvas.html",
	STYLE_ID: "paper-canvas-style",
	BUTTON_ID: "paper-canvas-tb",
	PDF_BUTTON_ID: "paper-canvas-tb-pdf",

	version: null,
	rootURI: null,
	_menuIDs: [],
	_menuKeys: [],
	_libraryReaders: new Map(),
	_libraryPanes: new Map(),
	_canvasLists: new Map(),              // library view -> the list of canvases below its collection tree
	nativeColours: PaperCanvasNativeColours,
	boards: PaperCanvasBoards,
	editors: PaperCanvasEditors,
	desk: PaperCanvasDesk,
	_prefPaneID: null,
	_notifierID: null,
	_tabs: new Map(),                   // tab ID -> { win, iframe, scope, key, pane, deck, details, message, sidenav, … }
	_opening: new Map(),                // scope key -> in-flight tab creation
	_windows: new Set(),
	_closingWindows: new WeakSet(),      // Zotero is closing their tabs, not the user
	_toolbarButtons: new Set(),
	_canvasReturns: new Map(),            // destination library view -> button and original canvas tab
	_shuttingDown: false,

	log(msg) {
		Zotero.debug(`Paper Canvas: ${msg}`);
	},

	pref(name, fallback) {
		const value = Zotero.Prefs.get(`papercanvas.${name}`);
		return value === undefined || value === null || value === "" ? fallback : value;
	},

	setPref(name, value) {
		Zotero.Prefs.set(`papercanvas.${name}`, value);
	},

	get dir() {
		return PathUtils.join(Zotero.DataDirectory.dir, "paper-canvas");
	},

	async importBoards() {
		this.importSummary = await PaperCanvasImport.run();
		return this.importSummary;
	},

	companionChanged() {
		for (const { iframe } of this.canvasEntries()) {
			if (iframe?._pcReady) this.post(iframe, { pc: "companion", available: !!this.companion.available });
		}
	},

	/** A string of locale/…/paper-canvas.ftl, for text that is set from code. */
	string(id, args) {
		try {
			if (!this._l10n) this._l10n = new Localization(["paper-canvas.ftl"], true);
			return this._l10n.formatValueSync(id, args) || id;
		}
		catch (e) {
			return id;
		}
	},

	// ------------------------------------------------------------------ lifecycle
	async startup({ version, rootURI }) {
		this.version = version;
		this.rootURI = rootURI;
		this._shuttingDown = false;
		Zotero.PaperCanvas = this;                       // reachable from the settings pane
		this.companion = new PaperCanvasCompanion(this);
		// Zotero has no restore hook for a plugin's tab type and would stop restoring the remaining
		// tabs when it meets one, so our tabs are taken out of the saved session; restoreTabs() below
		// brings them back from our own list.
		Zotero.initializationPromise.then(() => !this._shuttingDown && this.scrubSessionState()).catch(e => Zotero.logError(e));
		const errors = [];
		const step = async (name, fn) => {
			try {
				await fn();
			}
			catch (e) {
				errors.push(`${name}: ${e && e.message ? e.message : e}`);
				Zotero.logError(e);
			}
		};
		await step("import", async () => {
			this.importSummary = await PaperCanvasImport.firstStart();
		});
		await step("menus", () => this.registerMenus());
		await step("preferences", () => this.registerPrefPane());
		await step("notifier", () => this.registerNotifier());
		// Rename the tabs of a renamed board and close those of a deleted one.
		PaperCanvasBoards.onChange = () => this.boardsChanged().catch(e => Zotero.logError(e));
		for (const win of Zotero.getMainWindows()) {
			this.onMainWindowLoad(win);
		}
		this.log("started " + version);
		await this.writeStatus(errors);
		Zotero.uiReadyPromise.then(() => !this._shuttingDown && this.restoreTabs()).catch(e => Zotero.logError(e));
	},

	/** <data dir>/paper-canvas/status.json records startup registrations for support and smoke tests. */
	async writeStatus(errors) {
		try {
			const dir = this.dir;
			await IOUtils.makeDirectory(dir, { ignoreExisting: true });
			await IOUtils.writeJSON(PathUtils.join(dir, "status.json"), {
				version: this.version,
				zotero: Zotero.version,
				started: new Date().toISOString(),
				menus: this._menuIDs.length,
				menuIDs: [...this._menuIDs],
				menuKeys: [...this._menuKeys],
				preferencePane: this._prefPaneID || null,
				errors
			});
		}
		catch (e) {
			Zotero.logError(e);
		}
	},

	async shutdown() {
		this._shuttingDown = true;
		// Release each registration independently. Calls start synchronously
		// so final tab snapshots are captured before their browsers disappear.
		const pending = [];
		const release = operation => {
			try {
				pending.push(operation());
			}
			catch (error) {
				Zotero.logError(error);
			}
		};

		release(() => this.closeMenus());
		clearTimeout(this._refreshTimer);
		if (this._notifierID) release(() => Zotero.Notifier.unregisterObserver(this._notifierID));
		this._notifierID = null;
		for (const [tabID, tab] of this._tabs) {
			release(() => tab.win.Zotero_Tabs.close(tabID));
			if (!tab.closed) release(() => this.finishTab(tab));
		}
		this._tabs.clear();

		this.unregisterControls(release);
		for (const win of this._windows) release(() => this.onMainWindowUnload(win));
		release(() => PaperCanvasEditors.reset());
		PaperCanvasBoards.onChange = null;
		delete Zotero.PaperCanvas;
		release(() => this.companion?.stop());

		// A disabled plugin can immediately start again in the same scope.
		release(() => PaperCanvasReader.flush());
		release(() => PaperCanvasDesk.flush());
		// The next start reads the list of boards from disk again.
		release(() => PaperCanvasBoards.reset());
		for (const result of await Promise.allSettled(pending)) {
			if (result.status === "rejected") Zotero.logError(result.reason);
		}
	},

	unregisterControls(release) {
		for (const menuID of this._menuIDs) release(() => Zotero.MenuManager.unregisterMenu(menuID));
		this._menuIDs = [];
		this._menuKeys = [];
		if (this._prefPaneID) release(() => Zotero.PreferencePanes.unregister(this._prefPaneID));
		this._prefPaneID = null;
	},

	onMainWindowLoad(win) {
		if (this._shuttingDown || this._windows.has(win)) return;
		this._windows.add(win);
		const doc = win.document;
		try {
			win.addEventListener("pagehide", this);
			win.addEventListener("activate", this);
			this.nativeColours.watch(this, win);
			win.MozXULElement.insertFTLIfNeeded("paper-canvas.ftl");
			// The look of everything we add to Zotero's own window: the tab's item pane, the icons
			const link = doc.createElement("link");
			link.id = this.STYLE_ID;
			link.rel = "stylesheet";
			link.href = this.rootURI + "content/zotero.css";
			doc.documentElement.appendChild(link);
			if (win.ZoteroPane && Array.isArray(win.ZoteroPane.libraryViews)) {
				for (const view of win.ZoteroPane.libraryViews) this.onLibraryViewLoad(win, view);
			}
			else {
				this.addToolbarButton(win);
				this.watchLibrary(win, win.ZoteroPane);
			}
			// Let Zotero continue restoring other tabs if a plugin tab survived session cleanup.
			const hooks = win.Zotero_Tabs?.tabHooks;
			if (hooks?.restoreState) {
				hooks.restoreState[this.TAB_TYPE] = async () => ({ itemID: null });
			}
		}
		catch (e) {
			Zotero.logError(e);
		}
	},

	/** Zotero closes every tab of a window that unloads, on quit too. The list of open
	 * canvases keeps them, so the next session can bring them back. On quit this hook runs
	 * before the tabs close; when only the window closes, its pagehide comes first. */
	handleEvent(event) {
		const win = event.currentTarget;
		if (event.type === "pagehide" && event.target === win.document) this._closingWindows.add(win);
		// The page in front of the window that is used now takes the turn to edit its file.
		if (event.type === "activate" && event.target === win) PaperCanvasEditors.changed(this, win);
	},

	onMainWindowUnload(win) {
		this._closingWindows.add(win);
		this.closeMenus(win);
		for (const [view, library] of this._libraryPanes) {
			if (library.win === win) this.stopWatchingLibrary(view);
		}
		for (const [view, { entry }] of this._canvasReturns) {
			if (entry.win === win) this.clearCanvasReturn(view);
		}
		for (const [tabID, tab] of [...this._tabs]) {
			if (tab.win === win) {
				this.finishTab(tab);
				this._tabs.delete(tabID);
			}
		}
		this._windows.delete(win);
		// Also runs when the plugin is disabled while the window stays open: take back what was added to it
		try {
			const doc = win.document;
			win.removeEventListener("pagehide", this);
			win.removeEventListener("activate", this);
			this.nativeColours.unwatch(win);
			const hooks = win.Zotero_Tabs?.tabHooks;
			if (hooks?.restoreState) delete hooks.restoreState[this.TAB_TYPE];
			for (const button of this._toolbarButtons) {
				if (button.ownerDocument === doc) {
					button.remove();
					this._toolbarButtons.delete(button);
				}
			}
			for (const selector of [`#${this.STYLE_ID}`, `#${this.BUTTON_ID}`, "link[href=\"paper-canvas.ftl\"]"]) {
				const element = doc.querySelector(selector);
				if (element) element.remove();
			}
		}
		catch (e) {
			// window already gone
		}
	},

	/** A button in the toolbar above the item list: the view of the collection that is selected. */
	onLibraryViewLoad(win, libraryView) {
		if (this._shuttingDown || !libraryView || libraryView.loaded === false) return;
		this.addToolbarButton(win, libraryView);
		this.watchLibrary(win, libraryView);
	},

	onLibraryViewUnload(win, libraryView) {
		this.stopWatchingLibrary(libraryView);
		this.clearCanvasReturn(libraryView);
		const toolbar = libraryView && libraryView.getElement("zotero-items-toolbar");
		for (const button of toolbar?.querySelectorAll(`.${this.BUTTON_ID}, .${this.PDF_BUTTON_ID}`) || []) {
			button.remove();
			this._toolbarButtons.delete(button);
		}
	},

	// A second plugin can become the PDF owner without reloading the library view.
	toolbarButton(win, view, name, l10n, action) {
		const doc = win.document;
		const button = doc.createXULElement("toolbarbutton");
		button.id = view.tabID ? `${name}-${view.tabID}` : name;
		button.className = `zotero-tb-button ${name}`;
		button.setAttribute("tabindex", "0");
		button.setAttribute("aria-pressed", "false");
		button.setAttribute("data-l10n-id", l10n);
		button.addEventListener("command", () => this.runCommand(action));
		this._toolbarButtons.add(button);
		return button;
	},

	addToolbarButton(win, libraryView = null) {
		const doc = win.document;
		const toolbar = libraryView ? libraryView.getElement("zotero-items-toolbar") : doc.getElementById("zotero-items-toolbar");
		if (!toolbar || toolbar.querySelector(`.${this.BUTTON_ID}`)) return;
		const view = libraryView || win.ZoteroPane;
		const button = this.toolbarButton(win, view, this.BUTTON_ID, "paper-canvas-toolbar-open",
			() => this._libraryPanes.get(view)?.toggle());
		const after = libraryView ? libraryView.getElement("zotero-tb-note-add") : doc.getElementById("zotero-tb-note-add");
		if (after?.parentNode === toolbar) after.after(button);
		else toolbar.appendChild(button);
		this.createPDFButton(win, view);
	},

	createPDFButton(win, view) {
		if (!this.companion.ownsPDF || typeof Zotero.Reader?.openPreview !== "function") return;
		const suffix = view.tabID ? "-" + view.tabID : "";
		const anchor = win.document.getElementById(this.BUTTON_ID + suffix);
		if (!anchor || win.document.getElementById(this.PDF_BUTTON_ID + suffix)) return;
		anchor.after(this.toolbarButton(win, view, this.PDF_BUTTON_ID, "paper-canvas-toolbar-pdf",
			() => this._libraryReaders.get(view)?.toggle()));
	},

	scrubSessionState() {
		try {
			const state = Zotero.Session?.state;
			for (const win of state?.windows || []) {
				if (Array.isArray(win.tabs)) {
					win.tabs = win.tabs.filter(tab => !(tab.type || "").startsWith(this.TAB_TYPE));
				}
			}
		}
		catch (e) {
			Zotero.logError(e);
		}
	},

	rememberTabs() {
		if (!this._shuttingDown) this.rememberCanvases();
	},

	async restoreTabs() {
		await this.restoreCanvases(this.savedCanvases());
	},

	registerMenus() {
		const add = (options) => {
			const id = Zotero.MenuManager.registerMenu(options);
			if (id) {
				this._menuIDs.push(id);
				this._menuKeys.push(options.menuID);
			}
			else this.log(`menu ${options.menuID} was rejected`);
		};
		const needsItems = (ev, ctx) => ctx.setEnabled(PaperCanvasModel.topLevel(ctx.items).length > 0);
		add({
			menuID: "paper-canvas-item",
			pluginID: this.pluginID,
			target: "main/library/item",
			menus: [
				{
					menuType: "menuitem",
					l10nID: "paper-canvas-item-canvas",
					icon: this.rootURI + "content/icons/canvas16.svg",
					onShowing: needsItems,
					onCommand: (ev, ctx) => this.runCommand(() => this.chooseBoardFor(ctx.items, ev.target.ownerDocument.defaultView))
				}
			]
		});
	},

	watchLibrary(win, view) {
		if (!view || this._libraryPanes.has(view)) return;
		const tree = view === win.ZoteroPane
			? win.document.getElementById("zotero-items-tree")
			: view.getElement("zotero-items-tree");
		if (!tree) return;

		this._canvasLists.set(view, new PaperCanvasCanvasList(this, win, view));
		// The native list and both optional neighbours belong to one library tab.
		const layout = new PaperCanvasLibraryLayout(win, tree);
		const pane = new PaperCanvasLibraryPane(this, win, view, tree, layout);
		this._libraryPanes.set(view, pane);
		if (Zotero.Reader?.openPreview) {
			this.companion.watch(view, pane);
		}
	},

	stopWatchingLibrary(view) {
		this._canvasLists.get(view)?.destroy();
		this._canvasLists.delete(view);
		this._libraryPanes.get(view)?.close();
		this._libraryPanes.delete(view);
		this.companion.unwatch(view);
	},

	async registerPrefPane() {
		this._prefPaneID = await Zotero.PreferencePanes.register({
			pluginID: this.pluginID,
			src: this.rootURI + "content/preferences.xhtml",
			scripts: [this.rootURI + "content/preferences.js"],
			image: this.rootURI + "content/icons/canvas16.svg",
			label: "Paper Canvas"
		});
	},

	attachmentRead(attachment) {
		this._changes?.rememberAttachment(attachment);
	},

	registerNotifier() {
		const observer = this._changes = new PaperCanvasLibraryChanges(this);
		const changes = ["item", "collection-item", "item-tag", "collection", "tab"];
		this._notifierID = Zotero.Notifier.registerObserver(observer, changes, "papercanvas");
	},

	openPreferences() {
		Zotero.Utilities.Internal.openPreferences(this._prefPaneID, {});
	},

	scopeForRows(rows) {
		const row = rows && rows[0];
		if (row && row.isCollection && row.isCollection()) {
			return { type: "collection", id: row.ref.id };
		}
		const libraryID = row && row.ref ? row.ref.libraryID : Zotero.Libraries.userLibraryID;
		return { type: "library", libraryID };
	},

	scopeForSelection(win = null, libraryView = null) {
		if (libraryView && typeof libraryView.getCollectionTreeRows === "function") {
			const rows = libraryView.getCollectionTreeRows();
			return rows.length ? this.scopeForRows(rows) : null;
		}
		const pane = (win && win.ZoteroPane) || Zotero.getActiveZoteroPane();
		if (!pane) return null;
		if (typeof pane.getCollectionTreeRows === "function") {
			const rows = pane.getCollectionTreeRows();
			return rows.length ? this.scopeForRows(rows) : null;
		}
		const collection = pane.getSelectedCollection();
		if (collection) return { type: "collection", id: collection.id };
		return { type: "library", libraryID: pane.getSelectedLibraryID() };
	},

	topLevel(items) {
		return PaperCanvasModel.topLevel(items);
	},

	async runCommand(action) {
		try {
			return await action();
		}
		catch (e) {
			Zotero.logError(e);
		}
	},

	async createCanvasTab(board, { select, win }) {
		win = win || Zotero.getMainWindow();
		const name = board.name;
		if (this._shuttingDown || !win || win.closed) return null;
		const tab = win.Zotero_Tabs.add({
			type: this.TAB_TYPE,
			title: name,
			data: { icon: "paper-canvas" },
			select,
			onClose: () => {
				const closed = this._tabs.get(tab.id);
				for (const [view, { entry }] of this._canvasReturns) {
					if (entry === closed) this.clearCanvasReturn(view);
				}
				if (closed) this.finishTab(closed);
				this._tabs.delete(tab.id);
				if (!this._closingWindows.has(win)) this.rememberTabs();
			}
		});
		const entry = this.buildTab(win, tab);
		Object.assign(entry, this.canvasFields({ ...board }));
		entry.title = name;
		this._tabs.set(tab.id, entry);
		const host = this.makeHost(tab.id, entry);
		this.attachHost(entry.iframe, host, entry.session);
		// Zotero can announce a selected tab before it has returned its ID.
		if (select) PaperCanvasEditors.changed(this, win);
		this.rememberTabs();
		return tab.id;
	},

	finishTab(entry) {
		if (entry.closed) return;
		entry.closed = true;
		entry.selectionToken++;

		// A reader or window may already be detached. Capture edits before
		// touching any host resource whose cleanup could throw.
		try {
			const page = entry.iframe.contentWindow;
			if (page) page.dispatchEvent(new page.Event("paper-canvas-flush"));
		}
		catch (error) {
			Zotero.logError(error);
		}
		PaperCanvasEditors.left(entry);
		try {
			entry.reader?.destroy();
		}
		catch (error) {
			Zotero.logError(error);
		}
		entry.reader = null;
		entry.win.removeEventListener("resize", entry.onResize);
		this.releaseItemPane(entry.details);
	},

	frames(libraries = null) {
		const frames = [];
		for (const entry of this._tabs.values()) {
			if (libraries && entry.libraryID && !libraries.has(entry.libraryID)) continue;
			if (!entry.closed && entry.iframe?.contentWindow) frames.push(entry.iframe);
		}
		return frames;
	},

	/** User actions refresh all views. Library notifications can narrow the work. */
	refreshViews(except = null, libraries = null) {
		if (this._shuttingDown) return;
		for (const pane of this._libraryPanes.values()) pane.refreshLibrary(except, libraries);
		for (const frame of this.frames(libraries)) {
			if (frame !== except && frame._pcHost) this.post(frame, { pc: "refresh" });
		}
	},

	async openPDF(itemID, pageIndex = null, win = null) {
		const attachment = await PaperCanvasDesk.attachment(itemID);
		if (!attachment) return false;
		const location = Number.isInteger(pageIndex) && pageIndex >= 0 ? { pageIndex } : null;
		await Zotero.Reader.open(attachment.id, location, { window: win });
		return true;
	},
};
