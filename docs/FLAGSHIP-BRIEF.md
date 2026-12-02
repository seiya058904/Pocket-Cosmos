# Pocket Cosmos — flagship iteration: shared brief for every workstream

Project: `D:/xia zai/AI project/Project in Iteration/Pocket cosmos` (TypeScript strict + Three.js r186 + Vite 8).
Read first: `docs/DESIGN.md`, `docs/ARCHITECTURE.md`, `docs/STATUS.md` (and `docs/FX.md` / `docs/research/` when relevant).
See [HANDOFF.md](HANDOFF.md) for the implementation checkpoint and the original approved brief.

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
- Work in your assigned worktree and edit only the files you own. Coordinate shared files with the lead.
  `Flow.ts` and `Museum.ts` each have one writer per batch.
- Do NOT run git commands that change state (no commit, checkout, stash, reset). The lead commits.
- No new npm dependencies. No `Math.random()` in generation (use `Rng`/`mixSeed`, `src/core/rng.ts`).
- Save compatibility: specs already saved must still build, render and `measure()` to the same values.
  New structural render params are OPTIONAL fields; missing ⇒ the old structure. Shader-level upgrades
  apply to every body (old ones included). Archetype IDs and trait IDs are never removed.
- Contracts in `docs/ARCHITECTURE.md`: `setReveal(t)` pure in t and good-looking at every t;
  `setScale`, `setContainment`, `dispose()` frees everything; no per-frame allocations; museum role light.
- Perf budgets (1080p, this machine, GPU): giant/star hero < 1.5 ms; structure hero ≤ ~0.9 ms;
  anomaly hero ≤ 3 ms (≤ 4.5 ms extreme close-up); museum grid of 12 ≤ 3 ms; terrestrial hero ≤ baseline +15 %.
  Run GPU screenshots and performance measurements in the serialized GPU queue.
- Keep `npm run typecheck` clean for your files. Tests: `node --import ./scripts/register-ts.mjs --test "tests/*.test.ts"`.
- Comments explain intent. UI copy is Simplified Chinese, short.

## Tooling
- Use `node scripts/qa/serve.mjs --port 5173` with your assigned port, and restart after edits.
- Follow the [local browser QA](../scripts/qa/README.md) instructions for `PLAYWRIGHT_CORE`, captures,
  stress, audio, offline verification and hardware timer queries. Compare with a frozen baseline and
  the upstream research notes when reference assets are missing.

## Work in shippable increments (budget is limited — the run may be stopped at any time)
- Order your work by visible impact. Finish one improvement fully (typecheck clean, screenshots checked)
  before starting the next; never leave a file half-edited or broken between steps.
- After each finished increment, append 2–4 lines to `scratchpad/work/<letter>/PROGRESS.md`: what is done,
  which files, what is next. If you are stopped, this file is the hand-off.
- GPU timing: `await window.__lab.bench(60)` in lab.html returns `{ ms, gpuMs }` (median timer-query GPU ms).

## Report (final message)
Concise: what changed (files), before/after contact-sheet paths, GPU ms before/after, checks run, any
change outside your folders, open issues and what you'd do next. Keep it factual.
