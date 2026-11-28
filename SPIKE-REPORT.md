# SPIKE-REPORT — Satisfactory save parser (browser worker)

## 1. Verdict

**GO (this fixture corpus only)**

| Criterion | Bar | Largest fixture (`269.sav`, 5.69 MB compressed) |
| --- | --- | --- |
| Full parse wall time (median of 3, **Chrome worker**) | ≤ ~15 s | **~6.0 s** (`5999` ms median; runs 6225 / 5916 / 5921 ms) |
| Peak memory (conservative proxy) | ≤ ~2 GB | **~1.0 GB RSS** (Node V8 holding full parsed JSON; browser main-thread `performance.memory` ~24 MB and does not include worker RSS) |

**Important:** No personal late-game **Satisfactory 1.2** save was available on this machine. The largest MIT sample (`269.sav`) is a **U8→1.0** world (header 13 / save 46 / build 385279) with heavy mods and **983k** play seconds, not a 1.2 megabase. **This spike does not clear the production go/no-go bar in Satisfactories bridge Step 6 for Rob’s real 1.2 save** until that file is parsed with the same harness.

On the **available** fixtures: all **11** files parsed without structural throws; header cross-check vs the library matched on every run.

---

## 2. Environment

| Item | Value |
| --- | --- |
| Machine | Apple **M5**, **24 GB** RAM, macOS **27.3** (build 26C5047e) |
| Chrome | **158.0.8127.37** (headless, `--enable-precise-memory-info`) |
| Library | `@etothepii/satisfactory-file-parser` **4.1.2** (MIT) |
| Harness | Vite 5 + dedicated module `worker.ts`, transferable `ArrayBuffer` |

---

## 3. Results per fixture

Compressed on-disk size → own inflate total decompressed bytes → chunk count. Parse time from Node `tsx scripts/run-suite.ts` (same library, `throwErrors: false`). **Browser worker** median reported separately for `269.sav` only (`findings/heap-269.json`).

| File | Game (header) | H / S / B | Compressed → decompressed | Inflate (ms) | Parse (ms) | Objects | rawBytes | trailingData |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **269.sav** | U8→1.0 (+ mods) | 13 / 46 / 385279 | 5.96 MB → 112.3 MB | 364 | **2817** (Node) / **5999** (Chrome worker median) | 108628 | 0 | 61336 |
| 265.sav | U8→1.0 | 13 / 46 / 385279 | 5.94 MB → 111.5 MB | ~360 | 2800 | 107171 | 0 | 60337 |
| 264_ohne_Mods.sav | (same family) | 13 / 46 / … | 5.63 MB → ~105 MB | — | 2879 | 101495 | 0 | 57999 |
| Dunarr-076.sav | 1.1 + FicsIt Networks | 14 / … | 5.25 MB → … | — | 2567 | 74126 | **1** | 38980 |
| Another-1-2.sav | **1.2** fresh | 14 / 58 / 481836 | 140 KB → ~small | — | 40 | 1066 | 0 | 115 |
| Ported-11-to-12-Exp.sav | 1.2 ported | 14 / … | 251 KB | — | 70 | 2784 | 0 | 384 |
| Fresh-1.1-Dismantled.sav | 1.1 | — | 160 KB | — | 32 | 1465 | 0 | 123 |
| Release-032.sav | 1.0 | — | 531 KB | — | 152 | 6853 | 0 | 2172 |
| pep-modtest-1.sav | mod | — | 56 KB | — | 20 | 135 | 0 | 54 |
| Dunarr-019.sav | FicsIt | — | 2.5 MB | — | 777 | 31388 | 1 | 15079 |
| Dunarr-027.sav | FicsIt | — | 2.9 MB | — | 914 | — | 1 | — |

Header-only reader (own `DataView` code): **~1 ms** on `269.sav`; fields matched library `save.header` (`headerLibraryMatch: true`).

Own chunk walk + `DecompressionStream('deflate')` decompressed size **matched** library `onDecompressedSaveBody` length (**117707304** bytes) on `269.sav`.

---

## 4. Probe results (4a–4i)

Full excerpts: `findings/probes/{269,265,Another-1-2,Ported-11-to-12-Exp}.json`. Class path index: `findings/class-names.json`.

### 4a Production buildings — **found** (`269.sav`, `265.sav`)

Paths: `typePath`, `instanceName`, `transform.translation` / rotation, `properties.mCurrentRecipe`, `properties.mInventoryPotential`.

Example (`269.sav`):

- Class: `/Game/FactoryGame/Buildable/Factory/ManufacturerMk1/Build_ManufacturerMk1.Build_ManufacturerMk1_C`
- Instance: `Persistent_Level:PersistentLevel.Build_ManufacturerMk1_C_2147435846`
- Position: `(-63641.77, 272731.31, 301.95)`
- Recipe: `ObjectProperty` → `/Game/FactoryGame/Recipes/Manufacturer/Recipe_ModularFrameHeavy.Recipe_ModularFrameHeavy_C`
- Clock / shards: `mInventoryPotential` → separate `InventoryPotential` component (see `4a-shards-inventory` excerpt)

`mCurrentProductionBoost` (somerloop float per parser GUIDE) present on some machines; not slot-based somersloops.

### 4b Stable IDs — **found**; Dunarr before/after — **partial**

