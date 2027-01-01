#!/usr/bin/env node
// Never reuse a profile or library. Leave the failed run intact for inspection.
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync, copyFileSync, existsSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { filename, manifest, root } from "./package-files.mjs";
import { makePDF, makeReadingSheet, makeScan } from "./fixture-pdf.mjs";
import { verify } from "./verify-scenario.mjs";

const [binary, name = "first-steps", mode] = process.argv.slice(2);
const scenario = join(root, "dev", "scenarios", name + ".js");
if (!binary || !/^[a-z0-9-]+$/.test(name) || !existsSync(scenario) || mode !== "--xpi" || process.argv.length > 5) {
	throw Error("Usage: node scripts/zotero-test.mjs <Zotero executable> <scenario> --xpi");
}
const installer = resolve(process.env.PC_TEST_XPI || join(root, "build", filename));
if (!existsSync(installer)) throw Error("Missing installer " + installer);
const run = mkdtempSync(join(realpathSync.native(tmpdir()), "paper-canvas-"));
const profile = join(run, "profile");
const data = join(run, "data");
const pdfs = join(run, "pdfs");
const extensions = join(profile, "extensions");
const plugin = join(extensions, manifest.applications.zotero.id);
for (const path of [extensions, data, pdfs]) mkdirSync(path, { recursive: true });

const prefs = {
	// A host restart can keep -profile but drop -datadir. Pin the same
	// throwaway directory in the profile before the first launch.
	"extensions.zotero.useDataDir": true, "extensions.zotero.dataDir": data,
	// Older releases schedule a startup check after 30 seconds. Keep update
	// checks outside the short UI scenarios, including on fresh installations.
	"app.update.timerFirstInterval": 120000, "app.update.checkInstallTime": false,
	"extensions.autoDisableScopes": 0, "extensions.startupScanScopes": 15, "extensions.update.enabled": false,
	"extensions.zoteroMacWordIntegration.skipInstallation": true, "extensions.zoteroOpenOfficeIntegration.skipInstallation": true,
	"extensions.zotero.triggerProxyAuthentication": false, "extensions.zotero.automaticScraperUpdates": false,
	"extensions.zotero.firstRun2": false, "extensions.zotero.httpServer.enabled": false,
	"extensions.zotero.sync.autoSync": false, "extensions.zotero.sync.fulltext.enabled": false,
	"extensions.zotero.sync.reminder.setUp.enabled": false, "extensions.zotero.sync.reminder.autoSync.enabled": false,
	"extensions.zotero.showPostUpgradeBanner": false,
	"extensions.zotero.papercanvas.devDataDir": data,
	"extensions.zotero.papercanvas.devPDFs": pdfs
};
prefs["extensions.zotero.retractions.enabled"] = false;
prefs["extensions.zotero.streaming.enabled"] = false;
prefs["app.update.lastUpdateTime.background-update-timer"] = Math.floor(Date.now() / 1000);

if (process.env.PC_TEST_THEME) {
	const theme = process.env.PC_TEST_THEME;
	if (!["light", "dark"].includes(theme)) throw Error("PC_TEST_THEME must be light or dark");
	prefs["browser.theme.toolbar-theme"] = theme === "light" ? 1 : 0;
	prefs["layout.css.prefers-color-scheme.content-override"] = theme === "light" ? 1 : 0;
}
const fixture = join(root, "dev", "sample-library.json");
// Import only the sheets a scenario needs. Indexing unused attachments
// competes with the first reader paint in a freshly started Zotero.
const sheets = {
	"desk-canvas": [9],
	"current-paper": [0, 1, 7],
	"docs-media": [0, 1, 2, 3, 4, 5, 7, 8, 9, 10, 19, 21]
};
if (Object.hasOwn(sheets, name)) {
	const { items } = JSON.parse(readFileSync(fixture, "utf8"));
	for (const i of sheets[name]) {
		writeFileSync(join(pdfs, i + ".pdf"), makeReadingSheet(items[i]));
	}
	if (name === "desk-canvas") writeFileSync(join(pdfs, "6.pdf"), makeScan());
}
else if (name === "canvas-sources") writeFileSync(join(pdfs, "1.pdf"), makePDF());
else if (name === "canvas-boards") writeFileSync(join(pdfs, "9.pdf"), makePDF());

