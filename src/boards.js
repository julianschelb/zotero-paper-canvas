/* A board owns one snapshot file. Desk sessions manage revisions, drafts
 * and recovery. The index contains only names, stable IDs and import history. */
/* global IOUtils, PathUtils, Zotero, PaperCanvasDesk, PaperCanvasDeskSession */
"use strict";

var PaperCanvasBoards = {
	MAX_NAME: 100,
	_index: null,
	_loading: null,
	onChange: null,                     // called after the list of boards changed

	get dir() {
		return PaperCanvasDesk.dir;
	},

	get indexFile() {
		return PathUtils.join(this.dir, "index.json");
	},

	boardFile(board) {
		const id = String(board.id).replace(/[^\w.-]/g, "_");
		return PathUtils.join(this.dir, `${Number(board.libraryID)}-${id}.json`);
	},

	session(board) {
		return new PaperCanvasDeskSession(PaperCanvasDesk, this.boardFile(board));
	},

	// ------------------------------------------------------------------ the list of boards
	async index() {
		if (this._index) return this._index;
		this._loading ||= this.readIndex().finally(() => { this._loading = null; });
		return this._loading;
	},

	async readIndex() {
		let saved = null;
		try {
			if (await IOUtils.exists(this.indexFile)) saved = JSON.parse(await IOUtils.readUTF8(this.indexFile));
		}
		catch (error) {
			// The files of the boards are intact. Report an unreadable index.
			Zotero.logError(error);
		}
		const boards = Array.isArray(saved?.boards) ? saved.boards.filter(board => this.isEntry(board)) : [];
		const ledger = saved?.imports;
		const imports = ledger && typeof ledger === "object" && !Array.isArray(ledger) ? ledger : {};
		this._index = { version: 1, boards, imports };
		return this._index;
	},

	isEntry(board) {
		return !!board && Number.isSafeInteger(board.libraryID) && typeof board.id === "string" && /^[\w.-]+$/.test(board.id)
			&& typeof board.name === "string";
	},

	writeIndex() {
		const json = JSON.stringify(this._index);
		return PaperCanvasDesk.enqueue(this.indexFile, () => PaperCanvasDesk.writeState(this.indexFile, json));
	},

	changed() {
		try {
			this.onChange?.();
		}
		catch (error) {
			Zotero.logError(error);
		}
	},

	/** The boards of one library by name, without those the user deleted. */
	async list(libraryID) {
		const { boards } = await this.index();
		return boards.filter(board => board.libraryID === libraryID)
			.map(({ id, name }) => ({ libraryID, id, name }))
			.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }));
	},

	async get(libraryID, id) {
		const { boards } = await this.index();
		const board = boards.find(entry => entry.libraryID === libraryID && entry.id === id);
		return board ? { libraryID, id, name: board.name } : null;
	},

	// Names are unique within a library, ignoring case, so that the list and
	// the tab titles tell two boards apart.
	checkName(boards, libraryID, name, except = null) {
		const trimmed = typeof name === "string" ? name.trim().replace(/\s+/g, " ") : "";
		if (!trimmed) throw new Error("Give the canvas a name.");
		if (trimmed.length > this.MAX_NAME) throw new Error(`A canvas name can have up to ${this.MAX_NAME} characters.`);
		const same = boards.some(board => board.libraryID === libraryID && board.id !== except
			&& board.name.localeCompare(trimmed, undefined, { sensitivity: "base" }) === 0);
		if (same) throw new Error(`This library already has a canvas named “${trimmed}”.`);
		return trimmed;
	},

	// A name that is taken gets a number, as Zotero does for a second "New Collection".
	freeName(boards, libraryID, name) {
		const base = (name.trim().replace(/\s+/g, " ") || "Canvas").slice(0, this.MAX_NAME - 6);
		for (let count = 1; ; count++) {
			const candidate = count === 1 ? base : `${base} ${count}`;
			try {
				return this.checkName(boards, libraryID, candidate);
			}
			catch {
				// Try the next number.
			}
		}
	},

	newID(boards, libraryID) {
		for (;;) {
			const id = "B" + Math.random().toString(36).slice(2, 10).toUpperCase().padEnd(8, "0");
			if (!boards.some(board => board.libraryID === libraryID && board.id === id)) return id;
		}
	},

	async create(libraryID, name) {
		if (!Number.isSafeInteger(libraryID)) throw new Error("Unknown library.");
		const index = await this.index();
		const board = { libraryID, id: this.newID(index.boards, libraryID), name: this.checkName(index.boards, libraryID, name) };
		index.boards.push(board);
		await this.writeIndex();
		this.changed();
		return { ...board };
	},

	async rename(libraryID, id, name) {
		const index = await this.index();
		const board = index.boards.find(entry => entry.libraryID === libraryID && entry.id === id);
		if (!board) throw new Error("This canvas no longer exists.");
		board.name = this.checkName(index.boards, libraryID, name, id);
		await this.writeIndex();
		this.changed();
		return { libraryID, id, name: board.name };
	},

	/** Takes the board off the list. Its file stays in the folder as a dated copy. An
	 * earlier board that was never saved here keeps its original file untouched. */
	async remove(libraryID, id) {
		const index = await this.index();
		const board = index.boards.find(entry => entry.libraryID === libraryID && entry.id === id);
		if (!board) return false;
		const file = this.boardFile(board);
		await PaperCanvasDesk.enqueue(file, async () => {
			if (await IOUtils.exists(file)) await IOUtils.move(file, PaperCanvasDesk.copyName(file, "deleted"));
			if (await IOUtils.exists(file + ".bak")) await IOUtils.remove(file + ".bak");
		});
		PaperCanvasDesk._revisions.delete(file);
		index.boards.splice(index.boards.indexOf(board), 1);
		await this.writeIndex();
		this.changed();
		return true;
	},

	// ------------------------------------------------------------------ contents
	hasContent(state) {
		const desk = state?.desk;
		if (!desk || typeof desk !== "object") return false;
		if (desk.canvas) return Array.isArray(desk.canvas.cards) && desk.canvas.cards.length > 0;
		// Before 0.9 the Desk was a set of lists. The page imports them on first opening.
		// Graph links also live in desk.links. Without a layout there is no board to copy.
		return ["notes", "frames", "labels"].some(key => Array.isArray(desk[key]) && desk[key].length > 0)
			|| (!!desk.cards && typeof desk.cards === "object" && Object.keys(desk.cards).length > 0);
	},

	/** The keys of the papers that the saved state shows or links to. */
	paperKeysOf(state) {
		const desk = state?.desk;
		if (!desk || typeof desk !== "object") return new Set();
		const list = value => Array.isArray(value) ? value : [];
		const keys = desk.canvas ? this.canvasKeys(list(desk.canvas.cards)) : this.listKeys(desk, list);
		return new Set(keys.filter(key => typeof key === "string" && key));
	},

	canvasKeys(cards) {
		return cards.flatMap(card => {
			const shown = card?.kind === "paper" || card?.kind === "page" ? [card.key] : [];
			return shown.concat(Array.isArray(card?.paperKeys) ? card.paperKeys : []);
		});
	},

	// Before 0.9: papers by key, notes with shortcuts to papers, links between two keys.
	listKeys(desk, list) {
		const cards = desk.cards && typeof desk.cards === "object" ? Object.keys(desk.cards) : [];
		const notes = list(desk.notes).flatMap(note => list(note?.paperKeys));
		const links = list(desk.links).flatMap(link => [link?.a, link?.b]);
		return [...cards, ...notes, ...links];
	},

	// Only the board travels. Positions in the graph, the Timeline and the
	// selection belong to the collection it was drawn for.
	boardSlice(json) {
		const state = JSON.parse(json);
		for (const key of ["graph", "timeline", "sidebar", "selected", "hidden"]) delete state[key];
		state.view = "desk";
		return JSON.stringify(state);
	},

	/** What is on the board right now, after every pending save. */
	async currentState(board) {
		const file = this.boardFile(board);
		return PaperCanvasDesk.enqueue(file, async () => (await IOUtils.exists(file)) ? IOUtils.readUTF8(file) : null);
	},

	async paperKeys(board) {
		try {
			const json = await this.currentState(board);
			return json ? this.paperKeysOf(JSON.parse(json)) : new Set();
		}
		catch (error) {
			// The page reports a damaged board when it loads it. No paper is shown until then.
			Zotero.logError(error);
			return new Set();
		}
	},
	async reset() {
		await this._loading?.catch(() => {});
		this._index = null;
	},
	// "1-CABCD1234.json", "1-library.json" and "1-S0123456789ab.json". Copies that the
	// plugin set aside after a conflict or damage have a second dot in their name.
	legacyKey(name) {
		const match = /^(\d+-(?:C[A-Z0-9]+|library|S[0-9a-f]{12}))\.json$/.exec(name);
		return match ? match[1] : null;
	},

	legacyName(libraryID, key, state) {
		const kind = key.slice(key.indexOf("-") + 1);
		if (kind === "library") return Zotero.Libraries.get(libraryID)?.name || "Library";
		if (kind.startsWith("C")) {
			const collection = Zotero.Collections.getByLibraryAndKey(libraryID, kind.slice(1));
			return collection && !collection.deleted ? collection.name : "From a removed collection";
		}
		// A selection has no name of its own. Its first paper identifies it.
		const keys = [...this.paperKeysOf(state)];
		const title = keys.map(paperKey => Zotero.Items.getByLibraryAndKey(libraryID, paperKey)?.getField("title")).find(Boolean);
		if (!title) return "Selected papers";
		const first = title.length > 60 ? title.slice(0, 59).trimEnd() + "…" : title;
		return keys.length === 1 ? first : `${first} and ${keys.length - 1} more`;
	}
};
