# How Paper Canvas works

A board belongs to one Zotero library. The board file holds the arrangement and the user's own notes, images and links. Zotero remains the source of paper metadata, PDFs, annotations and attached notes. Opening a board uses only local resources.

## Start here

| Change | Entry points |
| --- | --- |
| Registration, menus, toolbar and preferences | [bootstrap.js](../bootstrap.js), [plugin.js](../src/plugin.js), [prefs.js](../prefs.js), [preferences.xhtml](../content/preferences.xhtml), [preferences.js](../content/preferences.js), [paper-canvas.ftl](../locale/en-US/paper-canvas.ftl) |
| The list below the collection tree | [canvasList.js](../src/canvasList.js), [boards.js](../src/boards.js) |
| Library panel, dividers and item selection | [libraryPane.js](../src/libraryPane.js), [libraryLayout.js](../src/libraryLayout.js), [zotero.css](../content/zotero.css) |
| Board tabs, item pane and navigation | [canvasTabs.js](../src/canvasTabs.js), [canvasPane.js](../src/canvasPane.js), [canvasNavigation.js](../src/canvasNavigation.js) |
| Page permissions, host calls and snapshots | [canvasBridge.js](../src/canvasBridge.js), [canvasHost.js](../src/canvasHost.js), [canvasSession.js](../src/canvasSession.js) |
| Selection, board chooser and paper list in the tab | [app.js](../content/app.js), [boardView.js](../content/boardView.js), [navigation.js](../content/navigation.js), [paperList.js](../content/paperList.js) |
| Cards, connections and geometry | [deskview.js](../content/deskview.js), [deskcanvas.js](../content/deskcanvas.js), [viewport.js](../content/viewport.js), [deskcanvas.css](../content/deskcanvas.css) |
| Note editing and formatting | [canvasnotes.js](../content/canvasnotes.js), [desknotes.js](../content/desknotes.js), [canvasnotes.css](../content/canvasnotes.css), [desknotes.css](../content/desknotes.css) |
| Exports and shortcuts | [pageCommands.js](../content/pageCommands.js), [shortcuts.js](../content/shortcuts.js), [pageTools.js](../content/pageTools.js) |
| Saving, recovery and multiple windows | [canvasState.js](../content/canvasState.js), [viewState.js](../content/viewState.js), [desk.js](../src/desk.js), [deskState.js](../src/deskState.js), [editors.js](../src/editors.js) |
| Import and cooperation with Citation Graph | [importBoards.js](../src/importBoards.js), [companion.js](../src/companion.js), [compatibility guide](COMPATIBILITY.md) |

“Desk” is the old name of the canvas. A few script names and the keys in the saved file still use it so older boards remain readable.

## Lifecycle

Zotero loads `bootstrap.js` in a privileged sandbox. It registers `resource://paper-canvas/` and loads the scripts in `hostScripts` in order. The scripts share the sandbox and expose names prefixed with `PaperCanvas`. Zotero can reuse the sandbox during a quick disable and enable. The lifecycle queue waits for shutdown to finish before starting again.

The plugin registers `Zotero.PaperCanvas`, imports existing boards on first run, installs the menu and settings pane and watches the open windows. In newer Zotero versions each library view has its own tree, toolbar and selection. Earlier versions supply these through the main pane. Maps keyed by the view keep the two cases on the same path.

The Canvases section sits after Zotero's collection tree. On some starts the container appears before the tree's selection binding or its first restored row. A bounded startup retry waits for both. After that the tree's selection listener updates the list. Closing the window cancels any remaining retry.

Zotero's session restore does not know how to construct this plugin's tab type. The host removes those entries from the session it gives back to Zotero and restores its own `[libraryID, boardID]` pairs from `papercanvas.openCanvasTabs`. Deleting a board closes its open pages. Closing an entire window is distinct from closing a board tab.

## From a library row to a card

1. A panel accepts rows from Zotero's list. A full board tab has a separate, searchable list of papers already associated with that board. Both use the same [canvas.html](../content/canvas.html).
2. The host resolves a native drop or an Add to Canvas command to regular, undeleted papers in the board's library. It resolves child items to their parents and removes duplicate IDs. A companion drag carries a single regular paper ID.
3. `canvasTabs.js` records allowed IDs on the entry and queues the drop until the page can edit. [model.js](../src/model.js) builds small metadata records from those IDs and the Zotero keys already in the snapshot. It loads metadata in batches of 16. The page never receives the entire library.
4. [pageBridge.js](../content/pageBridge.js) dispatches the drop. `boardView.js` handles consecutive drops in order so that one refresh cannot cancel the papers needed for the previous drop. `deskcanvas.js` places the cards as one undoable edit.
5. The panel selects native rows only when all chosen papers are in the current result. An out-of-list card can still drive the reader. Only an explicit navigation command like Show in Library moves to another collection.

