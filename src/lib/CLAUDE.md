# src/lib

Paths below are relative to `src/lib/`.

## groups

**Groups are materialized.** A Group is a Filter List applied to the Event Log and written to `{app_data}/projects/{project_id}/groups/{group_id}.parquet` (see `docs/adr/0005`). The Filter List stays the source of truth; the Parquet is its product. `apply_group` writes the file and returns the Group's figures in the same pass, so `stats` non-null means "this Group has a Parquet" and null means "not applied yet" — there is no separate key column to compare. The row is written before the file and deleted after it, so a file without a row is unreachable; `loadGroups` checks the file still exists and drops the cached figures when it does not. Group ids are eight random base62 characters and are never reused, because a copied Filter List can carry `case_not_in_group(id)`.

**Editing is a draft until Apply.** `groups/state/drafts.svelte.ts` holds unapplied Filter Lists in memory, keyed by Group id; `draftOf` falls back to the applied list, `isDirty` compares the two by `filtersKey`. Add, replace, remove, reorder and clear are all one array operation on that draft — reordering included, which is a real edit because `keep_selected`/`trim` change what the filters after them see. Apply is the only write.

`impacts` (per-Group `{key, steps}`, in memory, filled by the Filters view via `loadImpact`, read with `groupSteps`/`groupCases`) is the draft preview only. It writes nothing and its numbers belong to the draft, not to the Group — anything showing them must label them as the draft's.

The Original is not a row: it is the whole Event Log, synthesized by `originalGroup()`, answering to the id `original` everywhere including in Rust.

**Which Groups are compared** is the Compare popover's decision, persisted per project in the `comparisons` table and read through `comparedGroups()` / `comparedIds()`. `groups` is ordered and holds one or two ids; `comparedIds()` falls back to `original`, which is the tree the user opens on. A selection naming a Group that has since been deleted or un-applied falls away rather than failing the build, so the views degrade to the Original, which is also what a project with no Groups opens on.

**No case is counted on both sides** (see `docs/adr/0019`). Rust removes shared cases when it reads two Groups; the frontend never filters anything. `comparisonKey()` is what is compared down to each Parquet: a Group's in-memory `revision` moves on every Apply and never on a rename. The project layout loads `relation` (`comparison_relation`) whenever that key changes, and every comparison view's build waits on `relationReady()`. A refused pair (`relationRefused()`) renders `comparison-refused.svelte` in place of the canvas; `comparison-note.svelte` is the always-visible sentence saying what was removed; `checkAfterApply` warns after an Apply in Group Filters.

## filters

A new filter kind is one file in `filters/kind/` (type, modes, copy, its `describe`/`isComplete` arms) plus two lines in `filters/kind/filter.ts`, and one file in `filters/components/editors/` plus one `{:else if}` in `filter-editor.svelte`. Mirrors `src-tauri/src/filters/`, where the file names are the Rust ones: `kind/case-not-in-group.ts` is `filters/group_membership.rs`.

`case_not_in_group` is the one filter that reads something other than the log (see `docs/adr/0006`). Its excluded case ids are resolved in `queries::filtered` before the pipeline runs and handed to `filters::apply` as `ExcludedCases`; a Group that has never been applied contributes nothing. It also makes Groups a dependency graph — scanned out of Filter Lists by `dependentsOf`, never stored — and deleting a Group cascades to everything that excludes it.

Filters only reach Rust through `filters_impact` (the draft preview) and `apply_group` (the write). Both invokers are in `groups/invokers/`.

## tree

**What the tree is built from** — the attributes to test and the Variants to include — is persisted per project in `tree_settings`; the tree itself is never cached and lives in memory while the app is open.

The Variant vocabulary — `ResponseVariantRow`, `list_variants`, `utils/variants.ts` — stays in `tree`, and the DFG imports it.

## The toolbar the tree and the DFG share

**The tree and the DFG share one toolbar** (see `docs/adr/0015`). Both views open on a row of `SettingField`s — what is compared, which Variants, which attributes are tested — composed by `tree/components/tree-toolbar.svelte` and `dfg/components/dfg-toolbar.svelte` out of the same three pieces:

