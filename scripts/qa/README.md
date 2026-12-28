# Local browser QA

Run these from the worktree root on a dedicated loopback origin. The runtime can stay outside the repository. If no local package is installed, set `PLAYWRIGHT_CORE` to the absolute path of a compatible installed playwright-core package. Set `CHROMIUM_EXECUTABLE` to Chrome or Edge when autodetection is unavailable.

```powershell
$env:PLAYWRIGHT_CORE = 'C:/path/to/node_modules/playwright-core'
$env:CHROMIUM_EXECUTABLE = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
node scripts/qa/serve.mjs --port 5173
```

Use `serve.mjs --mode preview --port 5173` for the production build. Browser scripts take `--port` or a loopback `--base-url`, and write a JSON report plus any screenshots to `--out`. The default destination is under the operating system temporary directory. Assign a new destination per revision and run hardware timing jobs serially. Use `--profiles desktop` for framing and perf-suite, `--profile desktop` for save-tabs and playthrough. Set `FIREFOX_EXECUTABLE` to a Playwright-compatible Firefox to run the non-CDP checks in Gecko.

| Command | Coverage |
| --- | --- |
| `node scripts/qa/launch.mjs --quick --seed 28` | Measure navigation, ready class, loader removal, first reveal, first appraisal and long frames in a fresh profile. |
| `node scripts/qa/matched-scenes.mjs --baseline 5174 --port 5173` | Compare two development servers. Uses the baseline catalogue, asserts matching specimens, alternates GPU queries and reports nearest-rank p50 for each distance. Use the same viewport, tier and hardware. |
| `node scripts/qa/exhibit.mjs --seed 4` | Exercise C, drag and zoom takeover, H/P, resizing, reduced-motion changes and the museum return path. Repeat with `--reduced`. |
| `node scripts/qa/carry.mjs` | Seal from behind, retrieve and return from a tilted close-up. Record frame gaps and check camera clearance, initial orientation, specimen and glass hand-offs, spin, moon containment and near zoom. Repeat with `--reduced` and with `--seed 28` for an ocean world. |
| `node --import ./scripts/register-ts.mjs scripts/qa/gallery.mjs --count 480 --catalogue` | Exercise large collections, bounded display slots, search, sorting, keyboard selection and Chinese composition events. Add `--trace verify` to check program reuse. |
| `node scripts/qa/motion.mjs --camera tour --fps 24 --frames 312 skyisles:7:3 galaxy:7:3` | Produce a silent H.264 study with FFmpeg. Each 26-second path takes 13 seconds in this example. Use a fresh output folder. |
| `node scripts/qa/orbits.mjs` · `node scripts/qa/surfaces.mjs` · `node scripts/qa/routes.mjs` | Sample compositions, light, surface and flight cameras in the lab. Inspect the rendered images with the telemetry. |
| `node scripts/qa/playthrough.mjs` | Full DOM-driven browser journey, modal focus, museum filters, wallet and collection invariants, plus backup export/import. Use `--stress --count 37` for repeated openings, `--fault` for injected flow failures, `--pods` for first and rapid tier switches, or `--profile phone --reduced` for a mobile reduced-motion journey. |
| `node scripts/qa/framing.mjs` | Rotate and resize the same game from 320 × 568 through 3840 × 2160, including DPR 1.75. Check tier locks, hit targets, projection alignment, thumbstick plus boost, and capture all four main views. |
| `node --import ./scripts/register-ts.mjs scripts/qa/transfers.mjs` | Import a deterministic collection, take each of 34 exhibits into flight, return and put it back. Check camera motion, flight clearance, fade/flash and sampled framebuffer range. Use `--arches ocean,blackhole --seed 37` for a subset. Manual 60 Hz steps and readbacks are for visual checks only. Inspect the image sequences alongside the telemetry. |
| `node scripts/qa/flight.mjs` | High-quality surface and orbital flights (master seeds 28 and 25), zero-time photo drift, PNG download, return, seal, museum launch, early escape and put-back. Use `--noGamepad true --seeds 28 --guide` to deny gamepad access while steering. Use `--profile phone` for touch/rotation, `--tier 3 --seeds 72,28,18 --expect binary,blackhole,ringworld` for binary, black hole and ringworld from an isolated 40-discovery fixture, or `--tier 3 --fixture gift --seeds 6` for an owned pod before purchases unlock. |
| `node scripts/qa/audio-qa.mjs` | Synthesized sound metrics in OfflineAudioContext, with a deliberate hard-cut control and a separate overlapping flight fade/relaunch check. Add `--session` for the full-session rendering check. |
| `node scripts/qa/offline-pwa.mjs` | Production preview only. Checks worker activation, scope and cached assets, then launches and collects offline and checks the restored save. Repeat with `--base-url` for a locally served subpath. Use `--dual dist` for the isolated A/B update test and `--dual-baseline` with the previous `dist` path to exercise two production builds. |
| `node scripts/qa/flagship-regressions.mjs` | Exercises backup preview, export, cancellation and recovery from damaged saves, completes a zero-value sale, and forces a WebGL context loss and restore. Use `--scenarios backup` or `--scenarios context` to isolate a failure. |
| `node scripts/qa/save-tabs.mjs` | Production preview with two tabs on one origin. Checks the single writer, export and retry during a simulated storage failure, temporary progress in the second tab, import confirmation, reset and write access after reload. |
| `node scripts/qa/sweep-all.mjs` | Catalogue × 4 seeds × 5 grades × 3 reveal points. Samples the center of the final framebuffer and blocks of HDR targets. Add `--arches ocean,barren --seeds 1 --grades 2 --reveals 0.5,1` for a sample run. |
| `node scripts/qa/shoot-lab.mjs --catalogue` | Picks fixed generated examples for variants and trait IDs, then captures their museum-role views. Uses Node 24 and records the selected seeds and coverage with the images. |
| `node scripts/qa/seq-frames.mjs` | Birth, appraisal, collection and sale through game controls. Screenshots at progress points. Set `--seed` and optionally `--outcomes keep`. |
| `node scripts/qa/stress.mjs` | By default 37 openings, including keep, inspect and return cycles. Exports balance, catalog and renderer resource samples. Set `--count` for shorter runs. |
| `node scripts/qa/terrain-pool.mjs` | Compare the six height-field faces and five mesh buffers for serial and pooled terrain builds. |
| `node scripts/qa/perf-lab.mjs` | Three runs of 60 frames per hero and close-up scene, plus a 12-body museum grid and empty comparison. Captures both timer-query and synchronized wall-time observations. |
| `node scripts/qa/hitch.mjs` | Real animation frame gaps on a new profile and repeated openings. Exports raw rAF intervals and reports warm intervals over 50 ms. |
| `node scripts/qa/panels.mjs` | Observatory, settings, codex, empty museum, appraisal, museum and inspection on desktop and mobile. Add `--profiles desktop,phone,phone-landscape,reduced` for more layouts. |

