# Pocket Cosmos — flagship iteration: shared brief for every workstream

Project: `D:/xia zai/AI project/Project in Iteration/Pocket cosmos` (TypeScript strict + Three.js r186 + Vite 8).
Read first: `docs/DESIGN.md`, `docs/ARCHITECTURE.md`, `docs/STATUS.md` (and `docs/FX.md` / `docs/research/` when relevant).
Full plan: `C:/Users/lenovo/.claude/plans/ui-ios-sub-agents-drifting-magpie-of-841e738f-1895-4f97-a4ee-5fd85cb81d8b.md`.

## Goal of this round
Not features: a quality leap. Bodies must clearly surpass upstream Tiny Planet in taste, material, detail,
light, layering and variety; UI motion must reach the bar of a mature iOS app; no performance regression.

## Art direction — "miniature cosmos specimens"
Keep upstream's toy-diorama charm (chunky relief, low-poly props, puffy clouds) and add museum-piece
material truth and considered light. One material language per family, unified by one light/tone system:
- terrestrial: hand-made miniature + per-pixel detail
- giants: fluid marbling · stars: plasma · structures: precision craft (jewellery / horology) · anomalies: optical wonders
Variety must come from structure, form, material and ecology — not only palette/params. Every variant
inside an archetype must differ in at least one structural or material way. Every trait stays clearly visible.
Avoid: muddy darks, flat featureless balls, candy saturation, aliasing/shimmer at museum size, noise that
reads as "procedural soup". Look at every screenshot critically at several seeds and grades, at hero
close-up, hero framing and museum size, and iterate until it is beautiful — not merely working.

## Hard rules
- Edit only the files you own (listed in your task). Need something elsewhere? Make the smallest additive
  change and list it in your report. Never reformat files you don't own. Other agents edit other folders
  of the same working tree at the same time.
- Do NOT run git commands that change state (no commit, checkout, stash, reset). The lead commits.
- No new npm dependencies. No `Math.random()` in generation (use `Rng`/`mixSeed`, `src/core/rng.ts`).
- Save compatibility: specs already saved must still build, render and `measure()` to the same values.
  New structural render params are OPTIONAL fields; missing ⇒ the old structure. Shader-level upgrades
  apply to every body (old ones included). Archetype IDs and trait IDs are never removed.
- Contracts in `docs/ARCHITECTURE.md`: `setReveal(t)` pure in t and good-looking at every t;
  `setScale`, `setContainment`, `dispose()` frees everything; no per-frame allocations; museum role light.
- Perf budgets (1080p, this machine, GPU): giant/star hero < 1.5 ms; structure hero ≤ ~0.9 ms;
  anomaly hero ≤ 3 ms (≤ 4.5 ms extreme close-up); museum grid of 12 ≤ 3 ms; terrestrial hero ≤ baseline +15 %.
  Several agents share the GPU, so your numbers are indicative; the perf/QA agents measure serially.
- Keep `npm run typecheck` clean for your files. Tests: `node --import ./scripts/register-ts.mjs --test "tests/*.test.ts"`.
- Comments explain intent. UI copy is Simplified Chinese, short.

## Tooling
- Start YOUR OWN frozen dev server on your assigned port (don't use 5199, the lead's):
  write a config like `scratchpad/testserver/vite.test.config.mjs` with your port, run
  `node node_modules/vite/bin/vite.js --config <your config>` in the background; restart it to pick up changes.
- Screenshots: `node scratchpad/tools/shoot-lab.mjs <outDir> <port> "arch=ocean&seed=3&grade=2" ...`
  (lab options: `arch, seed, grade, reveal, scale, q=low|medium|high, ui=0`, or `grid=a,b&seeds=1,2`).
  `scratchpad/tools/contact.mjs <out.png> <cols> <w> <h> <imgs...>` builds a contact sheet.
  Other ready scripts in `scratchpad/tools/` (perf-lab, sweep-all, seq-frames, stress, playthrough, panels, hitch…):
  read before use; most take a port argument or have 5199 hard-coded — copy and adapt into your own folder.
- Baseline shots of all 23 archetypes × 4 seeds: `scratchpad/shots/base/`. Upstream reference shots:
  `C:/Users/lenovo/AppData/Local/Temp/claude/11ef2edca5f5881f/2302ddfd-ea07-4569-90d1-67a71daeb291/scratchpad/shots/upstream/`
  (upstream clone next to it in `upstream/Tinyplanet`).
- Put your outputs under `scratchpad/work/<your-agent-letter>/`.
- Headless Chromium with real GPU: `--use-angle=d3d11 --enable-gpu --ignore-gpu-blocklist` (see ARCHITECTURE).

## Work in shippable increments (budget is limited — the run may be stopped at any time)
- Order your work by visible impact. Finish one improvement fully (typecheck clean, screenshots checked)
  before starting the next; never leave a file half-edited or broken between steps.
- After each finished increment, append 2–4 lines to `scratchpad/work/<letter>/PROGRESS.md`: what is done,
  which files, what is next. If you are stopped, this file is the hand-off.
- GPU timing: `await window.__lab.bench(60)` in lab.html returns `{ ms, gpuMs }` (median timer-query GPU ms).

## Report (final message)
Concise: what changed (files), before/after contact-sheet paths, GPU ms before/after, checks run, any
change outside your folders, open issues and what you'd do next. Keep it factual.
