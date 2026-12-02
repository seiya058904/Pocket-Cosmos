# Pocket Cosmos — Architecture and workstream contract

Read `docs/DESIGN.md` first. Research notes on the upstream code are in `docs/research/`.

## Stack

TypeScript (strict) + Three.js r186 + Vite 8, pure front end, WebGL2, local saves. No new npm
dependencies. Node 24 runs `.ts` directly (type stripping) for scripts and simulations.

```
npm run dev        # Vite dev server (the lab is at /lab.html)
npm run typecheck  # tsc --noEmit — must stay clean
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
| `AudioKit` | `src/audio/` (until then `SilentAudio` in `src/stage/interim.ts`) | synthesized music and sound |

`Flow` (`src/stage/Flow.ts`) owns the states (observatory → birth → appraisal → seal/sell →
museum → inspect) and builds every transition as a scrubbable `Timeline`
(`src/stage/Timeline.ts`: tweens, one-shot events, per-frame callbacks and gates that wait for a
body to finish generating). The camera is either free (`GlobeControls`) or scripted through the
`CameraDirector` (`src/stage/CameraDirector.ts`: orbit/fly blends, follow shots, idle drift,
shake). The museum ring lives in `src/stage/Museum.ts` (layout, browsing with inertia, live
bodies only near the focus). `ScanRing.ts` draws the appraisal scanner.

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

No first-frame stalls: anything drawn for the first time mid-sequence is compiled off screen
first with `stage.precompile(objects)` (hero bodies before ignition, museum specimens before they
appear, and the dust, pod, glass orbs and scanner while the loader is up).

## Rendering pipeline (`src/render/PostFX.ts`, lead)

1. Main scene → MSAA HDR target with depth (camera layers exclude `GLASS_LAYER` = 3).
2. Atmosphere pass: up to 4 atmospheres from `BodyView.atmosphere()`, far to near.
3. Glass pass (only when glass is visible): the scene is copied, then `GLASS_LAYER` objects are
   drawn on top. Glass materials get `postFX.glassUniforms`: `tScene` (HDR scene behind the
   glass), `tDepth` (scene depth for manual occlusion), `uResolution`.
4. Bloom, then grade + tone mapping + transitions (`postFX.transition`: fade, flash, zoomBlur,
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

## Verifying visual work (lab)

Start the dev server (`npx vite --port <your port> --strictPort --host 127.0.0.1`) and open
`/lab.html?arch=<id>&seed=<n>&grade=<0-4>&reveal=<0..1>&scale=<s>&ui=0`, or
`/lab.html?grid=<id,id,…>&seeds=<n,n,…>` for several bodies. Automation: `window.__lab` exposes
`ready`, `load(arch, seed, grade)`, `grid(archs, seeds, grade)`, `setReveal(t)`,
`setScale(s)`, `frameMs()`, `views()`, `current()`.

The checked-in QA scripts resolve Playwright through `PLAYWRIGHT_CORE` or a local runtime.
`frames=manual` stops the lab before its first scripted frame, and `role=museum` constructs a
single specimen in low quality with containment enabled. Capture several seeds and grades,
including a side-lit close-up and a mixed museum grid, with `scripts/qa/shoot-lab.mjs`.

Terrestrial rendering samples the same seeded height field that builds the mesh. Optional relief
parameters default to zero, preserving legacy geometry and appraisal. `TerrainService` transfers
RG16F faces at 512² for ordinary heroes, 256² for low-quality heroes and 128² for museum specimens.
Boundary texel centers share the physical cube edges and corners. The shader maps projected face
coordinates inward by `(N-1)/N`. A view owns and disposes its cube texture. The tiled material
array is shared for the session and supports prewarming and lazy creation. Flat-shaded specimens
keep their mesh-normal and shoreline path.
