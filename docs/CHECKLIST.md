# Paper Canvas coverage

The checklist follows the original Canvases guide, user guide and six Canvas scenarios in Citation Graph. Each row describes a user goal. Run the named scenarios against the installer. Each run writes its own `paper-canvas/dev/report.json` in the temporary data directory.

The [sample library](../dev/sample-library.json) uses 32 papers from [Citation Graph’s public test fixture](https://github.com/julianschelb/zotero-citation-graph/blob/3acc8a9c78faad0023c0fb3d4955da75ca9058f4/dev/sample-library.json). The launcher creates sample PDFs from that file. It starts Zotero with a fresh profile and a separate data directory for each run.

| Goal | What to check | Scenario |
| --- | --- | --- |
| Start with no papers | Open the panel, make the first named canvas, write a note and reopen it. Check the empty list and unavailable tools. | first-steps |
| Organize canvases | Canvases sits below the collection tree. Collapse and reopen the list, open a row and change boards from the toolbar. Names are unique within each library. | canvas-boards |
| Use the keyboard | Navigate with arrow keys, Home and End. Enter opens, F2 renames. Cancelling leaves the name alone. Deleting a row restores focus to a surviving row or heading. | canvas-details |
| Fit the panel | Switch between beside and below the list. Resize to minimum width. Long names keep tooltips and controls remain reachable. | canvas-actions, canvas-details |
| Browse collections | Drop papers from two collections. Keep cards in place while changing the list. Show in Library is explicit. Return from the library to the original tab. | canvas-boards |
| Add a selection | Add Paper uses Zotero’s selection. Add to Canvas offers destinations and a new board. A parent and its attachment make one card per action. | canvas-actions, canvas-boards |
| Work across libraries | Switch the list by library. Reject drops from another library, including the foreign part of a mixed drop. | canvas-sources |
| Read without a PDF | See the title, author and venue on a compact paper. Hover for full text when clipped. | canvas-actions |
| Compare passages | Turn pages, type a page number and reject invalid numbers. Pin from the toolbar or the card. Each copy remembers its own page. Double-click a pin to open that page in the reader. Read a scanned page. | desk-canvas, canvas-sources, current-paper |
| Read a paper alongside the canvas | Open the reader, follow selection from list and card, clear selection, pin and unpin. Check the PDF, item pane and missing attachment notice. | current-paper |
| Write a free note | Start a note without a paper. Edit, format a selection, change colour and size, finish or cancel. Keep the editor usable against every edge. | first-steps, desk-canvas, canvas-actions, canvas-details |
| Write about a paper | Add a linked note and use its shortcut to find the original. | current-paper |
| Display an attached note | Pick a Zotero note, read it without copying its text, open the original, remove a card safely and handle deletion of the source. | canvas-sources, canvas-details |
| Include an image | Paste or drop a local image, reject unsupported files and retain the image and filename through resize and reopen. | desk-canvas, canvas-sources |
| Arrange a board | Drag and resize at different zoom levels. Resize with keys. Pan and zoom, then reopen with the same geometry. | desk-canvas, canvas-actions |
| Connect two ideas | Drag handles, restore captions and verify endpoints and routing after moving or resizing cards. | desk-canvas |
| Connect with keys | Focus handles, cancel an unfinished link, select a line even without a caption and check its accessible name. | canvas-actions, canvas-details |
| Correct a mistake | Remove a card or a connection, undo and redo. Check the endpoints, page number and formatting. | desk-canvas, canvas-details |
| Save on close | Keep typing through a library notification. Close immediately and check the last edit after reopening. | desk-scopes |
| Keep two projects separate | Place the same paper on two canvases. Verify separate files, tabs and notes. | desk-scopes |
| Use a tab and panel | Expand the panel, reuse its tab and switch repeatedly while editing. Restore a saved tab without duplicates or conflicts. | canvas-boards |
| Edit in two windows | Hand the same canvas between editors. A resting page cannot erase the last edit. | canvas-windows |
| Rename and delete | Check name changes in the list, panel and tab. A deleted canvas closes everywhere and leaves a dated copy. | canvas-boards |
| Recover a draft | Simulate a full disk. Dismiss, copy, retry or close and recover. The previous good save survives failed writes. | canvas-actions |
| Export a board | Save a PNG, a CSV of unique papers and a CSV of links with captions. | desk-canvas |
| Work offline | Count outgoing requests during the scenario. The required count is zero. | all |
| Inspect both themes | Check the library list, panel beside and below the list, a canvas tab and the item pane beside a PDF. | docs-media |

Run the import and companion plugin checks separately. A standalone canvas needs no catalogue or citation records. The companion provides the commands for crossing between plugins.
