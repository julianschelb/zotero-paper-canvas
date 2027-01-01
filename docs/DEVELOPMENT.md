# Developing Paper Canvas

Start with the [architecture](ARCHITECTURE.md), [companion protocol](COMPATIBILITY.md) and [scenario checklist](CHECKLIST.md). The plugin is a Zotero bootstrap extension. The development tools use Node.js 24 and npm. Packaging on macOS and Linux uses zip and unzip. The plugin needs no runtime packages.

## Build and test

```sh
npm ci --ignore-scripts
npm run check
npm run lint
npm run review
npm test
npm run build
npm run verify
```

Check the review output for warnings. Keep runtime functions within 60 lines and a complexity of 20. Register new scripts in the appropriate loader and [package list](../scripts/package-files.mjs). Only the packaged extension belongs in the XPI. The runner is a separate, test-only plugin.

Set `ZOTERO` to the executable of a test copy. Run each scenario in both themes on Zotero 8, 9, 10 and 11. For example, on a Mac with a Zotero 10 test copy, run the following from the repository root.

```sh
export PC_ZOTERO_MAJOR=10
for theme in light dark; do
  for path in dev/scenarios/*.js; do
    name=$(basename "$path" .js)
    PC_TEST_THEME=$theme node scripts/zotero-test.mjs "$ZOTERO" "$name" --xpi || exit 1
  done
done
```

The launcher creates a profile, data directory and generated PDFs in a temporary directory. It checks the test host, registration, expected step count, errors, dialogs, pending edits and outgoing requests. The report and screenshots stay in the printed directory. Failed runs keep the full profile. Use `PC_TEST_KEEP=1` to also keep a successful one, or `PC_TEST_XPI` to test a specific download. Delete only the temporary folders made for the run.

## Compatibility tests

These additional tests use macOS, zip and unzip. Set `GRAPH_XPI` to a verified installer of Citation Graph. Test both 0.12.1 and 0.13.0 in both install orders. Use `PC_TEST_THEME` and `PC_ZOTERO_MAJOR` as above.

```sh
node scripts/compatibility.mjs "$ZOTERO" pair - "$GRAPH_XPI" graph
node scripts/compatibility.mjs "$ZOTERO" pair - "$GRAPH_XPI" board
```

The [pairing driver](../dev/pairing.js) opens a reader before the second plugin arrives. It checks toolbar and reader ownership, switches layouts, passes papers between plugins where supported and removes both plugins. The [compatibility launcher](../scripts/compatibility.mjs) records the steps in a fresh temporary directory. Each launch keeps its profile for inspection.

### Make a saved board with a released installer

Use only a disposable copy of the [Citation Graph 0.12.2 test harness](https://github.com/julianschelb/zotero-citation-graph/tree/3acc8a9c78faad0023c0fb3d4955da75ca9058f4). The upgrade scenario in that version creates a real canvas with two papers, a note and a captioned link. Newer harnesses exercise the graph separately.

1. In the temporary harness, place the verified earlier installer in `build/citation-graph-VERSION.xpi`. Set the harness manifest version to 0.13.0 to allow testing 0.12.2 as an earlier release.
2. In that copy of `scripts/zotero-test.mjs`, stop the upgrade test with `process.exit(0)` immediately after `preserve("baseline")`. This keeps the earlier plugin's files before any upgrade.
3. Run `CG_UPGRADE_FROM=VERSION CG_TEST_KEEP=1 node scripts/zotero-test.mjs "$ZOTERO" upgrade --xpi`. Set `SEED` to the printed temporary directory containing the profile and data. Repeat for 0.9.2, 0.10.0, 0.10.1, 0.10.2, 0.11.0, 0.11.1, 0.12.0, 0.12.1 and 0.12.2.

Back in Paper Canvas, use the matching old installer for the import test. The launcher copies the fixture before every run. The disabled case starts the old plugin without restoring its tabs, disables it and restores the saved tab preferences before installing Paper Canvas. This avoids closing an old editor halfway through its startup.

```sh
for state in absent disabled enabled; do
  node scripts/compatibility.mjs "$ZOTERO" import "$SEED" "$GRAPH_XPI" "$state" || exit 1
done
```

Check the imported tab, closed list, note, positions and link. The test edits the new note and imports twice more. Source bytes and the local edit must both survive. [Unit tests](../scripts/test-import.mjs) also cover a changed original, collisions, hidden boards, a damaged snapshot and deleted copies.

For the upgrade check, use a seed from 0.9.2, 0.10.2, 0.11.0 or 0.12.1 and set `GRAPH_XPI` to the new graph installer. Run `node scripts/compatibility.mjs "$ZOTERO" upgrade "$SEED" "$GRAPH_XPI" enabled`. This checks saved graph views, the one-time notice and the original board.

## Release

Update the manifest, both npm files, the download link and the changelog. Run all six checks and the native tests. Commit the generated `updates.json`. Run the [workflow](../.github/workflows/build.yml) manually and check all eight Linux and Windows jobs. Tag the tested commit with a lowercase v followed by its version. The tag workflow repeats the tests and publishes the installer, feed and checksums from the same build. Check the download against the feed and checksums, then install it in clean profiles on all four supported Zotero versions.
