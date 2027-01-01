/* Hand a single document from a tab to another main window and back. */
/* global Services, IOUtils, Zotero */
/* exported scenario */

function type(frame, text, finish = true) {
	const field = frame.doc.querySelector(".scratch-note .note-text");
	if (!field.isContentEditable) field.dispatchEvent(new frame.win.MouseEvent("dblclick", { bubbles: true }));
	if (!field.isContentEditable) throw Error("No editable note");
	field.textContent = text;
	field.dispatchEvent(new frame.win.Event("input", { bubbles: true }));
	if (finish) frame.page.PaperCanvasPage.app.view.finishNote();
}

async function scenario(dev) {
	const { plugin, win } = dev;
	const board = await plugin.boards.create(Zotero.Libraries.userLibraryID, "Discussion");
	const file = plugin.boards.boardFile(board);
	const draft = "Where does this argument start?";
	const revision = "Check section two.";
	const final = "Check sections two and three.";
	const edits = entry => plugin.editors.edits(entry) && !entry.suspended;
	const frame = entry => dev.frame(entry.iframe);
	const has = (entry, text) => frame(entry).doc?.querySelector(".scratch-note .note-text")?.textContent === text;
	const focus = async target => {
		target.focus();
		await dev.until(() => Services.focus.activeWindow === target, 12000, "main window focus");
	};
	const waitForTurn = (entry, text) => dev.until(() => edits(entry) && has(entry, text), 15000, "active note " + text);

	let other, first, second;
	Services.prefs.setBoolPref("focusmanager.testmode", true);
	try {
		await dev.step("write a first draft in a tab", async () => {
			await focus(win);
			first = plugin._tabs.get(await plugin.openCanvas(board, { win }));
			const button = await dev.until(() => edits(first) && frame(first).doc.querySelector('[data-tool="note"]'));
			button.click();
			type(frame(first), draft);
			await waitForTurn(first, draft);
		});
		await dev.step("open the same board in a second window", async () => {
			const before = new Set(plugin._windows);
			// Earlier versions do not return the new window from openMainWindow.
			Zotero.openMainWindow();
			other = await dev.until(() => [...plugin._windows].find(candidate => !before.has(candidate) &&
				candidate.Zotero_Tabs && (candidate.ZoteroPane?.libraryView || candidate.ZoteroPane)?.itemsView),
			20000, "second main window");
			await focus(other);
			second = plugin._tabs.get(await plugin.openCanvas(board, { win: other }));
			await waitForTurn(second, draft);
			if (edits(first) || first === second) throw Error("Both windows can write");
		});
		await dev.step("read a revision without activating the resting window", async () => {
			type(frame(second), revision);
			await dev.until(() => has(first, revision), 12000, "revision in first window");
			if (edits(first) || !edits(second) || Services.focus.activeWindow !== other) throw Error("Refresh stole focus");
		});
		await dev.step("switch windows before autosave", async () => {
			type(frame(second), final, false);
			await focus(win);
			await waitForTurn(first, final);
			if (edits(second)) throw Error("Resting window kept write access");
		});
		await dev.step("close the resting window and check the file", async () => {
			other.close();
			await dev.until(() => !plugin._tabs.has(second.tabID));
			const saved = (await IOUtils.readJSON(file)).desk.canvas;
			if (saved.cards.length !== 1 || saved.cards[0].text !== final) throw Error("Closing the window lost an edit");
			const files = await IOUtils.getChildren(plugin.boards.dir);
			if (files.some(path => path.includes(".conflict-"))) throw Error("Window switch caused a file conflict");
		});
	}
	finally {
		if (other && !other.closed) other.close();
		Services.prefs.clearUserPref("focusmanager.testmode");
	}
}