- `groups/components/compare-field.svelte` is the whole Compare control, the field and the `CompareDialog` behind it, taking the project and a bindable `open`. It carries the `compare-groups` Tour anchor.
- `custom-attributes/components/attributes-field.svelte` is the Attributes tested field and its list, `attribute-picker.svelte`, which the tree's first-run dialog also uses. It holds nothing: the view passes `options`, `selected`, `caption`, `note` and `onChange`, which receives the whole next selection, so the tree can keep a draft until the popover closes and write it to `tree_settings`, while the DFG rebuilds on each change from its in-memory selection. The adapters are each domain's `build-settings.svelte`.
- `components/variant-panel/` is the Variants panel, its rows and its toolbar field. They know neither view: they take the Groups, the rows, the staged set and the callbacks, plus `canvas` naming the view that opened them. The staging is `tree/state/variant-selection.svelte.ts`, a factory each view instantiates with where its selection is persisted and what an empty one means — `"coverage"`, which both views use, where empty is "not chosen yet" and is re-seeded from `DEFAULT_COVERAGE`, or `"all"`, where empty is every Variant. The adapters are each domain's `variant-panel.svelte` and `variant-summary.svelte`, binding its own state and counting the Variants its canvas draws.

## dfg

**The DFG can split into one panel per Group** (see `docs/adr/0016`). `view.split` plus exactly two compared Groups is what `splitting()` answers; the toolbar's Split field toggles it and the route picks `split-canvas.svelte` over `canvas.svelte`. Both panels draw the one Variant selection, laid out from the whole graph rather than from what either panel draws, and bound to one `Viewport`, so coordinates and pan/zoom match on both sides. A panel passes `focus`, which drops what its Group never reaches and narrows every figure, bar and thickness to it; thickness is per case of that Group (`perCase` in `utils/face.ts`) and ranked against every Group's, so both panels draw on one scale. A split panel draws no Group split bar, since it holds one Group (`groupSplit` in `utils/face.ts`). An activity reads grey unless that Group alone reaches it. There is one Variant selection, so nothing can cut the two panels differently, and that is deliberate.

**The DFG's sliders sit on the canvas** (see `docs/adr/0019` and `docs/adr/0023`). `components/canvas-cuts.svelte` stands at the right of the canvas; a drag only moves a thumb and letting go commits it. Behaviour builds: `setBehaviour` stages the most common Variants up to a share of cases and applies them, so every Significance Test describes the cases drawn. Paths only hides edges between activities: `simplify()` runs `cutPaths` in `utils/cut.ts` over the edges the built Variants fold into, never removing a case or adding an edge, and reports what it hid in `hidden`. Both slider positions are `cuts` in `state/variants.svelte.ts`, in memory only; the selection Behaviour builds is persisted in `dfg_settings`. `load()` reads the Variant list before every build, which seeds and prunes the selection, and `followBehaviour` re-cuts it to where the Behaviour slider stands, so the slider still describes the graph after the compared Groups change. While a new Variant selection builds, `built.preview` holds the graph it folds into (`utils/preview.ts`, numbered like Rust so nothing moves) and the route draws `drawnGraph()`; it carries no tests, and the tests panel says they are being calculated. A slider move bumps `flash.at`, and the canvas makes what the next placement adds glow and fade (`dfg-added` in `app.css`) over `FLASH_MS`.

Applying a selection reframes the graph: `reframe()` bumps `refit.at`, the canvas holds that request until the ELK placement it is meant to frame has landed, and `refit.svelte` performs it from inside `SvelteFlow`, where `useSvelteFlow` resolves. In a split only the panel that fits runs it; the other follows through the shared viewport.

**The DFG tests one observation per case** (see `docs/adr/0024`). `src-tauri/src/dfg/significance.rs` picks each method; a categorical attribute arrives in `DfgNode.values` as one two-by-two per value, and `graphFindings` makes each value its own `Finding`. Activity tests arrive corrected across the activities built. Edge tests arrive uncorrected: `graphFindings` corrects them across the edges the Paths cut draws, and the canvas colours edges from those findings (`edgeBlocks`), so a hidden edge weighs on nothing.

## db

`db/client.ts` opens the database; `db/schema.ts` holds every table in one file.

**The schema changes only through migrations.** `db/migrate.ts` runs every drizzle-kit migration above the database's `PRAGMA user_version`, each as one transaction that also sets the version. The app bundles them through `bundled-migrations.ts`; `scripts/seed.ts` reads the same files from disk. Before migrating a database that already has data, the app copies it with `VACUUM INTO` to `{app_data}/backups/prodiff-v{version}.db` (the last three are kept). A failed migration or a database newer than the build replaces the whole app with `DatabaseProblem`.

`pnpm db:generate <name>` — after editing `db/schema.ts`, write the migration for it with drizzle-kit into `db/migrations/`. Review the SQL and commit it with `meta/`. Never edit a migration that has shipped. Add `--custom` through `pnpm drizzle-kit generate --custom --name <name>` for hand-written SQL.

The boot screen shown while the database opens and migrates is `db/components/boot-screen.svelte`, driven by the root layout.
