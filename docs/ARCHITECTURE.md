# Pocket Cosmos — Architecture and workstream contract

Read `docs/DESIGN.md` first. Research notes on the upstream code are in `docs/research/`.

## Stack

TypeScript (strict) + Three.js r186 + Vite 8, pure front end, WebGL2, local saves. No new npm
dependencies. Node 24 runs `.ts` directly (type stripping) for scripts and simulations.

```
npm run dev                                                    # Vite dev server (the lab is at /lab.html)
npm run typecheck                                              # tsc --noEmit — must stay clean
npx tsc --noEmit -p tests/tsconfig.json                        # test suite typecheck
node --import ./scripts/register-ts.mjs --test "tests/*.test.ts"
npm run build
```

## Layout and ownership

| Path | What | Owner |
|---|---|---|
| `src/core/`, `src/planet/`, `src/render/` | Tiny Planet's generator and renderer (upstream-derived, see NOTICE.md) | terrestrial workstream (PlanetView, materials, props, generator); `PostFX.ts` is owned by the lead |
| `src/bodies/BodyView.ts` | the body contract | lead |
| `src/bodies/terrestrial/` | terrestrial family (archetypes, traits, view, measure) | terrestrial |
| `src/bodies/giant/`, `src/bodies/star/` | giant and star families | giants & stars |
| `src/bodies/structure/`, `src/bodies/anomaly/` | megastructures and anomalies | structures & anomalies |
| `src/cosmos/` | spec types, archetype registry (lead); roll, names, traits glue, appraisal, economy (game systems) | lead + game systems |
| `src/save/` | save store | game systems |
| `src/fx/` | pod, stardust particles, glass orb, other effect objects | effects |
| `src/audio/` | audio engine, synth patches, music | audio |
| `src/stage/` | renderer/loop (`Stage.ts`), camera director, sequences, museum | lead |
| `src/explore/` | surface flight, orbital recon, scout craft, flight input (original Pocket Cosmos code; reuses only existing upstream hooks such as `sampleSurface` and `PlanetView.setCloudNearFade` / `terrainInfo` / `spin` — do not copy upstream `src/game/*` or `src/ui/*`) | lead |
| `src/ui/` | HUD and screens | lead |
| `src/lab/`, `lab.html` | dev harness | lead (others may add query options) |

Only edit files you own. If you need a change elsewhere, make the smallest additive change,
and describe it in your final report. Never reformat files you don't own.

## How the game runs

`src/main.ts` builds the `Stage` (renderer, camera, post chain, frame loop), the `UI` (DOM
chrome) and the `Flow` (the controller), and plugs three kits into the flow
(`src/stage/kits.ts`):

| Kit | Implementation | What it does |
|---|---|---|
| `GameKit` | `src/cosmos/gameKit.ts` (`GameSystemsKit`) | wallet, pods, rolls, appraisal, museum, codex, save |
| `FxKit` | `src/stage/fxKit.ts` | pod, stardust, glass orbs and stands (`src/fx/`) |
| `AudioKit` | `src/audio/audioKit.ts` (silent fallback in `src/stage/interim.ts`) | synthesized music and sound |

`Flow` (`src/stage/Flow.ts`) owns the states (observatory → birth → appraisal → seal/sell →
museum → inspect → explore) and builds every transition as a scrubbable `Timeline`
(`src/stage/Timeline.ts`: tweens, one-shot events, per-frame callbacks and gates that wait for a
body to finish generating). The camera is either free (`GlobeControls`, with non-accumulating
close-up horizon tilt via `Stage.closeUpHorizonTilt` and terrain-safe `minDistance`), scripted
through the `CameraDirector` (`src/stage/CameraDirector.ts`: orbit/fly blends, follow shots, idle
drift, shake), or driven by an active `ExploreSession`. Pure viewing (`H`, `Esc`-first exit
hierarchy) and zero-jump PNG snapshots (`P`) work across `appraisal`, `inspect`, and `explore`.
The museum ring lives in `src/stage/Museum.ts` (layout, browsing with inertia, live bodies only
near the focus). `ScanRing.ts` draws the appraisal scanner.

Testing tips: the dev server reloads whenever a file changes, which breaks long automated runs.
Use `node scripts/qa/serve.mjs --port 5173` for a frozen loopback server, and restart it
to pick up changes. See [Local browser QA](../scripts/qa/README.md) for isolated profiles,
fixed-frame captures, timer queries, and production offline verification.

## The body contract (`src/bodies/BodyView.ts`)

- A view renders one body around its `root`. The stage positions `root`; the view never scales
  `root` itself — `setScale(s)` must make it render correctly at any uniform scale and any
  position, with several bodies on screen at once (the museum shows many).
- Body units: nominal radius 1 at scale 1. `extent` = visible radius incl. rings/corona/disc.
- `setReveal(t)` scrubs the birth: 0 = not formed, 1 = finished. It must be a pure function of
  `t` (scrubbed backwards too) and look intentional at every `t`.
