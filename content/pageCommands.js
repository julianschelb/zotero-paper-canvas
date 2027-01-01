/* Toolbar and menu commands. Their string IDs are part of the public page API. */
(function () {
	"use strict";

	const { findElement, SHORTCUTS } = window.PCPageTools;
	// Quotes protect delimiters. A leading apostrophe also keeps imported
	// titles and notes that start like formulas as literal spreadsheet text.
	function csvCell(value) {
		let text = String(value ?? "");
		if (typeof value === "string" && /^\s*[=+@-]/u.test(text)) text = "'" + text;
		return '"' + text.replaceAll('"', '""') + '"';
	}

	// Both keyboard shortcuts and native menus dispatch the same commands.
	const actions = new Map(Object.entries({
		sidebar: app => app.toggleSidebar(),
		pane: app => app.host.togglePane(),
		sort(app, order) {
			// Rebuild the ranking without discarding the current selection.
			app.state.sort = order;
			// A new order starts at its first item.
			const list = findElement("#papers");
			if (list) list.parentElement.scrollTop = 0;
			app.renderSidebar();
			app.save();
		},
		"item-display": (app, choice) => app.setItemDisplay(choice),
		settings(app) { app.host.openSettings(); },
		keys(app) { app.host.showText("Keyboard Shortcuts", SHORTCUTS); },
		open: (app, paperID) => app.openPaper(paperID),
		export: (app, format) => app.exportAs(format),
		board: (app, action) => app.boardCommand(action),
		desk(app, command) {
			app.view?.command(command);
		}
	}));

	window.PCPageCommands = {
		/** Commands are grouped by their destination. Keep the public IDs stable. */
		async command(commandName, value) {
			const action = actions.get(commandName);
			if (!action) {
				this.host.log(`unknown command ${commandName}`);
				return;
			}
			await action(this, value);
		},

		toggleSidebar() {
			const sidebar = this.state.sidebar;
			// A narrow window temporarily hides a sidebar that is still enabled.
			const steppedAside = this._narrow && sidebar.open && this.el.sidebar.hidden;
			if (!steppedAside) sidebar.open = !sidebar.open;
			// Asking for the sidebar shows it even where it would step aside.
			this._forced = sidebar.open;
			this.fitSidebar();
			this.view?.resized();
			this.save();
		},

		openPaper(paperID) {
			const paper = this.byID.get(String(paperID));
			if (!paper) return;
			if (!paper.pdf && !this.settings?.embedded) return this.host.showInLibrary(paper.id);
			// A canvas may show several independent pages of the same PDF.
			const board = this.view?.canvas;
			const page = board?.active ? board.pageOf(paper) : null;
			this.host.openPDF(paper.id, page ?? this.view?.pageOf?.(paper.id) ?? null);
		},
		async exportAs(what) {
			try {
				await this.writeExport(what);
			}
			catch (error) {
				this.host.showText("Could not save the file", error.message);
			}
		},

		async writeExport(what) {
			const base = this.data.name.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").slice(0, 180) || "paper-canvas";
			const csv = rows => rows.map(row => row.map(csvCell).join(",")).join("\n") + "\n";
			if (what === "image") {
				await this.host.exportImage(`${base}-canvas.png`);
			}
			else if (what === "papers") {
				const rows = [["Key", "Title", "Authors", "Year", "Venue", "DOI"]];
				for (const paper of this.sorted(this.nodes)) {
					rows.push([paper.key, paper.title, paper.authors.join("; "), paper.year, paper.venue, paper.doi]);
				}
				await this.host.exportText(`${base}-papers.csv`, csv(rows));
			}
			else if (what === "links") {
				const { cards, links } = this.view.canvas;
				const endpoints = new Map(cards.map(card => [card.id, this.view.canvas.connectionEndpoint(card)]));
				const rows = [["From", "To", "Label"]];
				for (const { from, to, label } of links) rows.push([endpoints.get(from), endpoints.get(to), label]);
				await this.host.exportText(`${base}-links.csv`, csv(rows));
			}
		}
	};
})();
