# Pocket Cosmos · Flagship Exploration & Visual Upgrade Handoff

> Living checkpoint & recovery tracker across stages. Updated after every stage and commit.

## 1. Mission, Scope & Legal Boundaries
- **Base Commit**: `main` @ `eeb42f0` (synced with `origin/main` and live GitHub Pages `https://seiya058904.github.io/Pocket-Cosmos/revision.txt`).
- **Role**: Sole execution model (no subagents, workflows, or swarms).
- **Upstream Audit (`lasseastrup/Tinyplanet`)**:
  - Verified live via GitHub API & Playwright on `2026-12-09`: default branch `main` HEAD is `9da3516` (`2026-11-23T21:43:16Z`). Commit `53202b1` (`Add a flight game prototype`) is 1 commit *before* `9da3516` (`compare/9da3516...53202b1`: behind by 1).
  - Upstream has **no public license** (`license: null`). `NOTICE.md` records the author's permission to publish Pocket Cosmos as a derivative studied at `9da3516`, scoping upstream-derived files to `src/core/`, `src/planet/`, `src/render/`, `src/app/GlobeControls.ts` while all other modules (`src/bodies/`, `src/stage/`, `src/ui/`, `src/audio/`, `src/fx/`, `src/explore/`) remain original Pocket Cosmos code.
  - **Inheritance Rule**: Do NOT copy upstream `src/game/*` or `src/ui/*` verbatim. Reuse only already-present upstream hooks (`sampleSurface` in `src/planet/props.ts`, `PlanetView.setCloudNearFade` / `shadowReach` / `terrainInfo` / `spin`) and author clean, original Pocket Cosmos exploration, craft, camera, input, HUD, and audio implementations.
  - **Upstream Flight Scope**: Upstream `game.html` only supports 3 tiny-world presets (`pocket`, `isle`, `snowglobe`) with arcade shooting and random world switching. Pocket Cosmos upgrades this to explore **your own collected/appraised specimens** across all **28 archetypes / 5 families** with tiered physical adaptation (spherical surface flight for 10 terrestrials; bespoke orbital recon flight for 18 giants/stars/megastructures/anomalies).
- **Non-Negotiable Guards**:
  - Preserve observatory / glass-orb museum / Simplified Chinese UI identity & offline PWA.
  - Zero new npm dependencies; preserve deterministic PRNG (`Rng`/`mixSeed`) and bit-for-bit `tests/fixtures/legacy-bodies.json` parity (23 legacy specs + mesh SHA-256).
  - Keep `tests/motion-tokens.test.ts`, `tests/body-spec.test.ts`, `tests/variant-structure.test.ts`, `tests/terrain.test.ts`, `tests/save.test.ts` all green.

## 2. Environment & Baseline (`eeb42f0`)
- **Hardware**: AMD Radeon RX 7900 XT (ANGLE D3D11 WebGL2 + `EXT_disjoint_timer_query_webgl2`), 160 Hz, Windows, Node `v24.15.0`, Chrome.
- **Playwright Core**: `PLAYWRIGHT_CORE='C:\Users\admin\.seagull-suite\rea\6.7.0\node_modules\playwright-core'`
- **QA Dev Server**: `node scripts/qa/serve.mjs --port 5195` (dev/lab); prod preview `--mode preview --port 5196`.
- **Static & Unit Checks**: `npm run typecheck` PASS · `npx tsc --noEmit -p tests/tsconfig.json` PASS · `tests/*.test.ts` **59/59 PASS**.
- **Visual Baseline Evidence (`evidence.local/flagship-v2-baseline/`)**:
  - `contact-low-terrestrials-s7g2.png`, `contact-low-terrestrials-s88g4.png`, `contact-hero-terrestrials-s7g2.png`, `contact-hero-nonterrestrials-s7g3.png`, `audit.json`.
- **Key Baseline Visual Findings**:
  1. **Near-ground clouds**: `clouds.ts` (`layer`/`cirrus`) lacks `uNearFade` and underside illumination (`FrontSide` only); `uIridescence` blows out into a bright rainbow blob at grazing low-altitude angles (`low-glacier-s7g2`, `low-crystal-s88g4`); puffy clouds clip into the camera up close without dynamic `setCloudNearFade`.
  2. **Near-ground terrain roughness**: `terrain.ts` disables high-frequency procedural detail under `#ifndef HEIGHT_FIELD`; bilinear `512²` height-cube `dFdx/dFdy` + `64²` `microTexture` produce blocky facets on close-up slopes (`low-desert-s88g4`).
  3. **Archetype art balance**: `xeno` ocean/sky still reads neon magenta/lime on seeds like `s7g2`; `ecumenopolis` ground & towers read pale/uniform up close (`low-ecumenopolis-s88g4`); `barren` crater rims overexpose chalky white (`low-barren-s88g4`); `crystal` spires need deeper internal prism refraction; `eyeball` substellar-to-twilight contrast muted under cloud cover; non-terrestrials need close-up micro-detail (`GiantView` zonal detail boost, `hotjupiter` tail feathering, `Ringworld`/`Alderson` close-up seams).
  4. **Missing Exploration & Viewing Capabilities**: No close-up horizon tilt in free-orbit inspection, no pure viewing / photo snapshot mode, and no planetary surface flight or orbital recon exploration.

