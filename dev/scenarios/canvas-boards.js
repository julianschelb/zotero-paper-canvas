/* Named canvases in a disposable profile: the list below the collection tree, the
 * library panel, canvas tabs, and what happens
 * when a board is renamed, deleted or edited in two places. */
/* global IOUtils, PathUtils, Zotero */
/* exported scenario */
// Trigger Zotero's own item menu. Hosts can place plugin commands in a submenu.
async function addSelected(dev) {
	const { win } = dev;
	await win.ZoteroPane.buildItemContextMenu();
	const root = win.document.getElementById("zotero-itemmenu");
	const opened = [];
	const show = async (popup, parent = null) => {
		opened.push(popup);
		popup.openPopup(parent || win.document.documentElement, parent ? "end_before" : "overlap", 0, 0, false, false);
		await dev.until(() => popup.state === "open", 5000, "native menu");
	};
	try {
		await show(root);
		const parent = root.querySelector('[data-l10n-id="menu-custom-group-submenu"]');
		if (parent) await show(parent.querySelector("menupopup"), parent);
		const item = await dev.until(() => {
			const action = root.querySelector('[data-l10n-id="paper-canvas-item-canvas"]');
			return action?.getAttribute("label") && !action.disabled && !action.hidden && action;
		}, 5000, "Add to Canvas");
		item.doCommand();
	}
	finally {
		for (const popup of opened.reverse()) {
			if (popup.state !== "closed") popup.hidePopup();
			await dev.until(() => popup.state === "closed", 3000, "dismiss menu");
		}
	}
}

