/* global Zotero, PathUtils, IOUtils */
/* exported testPair */
"use strict";

// Follow the real toolbar and menu routes. The reader must survive a
// panel switch, while disabling its owner hands the paper to a new reader.
async function testPair(test) {
	const { win, view, options } = test;
	const first = options.state, second = first === "board" ? "graph" : "board";
	const legacy = options.version.startsWith("0.12.");
	const plugin = name => name === "board" ? Zotero.PaperCanvas : Zotero.CitationGraph;
	const local = id => view.getElement ? view.getElement(id) : win.document.getElementById(id);
	const toolbar = local("zotero-items-toolbar");
	const pdfButtons = () => toolbar.querySelectorAll(".paper-canvas-tb-pdf, .citation-graph-tb-pdf");
	const sidebar = local("zotero-item-pane");
	const tree = local("zotero-items-tree");
	const host = tree.parentElement;
	const pane = name => plugin(name)?._libraryPanes.get(view);
	const command = button => button.dispatchEvent(new win.Event("command"));
	const click = name => command(toolbar.querySelector("." + plugin(name).BUTTON_ID));
	const controller = () => {
		const owner = Zotero.PaperCanvas?.companion?.ownsPDF ? Zotero.PaperCanvas : Zotero.CitationGraph;
		return owner?._libraryReaders.get(view);
	};
	const wait = (fn, title) => test.until(fn, title);
	const check = (condition, title) => test.check(condition, title);
	const selected = () => view.itemsView.getSelectedItems()[0]?.id;
	let board, paper, count = 0;
	const steps = label => test.step(label);

	test.inspect = async () => {
		const installed = !!(plugin("board") || plugin("graph"));
		check(pdfButtons().length === Number(installed), "Unexpected PDF buttons: " + pdfButtons().length);
		const roots = host.querySelectorAll(".pc-library-panel, .cg-library-panel");
		check(roots.length <= 1, "Two panels");
		const hasReader = !!controller()?.reader;
		await wait(() => host.querySelectorAll(".pc-reader, .cg-reader").length === Number(hasReader), "one reader");
		check(Object.hasOwn(sidebar, "render") === hasReader, "Item pane render not restored");
		if (paper && hasReader) {
			await wait(() => controller().reader?.displayed === paper.id && selected() === paper.id &&
				sidebar.querySelector("item-details")?.item?.id === paper.id, "matching paper, PDF and details");
		}
		if (count && Zotero.PaperCanvas) {
			const file = Zotero.PaperCanvas.boards.boardFile(board);
			await wait(async () => await IOUtils.exists(file) &&
				(await IOUtils.readJSON(file)).desk.canvas.cards.length === count, "all cards still saved");
		}
		for (const name of ["board", "graph"]) {
			const entry = pane(name)?.activeEntry;
			const page = entry?.iframe?.contentWindow?.wrappedJSObject;
			const app = (page?.PaperCanvasPage || page?.CitationGraphPage)?.app;
			// A page that lost its turn to edit has already flushed synchronously.
			if (app && !entry.suspended) await wait(() => !app.failedSave && app.saved === app.edit, "saved changes in " + name);
			if (entry?.session?.desk?.conflict) throw Error("Conflicting write in " + name);
		}
	};

	await test.ready(first);
	win.resizeTo(1900, 960);
	await Zotero.Promise.delay(600);
	const collection = new Zotero.Collection();
	collection.name = "Reading";
	await collection.saveTx();
	const items = [];
	for (const title of ["Data collection", "Analysis", "Results"]) {
		const item = new Zotero.Item("journalArticle");
		item.setField("title", title);
		item.setCollections([collection.id]);
		await item.saveTx();
		await Zotero.Attachments.importFromFile({ file: PathUtils.join(options.run, "sample.pdf"), parentItemID: item.id });
		items.push(item);
	}
	await view.collectionsView.selectCollection(collection.id);
	await view.itemsView.waitForLoad();
	paper = items[0];
	await wait(() => view.itemsView.getSortedItems().some(item => item.id === paper.id), "initial collection");
	await view.itemsView.selectItem(paper.id);
	await steps("Select a paper with only the first plugin");
	command(pdfButtons()[0]);
	await wait(() => controller()?.reader?.displayed === paper.id, "PDF of the first row");
	const reader = controller().reader, render = sidebar.render;
	await steps("Read a paper beside the list");
	await test.add(second);
	await wait(() => legacy ? !Zotero.PaperCanvas.companion.ownsPDF :
		Zotero.PaperCanvas.companion.available && Zotero.CitationGraph.companion.available, "plugin discovery");
	check(!legacy || !Zotero.PaperCanvas.companion.available, "Old plugin offered a handover");
	if (!legacy) check(controller().reader === reader && render === sidebar.render, "Installing disturbed the reader");
	await steps("Install the other plugin while reading");

	if (!legacy) {
		const pc = Zotero.PaperCanvas, cg = Zotero.CitationGraph;
		board = await pc.boards.create(collection.libraryID, "Reading board");
		click("graph");
		const page = (entry, key) => entry?.iframe?.contentWindow?.wrappedJSObject?.[key]?.app;
		const graph = () => page(pane("graph").entry, "CitationGraphPage");
		const canvas = () => page(pane("board").canvas, "PaperCanvasPage");
		await wait(() => graph()?.view && graph().byID.has(String(paper.id)), "embedded graph");
		check(!pane("graph").layout.root.querySelector(".cg-library-notice"), "Notice without old boards");
		await steps("See this collection in the graph without a migration notice");
		pane("graph").layout.below.click();
		await wait(() => pane("graph").layout.layout === "below", "below");
		const height = pane("graph").layout.root.clientHeight;
		click("board");
		await wait(() => canvas()?.view?.canvas, "embedded board");
		check(pane("board").layout.layout === "below" &&
			Math.abs(pane("board").layout.root.clientHeight - height) < 3, "Panel position changed");
		check(controller().reader === reader && sidebar.render === render, "Switching restarted the reader");
		await steps("Switch below the list without losing the PDF or the divider");

		const choose = async label => {
			const item = await wait(() => [...win.document.querySelectorAll("menuitem")].find(node =>
				node.parentNode.state === "open" && node.getAttribute("label") === label), "menu: " + label);
			item.doCommand();
			item.parentNode.hidePopup();
		};
		click("graph");
		await wait(() => graph()?.view && graph().byID.has(String(paper.id)), "return to graph");
		const id = String(paper.id);
		const graphWindow = pane("graph").entry.iframe.contentWindow;
		const ids = graphWindow.wrappedJSObject.JSON.parse(JSON.stringify([id]));
		const actions = graph().paperActions(graph().byID.get(id), ids);
		check(actions.some(item => item.id === "handover"), "Missing graph command");
		const event = new graphWindow.MouseEvent("contextmenu", { clientX: 24, clientY: 16 });
		// The chooser replaces its originating panel, so wait on the destination.
		graph().paperMenu(event, id);
		await choose("Add to Canvas…");
		await choose(board.name);
		await wait(() => canvas()?.view?.canvas?.cards.length === 1, "new card");
		count = 1;
		await steps("Add the selected graph paper to an existing board");

		const tab = win.Zotero_Tabs.selectedID;
		const frame = pane("board").canvas.iframe;
		const card = await wait(() => frame.contentDocument.querySelector('.scratch-paper[data-item="' + id + '"]'), "paper card");
		check(canvas().settings.companion, "Return command absent");
		check(typeof card.wrappedJSObject.oncontextmenu === "function", "Missing right click handler");
		const context = new frame.contentWindow.MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 64, clientY: 64 });
		card.dispatchEvent(context);
		check(context.defaultPrevented, "Card did not handle the right click");
		await choose("Show in Citation Graph");
		const entry = await wait(() => cg._tabs.get(win.Zotero_Tabs.selectedID), "graph tab");
		const full = () => page(entry, "CitationGraphPage");
		await wait(() => full()?.view && full().selected.has(id), "focal paper in graph tab");
		await steps("Show the card in a focused graph tab");

		const other = items[1];
		const row = await wait(() => entry.iframe.contentDocument.querySelector(
			'#papers .paper[data-item="' + other.id + '"]'), "second paper in the graph list");
		check(row.draggable, "No drag handle");
		const content = entry.iframe.contentWindow;
		const payload = new content.DataTransfer();
		row.dispatchEvent(new content.DragEvent("dragstart", { dataTransfer: payload, bubbles: true }));
		check(payload.getData("application/x-zotero-paper-v1") === String(other.id), "No paper in drag");
		win.Zotero_Tabs.select(tab);
		// The panel becomes visible before its editor has resumed. Wait
		// for the actual drop target and send the drag through the browser.
		const target = await wait(() => {
			const entry = pane("board").canvas;
			return entry?.canvasShown && !entry.suspended && canvas()?.view?.canvas?.active &&
				entry.iframe.contentDocument.querySelector(".scratch");
		}, "return to the board");
		for (const type of ["dragover", "drop"]) {
			const drop = new win.DragEvent(type, {
				dataTransfer: payload, view: target.ownerGlobal, bubbles: true, cancelable: true, clientX: 150, clientY: 150
			});
			target.dispatchEvent(drop);
			check(drop.defaultPrevented, "Canvas did not accept " + type);
		}
		try {
			await wait(() => canvas()?.view?.canvas?.cards.length === 2, "dropped card");
		}
		catch (error) {
			const entry = pane("board").canvas;
			test.report.drop = {
				ids: [...entry.added], pending: entry.pendingDrops, suspended: entry.suspended,
				delivered: entry.scope.itemIDs, requested: entry.session.sequence,
				loaded: canvas()?.lastSequence, revision: canvas()?.revision, keys: [...canvas().byID.keys()],
				active: canvas()?.view?.canvas?.active, count: canvas()?.view?.canvas?.cards.length,
				message: target.querySelector(".scratch-feedback")?.textContent
			};
			throw error;
		}
		count = 2;
		paper = Zotero.Items.get(selected());
		await steps("Drag a second paper from the graph list to the canvas");
		paper = items[2];
		await view.itemsView.selectItem(paper.id);
		await steps("Use the list to follow another paper in the PDF and item pane");
		pane("board").layout.beside.click();
		await wait(() => pane("board").layout.layout === "beside", "beside");
		click("graph");
		await wait(() => graph()?.view, "beside graph");
		check(pane("graph").layout.layout === "beside", "Orientation changed");
		await steps("Return to the graph beside the list");
		win.Zotero_Tabs.close(entry.tabID);
	}
	else {
		check(!Zotero.PaperCanvas.companion.ownsPDF, "Both plugins own the reader");
		check(toolbar.querySelector(".paper-canvas-tb")?.disabled, "Legacy panel still active");
		await steps("Use the older plugin's own toolbar");
	}
	const owner = controller()?.plugin === Zotero.PaperCanvas ? "board" : "graph";
	const other = owner === "graph" ? "board" : "graph";
	if (!controller().reader) {
		command(pdfButtons()[0]);
		await wait(() => controller().reader?.displayed === paper.id, "first reader");
	}
	await test.change(owner, "disable");
	await wait(() => pdfButtons().length === 1, "replacement toolbar");
	if (!legacy) await wait(() => controller().reader?.displayed === paper.id, "handover of open PDF");
	check(!plugin(other).companion?.available, "Stale action after disable");
	await steps("Disable the reader owner and keep working");
	await test.change(owner, "enable");
	await steps("Enable the original plugin again");
	// Keep the PDF while moving the list. When its owner changes,
	// following the selection again should need no extra click on the row.
	if (!legacy) {
		controller().reader.keep.click();
		await view.itemsView.selectItem(items[0].id);
		await wait(() => controller().reader.selectionWhileKept?.item.id === items[0].id, "held selection");
		check(controller().reader.displayed === paper.id, "The pinned PDF changed");
	}
	await test.change(other, "disable");
	if (!legacy) {
		await wait(() => controller().reader?.displayed === paper.id, "kept PDF after handover");
		check(controller().reader.kept, "The reader forgot the pin");
		paper = items[0];
		controller().reader.keep.click();
	}
	await steps("Disable the other plugin and resume following the selected row");
	await test.change(other, "enable");
	await steps("Re-enable the companion");
	await test.change(first, "uninstall");
	await steps("Uninstall the first plugin");
	await test.change(second, "uninstall");
	await steps("Remove the remaining plugin and restore the item pane");
}
