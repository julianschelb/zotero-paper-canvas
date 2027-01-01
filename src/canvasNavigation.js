/* Route canvas actions to the originating Zotero window. Validate item access
 * again whenever a request crosses the asynchronous host/page boundary.
 */
/* global Zotero, Components */
"use strict";

var PaperCanvasNavigation = {
	clearCanvasReturn(view) {
		this._canvasReturns.get(view)?.button.remove();
		this._canvasReturns.delete(view);
	},

	/** The collection button keeps its usual meaning. An adjacent arrow takes
	 * the user back to the exact tab they left, even across collection boundaries. */
	offerCanvasReturn(entry) {
		if (this._tabs.get(entry.tabID) !== entry) return;
		const { win } = entry;
		const view = win.ZoteroPane.libraryView;
		const toolbar = view ? view.getElement("zotero-items-toolbar") : win.document.getElementById("zotero-items-toolbar");
		const canvasButton = toolbar?.querySelector(`.${this.BUTTON_ID}`);
		if (!canvasButton) return;
		const destination = view || win;
		this.clearCanvasReturn(destination);
		const button = win.document.createXULElement("toolbarbutton");
		button.className = "zotero-tb-button paper-canvas-back";
		button.setAttribute("tabindex", "0");
		button.setAttribute("data-l10n-id", "paper-canvas-toolbar-back");
		button.addEventListener("command", () => {
			this.clearCanvasReturn(destination);
			return this.runCommand(() => this.openCanvas(entry.board, { win }));
		});
		canvasButton.before(button);
		this._canvasReturns.set(destination, { button, entry });
	},

	async selectItem(itemID, win = null, collection = null) {
		win = win || Zotero.getMainWindow();
		const pane = win.ZoteroPane;
		let libraryView;
		// Zotero 11 selects or creates an appropriate library view in selectItem().
		if (typeof pane.openLibraryViewForLibrary !== "function") {
			win.Zotero_Tabs.select("zotero-pane");
		}
		else if (collection) {
			libraryView = await pane.openLibraryViewForLibrary(collection.libraryID);
			if (!libraryView) throw new Error("The library tab could not be opened.");
		}
		if (collection) {
			await (libraryView || pane).collectionsView.selectCollection(collection.id);
		}
		else if (win.Zotero_Tabs.selectedIsLibrary) {
			libraryView = pane.libraryView;
		}
		const selected = await pane.selectItem(Number(itemID), { libraryView });
		if (selected === false) throw new Error("The item is no longer available.");
	},

	async showFromCanvas(entry, itemID, collection = null) {
		await this.selectItem(itemID, entry.win, collection);
		if (entry.tabID) this.offerCanvasReturn(entry);
		return true;
	},

	/** Only expose destinations for a paper in the current canvas. */
	sourcePaper(entry, itemID) {
		const paper = entry.itemIDs?.has(String(itemID)) && Zotero.Items.get(Number(itemID));
		if (!paper || paper.deleted || !paper.isRegularItem()) throw new Error("This paper is no longer in the canvas.");
		return paper;
	},

	collectionPath(collection) {
		const names = [];
		const seen = new Set();
		while (collection && !seen.has(collection.id)) {
			seen.add(collection.id);
			names.unshift(collection.name);
			collection = collection.parentID && Zotero.Collections.get(collection.parentID);
		}
		return names.join(" › ");
	},

	/** Resolve the library-wide links only when the user asks for them. */
	async navigation(entry, itemID) {
		const paper = this.sourcePaper(entry, itemID);
		const notes = Zotero.Items.get(paper.getNotes());
		await Zotero.Items.loadDataTypes(notes, ["itemData"]);
		const collections = paper.getCollections().map(id => ({
			id: String(id), title: this.collectionPath(Zotero.Collections.get(id))
		}));
		return {
			notes: notes.map(note => ({ id: String(note.id), key: note.key, title: note.getNoteTitle() || "Untitled Note" })),
			collections: collections.sort((a, b) => a.title.localeCompare(b.title))
		};
	},

	/** Read just the pinned child. A saved Desk may outlive the note or its link to the paper. */
	async deskNote(entry, itemID, noteKey) {
		if (typeof noteKey !== "string" || !/^[A-Z0-9]{8}$/.test(noteKey)) return null;
		const attachedNote = () => {
			if (entry.closed) return null;
			const paper = this.sourcePaper(entry, itemID);
			const note = Zotero.Items.getByLibraryAndKey(paper.libraryID, noteKey);
			if (!note || note.deleted || !note.isNote() || note.libraryID !== paper.libraryID ||
				note.parentID !== paper.id || !paper.getNotes().includes(note.id)) return null;
			return note;
		};
		const note = attachedNote();
		if (!note) return null;
		await Zotero.Items.loadDataTypes([note], ["itemData", "note"]);
		if (attachedNote() !== note) return null;

		// Gecko's text encoder handles entities and paragraphs without inserting
		// Zotero's HTML or loading its embedded images into the Desk.
		const { classes, interfaces } = Components;
		const parser = classes["@mozilla.org/parserutils;1"].getService(interfaces.nsIParserUtils);
		const text = parser.convertToPlainText(note.getNote(), 0, 0).trim();
		return { id: String(note.id), key: note.key, title: note.getNoteTitle() || "Untitled Note", text };
	},

	/** Reject stale navigation before it can switch the active library tab.
	 * The selection token also distinguishes returning to the same source.
	 */
	async navigate(entry, sourceID, kind, targetID) {
		const paper = this.sourcePaper(entry, sourceID);
		const destinationID = Number(targetID);
		const token = entry.selectionToken;
		const request = entry.navigationRequest = (entry.navigationRequest || 0) + 1;
		const isCurrent = () => {
			// A tab switch need not change the selected paper in the old tab.
			const activeID = entry.win?.Zotero_Tabs?.selectedID;
			if (activeID != null && entry.tabID != null && activeID !== entry.tabID) return false;
			if (this._shuttingDown || entry.closed || paper.deleted) return false;
			return request === entry.navigationRequest && token === entry.selectionToken && entry.itemIDs.has(String(sourceID));
		};
		if (!isCurrent()) return false;

		// Recheck ownership because items can move while a menu is open.
		if (kind === "note" && paper.getNotes().includes(destinationID)) {
			return this.showFromCanvas(entry, destinationID);
		}
		if (kind === "collection" && paper.getCollections().includes(destinationID)) {
			const collection = Zotero.Collections.get(destinationID);
			if (collection && !collection.deleted && collection.libraryID === paper.libraryID) {
				return this.showFromCanvas(entry, paper.id, collection);
			}
		}
		throw new Error("This destination is no longer linked to the paper.");
	}
};
