/* Zotero inserts the controls after loading this script. Bind the new pane once. */
/* global Zotero, document */
document.addEventListener("load", function settingsLoaded(event) {
	const pane = event.target;
	if (pane.id !== "paper-canvas-prefs") return;
	document.removeEventListener("load", settingsLoaded, true);
	const button = pane.querySelector("#pc-import");
	const status = pane.querySelector("#pc-import-result");
	status.textContent = Zotero.PaperCanvas.importSummary || "";
	button.addEventListener("command", async () => {
		button.disabled = true;
		try {
			status.textContent = await Zotero.PaperCanvas.importBoards();
		}
		catch (error) {
			status.textContent = error.message;
		}
		finally {
			button.disabled = false;
		}
	});
}, true);
