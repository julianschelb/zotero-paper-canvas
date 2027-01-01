/* One observer per test profile. Check every reported step, including steps in the old Canvas scenarios. */
/* global Zotero, Services, IOUtils */
/* exported startAudit */
"use strict";

function startAudit(dev) {
	const audit = new Audit(dev);
	audit.start();
	return audit;
}

class Audit {
	constructor(dev) {
		this.dev = dev;
		this.report = dev.report;
		this.scopes = new Map();
		this.painted = new WeakSet();
		this.request = Zotero.HTTP.request;
		this.logError = Zotero.logError;
		this.offline = Services.io.offline;
		this.console = { observe: message => {
			if (message.errorMessage && !(message.flags & 1)) this.error(message.errorMessage, message.sourceName);
		} };
	}

	start() {
		const audit = this;
		Zotero.logError = function (error, ...args) {
			audit.error(error, error?.stack);
			return audit.logError.call(this, error, ...args);
		};
		// Count both high-level attempts and requests made directly through Gecko.
		Services.io.offline = true;
		Services.obs.addObserver(this, "http-on-modify-request");
		Zotero.HTTP.request = function (method, url, ...args) {
			if (!/^https?:/i.test(String(url?.spec || url))) return audit.request.call(this, method, url, ...args);
			audit.report.requests.http++;
			throw Error("HTTP request during offline test");
		};
		Services.console.registerListener(this.console);
		Services.ww.registerNotification(this);
		for (const win of Services.wm.getEnumerator(null)) this.listen(win);
	}

	stop() {
		Zotero.logError = this.logError;
		Zotero.HTTP.request = this.request;
		Services.console.unregisterListener(this.console);
		Services.ww.unregisterNotification(this);
		Services.obs.removeObserver(this, "http-on-modify-request");
		for (const remove of this.scopes.values()) remove();
		Services.io.offline = this.offline;
	}

	error(error, source = "") {
		const text = String(error) + " " + (source || "");
		if (this.expected && text.includes(this.expected)) return;
		this.report.errors.push(text.slice(0, 900));
	}

	listen(win) {
		if (!win || this.scopes.has(win)) return;
		const record = event => this.error(event.reason || event.error || event.message, event.filename);
		const remove = () => {
			win.removeEventListener("unhandledrejection", record);
			win.removeEventListener("error", record);
			win.removeEventListener("unload", remove);
			this.scopes.delete(win);
		};
		win.addEventListener("unhandledrejection", record);
		win.addEventListener("error", record);
		win.addEventListener("unload", remove);
		this.scopes.set(win, remove);
	}

	observe(subject, topic) {
		if (topic === "http-on-modify-request") {
			this.report.requests.channels++;
			subject.cancel(0x804b0002);
			return;
		}
		if (topic !== "domwindowopened") return;
		subject.addEventListener("load", () => {
			this.listen(subject);
			const doc = subject.document;
			if (/commonDialog|selectDialog/.test(subject.location.href) || doc.querySelector("dialog")) {
				this.error("Unexpected dialog: " + doc.title);
				subject.close();
			}
		}, { once: true });
	}

	async check(name) {
		// The native item pane, reader and debounced board writer settle independently.
		await this.dev.wait(0);
		let state;
		try {
			await this.dev.until(async () => {
				state = await this.inspect();
				return !state.issues.length;
			}, 12000, name);
		}
		catch (error) {
			throw Error(error.message + " " + JSON.stringify(state));
		}
		if (this.report.errors.length) throw Error(this.report.errors.join("\n"));
		const { http, channels } = this.report.requests;
		if (http || channels || !Services.io.offline) throw Error("Unexpected network activity");
		return state;
	}

	async inspect() {
		const { plugin } = this.dev;
		const state = { surfaces: [], boards: [], issues: [] };
		for (const [view, panel] of plugin._libraryPanes) {
			if (panel.win.closed) continue;
			if (panel.canvas) await this.checkBoard(state, panel.canvas);
			if (panel.win.Zotero_Tabs.selectedID !== (view.tabID || "zotero-pane")) continue;
			const sidebar = view.getElement ? view.getElement("zotero-item-pane") : panel.win.document.getElementById("zotero-item-pane");
			const rows = view.itemsView?.getSelectedItems() || [];
			const library = plugin._libraryReaders.get(view);
			const selected = plugin.topLevel(rows).map(item => item.id);
			const item = sidebar?.mode === "item" ? sidebar.querySelector("item-details")?.item?.id : null;
			const retained = library?.paperBesidePDF(rows)?.id;
			this.surface(state, selected, item, library?.reader, retained);
		}
		for (const [id, entry] of plugin._tabs) {
			await this.checkBoard(state, entry);
			if (entry.win.Zotero_Tabs.selectedID !== id) continue;
			const sidebar = entry.deck.selectedPanel === entry.details ? entry.details.item?.id : null;
			this.surface(state, entry.selected.map(Number), sidebar, entry.reader);
		}
		return state;
	}

