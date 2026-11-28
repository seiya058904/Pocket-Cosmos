# Status and hand-off

Where the project stands, so a new session can pick up without re-reading history. Update it at
each milestone. Read `DESIGN.md` and `ARCHITECTURE.md` first.

## Done

- Upstream study (`docs/research/`), license check (`NOTICE.md`: private, local use only).
- Terrestrial family (9 archetypes, traits, civilisation overlay, formation time-lapse), pods,
  stardust and glass orbs (`docs/FX.md`), game systems, saves and economy simulation
  (`docs/GAME-SYSTEMS.md`), flow controller, museum, codex, UI.
- Gas giants and stars (`src/bodies/giant/`, `src/bodies/star/`): NaN sweeps clean (≈ 25k
  frames), containment, museum role, living photospheres; every hero body < 1.5 ms GPU.
- Megastructures (`src/bodies/structure/`): Dyson swarm / lattice / shell and ringworld around a
  composed `StarView`; 9 traits; hero ≤ ~0.9 ms GPU over an empty frame at 1080p.
- Anomalies (`src/bodies/anomaly/`): ray-marched black hole (lensing, Doppler disc, jets,
  companion, quasar and wormhole variants), shattered world (Voronoi chunks, molten or crystal
  core), ray-marched stellar nursery; 16 traits. Hero ≈ 0.2–3 ms GPU at 1080p (≈ 4.5 ms in an
  extreme close-up of the ray-marched ones); a museum grid of 12 ≈ 2.8 ms.
- Audio (`src/audio/`, `docs/AUDIO.md`): fully synthesized, wired in `src/main.ts`; the flow
  calls `hurry`, `setTimeScale`, `orbFocus`, `unlockFanfare`, `milestone`, `notify`.
- Lead polish (2026-11-28): radial ignition flash (孤品: a prismatic ring and chromatic fringe);
  the world forms in close-up and the camera eases back for rings/moons; the dust disc is framed
  for itself; room for the title card; the label's name arrives with the card; the seal contracts
  the sealed world into a specimen before the flight; selling ends with the remains collapsing
  into a spark (no pop); the pod re-forms while the camera rises from the museum; an opening
  glide into the observatory; museum specimens each get display-case lighting; no grey softbox
  slab inside orbs; no ghost atmospheres from hidden bodies; the dust keeps swirling while a
  birth waits for a body (first-time shader compiles take seconds); hints never cover the
  subject; the ecology dial reads 无 for bodies without ecology; phone layout of the museum bar;
  the codex head (关闭) stays pinned while the atlas scrolls.
- Integration of all five families (catalog, codex emblems and sections, 奇观 museum filter).
  Economy recalibrated with every family (`src/cosmos/calibration.ts`, provenance
  ×1 / 2.1 / 4.05 / 6.5): pod value/price 1.40 / 1.53 / 1.44 / 1.20; a seller reaches 奇点 at
  opening ≈ 41.
- Checks (2026-11-28): `npm run build` clean; 24/24 tests; birth/seal/sell frame captures of every
  new archetype in the real flow; museum and codex with the new families; see the QA log below.

## QA log (2026-11-28)

| Check | Result |
|---|---|
| Real-flow captures (`seq-frames`): black hole, Dyson, ringworld, nebula, shattered | birth → appraisal → seal/sell all read as intended |
| Museum with 9 mixed specimens, 奇观 filter, take-out inspection, codex | 0 errors |
| Batch sweep: 23 archetypes × 4 seeds × 5 grades × reveal 0.15/0.5/1 (1,380 frames) | 0 black/NaN frames, 0 errors |
| Stress: 25 openings of the new families + 12 mixed (hurried, sell/keep/museum) | 0 errors; textures and programs flat; heap ≈ 33 MB; geometry grows only with museum items |
| Hitches (real-time rAF gaps, cold browser profile) | first seal 380 ms → 17 ms; seals with anomalies in the museum 83 ms → ≤ 33 ms; first birth: dust/noise/audio main-thread spikes removed |
| Audio QA (`audioLab.runAll`, 68 cases) | clean (only `selftest.hardcut` flags clicks, by design) |

Fixes from this pass: off-screen precompile (`Stage.precompile`) for heroes, museum specimens and
the loader-time effects; the anomalies' noise volume stays for the session and is built behind
the loader (`FamilyModule.prepare`); audio buffers are prepared behind the loader at 48 kHz;
the Dyson 'ivory-rose' palette became garnet glass with a rose-gold sheen (the saturated pink
read as candy); pins and plaques are placed without per-frame allocations.

Known: on a cold browser profile the first appraisal still shows 2–4 GPU-side stalls of
70–130 ms (no main-thread work; Chrome compiles its own UI shaders once and caches them), and
creating the AudioContext inside the first gesture costs ~0.2–0.3 s in headless Chrome.

## Next (lead)

1. Optional polish: frame-time based quality fallback for weak GPUs (only manual 流畅/均衡/精致
   today).
2. Before sharing: confirm reuse permission with the Tiny Planet author (see `NOTICE.md`).

## Testing notes

- Automated runs need a frozen dev server (no HMR): a Vite config with
  `server: { hmr: false, watch: null }`, restarted to pick up changes.
- `window.__pc` exposes `stage`, `ui`, `flow`, `game` in the running game; `flow.debugState()`,
  `flow.hurry()`, `stage.manualFrames` + `stage.renderOnce(dt)` give deterministic frame stepping.
- To force a body in the real flow, wrap `window.__pc.game.game.openPod` and overwrite the
  returned pending spec with `catalog.archetype(id).build(seed, grade)` (the codex history keeps
  the original roll, so codex counts are not meaningful in such runs).
- `window.__lab` (lab.html) and `window.__fx` (fx-lab.html) drive single bodies and effects.
