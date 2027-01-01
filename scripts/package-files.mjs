import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../", import.meta.url));
export const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url)));
export const filename = `paper-canvas-${manifest.version}.xpi`;

// Both the test harness and the packaging tests check these dependencies.
export const prerequisites = {
	"src/desk.js": ["deskState", "deskFiles"],
	"src/boards.js": ["desk"],
	"src/canvasReader.js": ["nativeReader"],
	"src/libraryReader.js": ["canvasReader", "libraryLayout"],
	"src/plugin.js": [
		"model", "desk", "boards", "canvasReader", "libraryLayout", "libraryReader",
		"editors", "libraryPane", "canvasPane", "canvasBridge", "nativeColours", "canvasSession",
		"canvasHost", "canvasNavigation", "canvasTabs", "canvasList", "libraryChanges", "importBoards", "companion"
	],
	"content/deskview.js": ["deskPages", "canvasState", "canvasnotes", "canvaspdf", "deskcanvas"],
	"content/app.js": [
		"viewport", "pageTools", "desknotes", "deskview", "navigation", "pageBridge", "viewState",
		"paperList", "pageCommands", "shortcuts", "boardView"
	]
};

// Ship only explicitly named files. No tests, snapshots or local settings.
export const files = [
	"LICENSE", "manifest.json", "bootstrap.js", "prefs.js", "locale/en-US/paper-canvas.ftl",
	...new Set(Object.entries(prerequisites).flatMap(([entry, names]) =>
		[entry, ...names.map(name => entry.split("/")[0] + "/" + name + ".js")]
	)),
	...[
		"app.css", "canvas.html", "canvasnotes.css", "deskcanvas.css", "desknotes.css",
		"preferences.js", "preferences.xhtml", "zotero.css", "icons/canvas16.svg",
		"icons/icon48.png", "icons/icon96.png", "icons/pdf20.svg",
		"icons/arrow-left.svg", "icons/chevron-8.svg", "icons/plus.svg",
		"icons/new-tab.svg", "icons/x-8.svg", "icons/pin.svg"
	].map(path => "content/" + path)
].sort();
