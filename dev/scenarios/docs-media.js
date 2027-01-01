/* Take documentation screenshots from an installed copy and generated reading sheets. */
/* global Services, Zotero */
/* exported scenario */

const HTML = "http://www.w3.org/1999/xhtml";

async function scenario(dev) {
	const { plugin, win } = dev;
	const wait = (test, label, timeout = 15000) => dev.until(test, timeout, label);
	Services.prefs.setBoolPref("focusmanager.testmode", true);
	try {
		if (Services.focus.activeWindow !== win) win.focus();
		const { collection, items, pdfs } = await dev.seed({ pdfDir: plugin.pref("devPDFs", "") });
		const [gector, felix, levenshtein] = [items[7], items[8], items[19]];
		if (items.length !== 32 || pdfs !== 12) throw Error("Incomplete sample library");
		Zotero.Prefs.set("recursiveCollections", true);
		await dev.resize(1500, 900);
		await dev.selectCollection(collection);
		const view = win.ZoteroPane.libraryView || win.ZoteroPane;
		const panel = plugin._libraryPanes.get(view);
		const library = plugin._libraryReaders.get(view);
		const list = plugin._canvasLists.get(view);
		const layout = panel.layout;
		const tabs = win.Zotero_Tabs;
		const libraryTab = tabs.selectedID;
		const canvasFrame = () => dev.frame(panel.canvas.iframe);
		const board = () => canvasFrame().page?.PaperCanvasPage?.app?.view?.canvas;
		const selectRow = item => view.itemsView.selectItem(item.id);
		const settled = () => dev.wait(450);
		const pointer = (frame, target, type, at) => target.dispatchEvent(new frame.win.PointerEvent(type, {
			bubbles: true, cancelable: true, pointerId: 7, button: 0, ...at
		}));
		const still = async (name, element = null) => {
			await settled();
			const file = await dev.shot("screenshot-" + name, { scale: element ? 2 : 1.5, element });
			await dev.ok("inspect " + name, { file, dark: win.matchMedia("(prefers-color-scheme: dark)").matches });
		};
		const cardsDrawn = frame => wait(() => {
			const bodies = [...frame.doc.querySelectorAll(".scratch-pdf .scratch-body")];
			return bodies.length && bodies.every(body => drawn(win, body.querySelector("canvas")));
		}, "pages on the cards", 25000);

		const setLayout = async (name) => {
			layout[name].click();
			await wait(() => layout.effectiveLayout === name, "panel " + name + " the list");
			await dev.wait(700);
		};
		const review = await plugin.boards.create(gector.libraryID, "Literature review");
		await plugin.boards.create(gector.libraryID, "Method comparison");
		await wait(() => list.root.querySelectorAll(".pc-canvases-row").length === 2, "both canvases in the list");
		list.root.querySelector(".pc-canvases-row").click();
		const { entry } = await dev.paneCanvas(panel);
		await setLayout("beside");
		if (entry.board.id !== review.id) throw Error("Unexpected canvas");
		plugin.dropOnBoard(entry, plugin.allowPapers(entry, [gector, felix]));
		await wait(() => board()?.cards.length === 2, "first two papers");
		// A card dragged by its heading to a place on the board, as when tidying up.
		const cardOf = (item, kind = "paper") => canvasFrame().doc.querySelector('.scratch-' + kind + '[data-item="' + item.id + '"]');
		const data = card => board().cards.find(entry => entry.id === Number(card.dataset.piece));
		const moveCard = async (card, x, y) => {
			const frame = canvasFrame(), scale = board().viewport.t.k, entry = data(card);
			const handle = card.querySelector("header"), box = (handle.getBoundingClientRect().height ? handle : card).getBoundingClientRect();
			const from = { clientX: box.left + box.width / 2, clientY: box.top + Math.min(box.height / 2, 8) };
			const to = { clientX: from.clientX + (x - entry.x) * scale, clientY: from.clientY + (y - entry.y) * scale };
			pointer(frame, handle, "pointerdown", from);
			pointer(frame, handle, "pointermove", to);
			pointer(frame, handle, "pointerup", to);
			// A drag begins after three pixels on the screen.
			const near = Math.max(3, 4 / scale);
			await wait(() => Math.abs(entry.x - x) < near && Math.abs(entry.y - y) < near, "a card in its place");
		};
		const tidy = async () => {
			board().pick(null);
			board().fit(false);
			await cardsDrawn(canvasFrame());
			await settled();
		};
		await cardsDrawn(canvasFrame());
		const left = data(cardOf(gector)), gap = 40;
		const [x0, y0] = [left.x, left.y], column = left.w + gap;
		await moveCard(cardOf(felix), x0 + column, y0);
		await tidy();
		await selectRow(levenshtein);
		await wait(() => !board().selection, "the canvas after a selection in the list");
		await settled();
		canvasFrame().doc.querySelector('[data-tool="paper"]').click();
		await wait(() => board().cards.length === 3 && cardOf(levenshtein), "the paper from the list on the canvas");
		await moveCard(cardOf(levenshtein), x0 + 2 * column, y0);
		await tidy();
		const pin = () => cardOf(levenshtein).querySelector('[aria-label="Pin current page"]');
		await wait(() => pin() && !pin().disabled, "Pin on the new card");
		pin().click();
		const pinned = await wait(() => board().cards.length === 4 && cardOf(levenshtein, "page"), "the pinned page");
		await moveCard(pinned, x0 + 2 * column + (left.w - data(pinned).w) / 2, y0 + left.h + gap);
		await tidy();
		canvasFrame().doc.querySelector('[data-tool="note"]').click();
		const field = await wait(() => canvasFrame().doc.querySelector(".scratch-note .note-text[contenteditable=true]"), "the new note");
		field.textContent = "Which edits can both models make in one pass?";
		field.dispatchEvent(new (canvasFrame().win.Event)("input", { bubbles: true }));
		board().notes.finish();
		const note = () => canvasFrame().doc.querySelector(".scratch-note");
		await moveCard(note(), x0 + (left.w + column - data(note()).w) / 2, y0 + left.h + 2 * gap);
		await tidy();
		// Drag the round handle of a paper onto the note.
		const connect = (from) => {
			const port = from.querySelector(".port"), frame = canvasFrame();
			const at = (target) => {
				const box = target.getBoundingClientRect();
				return { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
			};
			pointer(frame, port, "pointerdown", at(port));
			pointer(frame, port, "pointermove", at(note()));
			pointer(frame, port, "pointerup", at(note()));
		};
		connect(cardOf(gector));
		connect(cardOf(felix));
		await wait(() => board().links.length === 2, "the note connected to two papers");
		await tidy();
		await selectRow(levenshtein);
		await still("canvas");
		await still("canvases", list.root);
		layout.openButton.click();
		const canvasTab = await wait(() => {
			const open = [...plugin._tabs].find(([, entry]) => entry.board?.id === review.id);
			const tab = open && dev.frame(open[1].iframe, open[0]);
			const canvas = tab?.page?.PaperCanvasPage?.app?.view?.canvas;
			return tabs.selectedID === tab?.id && canvas?.cards.length === 5 && tab;
		}, "canvas in a tab of its own", 30000);
		const tabBoard = () => canvasTab.page.PaperCanvasPage.app.view.canvas;
		await cardsDrawn(canvasTab);
		tabBoard().fit(false);
		await cardsDrawn(canvasTab);
		await dev.wait(900);
		await dev.call(canvasTab, "select", [String(levenshtein.id)]);
		await still("canvas-tab");

		tabs.select(libraryTab);
		await wait(() => tabs.selectedID === libraryTab && !panel.canvas.suspended && board()?.cards.length === 5, "back in library");
		await setLayout("below");
		await tidy();
		await still("canvas-below");
		// Choose the paper on the board so the card, list, status line and
		// reader all refer to the same paper in the last picture.
		await dev.call(canvasFrame(), "select", [String(gector.id)]);
		await wait(() => view.itemsView.getSelectedItems()[0]?.id === gector.id &&
			canvasFrame().doc.querySelector("#status-msg").textContent === gector.getField("title"), "paper chosen on the board");
		await library.openPaper(gector);
		await wait(() => library.reader?.displayed === gector.id && dev.audit.paintedPage(library.reader), "drawn reader", 25000);
		await tidy();
		await dev.call(canvasFrame(), "select", [String(gector.id)]);
		await still("canvas-reader");
	}
	finally {
		Services.prefs.clearUserPref("focusmanager.testmode");
		Zotero.Prefs.clear("recursiveCollections");
	}
}

function drawn(win, canvas) {
	if (!canvas?.width || !canvas.height) return false;
	const probe = win.document.createElementNS(HTML, "canvas");
	probe.width = probe.height = 40;
	const context = probe.getContext("2d");
	context.drawImage(canvas, 0, 0, 40, 40);
	const data = context.getImageData(0, 0, 40, 40).data;
	let low = 255, high = 0;
	for (let i = 0; i < data.length; i += 4) {
		const light = (data[i] + data[i + 1] + data[i + 2]) / 3;
		low = Math.min(low, light);
		high = Math.max(high, light);
	}
	return high - low > 24;
}