- Lighting: a single key light; `setSunDirection(dir)` gives the world-space direction.
- `atmosphere()` returns parameters for the post-process scattering pass (world units, already
  scaled) or null. Up to 4 atmospheres are composited per frame.
- `anchors()` returns body-local points of interest for appraisal pins.
- `dispose()` frees every GPU resource it created (geometries, materials, textures, targets).
- Optional `setContainment(radius | null)`: when sealed in a glass orb, keep moons, discs and
  debris within `radius` body units (the flow animates it while the glass forms).
- The flow keeps `root.visible = false` until the stardust collapses, then plays
  `setReveal(0 → 1)` over ~4–6 s; selling plays `setReveal(1 → 0)` over ~2.6 s.

## Families (`src/cosmos/archetypes.ts`)

Each family exports a default `FamilyModule` from `src/bodies/<family>/family.ts`:

- `archetypes`: `ArchetypeDef[]` with `gradeWeights` and a deterministic
  `build(seed, grade) → { render, traits, civ }`. `render` is JSON-serialisable and fully
  resolved: saved bodies are rebuilt from it, never re-randomised.
- `traits`: `TraitDef[]` (id, 2–4 character Chinese name, short description, value multiplier).
  Every trait a build returns must be visibly present.
- `createView(spec, { quality, role })`: `role: 'hero'` gets full quality and shadows;
  `'museum'` must be light (low octaves, no shadow maps, small meshes).
