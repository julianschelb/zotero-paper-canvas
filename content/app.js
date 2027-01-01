/* One board page is mounted in a tab or beside the library. It has no Zotero
 * privileges. The host resolves paper IDs, menus, local files and saves. */
/* global PCDeskView */
(function () {
	"use strict";

	const { findElement, escapeHTML, NATIVE_COLOURS, nativeColours, icon, strings } = window.PCPageTools;
	const bridge = new window.PCPageBridge();
	const host = bridge.host;

	const App = {
		...window.PCViewState,
		...window.PCPaperList,
		...window.PCPageCommands,
		...window.PCShortcuts,
		...window.PCBoardView,
		host,
		navigation: null,      // history and Go To: attached below, once App exists
		el: null,              // the elements of the shell, set by build()
		data: null,
		settings: {},
		state: null,
		nodes: [],
		byID: new Map(),
		byKey: new Map(),
		selected: new Set(),   // item IDs
		view: null,
		icons: new Map(),      // item type -> { light, dark } image URLs, null while requested
		iconTheme: null,       // media query for a dark window
		nativeColours: null,   // { scheme, colours }: Zotero's colours as the host last read them
		started: false,
		revision: 0,           // number of the latest refresh; an older answer is dropped
		lastSequence: 0,       // sequence of the newest list the host has sent
		refreshPending: false, // a refresh arrived before the shell was built
		pendingLibrarySelection: null, // native IDs to resolve against the next board
		edit: 0,               // counts changes to the saved state
		saved: 0,              // the last edit the host has stored
		failedSave: false,     // the save alert is offering Retry
		_save: null,           // timer of the delayed save

		// The paper list (paperList.js)
		paperList: [],         // the listed papers, filtered and sorted
		matchCount: 0,
		paperRowHeight: 0,     // height of a row in px
		rowHeight: 0,          // the same while only a window of rows is rendered, else 0
		rowStart: -1,          // index of the first rendered row

		// The sidebar steps aside in a narrow window (fitSidebar, toggleSidebar)
		_narrow: false,
		_forced: false,        // shown on request although the window is narrow
		_resize: null,         // timer that waits for a resize to settle

		// ---------------------------------------------------------------- start and data
		async start() {
			if (this.started) return this.refresh();
			this.started = true;
			try {
				const [settings, stored, papers] = await Promise.all([host.getSettings(), host.getState(), host.getPapers()]);
				this.preparePage(settings, stored);
				this.setData(JSON.parse(papers));
				if (this.refreshPending) {
					this.refreshPending = false;
					await this.refresh();
				}
				const warning = await host.recoveryWarning();
				if (warning?.retry) this.edit++;
				if (warning?.message) this.saveAlert(warning.message, warning.retry);
			}
			catch (e) {
				host.log(`start failed: ${e} ${e && e.stack}`);
				this.showFailure(e);
			}
		},

		preparePage(settings, stored) {
			// Reader and companion events can arrive while the first page loads.
			this.settings = { ...settings, ...this.settings };
			this.pendingLibrarySelection ??= this.settings.initialSelection;
			if (this.settings.embedded) {
				document.documentElement.classList.add("library-mode");
				this.pendingLibrarySelection ??= [];
			}
			this.state = this.restoreState(stored ? JSON.parse(stored) : {});
			document.documentElement.style.setProperty("--font-size", this.settings.fontSize || "13px");
			if (this.settings.fontFamily) document.body.style.fontFamily = this.settings.fontFamily;
			document.documentElement.dataset.density = this.settings.density || "comfortable";
			document.documentElement.dataset.platform = this.settings.platform || "";
			// A theme change during the first requests has already brought newer colours.
			if (!this.nativeColours) this.setNativeColours(this.settings.nativeColours);
			this.build();
		},

		/** Use the colours of the Zotero window in place of the copies in the stylesheet. */
		setNativeColours(message) {
			const accepted = nativeColours(message);
			if (!accepted) return;
			this.nativeColours = accepted;
			this.paintNativeColours();
		},

		// The page hears of a new theme from its own media query and from the host, in either
		// order. Colours that were read in the other theme give way to the stylesheet until
		// theirs arrive. Views take every colour from these properties, so nothing is redrawn.
		paintNativeColours() {
			if (!this.nativeColours) return;
			const scheme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
			const colours = this.nativeColours.scheme === scheme ? this.nativeColours.colours : {};
			const style = document.documentElement.style;
			for (const name of NATIVE_COLOURS) {
				if (colours[name]) style.setProperty(name, colours[name]);
				else style.removeProperty(name);
			}
		},
		// Leave an existing board intact when refreshing it fails.
		showFailure(error) {
			if (this.view) return this.view.canvas.message(error.message);
			this.started = !!this.el;
			findElement("#app").hidden = true;
			const boot = findElement("#boot");
			boot.hidden = false;
			boot.textContent = `The view could not be built: ${error}`;
		},

		refresh() {
			if (!this.started) return;
			if (!this.state || !this.el) {
				this.refreshPending = true;
				return;
			}
			this.latestRefresh = this.readPapers(++this.revision);
			return this.latestRefresh;
		},

		async readPapers(revision) {
			try {
				const data = await host.getPapers();
				if (revision === this.revision) this.setData(JSON.parse(data));
			}
			catch (e) {
				host.log(`refresh failed: ${e}`);
				if (revision === this.revision) this.showFailure(e);
			}
			// A drop is waiting for its paper. If a library notification won
			// the race, let the caller wait for that newer metadata instead.
			if (revision !== this.revision) return this.latestRefresh;
		},

		setData(data) {
			if (!data || data.sequence < this.lastSequence) return;
			this.lastSequence = data.sequence;
			this.data = data;
			this.nodes = data.nodes;
			for (const node of this.nodes) {
				const author = node.first_author || (node.title || "").split(/\s+/).slice(0, 2).join(" ") || "Untitled";
				node.label = node.year ? `${author} ${node.year}` : author;
			}
			this.byID = new Map(this.nodes.map(paper => [paper.id, paper]));
			this.byKey = new Map(this.nodes.map(paper => [paper.key, paper]));
			this.restorePaperSelection(!this.view);
			this.displayData();
			this.loadIcons(this.nodes.map(node => node.type));
		},

		// Native IDs may refer to a paper that only exists in the newest result.
		// Resolve them after rebuilding the index, before mounting the target view.
		restorePaperSelection(first) {
			if (Array.isArray(this.pendingLibrarySelection)) {
				this.selected = new Set(this.pendingLibrarySelection.map(String).filter(id => this.byID.has(id)));
				this.state.selected = [...this.selected].map(id => this.byID.get(id).key);
				this.pendingLibrarySelection = null;
			}
			else if (first) this.selected = new Set(this.state.selected.map(k => this.byKey.get(k)).filter(Boolean).map(n => n.id));
			else this.selected = new Set([...this.selected].filter(id => this.byID.has(id)));
		},

		displayData() {
			findElement("#app").hidden = false;
			findElement("#boot").hidden = true;
			this.renderToolbarState();
			this.renderSidebar();
			this.renderStatus();
			if (this.view) this.view.setData();
			else {
				this.mountCanvas();
				if (this.selected.size && !this.settings.embedded) this.announceSelection();
			}
			host.libraryReady("desk");
		},

		matches(n, q) {
			if (!q) return true;
			const hay = n._hay || (n._hay = [n.title, n.authors.join(" "), n.year, n.venue, n.doi, (n.tags || []).join(" ")].join(" ").normalize("NFKC").toLowerCase());
			return q.split(/\s+/).every(w => hay.includes(w));
		},

		get query() {
			return (this.el.search ? this.el.search.value : "").trim().normalize("NFKC").toLowerCase();
		},

		// ---------------------------------------------------------------- selection
		// A native selection update must leave an unfinished note and its caret intact.
		releaseSelectedNote(notify) {
			if (!this.view?.selectedNoteID?.()) return;
			if (!notify && this.view.canvas?.notes?.current) return;
			this.view.pick(null, { keepPapers: true });
		},

		/**
		 * @param {string[]} ids - item IDs
		 * @param {Object} [options] - centre: bring the paper into view; add: toggle within the selection; record: keep the previous paper in history; notify: select the same rows in Zotero
		 */
		select(ids, { centre = false, add = false, record = true, notify = true } = {}) {
			ids = ids.map(String).filter(id => this.byID.has(id));
			if (record && !add && ids.length === 1) this.navigation.remember({ paper: ids[0] });
			if (ids.length) this.releaseSelectedNote(notify);
			if (add) {
				for (const id of ids) {
					if (this.selected.has(id)) this.selected.delete(id);
					else this.selected.add(id);
				}
			}
			else {
				this.selected = new Set(ids);
			}
			this.state.selected = [...this.selected].map(id => this.byID.get(id).key);
			if (notify) this.announceSelection();
			this.paintList();
			this.renderStatus();
			if (this.view) {
				this.view.selection();
				if (centre && ids.length) this.view.centre(ids[0]);
			}
			// Walking through Zotero's rows should not rewrite a saved Desk.
			if (notify) this.save();
		},

		announceSelection() {
			return host.select([...this.selected]);
		},

		goToPaper(id) {
			return this.navigation.goToPaper(id);
		},

		goToNote(id) {
			return this.navigation.goToNote(id);
		},

		async navigatePaper(source, kind, target) {
			if (kind === "sticky") return this.goToNote(target);
			return host.navigate(source, kind, target);
		},

		// ---------------------------------------------------------------- shell
		build() {
			this.iconTheme = matchMedia("(prefers-color-scheme: dark)");
			this.iconTheme.addEventListener("change", () => {
				this.paintNativeColours();
				this.refreshIcons();
			});
			this.el = { toolbar: findElement("#toolbar"), sidebar: findElement("#sidebar"), stage: findElement("#stage"), status: findElement("#statusbar") };
			this.buildToolbar();
			this.bindBoardControl();
			if (!this.settings.embedded) this.buildSidebar();
			this.buildStatusBar();
			this.bindToolbar();
			if (!this.settings.embedded) this.bindSearch();
			this.bindWindow();
			this.fitSidebar();
		},

		buildToolbar() {
			this.el.toolbar.innerHTML = `
				<button class="tb" id="tb-sidebar" title="${strings.sidebar}" aria-label="${strings.sidebar}">${icon("sidebar")}</button>
				${this.boardControl()}
				<span class="grow"></span>
				<button class="tb text" id="tb-reader" title="Show or hide the selected paper’s PDF" aria-label="PDF reader" aria-pressed="${!!this.settings.readerOpen}" ${this.settings.readerAvailable ? "" : "hidden"}>${icon("pane")}<span>PDF</span></button>
				<button class="tb" id="tb-display" title="${strings.display}" aria-label="${strings.display}" aria-haspopup="menu">${icon("sliders")}${icon("caret", "caret")}</button>
				<button class="tb" id="tb-export" title="Export this canvas, its papers or connections" aria-label="${strings.export}" aria-haspopup="menu">${icon("share")}${icon("caret", "caret")}</button>`;
		},

		buildSidebar() {
			this.el.sidebar.innerHTML = `
				<div class="search">${icon("search")}<input id="search" type="text" title="${strings.filter}" placeholder="${strings.filter}" aria-label="${strings.filter}" spellcheck="false"><button class="tb clear" id="search-clear" title="Clear filter" hidden aria-label="Clear filter">${icon("close", "i16")}</button></div>
				<div class="sections" id="sections"></div>`;
			this.el.search = findElement("#search");
			this.el.sections = findElement("#sections");
		},

		buildStatusBar() {
			this.el.status.innerHTML = `<nav class="paper-navigation" aria-label="Paper navigation">
				<button class="tb" id="paper-back" title="Back" aria-label="Back" hidden>${icon("left")}</button>
				<button class="tb" id="paper-forward" title="Forward" aria-label="Forward" hidden>${icon("right")}</button>
				<button class="tb text" id="paper-go" title="Go to notes or collections" aria-haspopup="menu" hidden>Go To${icon("caret", "caret")}</button>
				</nav><span class="msg" id="status-msg"></span><span class="grow"></span>
				<button class="tb" id="zoom-out" title="Zoom Out" aria-label="Zoom Out">${icon("minus")}</button><span class="zoom" id="zoom-level">100%</span>
				<button class="tb" id="zoom-in" title="Zoom In" aria-label="Zoom In">${icon("plus")}</button>
				<button class="tb" id="zoom-fit" title="Zoom to Fit" aria-label="Zoom to Fit">${icon("fit")}</button>`;
			this.navigation.bind();
		},

		bindToolbar() {
			findElement("#tb-sidebar").onclick = () => this.command("sidebar");
			findElement("#tb-reader").onclick = () => host.setReader(!this.settings.readerOpen);
			findElement("#tb-display").onclick = e => this.menu(e.currentTarget, this.displayMenu());
			findElement("#tb-export").onclick = e => this.menu(e.currentTarget, this.exportMenu());
			findElement("#zoom-in").onclick = () => this.view && this.view.zoom(1.25);
			findElement("#zoom-out").onclick = () => this.view && this.view.zoom(0.8);
			findElement("#zoom-fit").onclick = () => this.view && this.view.fit(true);
		},

		bindSearch() {
			this.el.search.addEventListener("input", () => this.filterChanged());
			findElement("#search-clear").onclick = () => {
				this.el.search.value = "";
				this.filterChanged();
				this.el.search.focus();
			};
			this.el.search.addEventListener("keydown", (e) => {
				if (e.key === "Escape") {
					this.el.search.value = "";
					this.filterChanged();
					this.focusStage();
				}
				else if (e.key === "ArrowDown" || e.key === "Enter") {
					e.preventDefault();
					const first = this.el.sections.querySelector(".paper");
					if (first) {
						first.focus();
						this.select([first.dataset.item], { centre: true });
					}
				}
			});
		},

		bindWindow() {
			document.addEventListener("keydown", e => this.key(e));
			document.addEventListener("contextmenu", e => e.preventDefault());
			window.addEventListener("resize", () => {
				clearTimeout(this._resize);
				this._resize = setTimeout(() => {
					this.fitSidebar();
					if (this.view) this.view.resized();
				}, 120);
			});
		},

		/** The sidebar needs room: on a narrow page it steps aside by itself and comes back when there is space. */
		fitSidebar() {
			if (this.settings.embedded) {
				this.el.sidebar.hidden = true;
				return;
			}
			const narrow = window.innerWidth < (this.settings.readerOpen ? 700 : 600);
			if (narrow !== this._narrow) {
				this._narrow = narrow;
				this._forced = false;
			}
			this.el.sidebar.hidden = !(this.state.sidebar.open && (!narrow || this._forced));
			if (this.data) this.renderToolbarState();
		},

		focusStage() {
			const target = this.view?.canvas?.root || this.el.stage.querySelector("[tabindex]");
			if (target) target.focus();
		},

		mountCanvas() {
			document.documentElement.dataset.view = "desk";
			this.el.stage.replaceChildren();
			this.view = new PCDeskView(this);
			try {
				this.view.mount(this.el.stage);
				if (this.selected.size) this.paintList();
			}
			catch (error) {
				this.view.unmount();
				this.view = null;
				throw error;
			}
		},

		renderToolbarState() {
			findElement("#tb-reader").hidden = !this.settings.readerAvailable;
			findElement("#tb-sidebar").setAttribute("aria-pressed", this.el.sidebar.hidden ? "false" : "true");
		},

		rememberSidebarPlace() {
			const sections = this.el.sections;
			const scrollers = () => [findElement("#papers")?.parentElement, sections.querySelector(".lower")];
			const tops = scrollers().map(scroller => scroller?.scrollTop || 0);
			const focused = sections.contains(document.activeElement) ? document.activeElement : null;
			// Each control in the sections is recognised by its id or its data attributes.
			const marks = focused ? Object.entries(focused.dataset) : [];
			const isSame = control => control.id === focused.id && marks.every(([name, value]) => control.dataset[name] === value);
			return () => {
				scrollers().forEach((scroller, index) => {
					if (scroller) scroller.scrollTop = tops[index];
				});
				// A long list holds only the rows around its scroll position.
				if (this.rowHeight) this.renderRows();
				if (focused?.id || marks.length) [...sections.querySelectorAll(focused.localName)].find(isSame)?.focus({ preventScroll: true });
			};
		},

		renderSidebar() {
			if (!this.data || this.settings.embedded) return;
			const restorePlace = this.rememberSidebarPlace();
			const open = this.state.sidebar.sections;
			const sectionHTML = (id, title, body, { count = "", extra = "", hint = "" } = {}) => `
				<section class="sec ${id}" data-open="${open[id] !== false}">
					<div class="head" title="${escapeHTML(hint)}"><span class="title">${escapeHTML(title)}</span><span class="count">${count}</span><span class="grow"></span>${extra || ""}
						<button class="tb" data-toggle="${id}" title="Expand or Collapse ${escapeHTML(title)}" aria-label="Expand or Collapse ${escapeHTML(title)}" aria-expanded="${open[id] !== false}">${icon("twisty", "i16 twisty")}</button></div>
					<div class="body">${body}</div>
				</section>`;
			const total = this.nodes.length;
			const sortLabel = strings.sorts[this.state.sort] || "Sort";
			const sortHint = sortLabel;
			this.el.sections.innerHTML =
				sectionHTML("papers", strings.papers,
					`<div class="rowlist" id="papers" role="listbox" aria-multiselectable="true" aria-label="${strings.papers}"></div>`, {
						count: `<span id="paper-count">${total}</span>`,
						extra: `<button class="tb text" id="sort" title="${escapeHTML(sortHint)}" aria-haspopup="menu"><span>${escapeHTML(sortLabel)}</span>${icon("caret", "caret")}</button>
					<button class="tb" id="item-display" title="Item List Display" aria-label="Item List Display" aria-haspopup="menu">${icon("list", "i16")}</button>`
					});
			this.bindSectionControls();
			this.renderPapers();
			restorePlace();
		},

		bindSectionControls() {
			for (const b of this.el.sections.querySelectorAll("[data-toggle]")) {
				b.onclick = () => {
					const id = b.dataset.toggle, section = b.closest(".sec");
					const now = section.dataset.open !== "true";
					section.dataset.open = now;
					b.setAttribute("aria-expanded", now);
					this.state.sidebar.sections[id] = now;
					this.save();
				};
			}
			findElement("#sort").onclick = e => this.menu(e.currentTarget, Object.entries(strings.sorts).map(([k, v]) => ({ id: `sort:${k}`, label: v, type: "radio", checked: this.state.sort === k })));
			findElement("#item-display").onclick = e => this.menu(e.currentTarget, this.itemDisplayMenu());
		},

		renderStatus() {
			this.navigation.update();
			const msg = findElement("#status-msg");
			if (!msg || !this.data) return;
			const papers = this.nodes.length;
			const count = this.selected.size;
			if (count === 1) msg.textContent = this.byID.get([...this.selected][0])?.title || "";
			else if (count) msg.textContent = count + " items selected";
			else if (this.query) msg.textContent = this.matchCount + " of " + papers + " items";
			else msg.textContent = papers === 1 ? "1 item" : papers + " items";
			msg.title = msg.textContent;
		},

		setZoom(k) {
			const el = findElement("#zoom-level");
			if (el) el.textContent = k < 0.01 ? "<1%" : `${Math.round(k * 100)}%`;
		},

		/** Opens a native menu under a button; the chosen entry is run as a command. */
		async menu(button, items) {
			const r = button.getBoundingClientRect();
			button.classList.add("open");
			let id;
			try {
				id = await host.menu(items, r.left, r.bottom + 2);
			}
			finally {
				button.classList.remove("open");
			}
			if (id) this.command(...id.split(/:(.*)/s).slice(0, 2));
		},

		displayMenu() {
			return [
				{ id: "keys", label: "Keyboard Shortcuts" },
				{ id: "settings", label: "Paper Canvas Settings…" }
			];
		},

		exportMenu() {
			return [
				{ id: "export:image", label: "Save the View as an Image…" },
				{ id: "export:papers", label: "Papers (CSV)…" },
				{ id: "export:links", label: "Connections (CSV)…" }
			];
		},

		paperActions(paper, ids) {
			const one = ids.length === 1;
			const items = [
				{ id: "library", label: "Show in Library", disabled: !one },
				...(one && this.settings.companion ? [{ id: "graph", label: "Show in Citation Graph" }] : []),
				{ id: "go", label: "Go to Notes or Collections…", disabled: !one },
				...(one && paper.notes ? [this.navigation.noteAction] : []),
				{ id: "open", label: "Open PDF", disabled: !one || !paper.pdf },
			];
			if (this.view?.paperMenu) items.push(...this.view.paperMenu(ids));
			return items;
		},

		async paperMenu(event, id) {
			event.preventDefault();
			if (!this.selected.has(id)) this.select([id]);
			const ids = [...this.selected];
			const paper = this.byID.get(id);
			const items = this.paperActions(paper, ids);
			const choice = await host.menu(items, event.clientX, event.clientY);
			if (!choice || !this.data || ids.length !== this.selected.size ||
				ids.some(id => !this.selected.has(id) || !this.byID.has(id))) return;
			const [cmd, arg] = choice.split(/:(.*)/s);
			if (cmd === "library") host.showInLibrary(id);
			else if (cmd === "go") await this.navigation.menu();
			else if (cmd === "choose-note") await this.navigation.menu(null, cmd, { left: event.clientX, top: event.clientY });
			else if (cmd === "open") this.command("open", id);
			else if (cmd === "graph") await host.showInGraph(id);
			else this.command(cmd, arg);
		},
	};

	App.navigation = new window.PCNavigation(App);
	window.addEventListener("pagehide", () => { App.flush(); App.view?.unmount(); });
	window.addEventListener("paper-canvas-flush", () => App.flush());
	window.PaperCanvasPage = {
		app: App,
		command: (cmd, arg) => App.command(cmd, arg),
		select: (ids, options) => App.select(ids, options),
		state: () => App.state,
		stats: () => ({ papers: App.nodes.length, view: App.state?.view, selected: [...App.selected] })
	};

	bridge.connect(App);
})();
