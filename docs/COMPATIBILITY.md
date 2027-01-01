# Moving canvases and working with Citation Graph

## Import

[The importer](../src/importBoards.js) reads from the active Zotero data directory. It does not open the original files in an editor. The first run is automatic. **Settings → Paper Canvas → Import Canvases** repeats the scan. The settings pane shows the result in one line.

1. Read `citation-graph/boards/index.json` if it exists. For each visible name, read its board file or its older saved view if the board has no file yet. An unused named board may be empty. A deleted legacy entry still reserves its source so it stays deleted.
2. Check `citation-graph/desks/` for older library, collection and selection views with content. Skip the ones already accounted for. A plain graph with an empty Desk creates no canvas.
3. Validate each snapshot, keep the board part and write a new file under `paper-canvas/boards/`. A file or ID collision gets a fresh ID. A name collision gets a numbered suffix. An unreadable snapshot is counted and left for a later retry.
4. Save the list and the mapping from the source library and board ID to the local ID together in `index.json`. This record survives local edits, renaming and deletion. It prevents a second import even if the source changed. This is a one-time copy, with no merging or synchronization.
5. On first start only, map the old open tabs to the new IDs. Before named boards, restore only tabs left on the Desk. Use the old list's expanded or collapsed state unless the user already chose one here.

The copy stays in the same Zotero library. It refers to local items. It does not duplicate attachments, move papers between libraries or bring over graph settings. Keep the originals and a backup of the complete Paper Canvas folder.

## Companion protocol, version 1

Each plugin registers a `companion` on its own object, either `Zotero.PaperCanvas` or `Zotero.CitationGraph`. The two sides check for `version === 1` when needed. They listen for the other plugin's startup and shutdown through Zotero's plugin observer. Open pages receive an availability flag. No scripts, files or implementation modules are shared.

| Entry point | Responsibility |
| --- | --- |
| `receive(ids, win)` | Accept nonempty arrays of integer Zotero item IDs in the sending window. Validate the items again on arrival. Paper Canvas offers a destination in the first paper's library. Citation Graph focuses the first paper. |
| `activeLayout(view)`, `yieldPanel(view)` | Find the visible layout, or close and flush its editor. Yield the orientation and the five divider values `top`, `wide`, `left`, `list` and `rows`. Tabs stay open. |
| `ownsPDF`, `useLayout(view, layout)` | The first compatible plugin owns the reader button, selection listeners and item pane override. Point the reader at the visible layout. The PDF browser stays mounted. |
| `openPaper(view, item, page)`, `showElsewhere(view, item)` | Forward requests from the other panel to the reader owner. A paper outside the visible collection can be read without changing that collection. |
| `changed(resume)` | Update the available commands. When the owner shuts down, it removes its hooks and hands over each open paper, attachment and keep setting. The survivor registers its controls and reopens the PDF. |

Graph list rows set `application/x-zotero-paper-v1` to a single decimal item ID. The canvas accepts it only while a compatible plugin is available. The host checks membership in the destination library. Dragging a graph node itself continues to adjust its position. Zotero's own rows still use `zotero/item`.

An older Citation Graph has no compatible entry point. Paper Canvas yields the reader, panel and list to that version. Its own canvas tabs remain available. Disabling the old plugin or updating it restores normal operation.

See the [implementation](../src/companion.js) and [test procedure](DEVELOPMENT.md#compatibility-tests).
