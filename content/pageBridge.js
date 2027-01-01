/* One tab owns the requests it sends across the unprivileged page boundary.
 * Only messages from this page's host should resolve a pending request. */
(function () {
	"use strict";

	// What the host tells the page. Each command is one message with the fields named here.
	const commands = {
		start: app => { app.start(); },
		refresh: app => { app.refresh(); },
		colours: (app, message) => { app.setNativeColours(message); },
		board: (app, message) => { app.setBoardName(message.name); },
		libraryDrop: (app, message) => app.dropLibraryPapers(message.ids, message.x, message.y),
		notice: (app, message) => app.view?.canvas?.message(String(message.message)),
		companion: (app, message) => { app.settings.companion = !!message.available; },
		reader(app, message) {
			app.settings.readerOpen = !!message.open;
			app.fitSidebar();
			document.querySelector("#tb-reader")?.setAttribute("aria-pressed", String(!!message.open));
		},
	};

	window.PCPageBridge = class PageBridge {
		constructor() {
			this.pending = new Map();
			this.nextID = 0;
			this.host = new Proxy({}, {
				get: (_, method) => (...args) => this.request(method, args)
			});
		}

		request(method, args) {
			const id = ++this.nextID;
			return new Promise((resolve, reject) => {
				this.pending.set(id, { resolve, reject });
				try {
					window.postMessage({ pc: "call", id, method, args }, "*");
				}
				catch (error) {
					this.pending.delete(id);
					reject(error);
				}
			});
		}

		receiveReply(message) {
			const request = this.pending.get(message.pcReply);
			if (!request) return;
			this.pending.delete(message.pcReply);
			if (message.ok) request.resolve(message.result);
			else request.reject(new Error(message.error || "host call failed"));
		}

		connect(app) {
			window.addEventListener("message", event => {
				const message = event.data;
				if (!message || typeof message !== "object") return;
				if (message.pcReply !== undefined) this.receiveReply(message);
				else this.handleCommand(app, message);
			});
			window.postMessage({ pc: "ready" }, "*");
		}

		handleCommand(app, message) {
			const run = Object.hasOwn(commands, message.pc) ? commands[message.pc] : null;
			return run?.(app, message);
		}
	};
})();
