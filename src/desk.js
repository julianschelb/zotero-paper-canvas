/* Durable board snapshots. Loads share the same per-file
 * queue as saves so that a board reopened on close sees the final edit. */
/* global IOUtils, PathUtils, PaperCanvasDeskFiles, PaperCanvasDeskState */

"use strict";

var PaperCanvasDesk = {
	MAX_STATE: 8 * 1024 * 1024,  // UTF-16 code units, as in previous versions
	...PaperCanvasDeskFiles,
	_saves: new Map(),
	_recoveries: new Map(),              // unsaved snapshots after a failed tab close
	_revisions: new Map(),
	_copyID: 0,

	folder: "boards",

	get dir() {
		return PathUtils.join(PaperCanvas.dir, this.folder);
	},

	checkState(json, allowOversize = false) {
		if (typeof json !== "string" || (!allowOversize && json.length > this.MAX_STATE)) {
			throw new Error("The view state is too large to store.");
		}
		return PaperCanvasDeskState.validate(json);
	},

	/** Serialize loads too. A tab reopened as its predecessor closes must read
	 * the last pending edit. A rejected operation must not poison the queue. */
	async enqueue(file, operation) {
		const previous = this._saves.get(file) || Promise.resolve();
		const next = previous.catch(() => {}).then(operation);
		this._saves.set(file, next);
		try {
			return await next;
		}
		finally {
			if (this._saves.get(file) === next) this._saves.delete(file);
		}
	},

	async flush() {
		while (this._saves.size) await Promise.allSettled([...this._saves.values()]);
	},

	async readState(file, session) {
		const exists = await IOUtils.exists(file);
		if (exists) {
			// A permissions error is different from corrupt data. Never overwrite
			// a file that could not be read with an older version of the desk.
			const json = await IOUtils.readUTF8(file);
			try {
				return { original: json, restored: this.checkState(json) };
			}
			catch (error) {
				// Recovering the backup would later set the newer file aside.
				if (error.message === PaperCanvasDeskState.NEWER_FORMAT) throw error;
				if (!(await IOUtils.exists(file + ".bak"))) {
					throw new Error(`The saved view is damaged. The original file has been kept in paper-canvas/${this.folder}.`);
				}
			}
		}
		const backup = file + ".bak";
		if (!(await IOUtils.exists(backup))) return null;
		const json = await IOUtils.readUTF8(backup);
		const restored = this.checkState(json);
		session.warning = "The most recent save was missing or damaged. An earlier copy of this view was recovered.";
		session.preserveOriginal = exists;
		return { original: json, restored };
	},

	copyName(file, reason) {
		return `${file.slice(0, -5)}.${reason}-${Date.now()}-${++this._copyID}.json`;
	},

	async writeState(file, json) {
		await IOUtils.makeDirectory(this.dir, { ignoreExisting: true });
		await IOUtils.writeUTF8(file, json, { tmpPath: `${file}.tmp` });
	},
};
