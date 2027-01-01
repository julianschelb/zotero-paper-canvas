// Treat a truncated run as a failure even if its process exited normally.
const steps = {
	"first-steps": 4,
	"canvas-actions": 6,
	"canvas-boards": 7,
	"canvas-details": 6,
	"canvas-sources": 4,
	"canvas-windows": 5,
	"current-paper": 15,
	"desk-canvas": 10,
	"desk-scopes": 2,
	"docs-media": 5
};

export function verify(report, startup, name, version, expectedMajor) {
	if (!Object.hasOwn(steps, name) || report.scenario !== name + ".js") throw Error("Unexpected scenario " + report.scenario);
	if (report.version !== version || startup.version !== version) throw Error("Wrong extension version");
	if (startup.zotero !== report.zotero || (expectedMajor && report.zotero.split(".")[0] !== String(expectedMajor))) {
		throw Error("Unexpected Zotero version " + report.zotero);
	}
	if (startup.errors.length || !startup.preferencePane || !startup.menuKeys.includes("paper-canvas-item")) {
		throw Error("Incomplete plugin registration " + JSON.stringify(startup));
	}
	if (report.requests.http !== 0 || report.requests.channels !== 0) throw Error("Unexpected requests " + JSON.stringify(report.requests));
	const failed = report.steps.find(step => !step.ok);
	if (failed) throw Error([failed.name, failed.error, report.stack].join("\n"));
	if (report.errors.length) throw Error(report.errors.join("\n"));
	if (report.steps.length !== steps[name] + 1 || report.steps.at(-1)?.name !== "no outstanding edits or requests") {
		throw Error("Incomplete scenario " + name);
	}
	for (const { name, audit } of report.steps) {
		if (!audit || audit.issues.length || !Array.isArray(audit.surfaces) || !Array.isArray(audit.boards)) {
			throw Error("Missing or incomplete audit at " + name);
		}
	}
	return [name, "Zotero " + report.zotero, "Paper Canvas " + version, steps[name] + " steps", "0 network requests"].join(", ");
}
