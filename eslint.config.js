import js from "@eslint/js";
import globals from "globals";

// The files name their globals in /* global */ comments as well, so only real redeclarations count
const noRedeclare = ["error", { builtinGlobals: false }];

export default [
	js.configs.recommended,
	{
		ignores: ["content/lib/**", "build/**"]
	},
	{
		files: ["bootstrap.js", "src/**/*.js", "content/preferences.js", "dev/compatibility.js", "dev/pairing.js", "dev/runner.js", "dev/xpi-driver.js", "dev/audit.js", "dev/compatibility.js", "dev/pairing.js"],
		languageOptions: {
			sourceType: "script",
			globals: {
				...globals.browser,
				Zotero: "readonly", Services: "readonly", IOUtils: "readonly", PathUtils: "readonly",
				ChromeUtils: "readonly", Components: "readonly",
				PaperCanvas: "writable", PaperCanvasModel: "writable",
				PaperCanvasDesk: "writable", PaperCanvasPrefs: "writable", Localization: "readonly"
			}
		},
		rules: {
			// The plugin objects and the bootstrap hooks are declared here and used by Zotero
			"no-unused-vars": ["warn", {
				args: "after-used",
				caughtErrors: "none",
				varsIgnorePattern: "^(PaperCanvas\\w*|testPair|install|uninstall|startup|shutdown|onMainWindowLoad|onMainWindowUnload)$"
			}],
			"no-redeclare": noRedeclare,
			"no-empty": ["error", { allowEmptyCatch: true }]
		}
	},
	{
		files: ["prefs.js"],
		languageOptions: { sourceType: "script", globals: { pref: "readonly" } }
	},
	{
		// the page of a tab: plain scripts sharing a few globals
		files: ["content/*.js"],
		ignores: ["content/preferences.js"],
		languageOptions: {
			sourceType: "script",
			globals: { ...globals.browser, module: "readonly", PCViewport: "readonly", PCDeskView: "readonly" }
		},
		rules: { "no-redeclare": noRedeclare, "no-unused-vars": ["warn", { args: "after-used", caughtErrors: "none" }] }
	},
	{
		files: ["dev/scenarios/*.js"],
		languageOptions: { sourceType: "script", globals: { Zotero: "readonly", PaperCanvas: "readonly", PaperCanvasModel: "readonly" } },
		rules: { "no-redeclare": noRedeclare, "no-unused-vars": ["warn", { args: "after-used", varsIgnorePattern: "^scenario$" }] }
	},
	{
		files: ["scripts/**/*.mjs", "dev/**/*.mjs", "eslint.config.js"],
		languageOptions: { sourceType: "module", globals: globals.node }
	}
];