async function scenario(dev) {
	const { plugin, win } = dev;
	const { collection, items } = await dev.seed({ pdfDir: plugin.pref("devPDFs", ""), limit: 32 });
	const paper = items.find(item => item.getField("title").startsWith("GECToR"));
	const other = items.find(item => item.getField("title").startsWith("Encode, Tag, Realize"));
	const check = (condition, message) => { if (!condition) throw Error(message); };
	const wait = (condition, label) => dev.until(condition, 8000, label);
	const libraryID = paper.libraryID;
	const boards = plugin.boards;
	const tabs = win.Zotero_Tabs;
	try {
		await dev.resize(1800, 960);
		Zotero.Prefs.set("recursiveCollections", true);
		await dev.selectCollection(collection);
		const view = win.ZoteroPane.libraryView || win.ZoteroPane;
		const element = id => win.ZoteroPane.libraryView ? view.getElement(id) : win.document.getElementById(id);
		const tree = element("zotero-collections-tree");
		const list = plugin._canvasLists.get(view);
		const panel = plugin._libraryPanes.get(view);
		const rows = () => [...list.root.querySelectorAll(".pc-canvases-row")];
		const names = () => rows().map(row => row.textContent);
		const box = node => node.getBoundingClientRect();
		const libraryTab = tabs.selectedID;

		// ------------------------------------------------------------ the list below the tree
		check(list.root.parentElement === tree.parentElement && tree.nextElementSibling === list.root, "The list is not below the collection tree");
		check(box(tree).bottom <= box(list.root).top + 1 && box(list.root).bottom <= box(tree.parentElement).bottom + 1, "The list is outside its pane");
		check(box(tree).height > 100 && tree.querySelectorAll(".row").length > 3, "The collection tree lost its rows");
		check(names().length === 0 && list.root.textContent.includes("No canvas yet"), "Expected an empty list");
		const review = await boards.create(libraryID, "Literature review");
		let duplicate;
		try {
			await boards.create(libraryID, "  Literature   REVIEW ");
		}
		catch (error) {
			duplicate = error.message;
		}
		check(duplicate?.includes("already has a canvas"), "A duplicate name was accepted");
		const methods = await boards.create(libraryID, "Method comparison");
		await wait(() => names().join() === "Literature review,Method comparison", "Both canvases in the list");
		const header = list.root.querySelector(".pc-canvases-toggle");
		header.click();
		check(header.getAttribute("aria-expanded") === "false" && !box(list.list).height, "The list did not collapse");
		check(plugin.pref("canvasList", "open") === "closed", "The collapsed state is not remembered");
		header.click();
		check(box(rows()[0]).height >= 20, "The list did not expand again");
		// The tree still selects collections, and the divider of the tag selector still moves it.
		const sub = Zotero.Collections.get(paper.getCollections()[0]);
		await dev.selectCollection(sub);
		await dev.selectCollection(collection);
		check(names().length === 2, "Selecting a collection of the same library changed the list");
		await dev.wait(300);
		await dev.shot("canvas-list", { scale: 1 });
		await dev.ok("canvases below the collection tree", { rows: names() });

		// ------------------------------------------------------------ open from the list and from the chooser
		check(!panel.table, "The panel should be closed at first");
		rows()[0].click();
		const first = await dev.paneCanvas(panel);
		await wait(() => panel.canvas?.board.id === review.id, "Canvas from the list");
		check(rows()[0].getAttribute("aria-current") === "true" && !rows()[1].hasAttribute("aria-current"), "The list does not mark the open canvas");
		// The host replaces this page with the page of the other board, so the
		// command never returns to the page that sent it.
		first.app.boardCommand("open:" + methods.id);
		await wait(() => panel.canvas?.board.id === methods.id, "Canvas from the chooser");
		await wait(() => rows()[1]?.getAttribute("aria-current") === "true", "The list follows the chooser");
		// Keyboard: one tab stop, arrow keys, Enter.
		rows()[1].focus();
		rows()[1].dispatchEvent(new win.KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
		check(win.document.activeElement === rows()[0] && rows()[0].tabIndex === 0 && rows()[1].tabIndex === -1, "Arrow keys do not move in the list");
		win.document.activeElement.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
		await wait(() => panel.canvas?.board.id === review.id, "Enter opens the canvas");
		await dev.ok("open from the list and from the chooser");

		// ------------------------------------------------------------ papers from two collections on one board
		const canvas = await dev.paneCanvas(panel, review);
		const cards = () => dev.frame(panel.canvas.iframe).page?.PaperCanvasPage?.app?.view?.canvas?.cards || [];
		const drop = (frame, ...papers) => {
			const transfer = new win.DataTransfer();
			transfer.setData("zotero/item", papers.map(item => item.id).join(","));
			frame.doc.querySelector(".scratch").dispatchEvent(new win.DragEvent("drop", {
				dataTransfer: transfer, clientX: 200, clientY: 200, bubbles: true, cancelable: true, view: frame.win
			}));
		};
		drop(canvas.frame, paper);
		await wait(() => cards().length === 1, "First paper on the canvas");
		const frame = panel.canvas.iframe;
		const elsewhere = items.find(item => !item.getCollections().includes(sub.id) && item.isRegularItem() && item !== other);
		await dev.selectCollection(Zotero.Collections.get(elsewhere.getCollections()[0]));
		await wait(() => view.itemsView.getSortedItems().some(row => row.id === elsewhere.id) && !view.itemsView.getSortedItems().some(row => row.id === paper.id), "Another collection in the list");
		check(panel.canvas.iframe === frame && cards().length === 1, "The canvas changed with the collection");
		drop(dev.frame(frame), elsewhere);
		await wait(() => cards().length === 2, "A paper of another collection on the same canvas");
		// A card whose paper is outside the list stays usable. The list keeps its
		// selection until Show in Library, which is an explicit request.
		const table = view.itemsView;
		await table.selectItem(elsewhere.id);
		const app = dev.frame(frame).page.PaperCanvasPage.app;
		dev.call(dev.frame(frame), "select", [String(paper.id)]);
		await dev.wait(500);
		check(table.getSelectedItems()[0]?.id === elsewhere.id, "A card outside the list changed the list selection");
		await app.host.showInLibrary(String(paper.id));
		await wait(() => table.getSelectedItems()[0]?.id === paper.id, "Show in Library");
		check(panel.canvas?.iframe === frame && cards().length === 2, "Show in Library replaced the canvas");
		await dev.selectCollection(collection);
		// Add to Canvas in Zotero's item menu lists the boards of the library.
		// The papers go beside the cards of the board that is chosen there.
		const offered = [];
		const showMenu = plugin.showMenu;
		let choose = review.id;
		plugin.showMenu = async (anchor, choices) => {
			offered.push(choices.map(choice => choice.label || "-").join("|"));
			return "board:" + choose;
		};
		try {
			const attachment = Zotero.Items.get(other.getAttachments()[0]);
			check(attachment?.parentID === other.id, "The fixture needs an attached PDF");
			await plugin.chooseBoardFor([other, attachment], win);
			await wait(() => cards().length === 3, "A paper from the item menu");
			check(offered[0] === "Literature review|Method comparison|-|New Canvas…", "The menu offers " + offered[0]);
			check(new Set(cards().map(card => card.x + "," + card.y)).size === 3, "The new card covers another one");
			// Another board is shown in the panel and takes the paper. The first one keeps its cards.
			choose = methods.id;
			await table.selectItem(paper.id);
			await addSelected(dev);
			await wait(() => panel.canvas?.board.id === methods.id && cards().length === 1, "A paper on the other canvas");
			choose = review.id;
			await plugin.chooseBoardFor([paper], win);
			await wait(() => panel.canvas?.board.id === review.id && cards().length === 4, "Back on the first canvas with a second card of the same paper");
		}
		finally {
			plugin.showMenu = showMenu;
		}
		await dev.wait(400);
		await dev.shot("canvas-two-collections", { scale: 1 });
		await dev.ok("papers from two collections on one canvas", { cards: cards().length });

		// ------------------------------------------------------------ open a canvas in a tab
		const tabOf = match => [...plugin._tabs].find(([, entry]) => match(entry))?.[0];
		panel.layout.openButton.click();
		const canvasTab = await wait(() => tabOf(entry => entry.board?.id === review.id), "Canvas tab");
		await wait(() => tabs.selectedID === canvasTab && dev.tab()?.page?.PaperCanvasPage?.app?.view?.canvas?.cards.length === 4, "Cards in the canvas tab");
		const full = dev.tab();
		const title = id => tabs._tabs.find(tab => tab.id === id);
		check(title(canvasTab).title === "Literature review" && title(canvasTab).data?.icon === "paper-canvas", "The canvas tab has another title or icon");
		check(!full.doc.querySelector(".views")?.getBoundingClientRect().width, "A canvas tab shows a view switch");
		// Show in Library leaves the canvas tab open, and the arrow beside the
		// toolbar button returns to it.
		await full.page.PaperCanvasPage.app.host.showInLibrary(String(paper.id));
		await wait(() => tabs.selectedID === libraryTab && view.itemsView.getSelectedItems()[0]?.id === paper.id, "Show in Library from the canvas tab");
		const back = await wait(() => element("zotero-items-toolbar").querySelector(".paper-canvas-back"), "Return arrow");
		back.dispatchEvent(new win.Event("command", { bubbles: true }));
		await wait(() => tabs.selectedID === canvasTab, "Return to the canvas tab");
		check(plugin._tabs.size === 1, "Returning opened another tab");
		await plugin.openCanvas(review, { win });
		check(tabs.selectedID === canvasTab && plugin._tabs.size === 1, "Opening the canvas again made another tab");
		const canvases = plugin.savedCanvases();
		check(canvases.length === 1 && canvases[0][1] === review.id, "The canvas tab was not remembered");
		await dev.ok("open a canvas in a tab and return from the library");

		// ------------------------------------------------------------ one board in the panel and in its tab
		const fullCanvas = () => dev.frame(plugin._tabs.get(canvasTab).iframe, canvasTab).page.PaperCanvasPage.app.view.canvas;
		const paneCanvas = () => dev.frame(panel.canvas.iframe).page.PaperCanvasPage.app.view.canvas;
		tabs.select(libraryTab);
		await wait(() => !panel.canvas.suspended && cards().length === 4, "Canvas in the panel again");
		for (let round = 1; round <= 5; round++) {
			paneCanvas().add("note", dev.into(dev.frame(panel.canvas.iframe), { text: "Pane " + round, w: 200 }), dev.into(dev.frame(panel.canvas.iframe), { x: 40 * round, y: 500 }));
			tabs.select(canvasTab);
			await wait(() => fullCanvas().cards.some(card => card.text === "Pane " + round), "Edit " + round + " of the panel in the tab");
			const tabFrame = dev.frame(plugin._tabs.get(canvasTab).iframe, canvasTab);
			fullCanvas().add("note", dev.into(tabFrame, { text: "Tab " + round, w: 200 }), dev.into(tabFrame, { x: 40 * round, y: 700 }));
			tabs.select(libraryTab);
			await wait(() => cards().some(card => card.text === "Tab " + round), "Edit " + round + " of the tab in the panel");
		}
		check(cards().length === 14, "Expected four papers and ten notes, found " + cards().length);
		const folder = boards.dir;
		const files = (await IOUtils.getChildren(folder)).map(path => PathUtils.filename(path));
		check(!files.some(name => name.includes(".conflict-")), "Switching between the editors left a conflict copy: " + files.join());
		check(files.includes(libraryID + "-" + review.id + ".json"), "The board has no file of its own");
		await dev.ok("one board in the panel and in its tab", { files: files.length });

		// ------------------------------------------------------------ rename and delete
		await boards.rename(libraryID, review.id, "Review 2027");
		await wait(() => title(canvasTab).title === "Review 2027" && names()[1] === "Review 2027", "Renamed in the tab and the list");
		check(panel.canvas.board.id === review.id && cards().length === 14, "Renaming changed which board is open");
		check(dev.frame(panel.canvas.iframe).doc.querySelector("#tb-board .board-name").textContent === "Review 2027", "The toolbar keeps the old name");
		check(panel.layout.openButton.title.includes("Review 2027"), "The header keeps the old name");
		await boards.remove(libraryID, review.id);
		await wait(() => !plugin._tabs.has(canvasTab) && panel.canvas?.board.id === methods.id, "Deleting closed the tab and showed the next canvas");
		await wait(() => names().join() === "Method comparison", "Deleted from the list");
		const kept = (await IOUtils.getChildren(folder)).map(path => PathUtils.filename(path));
		check(kept.some(name => name.startsWith(libraryID + "-" + review.id + ".deleted-")), "No dated copy of the deleted canvas");
		check(!kept.includes(libraryID + "-" + review.id + ".json"), "The deleted canvas was written again");
		await boards.remove(libraryID, methods.id);
		await wait(() => !panel.canvas && !panel.layout.empty.hidden && names().length === 0, "The offer for a first canvas");
		await dev.wait(300);
		await dev.shot("canvas-none-left", { scale: 1 });
		await dev.ok("rename and delete");

		// ------------------------------------------------------------ restore
		const again = await boards.create(libraryID, "Reading list");
		await plugin.openCanvas(again, { win });
		const saved = plugin.savedCanvases();
		for (const id of [...plugin._tabs.keys()]) tabs.close(id);
		await wait(() => plugin._tabs.size === 0, "Canvas tab closed");
		await plugin.restoreCanvases(saved);
		await wait(() => plugin._tabs.size === 1, "Tab restored");
		const [restored] = plugin._tabs.values();
		check(restored.board.name === "Reading list", "Restored a different canvas");
		panel.close();
		check(!list.root.querySelector('[aria-current="true"]'), "A closed panel still marks a canvas");
		await dev.ok("restore a saved tab");
	}
	catch (error) {
		await dev.shot("failure", { scale: 1 });
		throw Error(error.message + " " + error.stack);
	}
}