[Library notifications](../src/libraryChanges.js) go to active readers immediately. Changes that affect board metadata are grouped by library and refreshed after a short delay. A refresh updates existing cards in place to preserve the caret in an active note. [Native colours](../src/nativeColours.js) travel separately as validated colour values so a theme change does not rebuild the board.

## Page boundary

The canvas runs in a content browser. It has no direct access to Zotero or the filesystem. The host checks both the document URI and the sending window before dispatching a request. Each message names an own method of the object returned by `PaperCanvasHost.create`. Replies carry the request ID and go only to the requesting document.

The host validates paper IDs against the current session, checks destinations against the paper's actual notes and collections and restricts file operations to the board store, Zotero resources and explicit export choices. An older response cannot grant access after a newer metadata request supersedes it.

Add a new host operation in `canvasHost.js` and check its arguments in the host. A page button alone is never authorization. Add a test to [test-bridge.mjs](../scripts/test-bridge.mjs). If you add a script, update the page or bootstrap include order and the [package allowlist](../scripts/package-files.mjs).

## Board files and editing

The plugin owns `paper-canvas/` inside the Zotero data directory. No board file goes into attachment storage.

| Path under that folder | Contents |
| --- | --- |
| `boards/index.json` | Board IDs, names, libraries and the import ledger. Renaming a board leaves the ID alone. |
| `boards/<libraryID>-<id>.json` | Snapshot of one saved board. A new named board can exist before its first save. |
| `boards/<libraryID>-<id>.json.bak` | Previous good snapshot. |
| `boards/*.conflict-*.json`, `*.damaged-*.json`, `*.deleted-*.json` | Separate copies for competing edits, recovery and deletion. |
| `status.json` | Version and startup registrations for diagnostics. |

The snapshot's `desk.canvas` object has version 1. Cards and connections share a numeric ID space. Every connection names two distinct cards on that board. A page card records the attachment key and a one-based page number. A Zotero note card records a note key and its parent paper key. A free note stores plain text and inline formatting ranges. Decoded images are resized and stored as bounded raster data. Older frame and label cards remain readable.

The page keeps up to 20 undo states. Edits schedule a snapshot after 500 ms. Moving the viewport alone does not write the whole board on each pointer event. The next edit or close records the transform. A synchronous close event collects the final text and geometry while the browser is still present. The host then drains the queued writes.

`editors.js` grants one page at a time the right to edit a board. Changing the active page flushes the previous editor. A page returning to the foreground rereads the file when another editor saved changes. The store serializes loads and saves by filename and rejects malformed snapshots and unknown newer formats. A conflicting save gets a separate file. A failed close can leave a draft in memory until retry or exit. See [recovery](USER-GUIDE.md#recover-a-canvas).

## Two PDF paths

**Cards.** [deskFiles.js](../src/deskFiles.js) reads the preferred local attachment and the PDF renderer supplied with Zotero. It compares attachment identity, size and modification time to reject a file that changed during the read. The page receives bytes without a local path. [deskPages.js](../content/deskPages.js) shares a worker, two render slots and a cache of small page bitmaps. [canvaspdf.js](../content/canvaspdf.js) tracks each card's page and uses a sharper bitmap for the selected card. Late results cannot replace a newer page turn.

**Reader.** [libraryReader.js](../src/libraryReader.js) follows the selection and handles native double-clicks. [canvasReader.js](../src/canvasReader.js) owns the reader panel and handles changes of document. [nativeReader.js](../src/nativeReader.js) adapts Zotero's preview browser to the annotation interface, including saving, notification handling and disposal. A library grid resize leaves the browser in place. Switching panels also keeps the live browser where it is.

## Import and the companion

On first start and from settings, the importer reads snapshot files under `citation-graph/boards` and older `citation-graph/desks`. A named board can still refer to the older collection file. That source must be visited once. Hidden entries stay hidden. The ledger maps each original library and board ID to the destination ID. A later import ignores a known source, including a renamed, edited or deleted copy. The importer never opens a writable session on an original file.

Version 1 of the companion protocol coordinates the library panel and reader and passes Zotero item IDs. The first compatible plugin owns the reader. The other forwards reader actions. On disable the remaining plugin takes over. A legacy Citation Graph keeps its own panel and reader. Neither plugin loads scripts from the other. See [compatibility](COMPATIBILITY.md) for the contract and [development](DEVELOPMENT.md) for tests.