// A separate driver lets us exercise the installer without test code in its archive.
function installDriver() {
	const driver = join(run, "driver");
	mkdirSync(driver);
	const id = "paper-canvas-tests@local.invalid";
	const config = { ...manifest.applications.zotero, id, update_url: "https://example.invalid/updates.json" };
	writeFileSync(join(driver, "manifest.json"), JSON.stringify({
		manifest_version: 2, name: "Local scenario runner", version: "1.0", applications: { zotero: config }
	}));
	copyFileSync(join(root, "dev/xpi-driver.js"), join(driver, "bootstrap.js"));
	copyFileSync(join(root, "dev/runner.js"), join(driver, "runner.js"));
	const driverXPI = join(extensions, id + ".xpi");
	if (process.platform === "win32") {
		execFileSync("powershell.exe", ["-NoProfile", "-Command",
			"Compress-Archive -LiteralPath 'bootstrap.js','manifest.json','runner.js' -DestinationPath 'driver.zip'"], { cwd: driver });
		copyFileSync(join(driver, "driver.zip"), driverXPI);
	}
	else execFileSync("zip", ["-q", driverXPI, "bootstrap.js", "manifest.json", "runner.js"], { cwd: driver });
}

installDriver();
copyFileSync(installer, plugin + ".xpi");
writeFileSync(join(profile, "paper-canvas-test.json"), JSON.stringify({ scenario, fixture, version: manifest.version }));
writeFileSync(join(profile, "prefs.js"), Object.entries(prefs).map(([key, value]) =>
	`user_pref("${key}", ${JSON.stringify(value)});\n`).join(""));
console.log("Running", name, "with test data and screenshots in", run);
// Later steps of a GitHub job keep the report and screenshots of a failed scenario.
if (process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, `PC_TEST_RUN=${run}\n`);
// Even with distinct profiles, Zotero unpacks bundled translators and
// styles through one OS-wide temp folder. The canvas uses neither.
const args = ["-profile", profile, "-datadir", data, "-no-remote", "-purgecaches", "-ZoteroSkipBundledFiles"];
if (process.platform === "win32") args.push("-wait-for-browser");
const timeout = 12 * 60 * 1000;
async function launch() {
	const result = spawnSync(resolve(binary), args, { stdio: "inherit", timeout });
	if (result.error) throw result.error;
	if (result.status !== 0) throw Error("Zotero exited with " + (result.signal || result.status));
	const error = join(profile, "driver-error.txt");
	// The launcher can return before Zotero has initialized the sample library on Windows.
	const report = join(data, "paper-canvas/dev/report.json");
	if (process.platform === "win32") {
		const deadline = Date.now() + timeout;
		while (!existsSync(report) && !existsSync(error) && Date.now() < deadline) await wait(500);
	}
	if (existsSync(error)) throw Error(readFileSync(error, "utf8"));
	if (!existsSync(report)) throw Error("The scenario driver did not produce a report");
	const resultData = JSON.parse(readFileSync(report, "utf8"));
	const startup = JSON.parse(readFileSync(join(data, "paper-canvas/status.json"), "utf8"));
	console.log(verify(resultData, startup, name, manifest.version, process.env.PC_ZOTERO_MAJOR));
}

// A run that passed needs neither its Zotero profile nor its library again, about thirty
// megabytes. What the plugin wrote stays where the development guide says to look: the
// report, and the screenshots. Remove only entries of the two folders that
// this process created.
function discardLibrary() {
	const results = join(data, "paper-canvas");
	try {
		for (const folder of [run, data]) {
			for (const entry of readdirSync(folder)) {
				const path = join(folder, entry);
				if (path !== data && path !== results) rmSync(path, { recursive: true, force: true, maxRetries: 5 });
			}
		}
		return "Removed the test profile and library. Kept the report and screenshots in " + results;
	}
	catch (error) {
		// Windows can still hold a file of the closing Zotero. The result of the run stands.
		return "Kept part of the test profile and library in " + run + ": " + error.message;
	}
}

const everything = "Kept the test profile, library, report and screenshots in " + run;
try {
	await launch();
}
catch (error) {
	console.log(everything);
	throw error;
}
console.log(process.env.PC_TEST_KEEP === "1" ? everything : discardLibrary());
