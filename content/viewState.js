/* Saved page state and the synchronous handoff from a closing tab to the host. */
(function () {
	"use strict";

	const { findElement, strings } = window.PCPageTools;
	window.PCViewState = {
		defaults() {
			return {
				version: 1,
				view: "desk",
				sort: "author",
				sidebar: {
					open: !!this.settings?.embedded || window.innerWidth >= 760,
					sections: { papers: true },
					itemDisplay: "titleFirst", showYear: true
				},
				selected: [],
				desk: { cards: {}, notes: [], frames: [], links: [], labels: [], transform: null }
			};
		},

		// Read just the canvas and UI preferences from older multi-view sessions.
		restoreState(saved) {
			const state = this.defaults();
			for (const key of ["sidebar", "desk", "selected", "sort"]) {
				if (Object.hasOwn(saved, key)) this.merge(state, { [key]: saved[key] });
			}
			if (!Object.hasOwn(strings.sorts, state.sort)) state.sort = "author";
			if (!Object.hasOwn(strings.itemDisplays, state.sidebar.itemDisplay)) state.sidebar.itemDisplay = "titleFirst";
			return state;
		},

		/** Apply saved preferences over the defaults, retaining defaults for missing nested keys. */
		merge(base, saved) {
			for (const [key, value] of Object.entries(saved || {})) {
				if (["__proto__", "prototype", "constructor"].includes(key)) continue;
				const nested = value && typeof value === "object" && !Array.isArray(value);
				const hasNestedDefault = Object.hasOwn(base, key) && base[key] && typeof base[key] === "object" && !Array.isArray(base[key]);
				if (nested && hasNestedDefault) this.merge(base[key], value);
				else base[key] = value;
			}
			return base;
		},

		// ---------------------------------------------------------------- what is kept between sessions
		save() {
			this.edit++;
			clearTimeout(this._save);
			this._save = setTimeout(() => this.saveNow(), 500);
		},

		async saveNow() {
			clearTimeout(this._save);
			const edit = this.edit;
			try {
				await this.host.saveState(JSON.stringify(this.state), edit);
				this.saved = Math.max(this.saved, edit);
				if (this.saved === this.edit && this.failedSave) {
					findElement("#save-alert").hidden = true;
					this.failedSave = false;
				}
			}
			catch (error) {
				if (edit > this.saved) {
					const subject = this.settings?.board ? "canvas" : "view";
					this.saveAlert("Could not save this " + subject + ". " + error.message, true);
				}
			}
		},

		saveAlert(message, retry) {
			this.failedSave = retry;
			findElement("#save-alert span").textContent = message;
			findElement("#save-alert").hidden = false;
			findElement("#save-retry").hidden = !retry;
			findElement("#save-retry").onclick = () => this.saveNow();
			findElement("#save-dismiss").onclick = () => { findElement("#save-alert").hidden = true; };
			findElement("#save-copy").onclick = () => this.host.exportText("paper-canvas-recovery.json", JSON.stringify(this.state))
				.catch(error => this.host.showText("Could not save the file", error.message));
		},

		// A posted message may never run once the browser is detached. Hand the
		// final snapshot to the host synchronously, before Zotero closes the tab.
		flush() {
			if (!this.state) return;
			this.view?.cancelDrag?.();
			this.view?.finishNote?.();
			// Camera capture is optional. A detached view must not block note recovery.
			try {
				const [store, key] = this.view?.camera?.() || [this.state[this.state.view], "transform"];
				const before = JSON.stringify(store?.[key]);
				this.view?.remember?.();
				if (before !== JSON.stringify(store?.[key])) this.edit++;
			}
			catch (error) {
				this.host.log("Could not save camera position: " + error.message).catch(() => {});
			}
			if (this.edit <= this.saved) return;
			clearTimeout(this._save);
			window.dispatchEvent(new CustomEvent("paper-canvas-snapshot", {
				detail: JSON.stringify({ edit: this.edit, state: this.state })
			}));
		}
	};
})();
