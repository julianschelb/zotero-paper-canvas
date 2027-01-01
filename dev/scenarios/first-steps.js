/* A clean install without any paper or companion plugin. */
/* global Zotero, IOUtils */
/* exported scenario */

async function scenario(dev) {
	const { plugin, win } = dev;
	const view = win.ZoteroPane.libraryView || win.ZoteroPane;
	const list = plugin._canvasLists.get(view);
	const panel = plugin._libraryPanes.get(view);
	const libraryID = Zotero.Libraries.userLibraryID;
	const name = "Ideas for next term";
	const text = "Which classes need new reading lists?";
	await dev.resize(1400, 900);

	await dev.step("open the panel with no papers", async () => {
		const items = await Zotero.Items.getAll(libraryID);
		if (items.length) throw Error("The new library was not empty");
		// In an empty library no subsequent row selection will repair a list
		// created before Zotero restored the first collection tree selection.
		await dev.until(() => list?.libraryID === libraryID && list.root.textContent.includes("No canvas yet"),
			15000, "Canvases assigned to My Library without clicking a collection");
		const toolbar = view.getElement ? view.getElement("zotero-items-toolbar") : win.document.getElementById("zotero-items-toolbar");
		const button = toolbar.querySelector(".paper-canvas-tb");
		if (!button || !button.getAttribute("aria-label")) throw Error("Missing Canvas toolbar button");
		button.dispatchEvent(new win.Event("command"));
		await dev.until(() => panel.table && !panel.layout.empty.hidden, 8000, "empty panel");
		if (!panel.layout.openButton.disabled || panel.canvas) throw Error("Available command for a missing board");
		await dev.shot("first-panel", { scale: 1 });
	});

	await dev.step("name the first canvas from the list", async () => {
		// Supply text at the same prompt boundary on every platform.
		const prompt = plugin.promptName;
		try {
			plugin.promptName = () => name;
			list.root.querySelector(".pc-canvases-new").click();
			await dev.until(() => panel.canvas?.board.name === name && panel.canvas.activeView);
		}
		finally {
			plugin.promptName = prompt;
		}
		const row = list.root.querySelector(".pc-canvases-row");
		if (row.title !== name || row.getAttribute("aria-current") !== "true") throw Error("Wrong name or inactive board");
	});
	const { frame } = await dev.paneCanvas(panel);
	await dev.step("start a note before adding papers", async () => {
		const root = frame.doc.querySelector(".scratch");
		root.focus();
		root.dispatchEvent(new frame.win.KeyboardEvent("keydown", { key: "n", bubbles: true, cancelable: true }));
		const field = await dev.until(() => frame.doc.querySelector(".note-text[contenteditable=true]"), 5000, "free note");
		field.textContent = text;
		field.dispatchEvent(new frame.win.Event("input", { bubbles: true }));
		field.dispatchEvent(new frame.win.KeyboardEvent("keydown", {
			key: "Enter", metaKey: Zotero.isMac, ctrlKey: !Zotero.isMac, bubbles: true, cancelable: true
		}));
		if (field.isContentEditable) throw Error("Note stayed in edit mode");
	});

	const file = plugin.boards.boardFile(panel.canvas.board);
	await dev.step("close and reopen from Canvases", async () => {
		panel.close();
		await dev.until(() => !panel.table);
		const cards = (await IOUtils.readJSON(file)).desk.canvas.cards;
		if (cards.length !== 1 || cards[0].text !== text) throw Error("Missing saved note");
		list.root.querySelector(".pc-canvases-row").click();
		const restored = await dev.paneCanvas(panel);
		await dev.until(() => restored.frame.doc.querySelector(".note-text")?.textContent === text);
		await dev.shot("first-note", { scale: 1 });
	});
}
