// The canvas page is unprivileged. Post what a hostile or reloaded page could post
// and check that nothing reaches a host command or answers the wrong document.
import { loadScript } from "./load-app-script.mjs";
import assert from "node:assert/strict";
import vm from "node:vm";

const logged = [];
const context = vm.createContext({ Zotero: { logError: error => logged.push(error.message) } });
loadScript(context, "src/plugin.js");
const plugin = context.PaperCanvas;

function connect(host) {
	const page = new EventTarget();
	const posted = [], calls = [];
	// Like the real channel, hand over a copy that belongs to the receiving side.
	page.postMessage = message => posted.push(structuredClone(message));
	const frame = { contentWindow: page, contentDocument: { documentURI: plugin.PAGE } };
	host ??= { echo(...args) { calls.push(args); return args[0]; } };
	// The session stays on the host's side. It takes the snapshot of a closing page.
	const session = { closed: false, async saveState(...args) { calls.push(args); } };
	plugin.attachHost(frame, host, session);
	const deliver = (data, source = page) => plugin.handleMessage({ source, data }, frame);
	return { page, frame, host, session, posted, calls, deliver };
}
const call = (method, args, id = 1) => ({ pc: "call", id, method, args });
const refused = error => [{ pcReply: 1, ok: false, error }];

// A well-formed call from the page's own document is answered. Everything below is a variation of it.
{
	const { posted, calls, deliver } = connect();
	await deliver(call("echo", ["a", 2]));
	await deliver(call("echo", [], 2));
	assert.deepEqual(calls, [["a", 2], []]);
	assert.deepEqual(posted, [{ pcReply: 1, ok: true, result: "a" }, { pcReply: 2, ok: true, result: null }]);
}

// The first paint of a restored board posts its selection. A quick close
// can retire the session before the queued message reaches the browser.
{
	const entry = { itemIDs: new Set(["7"]), libraryPane: { selectCards() { throw Error("changed a closed view"); } } };
	const { deliver, posted } = connect(plugin.makeHost("canvas", entry));
	await deliver(call("select", [["8"]]));
	assert.deepEqual(posted.splice(0), refused("A selected paper is no longer in this view."));
	logged.length = 0;
	entry.closed = true;
	await deliver(call("select", [["7"]]));
	assert.deepEqual(posted, [{ pcReply: 1, ok: true, result: null }]);
	assert.deepEqual(logged, []);
	assert.equal(entry.selected, undefined, "a closed page cannot change the selection");
}

// Other messages passing through the browser are not host calls.
{
	const { posted, calls, deliver } = connect();
	for (const data of [null, "call", 7, { pcReply: 1, ok: true }, { ...call("echo", []), pc: "start" }]) await deliver(data);
	assert.deepEqual([calls, posted], [[], []]);
}

// Only the window of this frame may call, and only while it shows the plugin's page.
{
	const { frame, posted, calls, deliver } = connect();
	const { contentDocument } = frame;
	for (const pc of ["call", "ready"]) {
		await deliver({ ...call("echo", []), pc }, new EventTarget());
		for (const documentURI of ["about:blank", "https://example.org/canvas.html"]) {
			frame.contentDocument = { documentURI };
			await deliver({ ...call("echo", []), pc });
		}
		frame.contentDocument = null;
		await deliver({ ...call("echo", []), pc });
		frame.contentDocument = contentDocument;
	}
	assert.deepEqual([calls, posted], [[], []]);
	assert.equal(frame._pcReady, undefined);
}

// Inherited members of the host object are not commands, on the real host as well.
{
	const { posted, deliver } = connect(plugin.makeHost("bridge", {}));
	for (const method of ["constructor", "toString", "hasOwnProperty", "valueOf", "__proto__", undefined]) {
		posted.length = 0;
		await deliver(call(method, []));
		assert.deepEqual(posted, refused("unknown host method " + method));
	}
}
{
	const { posted, calls, deliver } = connect({ version: "1" });
	await deliver(call("version", []));
	assert.deepEqual(posted.splice(0), refused("unknown host method version"));
	const unattached = connect();
	delete unattached.frame._pcHost;
	await unattached.deliver(call("echo", []));
	assert.deepEqual(unattached.posted, refused("unknown host method echo"));
	assert.deepEqual([calls, unattached.calls], [[], []]);
}

// Arguments are spread into the command: a string would arrive as one argument per character.
{
	const { posted, calls, deliver } = connect();
	for (const args of ["ab", { 0: "a", length: 1 }, new Set(["a"]), null, undefined]) {
		posted.length = 0;
		await deliver(call("echo", args));
		assert.deepEqual(posted, refused("Invalid host call"));
	}
	assert.deepEqual(calls, []);
}

// A failing command answers with its message only, and Zotero's log keeps the error.
{
	logged.length = 0;
	const { posted, deliver } = connect({ fail() { throw new Error("deliberate failure"); } });
	await deliver(call("fail", []));
	assert.deepEqual(posted, refused("deliberate failure"));
	assert.deepEqual(logged, ["deliberate failure"]);
}

// A call can outlive a reload. The next document must not receive the previous one's answer.
{
	let finish;
	const slow = { wait: () => new Promise(resolve => { finish = resolve; }) };
	const { frame, posted, deliver } = connect(slow);
	const pending = deliver(call("wait", []));
	frame.contentDocument = { documentURI: plugin.PAGE };
	finish("late");
	await pending;
	assert.deepEqual(posted, []);
	const answered = deliver(call("wait", [], 2));
	finish("current");
	await answered;
	assert.deepEqual(posted, [{ pcReply: 2, ok: true, result: "current" }]);
}

// A closed tab invalidates its message while the host is saving.
{
	logged.length = 0;
	const { frame, posted, deliver } = connect({ save: async () => true });
	const { proxy, revoke } = Proxy.revocable(call("save", []), {});
	const saving = deliver(proxy);
	frame.contentDocument = null;
	revoke();
	await saving;
	assert.deepEqual(logged, []);
	assert.deepEqual(posted, []);
}

// A document that announces itself twice is started once and saves one closing snapshot.
{
	logged.length = 0;
	const { page, frame, session, posted, calls, deliver } = connect();
	const snapshot = detail => page.dispatchEvent(new CustomEvent("paper-canvas-snapshot", { detail }));
	await deliver({ pc: "ready" });
	await deliver({ pc: "ready" });
	assert.deepEqual(posted.splice(0), [{ pc: "start" }]);
	// Only the host decides that a tab is closing. A page that sends the event
	// on its own gets an ordinary save, with its size limit.
	snapshot(JSON.stringify({ state: { view: "desk" }, edit: 3 }));
	assert.deepEqual(calls.splice(0), [['{"view":"desk"}', 3, false]]);
	session.closed = true;
	snapshot(JSON.stringify({ state: { view: "desk" }, edit: 4 }));
	assert.deepEqual(calls.splice(0), [['{"view":"desk"}', 4, true]]);

	// The page controls the event: anything but one JSON string is dropped before the host sees it.
	snapshot({ state: { view: "desk" }, edit: 4 });
	assert.deepEqual([calls, logged], [[], []]);
	snapshot("{");
	assert.equal(calls.length, 0);
	assert.equal(logged.length, 1);

	// After a real reload the new document is started again.
	frame.contentDocument = { documentURI: plugin.PAGE };
	await deliver({ pc: "ready" });
	assert.deepEqual(posted, [{ pc: "start" }]);
}
console.log("ok - foreign, malformed, inherited and outdated page messages never reach or answer the host");
