#!/usr/bin/env node
// Use test data made by the upgrade scenario of Citation Graph 0.12.2.
// Only sibling data and profile folders in a new temporary directory are launched.
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve, basename } from "node:path";
import { tmpdir } from "node:os";
import { filename, manifest, root } from "./package-files.mjs";
import { makePDF } from "./fixture-pdf.mjs";

const [binary, test, source, graphArchive, state] = process.argv.slice(2);
const importing = test === "import" || test === "upgrade";
if (importing ? !["absent", "enabled", "disabled"].includes(state) :
	test !== "pair" || !["graph", "board"].includes(state)) throw Error("See the compatibility tests in DEVELOPMENT.md");

const run = mkdtempSync(join(realpathSync(tmpdir()), "paper-test-"));
const profile = join(run, "profile");
const data = join(run, "data");
const extensions = join(profile, "extensions");
const driver = join(run, "driver");
const graphID = "citation-graph@julianschelb.github.io";
const boardID = manifest.applications.zotero.id;
const read = file => readFileSync(file, "utf8");
const store = (file, value) => writeFileSync(file, JSON.stringify(value));
console.log("Isolated profile in", run);
for (const folder of [data, extensions, driver]) mkdirSync(folder, { recursive: true });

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
};
prefs["extensions.zotero.retractions.enabled"] = false;
prefs["extensions.zotero.streaming.enabled"] = false;
prefs["app.update.lastUpdateTime.background-update-timer"] = Math.floor(Date.now() / 1000);
prefs["extensions.zotero.citationgraph.readOnOpen"] = false;
prefs["extensions.zotero.citationgraph.canvasList"] = "closed";
prefs["browser.theme.toolbar-theme"] = process.env.PC_TEST_THEME === "dark" ? 0 : 1;

function copySeed(folder) {
	const seed = realpathSync(folder);
	if (!/^citation-graph-[a-zA-Z0-9]{6}$/.test(basename(seed))) throw Error("Expected an upgrade test folder");
	const input = join(seed, "data");
	const output = join(input, "citation-graph", "dev");
	const expected = JSON.parse(read(join(output, "expected.json")));
	const baseline = JSON.parse(read(join(output, "baseline.json")));
	if (baseline.steps.some(step => !step.ok) || !expected.ids?.length || !expected.noteID) throw Error("Incomplete seed");
	for (const name of ["zotero.sqlite", "fulltext.sqlite", "storage", "citation-graph"]) {
		cpSync(join(input, name), join(data, name), { recursive: true });
	}
	for (const line of read(join(seed, "profile", "prefs.js")).split("\n")) {
		const match = line.match(/^user_pref\("(extensions\.zotero\.citationgraph\.(?:openTabs|selectionDesks|openCanvasTabs))", (.*)\);$/);
		if (match) prefs[match[1]] = JSON.parse(match[2]);
	}
	return expected;
}

const expected = importing ? copySeed(source) : null;
// Install the disabled case with no open editors. Older versions can
// discard a closing tab's save if the extension is torn down mid-write.
// Give the importer the session preferences from the original profile.
const session = {};
if (state === "disabled") {
	for (const name of ["openCanvasTabs", "openTabs", "selectionDesks"]) {
		const key = "extensions.zotero.citationgraph." + name;
		if (prefs[key]) session[name] = prefs[key];
		delete prefs[key];
	}
}
const graph = join(run, "graph.xpi");
const board = join(run, "board.xpi");
copyFileSync(resolve(graphArchive), graph);
copyFileSync(process.env.PC_TEST_XPI || join(root, "build", filename), board);
const first = state === "board" ? board : graph;
if (state !== "absent") copyFileSync(first, join(extensions, (first === graph ? graphID : boardID) + ".xpi"));
writeFileSync(join(run, "sample.pdf"), makePDF());

const id = "board-check@local.invalid";
const config = { ...manifest.applications.zotero, id, update_url: "https://example.invalid/updates.json" };
store(join(driver, "manifest.json"), {
	manifest_version: 2, name: "Library compatibility tests", version: "1.0", applications: { zotero: config }
});
const scripts = ["compatibility", "pairing"];
writeFileSync(join(driver, "bootstrap.js"), scripts.map(name => read(join(root, "dev", name + ".js"))).join("\n"));
execFileSync("zip", ["-q", join(extensions, id + ".xpi"), "bootstrap.js", "manifest.json"], { cwd: driver });
const version = JSON.parse(execFileSync("unzip", ["-p", graph, "manifest.json"], { encoding: "utf8" })).version;
store(join(profile, "check.json"), { graphID, boardID, graph, board, version, expected, state, test, run, session });
writeFileSync(join(profile, "prefs.js"), Object.entries(prefs).map(([key, value]) =>
	`user_pref("${key}", ${JSON.stringify(value)});\n`).join(""));
const result = spawnSync(resolve(binary), ["-profile", profile, "-datadir", data, "-no-remote", "-purgecaches", "-ZoteroSkipBundledFiles"],
	{ stdio: "inherit", timeout: 180000 });
if (result.error) throw result.error;
if (result.status !== 0 || !existsSync(join(run, "report.json"))) throw Error("No report");
const report = JSON.parse(read(join(run, "report.json")));
if (report.error || report.errors.length) throw Error([report.error, report.stack, ...report.errors].filter(Boolean).join("\n"));
if (process.env.PC_ZOTERO_MAJOR && report.zotero.split(".")[0] !== process.env.PC_ZOTERO_MAJOR) throw Error("Wrong host");
console.log(test, state, "passed", report.steps.length, "steps in Zotero", report.zotero, "with", version);
