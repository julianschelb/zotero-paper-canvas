/* Exercise the native PDF reader, list, cards and item pane together. */
/* global Zotero */
/* exported scenario */

function selectCard(frame, item) {
	const header = frame.doc.querySelector('.scratch-paper[data-item="' + item.id + '"] header');
	if (!header) throw Error("No card for " + item.id);
	for (const type of ["pointerdown", "pointerup"]) {
		header.dispatchEvent(new frame.win.PointerEvent(type, { bubbles: true, button: 0, pointerId: 7 }));
	}
}

async function scenario(dev) {
	const { plugin, win } = dev;
	const { collection, items } = await dev.seed({ pdfDir: plugin.pref("devPDFs", "") });
	const [paper, other] = items;
	const outside = items[7];
	const bare = items.find(item => !item.getAttachments().length);
	await dev.resize(1800, 960);
	Zotero.Prefs.set("recursiveCollections", true);
	await dev.selectCollection(collection);
	const view = win.ZoteroPane.libraryView || win.ZoteroPane;
	const table = view.itemsView;
	const library = plugin._libraryReaders.get(view);
	const panel = plugin._libraryPanes.get(view);
	const board = await plugin.boards.create(collection.libraryID, "Reading");
	panel.open();
	const { frame, app } = await dev.paneCanvas(panel, board);
	const toolbar = view.getElement ? view.getElement("zotero-items-toolbar") : win.document.getElementById("zotero-items-toolbar");
	const pdfButton = toolbar.querySelector("." + plugin.PDF_BUTTON_ID);
	const wait = (test, label) => dev.until(test, 15000, label);
	const reading = item => wait(() => library.reader?.displayed === item.id, "PDF of " + item.getField("title"));
	const choose = async item => {
		await table.selectItem(item.id);
		await wait(() => table.getSelectedItems()[0]?.id === item.id, "select paper");
	};

	await dev.step("select three papers and add them together", async () => {
		await table.selectItems([paper.id, other.id, outside.id]);
		frame.doc.querySelector('[data-tool="paper"]').click();
		await wait(() => app.view.canvas.cards.length === 3, "three papers on the board");
		app.view.canvas.fit(false);
	});
	await dev.step("read a selected paper beside its card", async () => {
		await choose(paper);
		pdfButton.dispatchEvent(new win.Event("command"));
		await reading(paper);
	});
	await dev.step("pin the second page and open it in the reader", async () => {
		const card = frame.doc.querySelector('.scratch-paper[data-item="' + paper.id + '"]');
		const next = card.querySelector('[aria-label="Next page"]');
		await wait(() => !next.disabled, "turn the page");
		next.click();
		await wait(() => card.querySelector("canvas")?.getAttribute("aria-label")?.endsWith("page 2 of 2"), "page two");
		card.querySelector('[aria-label="Pin current page"]').click();
		const pin = await wait(() => frame.doc.querySelector(".scratch-page canvas"), "pinned page");
		dev.mouse(pin, "dblclick");
		await wait(() => library.reader.native?._internalReader?._state.primaryViewStats?.pageIndex === 1, "reader at page two");
	});
	await dev.step("choose a second paper by its card", async () => {
		selectCard(frame, other);
		await reading(other);
		await wait(() => table.getSelectedItems()[0]?.id === other.id, "row follows card");
	});
	await dev.step("clear the list selection without closing the PDF", async () => {
		table.selection.clearSelection();
		await wait(() => !table.getSelectedItems().length, "cleared list");
		await reading(other);
	});
	await dev.step("check a paper with no PDF", async () => {
		await choose(bare);
		await wait(() => library.reader?.paper?.id === bare.id && !library.reader.displayed &&
			library.reader.message.textContent === "This paper has no PDF attachment.", "missing attachment notice");
		if (library.reader.title.textContent !== bare.getField("title")) throw Error("Wrong paper in PDF header");
	});
	await dev.step("read the first paper again", async () => {
		await choose(paper);
		await reading(paper);
	});
	await dev.step("keep the PDF while comparing another item", async () => {
		library.reader.keep.click();
		if (!library.reader.kept) throw Error("PDF was not pinned");
		await choose(other);
		await reading(paper);
	});
	await dev.step("let the reader follow the selection again", async () => {
		library.reader.keep.click();
		await choose(outside);
		await reading(outside);
	});
	await dev.step("read a card outside the current collection", async () => {
		await dev.selectCollection(Zotero.Collections.get(paper.getCollections()[0]));
		await choose(paper);
		await reading(paper);
		selectCard(frame, outside);
		await reading(outside);
		if (table.getSelectedItems()[0]?.id !== paper.id) throw Error("The card cleared a filter");
	});
	await dev.step("return to the selected paper by its card and by its row", async () => {
		// The collection still has the original row selected. Clicking its
		// card must bring that PDF back without relying on a row change.
		selectCard(frame, paper);
		await reading(paper);
		if (library.elsewhere || !app.selected.has(String(paper.id)) || table.getSelectedItems()[0]?.id !== paper.id) {
			throw Error("The card, list and reader disagree after reselecting a paper");
		}
		await dev.audit.check("return by the selected paper's card");

		// Repeat the detour and take the native tree's click path instead.
		selectCard(frame, outside);
		await reading(outside);
		await dev.audit.check("show the outside paper again");
		dev.mouse(panel.tree.querySelector('[aria-selected="true"]'));
		await reading(paper);
	});
	await dev.step("write a linked note about this paper", async () => {
		selectCard(frame, paper);
		await wait(() => app.selected.has(String(paper.id)), "selected card");
		app.view.command("note", dev.into(frame, { paper: app.byID.get(String(paper.id)) }));
		const field = await wait(() => frame.doc.querySelector(".note-text[contenteditable=true]"), "linked note");
		field.textContent = "Which examples clarify this definition?";
		field.dispatchEvent(new frame.win.Event("input", { bubbles: true }));
		app.view.finishNote();
		if (frame.doc.querySelector(".note-paper")?.dataset.paperKey !== paper.key) throw Error("Wrong shortcut");
	});
	await dev.step("return to a paper from its note", async () => {
		await choose(other);
		await reading(other);
		frame.doc.querySelector(".note-paper").click();
		await reading(paper);
	});
	await dev.step("close just the reader", async () => {
		library.reader.closeButton.click();
		await wait(() => !library.reader, "reader closed");
		if (!panel.table || !panel.canvas) throw Error("Reader closed the canvas");
	});
	await dev.step("read in the expanded canvas tab", async () => {
		panel.layout.openButton.click();
		const tab = await wait(() => dev.tab()?.page?.PaperCanvasPage?.app?.view?.canvas && dev.tab(), "expanded tab");
		const entry = plugin._tabs.get(tab.id);
		selectCard(tab, other);
		await wait(() => entry.selected[0] === String(other.id), "selection in expanded tab");
		tab.doc.querySelector("#tb-reader").click();
		await wait(() => entry.reader?.displayed === other.id, "tab reader");
	});
}
