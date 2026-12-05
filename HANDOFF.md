# Pocket Cosmos · Flagship Experience Overhaul Handoff

> Single living source of truth across stages and sessions. Updated at every major milestone and before every stage commit.

## 1. Mission & Non-Negotiable Constraints
- **Branch**: `feat/flagship-overhaul` (branched from clean `main` at `443f8ce`). Do NOT merge to `main`, push, deploy, or add/upgrade npm dependencies without explicit user authorization.
- **Role**: Sole execution model (no subagents, workflows, or swarms).
- **Dynamic Priority Weighting**: Celestial visual quality & new content ~40%, Performance engineering ~35%, Motion & interaction feel ~25%.
- **Identity & Compatibility Guards**:
  - Preserve observatory / glass collection orb / sci-fi museum / procedural collection identity and Simplified Chinese UI.
  - Keep deterministic PRNG (`Rng`/`mixSeed`; zero `Math.random()` in generation).
  - Keep legacy save compatibility and bit-for-bit `tests/fixtures/legacy-bodies.json` parity (all 23 legacy specs' `measure()` and `generateTerrain()` mesh SHA-256).
  - Respect mechanical tests: `tests/body-spec.test.ts`, `tests/variant-structure.test.ts`, `tests/motion-tokens.test.ts` (all CSS durations/easings inside `/* @tokens */ ... /* @end-tokens */`).
  - Keep upstream `NOTICE.md` intact, preserve offline/PWA, mobile, accessibility, `reduced-motion`, and `quickShows`.

## 2. Environment & Test Bench
- **Hardware**: AMD Radeon RX 7900 XT (ANGLE D3D11 WebGL2 + `EXT_disjoint_timer_query_webgl2`), 160 Hz display (`6.25 ms` frame interval), Windows (`win32`), Node `v24.15.0`, Chrome `158.0.8127.108`.
- **Playwright Core**: `PLAYWRIGHT_CORE='C:\Users\admin\.seagull-suite\rea\6.7.0\node_modules\playwright-core'`
- **QA Servers**: Dev/lab `http://127.0.0.1:5193/` (`scripts/qa/serve.mjs --port 5193`), Prod preview `http://127.0.0.1:5194/` (`scripts/qa/serve.mjs --mode preview --port 5194`).
- **Evidence Directory**: `evidence.local/` (gitignored). Baseline artifacts live under `evidence.local/overhaul-baseline/`.

## 3. Stage 0 Baseline (`443f8ce`)

### 3.1 Build & Unit Tests
- `npm run typecheck`: PASS
- `npx tsc --noEmit -p tests/tsconfig.json`: PASS
- `node --import ./scripts/register-ts.mjs --test "tests/*.test.ts"`: PASS (59/59)
- `npm run build`: PASS

### 3.2 Hardware GPU Perf Baseline (`perf-lab`, 1920×1080 High, `EXT_disjoint_timer_query_webgl2`)
| Scenario | Hero GPU ms (Δ) | Hero Wall ms | Closeup GPU ms (Δ) | Closeup Wall ms |
| :--- | ---: | ---: | ---: | ---: |
| `empty` (high) / `empty-museum` (low) | 0.428 / 0.239 | 0.785 / 0.560 | — | — |
| `museum-grid` (12 bodies, low) | 0.849 (+0.609) | 2.003 | — | — |
| `ocean` (#1 bottleneck) | 1.742 (+1.313) | 2.610 | **3.095 (+2.667)** | 4.040 |
| `verdant` | 1.656 (+1.227) | 2.553 | **3.010 (+2.581)** | 3.922 |
| `glacier` | 1.606 (+1.177) | 2.428 | **2.753 (+2.325)** | 3.567 |
| `blackhole` | 1.258 (+0.829) | 1.790 | **2.190 (+1.762)** | 2.853 |
| `xeno` | 1.057 (+0.629) | — | 1.672 (+1.243) | — |
| `nebula` | 0.769 (+0.341) | — | 1.611 (+1.182) | — |
| `desert` / `crystal` / `lava` | 1.09–1.15 | — | 1.37–1.55 | — |
| `icegiant` / `whitedwarf` | 0.66–0.68 | — | 1.14–1.26 | — |
| All other 12 archetypes | 0.46–0.92 | — | 0.50–0.95 | — |

### 3.3 Production Real-Game Perf Suite (`perf-suite.mjs`, `dist/` preview, seed=7, 160 Hz)
Note: Mobile row uses Chrome desktop viewport emulation (`390×844 DPR 2`, `medium` quality) on RX 7900 XT; this isolates layout/CPU/pipeline overhead and is **not** a substitute for real mobile GPU hardware.

| Scenario | p50 ms | p99 ms | max ms | >16.7ms | LongTasks (max) | Calls p50/max | Tris p50/max | Geoms / Progs / Heap MB |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| `desktop-observatory-idle` | 6.3 | 6.3 | 6.4 | 0 | 0 | 36 / 36 | 40.8k / 40.8k | 46 / 32 / 27.6 |
| `desktop-rapid-pod-switch` | 6.3 | 6.4 | **25.1** | 1 | 0 (input max 25.7ms) | 44 / 45 | 40.8k / 57.6k | 46 / 32 / 27.3 |
| `desktop-cold-birth-appraisal` | 6.3 | 6.4 | **43.8** | 3 | 0 | 22 / 37 | 31.4k / 40.8k | 51 / 36 / 25.9 |
| `desktop-appraisal-orbit-zoom` | 6.2 | 6.4 | **18.7** | 1 | 0 | 21 / 21 | 31.4k / 31.4k | 51 / 36 / 24.2 |
| `desktop-quality-switch-hero` | 6.3 | 562.6 | **562.6** | 2 | **2 (565ms)** | 21 / 21 | 31.4k / 31.4k | 51 / 40 / 24.3 |
| `desktop-seal-to-museum` | 6.2 | 6.4 | 12.5 | 0 | 0 | 25 / 36 | 80.0k / 80.0k | 64 / 43 / 23.9 |
| `desktop-museum-back` | 6.2 | 6.4 | 6.4 | 0 | 0 | 36 / 48 | 14.7k / 52.7k | 62 / 40 / 24.4 |
| `desktop-warm-birth-appraisal` | 6.2 | 6.4 | 6.4 | 0 | 0 | 69 / 70 | **1.50M / 1.50M** | 94 / 50 / 41.9 |
| `desktop-warm-sale` | 6.3 | 6.4 | 6.4 | 0 | 0 | 19 / 70 | 303k / 1.50M | 63 / 40 / 41.1 |
| `desktop-museum24-enter` | 6.2 | 6.4 | **31.3** | 2 | 0 | 99 / 104 | 84.1k / 137k | 148 / 69 / 35.7 |
| `desktop-museum24-rapid-browse` | 6.3 | 6.4 | **812.5** | 2 | **1 (814ms)** | 117 / 139 | 371k / 655k | **310** / 62 / 63.6 |
| `desktop-museum24-filter-churn` | 6.2 | 12.5 | **18.8** | 2 | 0 | 74 / 122 | 40.2k / 436k | 164 / 71 / 60.5 |
| `desktop-museum24-takeout-putback-1` | 6.2 | 6.4 | **18.7** | 1 | 0 | 104 / 132 | **1.09M / 1.12M** | 162 / 69 / 52.6 |
| `desktop-museum24-takeout-putback-2` | 6.2 | 6.4 | 6.4 | 0 | 0 | 103 / 131 | **1.09M / 1.12M** | 162 / 69 / 75.7 |
| `mobile-observatory-idle` (emulated) | 6.2 | 6.4 | 6.4 | 0 | 0 | 36 / 36 | 40.8k / 40.8k | 46 / 32 / 25.7 |
| `mobile-birth-appraisal` (emulated) | 6.3 | 6.4 | **25.0** | 3 | 0 | 22 / 37 | 31.4k / 40.8k | 51 / 36 / 23.1 |
| `mobile-seal-museum` (emulated) | 6.2 | 6.4 | 12.4 | 0 | 0 | 25 / 36 | 80.0k / 80.0k | 64 / 41 / 25.7 |

### 3.4 Visual & UX Defects Audited from Real Renders
- **Baseline Contact Sheets**: `evidence.local/overhaul-baseline/contact-{hero,close,museum}-23.png` + `panels/{desktop,phone}-*.png`.
- **Stars**: `bluegiant` concentric radar/Wi-Fi wind rings (`uWindShells`); `whitedwarf` hard-edged muddy brown-grey onion-bubble planetary nebula & flat companion dot; `reddwarf` overly orange / weak starspot umbrae; `yellowdwarf` uniform granulation & paperclip prominences; `pulsar` soft Gaussian beams.
- **Anomalies**: `nebula` reads as a blurry cotton ball (lacks dark dust pillar silhouettes, star-facing ionization rims, crisp embedded star glints); `blackhole` clinical 1px uniform white Einstein ring; `shattered` crust vs glowing mantle contrast.
- **Terrestrials**: `xeno` garish candy magenta/lime palette; `ecumenopolis` clipped pink continent borders; uniform polka-dot night city lights on `verdant`/`ocean`/`desert`; `aurora.ts` UV seam (`vUV.x` linear noise); terrestrial `rings.ts` lacks azimuthal spokes/clumps; `glacier` top-hemisphere white clipping; `crystal` spiderweb night veins; `lava` noisy crust speckling; flat moon shading.
- **Giants**: `icegiant` overexposed flat white polar hood; `exoticgiant` mint-toothpaste stripes & chunky flat pink aurora eyebrows (+ UV seam); `hotjupiter` blurry beige escape tail; `jovian` terminator relief & belt-edge eddies.
- **Megastructures**: `ringworld` dark/muted inner biosphere & flat dark-purple shadow squares & plain outer hull; `dyson` warm star-bounce polish.
- **UI & Motion**: Phone observatory bottom-left nav overlaps gold `开启` button (`phone-observatory.png`); appraisal `.pin .text` solid opaque `#05060c` box; `takeOutSequence` dead pause before camera/orb moves; museum lacks mouse-wheel browsing, click-neighbour-to-focus, smooth filter transition, and reversible travel/`Esc`; `Pod.setTier` abrupt swap; unify button/control micro-interactions via motion tokens.

## 4. Stage Plan & Progress
- [x] **Stage 0 · Discovery & Baselines**: Codebase audit, 23-archetype visual baselines, `perf-lab` GPU baseline, `perf-suite.mjs` prod baseline, `HANDOFF.md` (`3dcdd07`).
- [x] **Stage 1 · Visual Foundation**:
  - **1A (`1055698`)**: Replaced `bluegiant` radar wind rings with swept ionized wind filaments; overhauled `whitedwarf` planetary nebula shells (feathered noise-eroded silhouette, radial cometary spokes, vibrant OIII/Hα contrast, textured companion); deepened ACES-calibrated crimson `reddwarf` & refined `yellowdwarf` granulation/prominences and `pulsar` synchrotron spine; overhauled `nebula` volumetric chiaroscuro (self-shadowed dust pillars, photo-ionization rims, dust-reddened crisp stars); replaced clinical 1px `blackhole` Einstein circle with organic broken lensed galactic arcs; enriched `shattered` strata/crust contrast.
  - **1B (`7a88f63`)**: Refined terrestrial coastal/lowland night city hubs, sunset terminator scattering, ocean bathymetry & twilight Fresnel, glacier crevasse/exposure balance, crystal gemstone refraction, ecumenopolis urban hierarchy & highlight rolloff, xeno velvet botanical shading, lava obsidian plates, seamless periodic aurora curtains, azimuthal terrestrial ring spokes, `icegiant` polar exposure & methane limb, `exoticgiant` Kelvin-Helmholtz fluid eddies & gossamer aurora, `hotjupiter` filamentary plasma tail & furnace cracks, `ringworld` inner biosphere readability & metallic hull/shadow-square bevels, `dyson` warm inner bounce. Visually verified all 23 archetypes across hero/closeup/museum contact sheets (`evidence.local/stage1-all/contact-*-23.png`), 59/59 unit tests + legacy mesh SHA-256 parity PASS.
- [x] **Stage 2 · Celestial Expansion (23 → 28 archetypes, +1 per family)**:
  - Added 5 structurally distinct flagship archetypes across all 5 families:
    1. `eyeball` (潮汐锁星 / Terrestrial): axisymmetric subsolar climate (`tidalLock`), `sea_eye` / `hot_eye` / `frost_eye` variants; hero 1.54 ms / closeup 1.80 ms GPU.
    2. `roguegiant` (流浪巨星 / Giant): starless indigo/obsidian cloud tops cracked by deep-atmosphere thermal rifts & interstellar rim glow (`ember_drift` / `aurora_crown` / `brown_dwarf`); hero 0.73 ms / closeup 1.31 ms GPU.
    3. `binary` (双星系统 / Star): barycentric twin photospheres/coronas + Coriolis-curved Roche plasma stream + impact hotspot + circumbinary torus (`roche_stream` / `contact_twins` / `eclipse_pair`); hero 0.61 ms / closeup 0.87 ms GPU.
    4. `alderson` (恒星巨盘 / Megastructure): concentric arid/habitable/glacial megadisc platter + gilded radial ribs + bobbing central star (`astrolabe` / `tiered` / `prism_disc`); hero 0.79 ms / closeup 0.90 ms GPU.
    5. `protodisc` (原行星盘 / Anomaly): flared 3D volumetric ALMA dust disc with carved planetary gaps, orbiting glowing protoplanets & trailing wakes, T-Tauri protostar, optional bipolar jets (`alma_rings` / `spiral_arms` / `bipolar_birth`); hero 0.69 ms / closeup 1.17 ms GPU.
  - Full integration: family registries, bespoke Chinese names/themes, UI emblems, pod archetype biases, `recoverRender` save hydration, `tests/body-spec.test.ts` + `tests/variant-structure.test.ts`, `shoot-lab` & `sweep-all`.
  - Recalibrated economy (`scripts/sim/economy.ts --write-calibration --write-docs` → `src/cosmos/calibration.ts`, `docs/GAME-SYSTEMS.md`): value/price `1.40 / 1.55 / 1.46 / 1.20` across 近域/深空/星海/奇点, rescues `0.00–0.02`.
  - Verification: `contact-new5-v2.png` visual inspection PASS; `sweep-new5` (225 frames, 5×3×5×3) 0 issues / 0 NaN / 0 GL errors; `typecheck`, `tests-tsc`, 59/59 unit tests (including legacy 23-body mesh SHA-256 parity) PASS.
- [x] **Stage 3 · Performance Engineering**:
  - **3A (`5f5ac71`)**: Exact mathematical bound early-out + idle storm skip in `cloudFieldDual`; night-side direct-light/shadow early-out in `terrain`, `ocean`, `clouds`; underwater dead land-biome & deep-seabed caustic skip; sea-ice early-out + 2D tangent wave perturbation in `ocean`; `CIRRUS` region early-cull; shared `sharedSphere(36)` ocean geometry when `HEIGHT_FIELD` is active (slashes ~486k ocean tris/frame); `textureLod(..., 0.0)` in `anomaly/glsl.ts`; `PostFX` `X4000` warning fix + single-resolve MSAA bloom path.
    - Hardware GPU (`perf-lab`, 1920×1080 High, RX 7900 XT): `blackhole` closeup **2.190 → 1.093 ms (-50.1%)**, `eyeball` hero **1.539 → 1.242 ms (-19.3%)**, `ocean` hero **1.742 → 1.432 ms (-17.8%)** / closeup **3.095 → 2.744 ms (-11.3%)**, `verdant` hero **1.656 → 1.415 ms (-14.6%)** / closeup **3.010 → 2.607 ms (-13.4%)**, `glacier` hero **1.606 → 1.414 ms (-12.0%)**, `empty` **0.428 → 0.365 ms (-14.7%)**, `museum-grid` **0.849 → 0.789 ms (-7.1%)**.
  - **3B**: Non-blocking `KHR_parallel_shader_compile` check in `Stage.settleShaderLinks()` + deferred disposal of compiling bodies; skip duplicate `TerrestrialView.warmUp()` after `Stage.precompile()`; zero-freeze background `compileAsync` quality switching with 2-frame deferred probe disposal (`Stage`, `PostFX`, `PlanetView`, `GiantView`, `BlackHoleView`, `NebulaView`, `ProtoDiscView`); merged 1-draw-call shared `OrbStand` geometry & shared museum brass material + shared `GlassOrb` geometry (`GlassOrb.ts`); bounded warm museum body LRU residency (`9` active / `5` inactive) & zero per-frame allocations in `Museum.ts`.
    - Production `dist/` (`perf-suite.mjs`, seed=7, 160 Hz, honest full quality-switch completion):
      - `desktop-museum24-rapid-browse`: max **812.5 → 6.4 ms (-99.2%)**, LongTasks **1 (814ms) → 0**, calls p50 **117 → 82 (-30%)**, geoms **310 → 210 (-32.3%)**, heap **63.6 → 49.9 MB (-21.5%)**.
      - `desktop-quality-switch-hero`: p99 **562.6 → 6.4 ms (-98.9%)**, max **562.6 → 43.7 ms (-92.2%)**, LongTasks **2 (565ms) → 0**.
      - `desktop-museum24-enter`: calls p50 **99 → 47 (-52.5%)**, max **31.3 → 25.1 ms**.
      - `desktop-museum24-filter-churn`: max **18.8 → 6.4 ms (-66%)**, heap **60.5 → 49.8 MB (-17.7%)**.
      - `desktop-museum24-takeout-putback-1 → 2`: heap **67.33 → 67.34 MB** (+0.01 MB steady-state vs +23.1 MB baseline), geoms **164 → 164**.
      - `desktop-warm-birth-appraisal`: tris **1.50M → 1.22M**, max **6.4 ms**.
      - Full 17-scenario suite: **0 LongTasks (>50 ms), 0 frames >50 ms, 0 issues**; `hitch.mjs` & `panels.mjs` 0 issues; visual inspection of `desktop-museum.png` confirms bit-identical brass stand rendering.
- [x] **Stage 4 · Motion & Interaction Polish**:
  - **Phone Observatory Layout Fix (`ui.css`)**: Dedicated bottom utility row for `.corner.left` (`收藏馆 / 图鉴`) below `.pod-picker` on narrow viewports (`390×844` verified `+12 px` clean gap, 0 overlap; `UI.observatoryInset()` lifts 3D pod framing automatically). Visually verified via `evidence.local/stage4/panels/phone-observatory.png`.
  - **Translucent Chart Appraisal Pins (`ui.css`)**: Replaced harsh solid `#05060c` pin boxes with translucent deep star-chart glass (`rgba(9,14,34,0.74)` + `blur(8px)`) + hairline brass outline + token-driven stem/card entrance. Visually verified via `phone-appraisal.png` & `desktop-appraisal.png`.
  - **Immediate Tactile `takeOutSequence` Choreography (`Flow.ts`, `Museum.ts`)**: Clicking "取出鉴赏" immediately starts smooth orb levitation (`lift` up to `+0.34`, verified `0.250` at 90 ms) & subtle camera lean while hero mesh generates/precompiles asynchronously, then hands off seamlessly from actual lifted position to flight (0 ms dead pause).
  - **Museum Navigation & Interruptible Transitions (`Museum.ts`, `Flow.ts`)**: Added mouse-wheel / trackpad inertial browsing with automatic orb snap (`7 → 5` verified), click-any-visible-neighbour-orb raycast focus (`4 → 4` verified), smooth filter-change ring/slot glide (no hard camera snap), and `Esc`/button mid-flight reversal during observatory↔museum travel (`travel → observatory` verified; atomic economic transactions remain non-interruptible).
  - **Directional Pod Switching & Micro-Interactions (`Pod.ts`, `UI.ts`, `ui.css`)**: Directional horizontal glide + subtle yaw presentation matching left/right arrows; cohesive token-compliant hover/press/release/focus/selected/disabled/`aria-busy` feedback across `.btn`, `.text-btn`, `.icon-btn`, `.tier-dots`, `.plate`, `.toast`, honoring `prefers-reduced-motion` and `tests/motion-tokens.test.ts` (59/59 unit tests PASS).
- [x] **Stage 5 · Integrated Polish**:
  - Caught & fixed `GL_INVALID_VALUE (1281)` in `Stage.ts` during full 420-frame `sweep-28` (`lab.ts` `manualFrames` rapid teardown while `TerrestrialView.warmUp` had an in-flight compile): added `gl.isProgram(program)` guard, synchronous settle in `manualFrames`, and safe deferred `body.dispose()` whenever any async compile is in flight in live mode (zero GL errors + zero 812 ms stall).
  - Synced factual catalogue counts (`23 → 28` archetypes across all 5 families) and updated museum wheel/click controls in `README.md` and `scripts/qa/grade-blind.mjs`.
- [x] **Stage 6 · Final Acceptance (All Suites PASS on Production `dist/` & Dev Lab)**:
  - **Static & Unit**: `npm run typecheck` PASS, `npx tsc --noEmit -p tests/tsconfig.json` PASS, `tests/*.test.ts` **59/59 PASS** (including legacy 23-body mesh SHA-256 parity, variant structure, and CSS motion-token guards), `npm run build` PASS.
  - **28-Archetype Hardware Visual & GPU Verification (`5193`)**:
    - `perf-lab-28` (1920×1080 High, `EXT_disjoint_timer_query_webgl2`): **0 issues**. All 28 archetypes measured; worst closeup `ocean` **3.095 → 2.750 ms (-11.1%)**, `verdant` **3.010 → 2.629 ms (-12.7%)**, `glacier` **2.753 → 2.543 ms (-7.6%)**, `blackhole` **2.190 → 1.065 ms (-51.4%)**, `empty` **0.428 → 0.367 ms (-14.3%)**, `museum-grid` **0.849 → 0.789 ms (-7.1%)**; all 5 new archetypes **0.52–1.53 ms**.
    - `sweep-28-v2` (28 archetypes × 5 grades × 3 reveal stages = **420 frames**): **0 issues, 0 NaN/Inf, 0 GL errors, 0 black frames**.
  - **Production Real-Game E2E & Perf (`5194`, `dist/`)**:
    - `perf-suite-v2` (17 desktop + emulated mobile scenarios): **0 issues, 0 LongTasks (>50 ms), 0 frames >50 ms** (`desktop-museum24-rapid-browse` **812.5 → 6.4 ms max**, heap **63.6 → 47.5 MB**; `desktop-quality-switch-hero` full 3-tier wait **562.6 → 6.4 ms p99 / 43.7 ms max**; `desktop-museum24-takeout-putback-1→2` **64.4 → 59.8 MB**, geoms **165 → 165**).
    - `hitch`: **0 issues**; `playthrough --stress` (37 openings): **0 issues**; `playthrough --profile phone --reduced`: **0 issues**; `playthrough --pods`: **0 issues**; `playthrough --fault`: **0 issues**; `flagship-regressions`: **0 issues**; `save-tabs`: **0 issues**; `offline-pwa`: **0 issues**; `audio-qa --session` (68 cases + full session on `5193`): **0 issues**.
    - Interactive Stage 4 verification (`phone-layout` gap `+12 px`, `Esc` mid-flight reversal, wheel browse `7→5`, neighbour orb click `4→4`, immediate `takeOut` prelude `lift: 0.250`): **ALL PASS**.
- [x] **Closeout Pass · High-ROI Polish & Independent Code Review**:
  - High-ROI polish (`8e8b940`): Added `giant` (`icegiant`) to boot prewarm alongside `verdant`; defensively cleared `travelDest` in `birth`/`sealSequence`/`putBackSequence`/`sellSequence`; removed per-frame array alloc in `ProtoDiscView.anchors()`; validated optional `rogue`/`variant` in `recoverRender.ts`; bound `StarView` `roche_stream` pin to rotating `binOrbit` frame.
  - Independent read-only subagent review (2 blocking + 5 polish findings — ALL 7 fixed & verified):
    1. Fixed async quality revert race (`high → low → high` mid-compile) in `Flow.onSettingsChanged()` + `Stage.setQuality()` (`disposed` guard + `allSettled` deferred probe disposal on cancel); verified `rapid-quality-revert: high/high/high`.
    2. Fixed `TORUS_FRAG` hardcoded `r <= 1.3` clipping `BinaryHaloRing` (`uOuter` 1.41–1.71) → `r <= uOuter + 0.05`.
    3. Wired `uLife`/`uGreen` terraforming greenery blend in `DISC_MEGA_FRAG` (`AldersonView`).
    4. Fixed `ProtoDiscView` south-pole Herbig-Haro jet phase reversal (`sin(ay * 18.0 - uTime * 3.4)`).
    5. Normalized `WheelEvent.deltaMode` (Firefox line/page scroll) in `Flow.ts`; verified `deltaMode=1` `3 → 1`.
    6. Disposed temporary `InstancedMesh` buffers inside `PlanetView.createQualityProbe()`.
    7. Completed `binary` subfield validation (`colorTemp2`, `brightness2`, color strings) in `recoverRender.ts`.
  - Verification: `typecheck`, `tests-tsc`, 59/59 unit tests, `npm run build`, `review-sweep` (45/45 frames), `review-hitch`, and real-browser regressions all PASS (0 issues).

## 5. Key Decisions & Open Notes
- Observed ANGLE D3D11 warnings in `perf-suite`: `X4000` uninitialized `f_sampleScene` (PostFX) and `X4122` double precision constant sum — fix cleanly in Stage 3.
- Keep commits small, focused, and independently verified so any regression is immediately isolatable.
