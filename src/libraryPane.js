/* A board follows a library, not the current collection. Zotero still owns
 * the native item list, the search query and its selection. */
/* global PaperCanvasDesk, PaperCanvasBoards, PaperCanvasEditors, Zotero */
"use strict";

var PaperCanvasLibraryPane = class {
	constructor(plugin, win, view, tree, layout) {
		this.plugin = plugin;
		this.win = win;
		this.view = view;
		this.tree = tree;
		this.layout = layout;
		this.canvas = null;                 // the board that is open in the Canvas tab
		this.onRefresh = () => this.scheduleRefresh();
	}

	/** The page the user sees. It takes the turn to edit its file from any other page of that file. */
	get activeEntry() {
		return this.canvas;
	}

	toggle() {
		if (this.table) this.close();
		else this.open();
	}

	open() {
		if (this.table || !this.tree.isConnected || !this.view.itemsView) return;
		const scope = this.scopeForTree(this.view.itemsView);
		if (!scope) return;
		if (this.plugin.companion?.show(this) === false) return;
		this.table = this.view.itemsView;
		this.button = this.tree.ownerDocument.getElementById(this.view.tabID
			? this.plugin.BUTTON_ID + "-" + this.view.tabID : this.plugin.BUTTON_ID);
		this.button?.setAttribute("checked", "true");
		this.button?.setAttribute("aria-pressed", "true");
		this.layout.mount({
			onClose: () => this.close(), onOpenTab: () => this.openTab(),
			onNewCanvas: () => this.newCanvas()
		});
		this.observeTree();
		this.refresh();
	}

	// Newer trees expose event bindings. The older tree sends the same
	// events through addListener. Only subscribe while the pane is visible.
	observeTree() {
		const binding = this.table.onRefresh;
		if (binding?.addListener) {
			binding.addListener(this.onRefresh);
			this.stopObserving = () => binding.removeListener(this.onRefresh);
		}
		else if (this.table.addListener) {
			this.table.addListener("refresh", this.onRefresh);
			this.stopObserving = () => this.table.removeListener("refresh", this.onRefresh);
		}
	}

	close() {
		this.button?.removeAttribute("checked");
		this.button?.setAttribute("aria-pressed", "false");
		this.stopObserving?.();
		this.stopObserving = null;
		clearTimeout(this.timer);
		this.release(this.canvas);
		this.libraryID = this.canvas = this.table = null;
		this.layout.unmount();
		this.tabChanged();
	}

	// Take the final snapshot of a page before its frame goes.
	release(entry) {
		if (entry) PaperCanvasEditors.flush(entry, true);
	}

	/** The canvas that was open last in this library, once the tab is shown. */
	openCanvasTab() {
		// A change of collection and a click on the tab can ask at the same time.
		this.findingCanvas ||= this.findCanvas().finally(() => { this.findingCanvas = null; });
		return this.findingCanvas;
	}

	async findCanvas() {
		const libraryID = this.libraryID;
		if (this.canvas?.board.libraryID === libraryID || !libraryID) return;
		const remembered = this.layout.sizes.boards?.[libraryID];
		const boards = await PaperCanvasBoards.list(libraryID);
		const board = boards.find(entry => entry.id === remembered) || boards[0] || null;
		if (!this.table || libraryID !== this.libraryID || this.canvas?.board.libraryID === libraryID) return;
		this.mountCanvas(board);
	}

	/** Shows a board in the Canvas tab and returns its page entry. */
	async showBoard(board) {
		if (!this.table) return null;
		const current = this.canvas?.board;
		if (current?.libraryID !== board.libraryID || current.id !== board.id) this.mountCanvas(board);
		return this.canvas;
	}

	async newCanvas() {
		const libraryID = this.libraryID;
		const board = libraryID && await this.plugin.newBoard(this.win, libraryID);
		if (board) await this.showBoard(board);
	}

	mountCanvas(board, reloaded = null) {
		const previous = this.canvas;
		if (previous) this.release(previous);
		this.canvas = null;
		if (board) {
			const { plugin, win } = this;
			const iframe = plugin.createFrame(win.document);
			const entry = this.canvas = {
				iframe, win, libraryPane: this, ...plugin.canvasFields({ ...board }),
				selected: [], selectionToken: 0, itemIDs: new Set(), libraryID: board.libraryID
			};
			// A page that is loaded again keeps the papers Zotero has given it.
			for (const id of reloaded?.added || []) entry.added.add(id);
			entry.pendingDrops = reloaded?.pendingDrops;
			plugin.attachHost(iframe, plugin.makeHost(null, entry), entry.session);
			this.layout.sizes.boards = { ...this.layout.sizes.boards, [board.libraryID]: board.id };
			this.layout.save();
		}
		this.layout.setFrame(this.canvas?.iframe || null);
		this.layout.setBoard(board?.name || "");
		this.tabChanged();
	}

	// Another page is in front now, and the list beside the tree marks another board.
	tabChanged() {
		PaperCanvasEditors.changed(this.plugin, this.win);
		this.plugin._canvasLists?.get(this.view)?.render();
	}

	canvasRenamed(entry) {
		if (entry === this.canvas) this.layout.setBoard(entry.board.name);
	}

	/** The board was deleted. Show the next one of the library, or the offer for a first. */
	closeCanvas(entry) {
		if (entry !== this.canvas) return;
		this.mountCanvas(null);
		this.openCanvasTab().catch(error => Zotero.logError(error));
	}

	boardsChanged() {
		// A first board, or one found from an earlier version, fills the empty tab.
		if (this.table && !this.canvas) this.openCanvasTab().catch(error => Zotero.logError(error));
	}

	refreshLibrary(except, libraries) {
		const canvas = this.canvas;
		if (canvas?.iframe._pcReady && canvas.iframe !== except && (!libraries || libraries.has(canvas.libraryID))) {
			this.plugin.post(canvas.iframe, { pc: "refresh" });
		}
	}

	scheduleRefresh() {
		if (!this.table) return;
		// A sort, an item edit and several collection notifications can
		// arrive in one burst. Always read the final native result set.
		clearTimeout(this.timer);
		this.timer = setTimeout(() => this.refresh(), 90);
	}

	// The scope is that of the list the panel shows. While Zotero changes the
	// collection, its tree can name the next one before the list holds its items.
	// A multi-collection result has no single parent. Use the library as
	// its grouping root, but never combine papers from different libraries.
	scopeForTree(table = this.table) {
		const rows = table.collectionTreeRows || [table.collectionTreeRow].filter(Boolean);
		if (table.viewMode === "duplicates" || rows.some(row => row.isTrash?.() || row.isDuplicates?.())) return null;
		if (!rows.length) return this.plugin.scopeForSelection(this.win, this.view);
		if (rows.length === 1) return this.plugin.scopeForRows(rows);
		const libraries = new Set(rows.map(row => row.ref?.libraryID));
		const [libraryID] = libraries;
		return libraryID && libraries.size === 1 ? { type: "library", libraryID } : null;
	}

	refresh() {
		if (!this.table || this.plugin._shuttingDown) return;
		const scope = this.scopeForTree();
		if (!scope) {
			this.close();
			return;
		}
		this.libraryID = this.libraryOf(scope);
		if (this.canvas && this.canvas.board.libraryID !== this.libraryID) this.mountCanvas(null);
		this.openCanvasTab().catch(error => Zotero.logError(error));
	}

	// Zotero removed the pane's single-library getter. It throws while several
	// collections are selected, which is a result set this pane does show.
	libraryOf(scope) {
		return scope.type === "collection" ? Zotero.Collections.get(scope.id)?.libraryID : scope.libraryID;
	}

	selectedPapers() {
		return this.plugin.topLevel(this.table.getSelectedItems()).map(item => String(item.id));
	}

	ready(entry) {
		if (entry === this.canvas) {
			entry.activeView = "desk";
			this.plugin.canvasReady(entry);
		}
	}

	// Some versions of Zotero give their list the focus with a selection. A
	// selection that was made in the panel leaves the keyboard in the panel.
	async selectKeepingFocus(entry, ids) {
		const doc = this.win.document;
		const inPanel = doc.activeElement === entry.iframe;
		await this.table.selectItems(ids, true);
		if (inPanel && doc.activeElement !== entry.iframe && entry.iframe.isConnected) entry.iframe.focus();
	}

	/** A card can show a paper from any collection. The list follows where it
	 * holds that paper and keeps its own selection where it does not. The PDF
	 * and the item pane follow the card either way. */
	async selectCards(entry, ids) {
		entry.selected = ids.map(String);
		const listed = new Set(this.plugin.topLevel(this.table.getSortedItems()).map(item => item.id));
		const rows = ids.filter(id => listed?.has(id));
		if (rows.length && rows.length === ids.length && rows.join() !== this.selectedPapers().join()) {
			return this.selectKeepingFocus(entry, rows);
		}

		// Neither an outside card nor the already selected row triggers a
		// selection event. Tell the reader directly, including on the way back.
		if (entry !== this.canvas || ids.length !== 1) return;
		const paper = Zotero.Items.get(ids[0]);
		if (paper) this.plugin._libraryReaders.get(this.view)?.showElsewhere(paper);
	}

	/** Explicit navigation from a card to its paper in the library. */
	showInLibrary(id) {
		return this.win.ZoteroPane.selectItem(id);
	}

	async openPDF(id, pageIndex) {
		const reader = this.plugin._libraryReaders.get(this.view);
		if (!reader) return this.plugin.openPDF(id, pageIndex, this.win);
		await reader.openPaper(Zotero.Items.get(id), pageIndex);
		return true;
	}

	// A browser can finish a drag after a different board has replaced it.
	handleDrag(event, entry = this.canvas) {
		if (entry === this.canvas) this.plugin.handleBoardDrag(entry, event);
	}

	/** Add Paper on the canvas takes the papers that are selected in Zotero's list. */
	addSelection(entry) {
		if (entry !== this.canvas || !this.table) return [];
		return this.plugin.allowPapers(entry, this.table.getSelectedItems());
	}

	async openTab() {
		const entry = this.activeEntry;
		if (!entry?.activeView || this.opening) return;
		this.opening = true;
		try {
			PaperCanvasEditors.flush(entry);
			await PaperCanvasDesk.flush();
			if (entry !== this.activeEntry) return;
			await this.plugin.openCanvas(entry.board, { win: this.win });
		}
		finally {
			this.opening = false;
		}
	}

	/** Another editor saved this page's file. Load it again in place. */
	reload(entry) {
		if (entry === this.canvas) this.mountCanvas({ ...entry.board }, entry);
	}
};
