/* A canvas page shows one named board. The chooser also opens other boards of the library. */
(function () {
	"use strict";

	const { escapeHTML, icon } = window.PCPageTools;

	window.PCBoardView = {
		// When several drops arrive during startup, a second metadata request
		// would supersede the first before its cards could be placed.
		dropLibraryPapers(ids, x, y) {
			const previous = this.pendingDrop || Promise.resolve();
			this.pendingDrop = previous.then(() => this.placeLibraryPapers(ids, x, y))
				.catch(error => this.view?.canvas?.message(error.message));
			return this.pendingDrop;
		},

		async placeLibraryPapers(ids, x, y) {
			if (!this.settings.board || !Array.isArray(ids) || !ids.length) return;
			if (ids.some(id => !this.byID.has(String(id)))) await this.refresh();
			const canvas = this.view?.canvas;
			if (!canvas?.active) return;
			const placed = Number.isFinite(x) && Number.isFinite(y);
			canvas.addLibraryPapers(ids, placed ? canvas.point({ clientX: x, clientY: y }) : undefined);
		},

		boardControl() {
			const board = this.settings.board;
			if (!board) return "";
			return `<button class="tb text" id="tb-board" aria-haspopup="menu">
				${icon("desk")}<span class="board-name">${escapeHTML(board.name)}</span>${icon("caret", "caret")}</button>`;
		},

		bindBoardControl() {
			const button = document.querySelector("#tb-board");
			if (!button) return;
			this.setBoardName(this.settings.board.name);
			button.onclick = () => this.openBoardMenu(button).catch(error => this.host.showText("Canvas", error.message));
		},

		async openBoardMenu(button) {
			const { current, boards } = JSON.parse(await this.host.boards());
			const choices = boards.map(board => ({
				id: "board:open:" + board.id, label: board.name, type: "radio", checked: board.id === current
			}));
			choices.push({ separator: true }, { id: "board:new", label: "New Canvas…" },
				{ id: "board:rename", label: "Rename Canvas…" }, { id: "board:delete", label: "Delete Canvas…" });
			return this.menu(button, choices);
		},

		/** The host shows the prompts and replaces this page where the board changes. */
		async boardCommand(value) {
			const [action, id] = String(value).split(/:(.*)/s);
			try {
				if (action === "open" && id !== this.settings.board?.id) await this.host.chooseBoard(id);
				else if (action === "new") await this.host.newBoard();
				else if (action === "rename") await this.host.renameBoard();
				else if (action === "delete") await this.host.deleteBoard();
			}
			catch (error) {
				this.host.showText("Canvas", error.message);
			}
		},

		setBoardName(name) {
			if (!this.settings.board || typeof name !== "string") return;
			this.settings.board.name = name;
			const button = document.querySelector("#tb-board");
			if (!button) return;
			button.querySelector(".board-name").textContent = name;
			button.setAttribute("aria-label", "Canvas: " + name);
			button.title = name + "\nChoose, add, rename or delete a canvas";
		},

		/** Add Paper beside Zotero's list takes the papers that are selected there. */
		async addLibrarySelection() {
			const ids = await this.host.addSelection();
			if (!ids.length) {
				this.view?.canvas?.message("Select a paper in the list first, or drag one here.");
				return;
			}
			await this.dropLibraryPapers(ids);
		}
	};
})();
