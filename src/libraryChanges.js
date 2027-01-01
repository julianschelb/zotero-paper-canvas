/* One observer per plugin instance. Forward changes to active readers
 * immediately and refresh boards once a burst of edits has settled.
 */
/* global PaperCanvasEditors, Zotero */
"use strict";

var PaperCanvasLibraryChanges = class {
	constructor(plugin) {
		this.plugin = plugin;
		this.affected = new Set();
		this.attachments = new Map();      // attachment ID -> what the views take from it
		// Zotero and tests may invoke the callback without a receiver.
		this.notify = this.notify.bind(this);
	}

	// Collection membership and tag IDs are pairs. Their first component
	// identifies the collection or item that owns the changed relationship.
	affectedLibraries(event, type, ids) {
		if (!["add", "modify", "remove"].includes(event) || !ids?.length) return null;
		const byCollection = type === "collection" || type === "collection-item";
		const store = byCollection ? Zotero.Collections : Zotero.Items;
		const libraries = new Set();
		try {
			for (const value of ids) {
				const id = Number(String(value).split("-", 1)[0]);
				if (!Number.isSafeInteger(id) || id < 1) return null;
				const record = store.get(id);
				if (!record?.libraryID || record.deleted) return null;
				libraries.add(record.libraryID);
			}
		}
		catch {
			// A group library can still be loading. Refresh all views on uncertainty.
			return null;
		}
		return libraries;
	}

	// What a view takes from an attachment: whose it is, whether it is there, and its file.
	attachmentState(item) {
		return [item.parentID, !!item.deleted, item.attachmentContentType, item.attachmentLinkMode, item.attachmentPath].join("\n");
	}

	/** Called before the plugin tells Zotero that a PDF was read. Zotero answers by
	 * saving a time on the attachment, which no view shows. */
	rememberAttachment(item) {
		try {
			this.attachments.delete(item.id);
			this.attachments.set(item.id, this.attachmentState(item));
			if (this.attachments.size > 2000) this.attachments.delete(this.attachments.keys().next().value);
		}
		catch (error) {
			Zotero.logError(error);
		}
	}

	// Whether an attachment looks to the views as it did at its last notification.
	unchangedAttachment(item) {
		if (!item.isAttachment?.()) return false;
		const same = this.attachments.get(item.id) === this.attachmentState(item);
		this.rememberAttachment(item);
		return same;
	}

	/** Whether a notification can change a paper, its counts, its PDF or its place
	 * in a collection. The Reader saves an annotation with every edit, Zotero stores
	 * when a PDF was last read, and it announces each PDF it has indexed: none of
	 * these can. A redraw does count, because it is all Zotero sends once a download
	 * has put a PDF on disk. A deleted item is no longer there to ask, so deletions
	 * always count. */
	changesViews(event, type, ids) {
		if (event === "index" || event === "refresh") return false;
		if (type !== "item" || !["add", "modify"].includes(event) || !ids?.length) return true;
		try {
			// Look at every item, so that each attachment is remembered as it is now.
			const quiet = ids.map(id => {
				const item = Zotero.Items.get(id);
				return !!item && (item.isAnnotation() || (event === "modify" && this.unchangedAttachment(item)));
			});
			return quiet.includes(false);
		}
		catch {
			// A group library can still be loading, and its item may be a paper.
			return true;
		}
	}

	notify(event, type, ids, extraData) {
		const plugin = this.plugin;
		if (plugin._shuttingDown) return;
		if (type === "tab") {
			if (event === "select") {
				for (const win of plugin._windows) PaperCanvasEditors.changed(plugin, win);
			}
			return;
		}
		const libraries = this.affectedLibraries(event, type, ids);

		// Reader edits must arrive in order, even while the canvas waits for the
		// next refresh. Some readers are still opening and have no library ID.
		if (type === "item") {
			for (const entry of [...plugin._tabs.values(), ...plugin._libraryReaders.values()]) {
				if (!this.includes(libraries, entry.libraryID)) continue;
				entry.reader?.notify(event, ids, extraData).catch(error => Zotero.logError(error));
			}
		}
		if (!this.changesViews(event, type, ids)) return;

		// A single ambiguous notification in a burst requires a full refresh.
		if (!libraries) this.affected = null;
		else if (this.affected) for (const id of libraries) this.affected.add(id);
		clearTimeout(plugin._refreshTimer);
		plugin._refreshTimer = setTimeout(() => {
			const affected = this.affected;
			this.affected = new Set();
			plugin.refreshViews(null, affected);
		}, 700);
	}

	includes(libraries, libraryID) {
		return !libraries || !libraryID || libraries.has(libraryID);
	}
};
