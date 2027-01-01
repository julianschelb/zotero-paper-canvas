/* Zotero bootstrap entry point for Paper Canvas.
 *
 * Zotero loads this file into a privileged sandbox and calls the lifecycle
 * functions below. The real code lives in src/; it is loaded into the same
 * scope with loadSubScript so that the plugin object survives between calls.
 */

/* global Components, Services, Zotero */
/* exported onLibraryViewLoad, onLibraryViewUnload */

var PaperCanvas;
var PaperCanvasModel;
var PaperCanvasDesk;
var lifecycle = null;                  // the startup or shutdown still running, if any

// Zotero executes these scripts in this sandbox. Load each service before its consumers.
var hostScripts = [
	"model", "deskState", "deskFiles", "desk", "boards", "nativeReader", "canvasReader",
	"libraryLayout", "libraryReader", "editors", "libraryPane", "canvasPane", "canvasBridge",
	"nativeColours", "canvasSession", "canvasHost", "canvasNavigation", "canvasTabs", "canvasList",
	"libraryChanges", "importBoards", "companion", "plugin"
];

function log(msg) {
	Zotero.debug("Paper Canvas: " + msg);
}

function install() {
	log("installed");
}

// Zotero does not wait for one lifecycle call before it makes the next, and it reuses this
// sandbox: a disable can arrive while the plugin still registers its controls, an enable while
// the previous instance still drains Desk writes. Run them one at a time, in order. A call that
// finds nothing running starts at once, so a shutdown still captures its tabs synchronously.
function inTurn(task) {
	const result = lifecycle ? lifecycle.then(task) : task();
	const settled = result.catch(() => {}).finally(() => {
		if (lifecycle === settled) lifecycle = null;
	});
	lifecycle = settled;
	return result;
}

function startup(data) {
	return inTurn(() => startPlugin(data));
}

async function startPlugin({ version, rootURI }) {
	log(`starting ${version}`);
	// resource://paper-canvas/… serves the pages. A resource: document gets an ordinary content
	// principal (a chrome: one would be system-privileged, where innerHTML is sanitised), so the
	// page behaves like a web page and talks to the plugin through postMessage.
	var resProto = Services.io.getProtocolHandler("resource").QueryInterface(Components.interfaces.nsISubstitutingProtocolHandler);
	var contentURI = Services.io.newURI(rootURI + "content/");
	if (resProto.setSubstitutionWithFlags) {
		resProto.setSubstitutionWithFlags("paper-canvas", contentURI, resProto.ALLOW_CONTENT_ACCESS);
	}
	else {
		resProto.setSubstitution("paper-canvas", contentURI);
	}
	for (const file of hostScripts) {
		Services.scriptloader.loadSubScriptWithOptions(`${rootURI}src/${file}.js`, {
			target: globalThis,
			allowUnsafeURL: true
		});
	}
	await PaperCanvas.startup({ version, rootURI });
}

function onMainWindowLoad({ window }) {
	PaperCanvas?.onMainWindowLoad(window);
}

function onMainWindowUnload({ window }) {
	PaperCanvas?.onMainWindowUnload(window);
}

function onLibraryViewLoad({ window, libraryView }) {
	PaperCanvas?.onLibraryViewLoad(window, libraryView);
}

function onLibraryViewUnload({ window, libraryView }) {
	PaperCanvas?.onLibraryViewUnload(window, libraryView);
}

function shutdown() {
	return inTurn(stopPlugin);
}

async function stopPlugin() {
	log("shutting down");
	try {
		await PaperCanvas?.shutdown();
	}
	catch (error) {
		// A rejected shutdown promise must never poison the next startup.
		Zotero.logError(error);
	}
	finally {
		// Shared scripts expose only PaperCanvas-prefixed bindings. Release
		// their reference chains before the next instance loads into this scope.
		for (const name of Object.keys(globalThis)) {
			if (/^PaperCanvas\w*$/.test(name)) globalThis[name] = undefined;
		}
	}

	try {
		const protocol = Services.io.getProtocolHandler("resource");
		protocol.QueryInterface(Components.interfaces.nsISubstitutingProtocolHandler)
			.setSubstitution("paper-canvas", null);
	}
	catch (error) {
		log("could not remove the resource substitution: " + error);
	}
}

function uninstall() {
	log("uninstalled");
}
