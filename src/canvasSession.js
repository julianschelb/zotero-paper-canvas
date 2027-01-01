/* Each board grants access only to papers already on it or added by Zotero.
 * A late refresh cannot change permissions or selection in the next snapshot. */
/* global PaperCanvasModel, PaperCanvasBoards, PaperCanvasEditors, PaperCanvasNativeColours, Zotero */
"use strict";

var PaperCanvasTabSession = class {
	constructor(plugin, entry) {
		this.plugin = plugin;
		this.entry = entry;
		this.sequence = 0;
		this.lastEdit = 0;
	}

	get closed() {
		return this.entry.closed || this.plugin._shuttingDown;
	}

	async loadPapers() {
		if (this.closed) return null;
		const { entry } = this;
		const sequence = ++this.sequence;
		const cancelled = () => this.closed || sequence !== this.sequence;
		await this.plugin.boardPapers(entry);
		if (cancelled()) return null;

		const nodes = await PaperCanvasModel.loadPapers(entry.scope.itemIDs, cancelled);
		if (cancelled()) return null;
		entry.itemIDs = new Set(nodes.map(paper => paper.id));
		entry.libraryID = entry.board.libraryID;
		entry.count = nodes.length;
		if (entry.deck) await this.syncItemPane();
		return cancelled() ? null : { sequence, nodes, name: entry.board.name };
	}

	async syncItemPane() {
		const { entry, plugin } = this;
		const selected = entry.selected.filter(id => entry.itemIDs.has(id));
		if (!selected.length || selected.length !== entry.selected.length) await plugin.showSelection(entry, selected);
		else plugin.refreshReader(entry);
	}

	paperIDs(ids) {
		const list = [...new Set([].concat(ids || []).map(Number))];
		if (this.closed || list.some(id => !Number.isSafeInteger(id) || !this.entry.itemIDs?.has(String(id)))) {
			throw new Error("A selected paper is no longer in this view.");
		}
		return list;
	}

	paperID(value) {
		if (!["string", "number"].includes(typeof value) || !/^[1-9]\d*$/.test(String(value))) {
			throw new Error("Invalid paper ID.");
		}
		return this.paperIDs(value)[0];
	}

	getSettings() {
		const { entry } = this;
		const doc = entry.iframe.ownerDocument;
		const root = doc.documentElement;
		const style = doc.defaultView.getComputedStyle(root);

		return {
			companion: !!this.plugin.companion.available,
			version: this.plugin.version,
			fontSize: style.fontSize,
			fontFamily: style.fontFamily,
			density: root.getAttribute("zoteroUIDensity") || "comfortable",
			// The page keeps its own copies until these arrive, and where one is missing.
			nativeColours: PaperCanvasNativeColours.read(doc.defaultView),
			board: { id: entry.board.id, name: entry.board.name },
			platform: Zotero.isMac ? "mac" : Zotero.isWin ? "win" : "linux",
			embedded: !!entry.libraryPane,
			initialSelection: entry.initialSelection,
			paneOpen: !entry.pane?.collapsed,
			readerAvailable: typeof Zotero.Reader?.openPreview === "function",
			readerOpen: !!entry.reader
		};
	}

	loadState() {
		this.desk ||= PaperCanvasBoards.session(this.entry.board);
		this.lastEdit = 0;
		// A page whose file is open elsewhere rests until it comes to the front.
		PaperCanvasEditors.opened(this.plugin, this.entry);
		return this.desk.load();
	}

	recoveryWarning() {
		const retry = !!this.desk?.recovery;
		const recovery = retry && (this.desk.otherDrafts
			? "Several windows could not save. Retry before quitting Zotero to save this draft and keep the others as conflict copies in paper-canvas/" + this.desk.store.folder + "."
			: "The last save failed. Your edits are in memory. Retry or save a copy before quitting Zotero.");
		return { retry, message: [recovery, this.desk?.warning].filter(Boolean).join(" ") };
	}

	// When closing, the page sends a final synchronous snapshot after the tab
	// is marked closed. A delayed autosave must never replace that snapshot.
	async saveState(json, edit, closing = false) {
		if (this.entry.suspended || edit < this.lastEdit) return;
		if (Number.isSafeInteger(edit)) this.lastEdit = edit;
		await this.desk.save(json, closing);
		if (!closing) PaperCanvasEditors.saved(this.plugin, this.entry);
	}

};