- `measure(spec) → BodyFeatures`: deterministic, quality-independent, must also run in Node.
- Optional `prepare()`: build shared resources (e.g. the anomalies' noise volume) once while the
  loader is up, so the family's first body doesn't hitch mid-animation.

Families are loaded with dynamic `import()` so one broken family can't take down the others.

Use `stage.precompile` before a reveal or a case reaches the camera. The loader prepares the pod, glass, scanner, dust, scout and post passes. The reveal compiles its actual specimen while the terrain workers generate geometry. A returning visitor may also have the first two cases in flight. Driver compilation, resource uploads and the browser compositor can still stall a frame. See [V5 measurements](V5.md).

`Museum` maps IDs to a sliding window along a fixed-radius arc. Keep at most nine ordinary cases active or five warm while away. Detached cases need a stable slot until the handover. Limit concurrent loads to two and discard cancelled results. `museumIndex.ts` sorts a transient search result and jumps by identity. Never reorder the saved collection for display.

## Rendering pipeline (`src/render/PostFX.ts`, lead)

1. Main scene → MSAA HDR target with depth (camera layers exclude `GLASS_LAYER` = 3).
2. Atmosphere pass: up to 4 atmospheres from `BodyView.atmosphere()`, far to near.
3. Glass pass (only when glass is visible): the scene is copied, then `GLASS_LAYER` objects are
   drawn on top. Glass materials get `postFX.glassUniforms`: `tScene` (HDR scene behind the
   glass), `tDepth` (scene depth for manual occlusion), `uResolution`.
4. Multi-resolution bloom (`Bloom.ts`), then grade + tone mapping + transitions (`postFX.transition`: fade, flash, zoomBlur,
   aberration) to the screen.

Scene materials output linear HDR (bloom picks up values > ~1). Materials that include
`<tonemapping_fragment>` are fine: tone mapping only applies when rendering to the screen.

## Conventions

- Determinism: use `Rng`/`mixSeed` from `src/core/rng.ts`; never `Math.random()` in generation.
- Allocation: no per-frame allocations in `update()`; reuse temporaries.
- Shaders: GLSL ES 3.0 via Three's ShaderMaterial; keep loops bounded by constants or defines.
- Quality: honour `QualityLevel` ('low' | 'medium' | 'high'); museum role ≈ low.
- UI copy is Simplified Chinese, short (labels 2–4 characters).
- Comments explain intent, not mechanics. Files that adapt upstream code say so at the top.

## Exploration flight (`src/explore/`)

Exploration adapts across all 34 archetypes and five families using three flight controllers sharing
`ScoutCraft.ts` (ivory-ceramic & brushed-brass skiff with pooled, distance-interpolated HDR ion
contrails) and `ExploreInput.ts` (keyboard, mouse, floating touch thumbstick, and gamepad):

- **Terrestrial surface flight (`SurfaceFlight.ts`, `SurfaceSampler.ts`)**: great-circle spherical
  physics (`advanceGreatCircle`) with one ground and three forward samples, a `6×24×24` cube-map prop ceiling
  grid, landmark spawn/proximity callouts, chase/cockpit cameras, log-space orbital dive, and
  `昼光/晨昏` lighting toggle. `Flow` tracks `exploreDiveProgress` so mid-dive `Esc` cancellation
  reverses cleanly back to orbit.
  `SurfaceGuide` can choose a path to a landmark. Manual steering disengages guidance.
- **Habitat interior (`HabitatFlight.ts`)** follows a rotating reference frame. Split the transfer at the aft collar so the return path also clears the spokes after an interrupted approach.
- **Orbital recon (`OrbitalFlight.ts`)** uses bespoke `orbitalEnvelopeFor()` safety
  envelopes for the other 22 giants, stars, megastructures and anomalies, equatorial ring/disc plane
  guards, geometrically invariant `limbDip` chase/cockpit framing, `BodyView.anchors()` proximity
  callouts, astronomical distance units (`km` / `万 km` / `AU` / `ly`), and a `lightSupported`
  guard that disables key-light toggling on self-luminous bodies.

One shared `ScoutCraft` is compiled with the pod at startup. A session detaches
it after the last return frame. Flow disposes it at shutdown. The terrain
worker transfers the hero's triangle index alongside the mesh. Keep the
index in the runtime cache only. Neither save data nor terrain hashes include it.

`Flow` owns the approach, pilot and return phases. `FlightCamera` in
`cameraArc.ts` transports the launch frame along a fixed arc and follows
the moving craft. The visible limb bounds pitch. The flight owns lens
changes while Stage composes the remaining UI inset. The surface approach
takes 2.15 s and orbital approach 1.9 s before accessibility or quick-show
adjustments. The pilot and HUD start at 86% of the timeline. Escape also
works before that point, including the museum lift while the hero loads.
Release snapshots position, quaternion, FOV and near plane. The return path
uses the current layout's distance and bypasses the second inspection move.
See the [interaction matrix](INTERACTION.md) for input and focus ownership.

`BodyView.orbitalPlane()` supplies the rendered disc normal at entry. The HUD
reports heading clockwise from local north and ship-relative directions to
terrain landmarks and moving appraisal anchors. Three.js batches fixed skiff parts by material while the rotating
gimbal remains separate. The sightlines, advected eyewalls and submerged banks depend on
the existing specimen data and never enter its serialized specification.

## Verifying visual work (lab)

Start the dev server (`npx vite --port <your port> --strictPort --host 127.0.0.1`) and open
`/lab.html?arch=<id>&seed=<n>&grade=<0-4>&reveal=<0..1>&scale=<s>&ui=0`, or
`/lab.html?grid=<id,id,…>&seeds=<n,n,…>` for several bodies. Automation: `window.__lab` exposes
`ready`, `load(arch, seed, grade)`, `grid(archs, seeds, grade)`, `setReveal(t)`,
`setScale(s)`, `frameMs()`, `views()`, `current()`.

The checked-in QA scripts resolve Playwright through `PLAYWRIGHT_CORE` or a local runtime.
`frames=manual` stops the lab before its first scripted frame, and `role=museum` constructs a
single specimen in low quality with containment enabled. Capture several seeds and grades,
including a side-lit close-up and a mixed museum grid, with `scripts/qa/shoot-lab.mjs`. For
production bundle checks (frame timing, offline PWA, and GPU resource flatness across repeated
`museum ↔ explore ↔ inspect` cycles), serve `dist/` with `node scripts/qa/serve.mjs --mode preview`.

### Near-ground rendering & regression guards

- **Height field & micro-relief**: terrestrial rendering samples the same seeded height field that
  builds the mesh. Optional relief parameters default to zero, preserving legacy geometry and
  appraisal. `TerrainService` transfers RG16F faces at 512² for ordinary heroes, 256² for
  low-quality heroes and 128² for museum specimens; boundary texel centers share physical cube
  edges and corners, mapped inward by `(N-1)/N`. Views own and dispose their cube texture. Close-up
  grain uses the session-wide `256² × 5` tileable `uMicroTerrain` array (`acquireTerrainMicroTexture`).
  Keep the high-frequency tap in `terrain.ts` (`materialGrain`) gated behind `boost > 0.32` and
  avoid extra `snoise` evaluations under `HEIGHT_FIELD`, which otherwise trigger heavy shader
  compile stalls on quality switches. Flat-shaded specimens keep their mesh-normal and shoreline
  path.
- **Close-up clouds & giants**: `clouds.ts` renders `DoubleSide` with underside illumination,
  restrained grazing `uIridescence`, and dynamic `uNearFade` driven by
  `PlanetView.setCloudNearFade` during surface flight so low-altitude clouds mist away smoothly
  instead of clipping. `GiantView` boosts close-up zonal micro-detail via `uDetailBoost`.
- **Mechanical test guards**: keep all unit suites green (`tests/*.test.ts`), especially
  `tests/body-spec.test.ts` (bit-for-bit `tests/fixtures/legacy-bodies.json` parity for 23 legacy
  specs + mesh SHA-256), `tests/explore.test.ts` (1,000-step geodesic orthonormality,
  `SurfaceSampler`, and all 18 `orbitalEnvelopeFor` envelopes), `tests/motion-tokens.test.ts`,
  `tests/variant-structure.test.ts`, `tests/terrain.test.ts`, and `tests/save.test.ts`.