Format confirmed: `Persistent_Level:PersistentLevel.Build_*_C_<n>`.

Dunarr `019` / `027` / `076` share **`saveIdentifier`** `PA8hX0lUhSurhJGzW1PntA` (same session family); suitable for instance-name diff once a before/after edit pair is chosen (not done in this spike).

### 4c Belt/pipe connections — **found** (`269.sav`, `Another-1-2.sav`)

`properties.mConnectedComponent` on belt/splitter objects. `Another-1-2`: 12 connection-related objects, 4 with `mConnectedComponent`. Machine→belt→merger chains resolvable by following `pathName` refs (manual walk; no graph export in spike).

### 4d Lightweight buildables — **found** on 1.2 sample; **subsystem only** on megasave

`Another-1-2.sav`: `/Script/FactoryGame.FGLightweightBuildableSubsystem` with `specialProperties.buildables` (count via subsystem, not per-foundation positions in quick probe).

### 4e Trains — **partial** (`269.sav`)

Train stations / docks present (e.g. `Build_TrainStation_C` ×14, `Build_TrainDockingStation_C` ×9). Timetable / platform load-unload property names vary; dedicated timetable stop lists **not** fully enumerated in spike JSON.

### 4f Drones & trucks — **partial** (`269.sav`)

`Build_DroneStation_C` ×16, `Build_TruckStation_C` ×1. Destination / route keys must be read per object property map; empty on fresh 1.2 samples.

### 4g Resource nodes — **partial** / **found** where extractors exist

`Build_MinerMk*` counts on large saves; purity/node ref via `mExtractableResource` / `mResourceNode` when present (`Another-1-2` has `Build_MinerMk2_C`).

### 4h Map markers — **not found** (player stamps)

Heuristic search on `269.sav` matched non-marker managers (false positive in raw probe JSON). No confirmed player-placed map marker / stamp actors with name + world position were identified; treat in-game marker import as **unproven** until a save with known markers is tested.

### 4i Reference join — **found**

`findings/class-names.json` lists distinct `typePath` values and short names (segment after last `.`) from **`269.sav`**.

---

## 5. Surprises, bugs, and parser gaps

1. **`trailingData` is massive** on large saves (~57k–61k objects on `269`/`265`/`264`) with `throwErrors: false`. These are partially parsed objects, not hard failures. Production importer must treat `trailingData` / missing properties as first-class partial rows.
2. **`264_ohne_Mods.sav`** is in the parser repo `src/test/` but **not** in upstream `parser.spec.ts` `saveList` — still parsed successfully here (worth adding upstream).
3. **Largest MIT save is not 1.2** and is **mod-heavy** (25+ mods on `269.sav`); trailingData may include mod actors.
4. **FicsIt Networks** (`Dunarr-076`): `rawBytesCount: 1`; expect partial mod objects.
5. **1.2 fresh saves** parse in **&lt;100 ms** — good regression fixtures; they do **not** stress memory/time.
6. **Browser vs Node parse time**: same library ~**3 s** in Node vs ~**6 s** in Chrome worker for `269.sav` (JSON allocation + worker overhead).
7. **Memory measurement gap**: `performance.memory` on the page thread does not reflect worker heap; Node **RSS ~1 GB** after parse is the practical upper bound observed here.

---

## 6. Recommendations for `packages/sav-parser` fork

| Keep | Trim / patch | Notes |
| --- | --- | --- |
| MIT `@etothepii/satisfactory-file-parser` v4 API (`ParseSave`, `throwErrors: false`, `onDecompressedSaveBody`, `onProgressCallback`) | Do **not** import AGPL map/SCIM code | Header read + zlib chunk walk can stay in-house for hash short-circuit |
| `levels` + `SaveEntity` / `SaveComponent` model | Streaming JSON to disk for edit workflows | Importer only needs selective probes, not full round-trip |
| Warning policy: count `rawBytes` + `trailingData` | Assuming zero warnings when `throwErrors: false` | Expose top property types with `rawBytes` |
| `FGLightweightBuildableSubsystem.specialProperties` for foundations | — | Validate on real 1.2 megabase |
| Dunarr / FicsIt as mod torture tests | — | May need mod-specific mappers later |

**Do not** commit `.sav` files; keep `fixtures/` gitignored and download from upstream test blobs.

---

## 7. If this had been NO-GO (not triggered)

N/A on this corpus. If a future **late-game 1.2** save fails: profile **inflate** (chunk loop) vs **ParseSave** (object hydration); consider **level-at-a-time** only if a public API or forked `SaveReader` exposes it. Rust/WASM clean-room is **not** justified yet when ~6 s / ~1 GB already fits for a 110 MB decompressed body—revisit only if a real save is **10×** larger or worker RSS exceeds **2 GB**.

---

## 8. Step 5 (optional level-at-a-time)

**Skipped.** `269.sav` parse is comfortable on time/memory for this corpus; `ParseSave` has no supported per-level public API; sample decompressed body ~112 MB.

---

## Artifacts committed

- Spike source (`src/`, `vite.config.ts`, `scripts/`)
- `findings/class-names.json`
- `findings/probes/*.json`
- `findings/suite-results.json`, `findings/heap-269.json`
- This report

`fixtures/` intentionally **not** committed.