/* Copy snapshots only. Source files are never opened through a session,
 * since even recovery of a damaged session may write a backup. */
/* global IOUtils, PathUtils, Services, Zotero, PaperCanvasBoards, PaperCanvasDesk */
"use strict";

var PaperCanvasImport = {
	get source() {
		return PathUtils.join(Zotero.DataDirectory.dir, "citation-graph");
	},

	async firstStart() {
		if (Zotero.Prefs.get("papercanvas.imported")) return "";
		return this.run(true);
	},

	// A second click while a copy is running shares the same result.
	run(first = false) {
		this.pending ||= this.copy(first).catch(error => {
			Zotero.debug("Paper Canvas import: " + error.message);
			return "Could not finish importing canvases. Try again in settings.";
		}).finally(() => { this.pending = null; });
		return this.pending;
	},

	async copy(first) {
		const index = await PaperCanvasBoards.index();
		// A failed index write leaves valid new files and their IDs in memory.
		// Retry that write even when the next scan finds no additional boards.
		const retry = this.uncommitted?.index === index ? this.uncommitted : null;
		first ||= !!retry?.first;
		const result = { added: 0, failed: 0, existing: 0, tabs: retry?.tabs || [] };
		for await (const source of this.sources()) {
			try {
				await this.add(index, source, result);
			}
			catch (error) {
				Zotero.debug("Paper Canvas skipped a file: " + error.message);
				result.failed++;
			}
		}

		// Commit the list and the import ledger together, after all copies.
		if (result.added || retry) {
			this.uncommitted = { index, first, tabs: result.tabs };
			await PaperCanvasBoards.writeIndex();
			this.uncommitted = null;
			PaperCanvasBoards.changed();
		}
		if (first) this.restorePreferences(index.imports, result.tabs);
		Zotero.Prefs.set("papercanvas.imported", true);
		const count = result.added;
		const summary = [count + (count === 1 ? " canvas imported" : " canvases imported")];
		if (result.existing) summary.push(result.existing + " already imported");
		if (result.failed) summary.push(result.failed + " unreadable");
		return summary.join(", ") + ".";
	},

	// Some old entries point at a collection file until their first save.
	// Treat that file and the named board as one source, even after deletion.
	async *sources() {
		const folder = PathUtils.join(this.source, "boards");
		const indexFile = PathUtils.join(folder, "index.json");
		const desks = PathUtils.join(this.source, "desks");
		const covered = new Set();
		if (await IOUtils.exists(indexFile)) {
			const index = JSON.parse(await IOUtils.readUTF8(indexFile));
			for (const entry of index.boards) {
				if (!PaperCanvasBoards.isEntry(entry)) continue;
				const { libraryID, id, name, hidden } = entry;
				const key = PaperCanvasBoards.legacyKey(entry.legacy + ".json");
				if (key) covered.add(key);
				if (hidden) continue;
				const file = PathUtils.join(folder, libraryID + "-" + id + ".json");
				const fallback = key && PathUtils.join(desks, key + ".json");
				yield { libraryID, id, name, key, file: fallback && !await IOUtils.exists(file) ? fallback : file };
			}
		}
		if (!await IOUtils.exists(desks)) return;
		for (const file of await IOUtils.getChildren(desks)) {
			const key = PaperCanvasBoards.legacyKey(PathUtils.filename(file));
			if (!key || covered.has(key)) continue;
			const [library, scope] = key.split("-");
			yield { libraryID: Number(library), id: "L" + scope, key, file };
		}
	},

	// One copy per source ID, including after a rename, another save in the
	// old plugin or intentional removal of the imported copy.
	async add(index, source, result) {
		const store = PaperCanvasBoards;
		const { libraryID, id, key, file } = source;
		const reference = libraryID + ":" + id;
		if (Object.hasOwn(index.imports, reference)) {
			result.existing++;
			return;
		}

		// A newly named but still empty board has no file. An empty old
		// Desk, in contrast, is part of every ordinary graph.
		const json = await IOUtils.exists(file) ? await IOUtils.readUTF8(file) : null;
		const state = json === null ? null : JSON.parse(json);
		if (!source.name && !store.hasContent(state)) return;
		const name = source.name || store.legacyName(libraryID, key, state);
		const copy = { libraryID, id };
		while (index.boards.some(board => board.libraryID === libraryID && board.id === copy.id)
			|| await IOUtils.exists(store.boardFile(copy))) {
			copy.id = store.newID(index.boards, libraryID);
		}
		if (json !== null) {
			const snapshot = PaperCanvasDesk.checkState(store.boardSlice(json), true);
			await IOUtils.makeDirectory(store.dir, { ignoreExisting: true });
			await IOUtils.writeUTF8(store.boardFile(copy), snapshot, { mode: "create" });
		}

		try {
			copy.name = store.checkName(index.boards, libraryID, name);
		}
		catch {
			copy.name = store.freeName(index.boards, libraryID, name);
		}
		index.boards.push(copy);
		index.imports[reference] = copy.id;
		if (key && state?.view === "desk") result.tabs.push([key, libraryID, copy.id]);
		result.added++;
	},

	oldList(name) {
		try {
			const list = JSON.parse(Zotero.Prefs.get("citationgraph." + name) || "[]");
			if (Array.isArray(list)) return list;
		}
		catch { /* A damaged preference cannot prevent importing the boards. */ }
		return [];
	},

	// Before named boards, the open tab belonged to the collection, the
	// library or a saved selection. Only restore those left on their Desk.
	openScopes() {
		const selected = new Map(this.oldList("selectionDesks").filter(Array.isArray));
		const keys = new Set();
		for (const scope of this.oldList("openTabs")) {
			if (scope?.type === "library") keys.add(scope.libraryID + "-library");
			if (scope?.type === "items") keys.add(selected.get(JSON.stringify(scope)));
			if (scope?.type !== "collection" || !Number.isSafeInteger(scope.id)) continue;
			const collection = Zotero.Collections.get(scope.id);
			if (collection) keys.add(collection.libraryID + "-C" + collection.key);
		}
		return keys;
	},

	restorePreferences(imports, legacy) {
		const prefs = Zotero.Prefs;
		const list = prefs.get("citationgraph.canvasList");
		if ((list === "open" || list === "closed") && !Services.prefs.prefHasUserValue("extensions.zotero.papercanvas.canvasList")) {
			prefs.set("papercanvas.canvasList", list);
		}
		if (prefs.get("papercanvas.openCanvasTabs")) return;
		const tabs = [];
		if (prefs.get("citationgraph.openCanvasTabs")) {
			for (const [library, id] of this.oldList("openCanvasTabs").filter(Array.isArray)) {
				const target = imports[library + ":" + id];
				if (target) tabs.push([library, target]);
			}
		}
		else if (legacy.length) {
			const scopes = this.openScopes();
			for (const [key, library, id] of legacy) {
				if (scopes.has(key)) tabs.push([library, id]);
			}
		}
		if (tabs.length) prefs.set("papercanvas.openCanvasTabs", JSON.stringify(tabs));
	}
};
