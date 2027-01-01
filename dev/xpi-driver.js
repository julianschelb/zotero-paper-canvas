/* A separate, test-only extension. The plugin under test is a byte-for-byte
 * copy of the XPI. Run only in a profile created by scripts/zotero-test.mjs. */
/* global Zotero, Services, IOUtils, PathUtils */
/* exported install, shutdown, uninstall, startup, onMainWindowLoad, onMainWindowUnload */
"use strict";

function install() {}
function onMainWindowLoad() {}
function onMainWindowUnload() {}
function shutdown() {}
function uninstall() {}

function startup({ rootURI }) {
	Zotero.uiReadyPromise.then(async () => {
		const config = PathUtils.join(PathUtils.profileDir, "paper-canvas-test.json");
		if (!(await IOUtils.exists(config))) return;
		try {
			const { scenario, fixture, version } = await IOUtils.readJSON(config);
			for (let i = 0; i < 80 && !Zotero.PaperCanvas?.version; i++) await Zotero.Promise.delay(200);
			const plugin = Zotero.PaperCanvas;
			if (plugin?.version !== version || !String(plugin.rootURI).includes(".xpi!")) {
				throw Error("The requested archive was not loaded");
			}
			const scope = { Zotero, Services, IOUtils, PathUtils };
			Services.scriptloader.loadSubScriptWithOptions(rootURI + "runner.js", { target: scope, allowUnsafeURL: true });
			await scope.PaperCanvasDev.run(plugin, scenario, fixture);
		}
		catch (error) {
			await IOUtils.writeUTF8(PathUtils.join(PathUtils.profileDir, "driver-error.txt"), String(error));
			Services.startup.quit(Services.startup.eForceQuit);
		}
	});
}