	async checkBoard(state, entry) {
		const frame = this.dev.frame(entry.iframe);
		this.listen(frame.win);
		const app = frame.page?.PaperCanvasPage?.app;
		if (!app?.view?.canvas || entry.suspended) return;
		const record = { id: entry.board.id, edit: app.edit, saved: app.saved };
		state.boards.push(record);
		if (entry.session?.desk?.conflict) state.issues.push("Board conflict");
		if (app.failedSave && this.expected) return;
		// Switching tabs takes a synchronous snapshot. The host can acknowledge
		// the edit while the page, now detached or resting, receives no reply.
		const hostEdit = entry.session?.lastEdit || 0;
		const committed = Math.max(app.saved, hostEdit);
		if (app.failedSave || committed !== app.edit) {
			state.issues.push("Unsaved board");
			return;
		}
		// An untouched board need not have its own file yet. Once edited,
		// compare the complete saved contents with the snapshot in the page.
		const expected = app.state?.desk?.canvas;
		if (!expected || (!app.edit && !expected.cards.length)) return;
		if (app.saved !== app.edit) await this.dev.plugin.desk.flush();
		const file = this.dev.plugin.boards.boardFile(entry.board);
		const saved = (await IOUtils.readJSON(file)).desk.canvas;
		if (JSON.stringify(saved) !== JSON.stringify(expected)) state.issues.push("Board content changed on save");
		record.cards = saved.cards.length;
		record.links = saved.links.length;
	}

	surface(state, selected, sidebar, reader, retained) {
		const pdf = reader?.displayed ?? null;
		const paper = reader?.paper?.id ?? null;
		const kept = !!reader?.kept;
		const snapshot = { selected, sidebar, pdf, paper, retained, kept };
		state.surfaces.push(snapshot);
		if (pdf) {
			snapshot.attachment = reader.native?.itemID;
			const file = snapshot.attachment && Zotero.Items.get(snapshot.attachment);
			if (file?.parentID !== pdf || file?.id !== reader.attachment?.id || pdf !== paper) state.issues.push("Wrong PDF");
			if (!this.paintedPage(reader)) state.issues.push("No drawn PDF page");
		}
		if (paper && !pdf && (reader.message.hidden || !reader.message.textContent || reader.message.textContent.startsWith("Loading"))) {
			state.issues.push("No PDF or explanation");
		}
		if (selected.length > 1) return;
		const wanted = retained || selected[0] || paper;
		if (!kept && paper && wanted !== paper) state.issues.push("Selection and PDF disagree");
		if (wanted && sidebar !== wanted) state.issues.push("Unexpected item pane");
	}

	// A reader can publish the attachment and even a page number while
	// PDF.js still shows a blank frame. All our test sheets have ink.
	paintedPage(reader) {
		const index = reader.native?._internalReader?._state.primaryViewStats?.pageIndex;
		const inner = reader.browser?.contentDocument?.querySelector("iframe");
		const page = inner?.contentDocument?.querySelector('.page[data-page-number="' + (index + 1) + '"] canvas');
		if (!page?.width || !page.height || !page.getBoundingClientRect().width) return false;
		if (this.painted.has(page)) return true;
		const sample = reader.win.document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
		sample.width = sample.height = 64;
		const context = sample.getContext("2d");
		context.drawImage(page, 0, 0, 64, 64);
		const pixels = context.getImageData(0, 0, 64, 64).data;
		let low = 255, high = 0;
		for (let i = 0; i < pixels.length; i += 4) {
			const grey = (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3;
			low = Math.min(low, grey);
			high = Math.max(high, grey);
		}
		if (high - low <= 24) return false;
		this.painted.add(page);
		return true;
	}

}
