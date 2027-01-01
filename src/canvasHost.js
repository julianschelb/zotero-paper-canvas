/* The page may call only these own properties. Keep the privileged plugin,
 * the tab session and all state validators off the message surface.
 */
/* global PaperCanvasTabSession, PaperCanvasDesk, Services, Zotero */
"use strict";

var PaperCanvasHost = {
	create(plugin, entry) {
		const session = new PaperCanvasTabSession(plugin, entry);
		entry.session = session;
		return {
			...this.dataCommands(session),
			...this.navigationCommands(session),
			...this.deskCommands(session),
			...this.boardCommands(session),
			...this.windowCommands(session)
		};
	},

	dataCommands(session) {
		return {
			async getPapers() {
				return JSON.stringify(await session.loadPapers());
			},
			getSettings: () => session.getSettings(),
			getState: () => session.loadState(),
			recoveryWarning: () => session.recoveryWarning(),
			// Whether a save is the last one of a closing tab is for the host to say (canvasBridge.js).
			saveState: (json, edit) => session.saveState(json, edit)
		};
	},

	navigationCommands(session) {
		const { entry, plugin } = session;
		return {
			select(ids) {
				// A tab can close between painting its saved cards and delivering
				// the initial selection. There is no longer a pane to update.
				if (session.closed) return;
				const selected = session.paperIDs(ids);
				if (entry.libraryPane) return entry.libraryPane.selectCards(entry, selected);
				return plugin.showSelection(entry, selected);
			},
			libraryReady: view => entry.libraryPane ? entry.libraryPane.ready(entry, view) : plugin.canvasReady(entry),
			navigation: itemID => plugin.navigation(entry, itemID),
			navigate: (sourceID, kind, targetID) => plugin.navigate(entry, sourceID, kind, targetID),
			showInLibrary(itemID) {
				const paper = plugin.sourcePaper(entry, itemID);
				// A card can show a paper that the current list does not hold. Going
				// to it is an explicit request, which may change the collection.
				if (entry.libraryPane) return entry.libraryPane.showInLibrary(paper.id);
				return plugin.showFromCanvas(entry, paper.id);
			},
			setReader(open) {
				if (!entry.libraryPane && typeof Zotero.Reader?.openPreview === "function") return plugin.setReader(entry, !!open);
			},
			togglePane: (open = null) => !entry.libraryPane && plugin.togglePane(entry, open),
			showInGraph(itemID) {
				const paper = plugin.sourcePaper(entry, itemID);
				if (!session.closed && plugin.companion.available) return plugin.companion.send([paper.id], entry.win);
			},
			openPDF(itemID, pageIndex) {
				const id = session.paperID(itemID);
				if (entry.libraryPane) return entry.libraryPane.openPDF(id, pageIndex);
				return plugin.openPDF(id, pageIndex, entry.iframe.ownerDocument.defaultView);
			},
			itemIcons: types => plugin.itemIcons([].concat(types || []))
		};
	},

	// Only the page of a canvas has a board to list, rename or delete.
	boardCommands(session) {
		const { entry, plugin } = session;
		const board = action => (...args) => {
			if (!entry.board || session.closed) throw new Error("This view is not a canvas.");
			return action(...args);
		};
		return {
			boards: board(() => plugin.boardList(entry)),
			chooseBoard: board(id => plugin.chooseBoard(entry, id)),
			newBoard: board(() => plugin.newBoardFor(entry)),
			renameBoard: board(() => plugin.renameBoard(entry)),
			deleteBoard: board(() => plugin.deleteBoard(entry)),
			// Papers selected in Zotero's own list, for the canvas in the library pane.
			addSelection: board(() => entry.libraryPane?.addSelection(entry) || [])
		};
	},

	deskCommands(session) {
		const { entry, plugin } = session;
		return {
			deskNote: (itemID, noteKey) => plugin.deskNote(entry, itemID, noteKey),
			pdfVersion: itemID => PaperCanvasDesk.pdfVersion(session.paperID(itemID)),
			pdf: itemID => PaperCanvasDesk.pdf(session.paperID(itemID)),
			pdfLib: () => PaperCanvasDesk.pdfLib(),
			pdfFile: (kind, name) => PaperCanvasDesk.pdfFile(kind, name)
		};
	},

	windowCommands(session) {
		const { entry, plugin } = session;
		const { iframe } = entry;
		const save = async (name, data) => !!await plugin.saveFile(iframe.ownerDocument.defaultView, name, data);
		// The page fills the file, so it does not also choose what kind of file it is.
		const named = (name, extensions) => {
			name = String(name || "paper-canvas");
			const extension = name.split(".").pop().toLowerCase();
			return extensions.includes(extension) ? name : `${name}.${extensions[0]}`;
		};
		return {
			menu: (items, x, y) => plugin.showMenu(iframe, items, x, y),
			exportImage: name => save(named(name, ["png"]), plugin.snapshot(iframe)),
			exportText: (name, text) => save(named(name, ["csv", "json"]), String(text)),
			openSettings() {
				plugin.openPreferences();
			},
			showText(title, text) {
				Services.prompt.alert(iframe.ownerDocument.defaultView, String(title), String(text));
			},
			log(message) {
				plugin.log("page: " + message);
			}
		};
	}
};