`--smoke` checks browser availability with an HTML page and uses no game rendering. `--software` runs through SwiftShader for functional or visual smoke coverage. GPU timings are pending on software or when timer queries are absent. Use `perf-lab.mjs --allow-no-gpu` to retain wall-time traces for diagnostics while leaving hardware timing pending. Console, page, HTTP, shader and pixel failures are written to `report.json` and return a failure exit code. Inspect screenshots for visual defects outside the pixel samples and compare resource trends against the frozen baseline.

```powershell
node scripts/qa/shoot-lab.mjs 'C:/temp/qa/shots' 5173 'arch=ocean&seed=3&grade=2' 'arch=barren&seed=3&grade=2'
node scripts/qa/contact.mjs 'C:/temp/qa/grid.png' 2 320 220 'C:/temp/qa/shots/arch-ocean_seed-3_grade-2.png' 'C:/temp/qa/shots/arch-barren_seed-3_grade-2.png'
node scripts/qa/shoot-lab.mjs --blind --port 5173 --out 'C:/temp/qa/blind'
```

Pass `--upstream-dir` and `--master-url` for reference shots. Missing upstream files fall back
to the loopback baseline and the [upstream research notes](../../docs/research/). Give blind
reviewers only the `images/` directory and keep `answer-key.json` separate.
Each reviewer records catalogue IDs keyed by image file name. Pass the key and both review JSON
files to `grade-blind.mjs` to generate a confusion matrix for each reviewer and allow at most one miss per reviewer (33 of 34 correct).