## 3. Stage Plan & Progress
- [x] **Stage 0 · Baseline & Upstream Legal Audit** (`eeb42f0`): Verified upstream `9da3516` (`53202b1` included), no public license, live upstream experience, local 59/59 tests, 28-archetype hero + low-altitude visual baselines.
- [x] **Stage 1 · Celestial Art & Near-Ground Rendering Upgrade**: Smooth close-up terrain micro-detail (`256²` multi-octave `microTexture` + anti-aliased `reliefError` + procedural near-surface detail), `DoubleSide` cloud near-fade + underside lighting + tamed iridescence (`clouds.ts`, `PlanetView.ts`, `TerrestrialView.ts`), `xeno` ocean harmony, `ecumenopolis` ground/tower contrast, `crystal` internal prism refraction, `barren` crater rolloff, `eyeball` terminator clarity, `GiantView` close-up `uDetailBoost` + `hotjupiter` tail feathering. Verified via `evidence.local/flagship-v2-stage1/contact-*-*.png`, 59/59 unit tests (including legacy 23-body SHA-256 parity), and `npm run build`.
- [x] **Stage 2 · Terrestrial Surface Flight Vertical Slice**: Built original `src/explore/` (`types.ts`, `SurfaceSampler.ts` with `6×24×24` cube-map prop ceiling grid & landmark spawn/proximity, `ScoutCraft.ts` ivory-ceramic & brushed-brass astrolabe skiff with pooled HDR ion contrails & real-time sun shadows, `SurfaceFlight.ts` great-circle physics + 4-point lookahead + chase/cockpit cameras + log-space orbit dive + `昼光/晨昏` toggle, `ExploreInput.ts` keyboard/mouse/touch-stick/gamepad). Wired continuous museum/inspect/appraisal ↔ explore flow, pure viewing (`H`), and zero-jump PNG photo capture (`P`) in `Flow.ts`, `UI.ts`, `dom.ts`, `ui.css`, `main.ts`. Verified on `verdant` & `ocean` (desktop + `390×844` touch phone, 0 issues, flat GPU memory `108/26/67` across repeated cycles, 59/59 unit tests + build PASS; evidence in `evidence.local/flagship-v2-stage2/`).
- [x] **Stage 3 · Full 28-Archetype Tiered Exploration**: Added original `src/explore/OrbitalFlight.ts` with family-specific physical envelopes, equatorial ring/disc plane guards, geometrically invariant orbital camera framing, `BodyView.anchors()` proximity callouts, astronomical distance formatting (`km` / `万 km` / `AU` / `ly`), self-luminous `lightSupported` UI honesty, and distance-interpolated continuous ion contrails (`ScoutCraft.ts`). Verified across all 5 families (14 archetypes including `jovian`, `roguegiant`, `binary`, `dyson`, `ringworld`, `alderson`, `blackhole`, `nebula`, `protodisc`, `shattered`, `ecumenopolis`, `lava`, `crystal`, `eyeball`; 0 console/page errors, visual proof in `evidence.local/flagship-v2-stage3/contact-stage3-14.png` and `contact-stage3-orbital-v4.png`).
- [x] **Stage 4 · UI, Collection Experience, Pure Viewing, Photo Capture & Flight Audio**: Added non-accumulating close-up horizon tilt (`Stage.ts`) + terrain-safe `minDistance` (`Flow.ts`) for spherical worlds, subtle ivory shutter glint (`UI.ts`/`ui.css`), `Esc`-first Pure Viewing hierarchy across `appraisal`/`inspect`/`explore`, one-time pure-view hint toast, and procedural `'explore'` music mood + responsive ion-drive/slipstream audio rig (`AudioEngine.ts`, `music.ts`, `audioKit.ts`, `kits.ts`). Verified via 68/68 `audio-qa --session` PASS, offline flight-audio QA (`-21.2 dBFS`, 0 NaN/clip/clicks, `endLive: 0`), and live Chrome Stage 4 checks (`evidence.local/flagship-v2-stage4/`, 0 issues, 0 camera jump on PNG capture).
- [ ] **Stage 5 · Performance Engineering & Stability Hardening**: Profile real flight & repeated explore↔museum cycles, fix bottlenecks & leaks, add unit + Playwright exploration/regression tests.
- [ ] **Stage 6 · Independent Second-Pass Review, Full Acceptance & Delivery**: Fresh-eyes polish pass, complete QA suite (`perf-lab`, `perf-suite`, `sweep-all`, `playthrough`, `audio-qa`, `offline-pwa`, `save-tabs`, `panels`), docs sync, and final delivery check.

## 4. Recovery Quick-Start
1. `git status -sb` & `git log -n 5 --oneline` — verify HEAD matches latest stage commit below.
2. `$env:PLAYWRIGHT_CORE='C:\Users\admin\.seagull-suite\rea\6.7.0\node_modules\playwright-core'`
3. `npm run typecheck; npx tsc --noEmit -p tests/tsconfig.json; node --import ./scripts/register-ts.mjs --test "tests/*.test.ts"`
4. Check Section 3 checkboxes and continue from the next unchecked stage.
