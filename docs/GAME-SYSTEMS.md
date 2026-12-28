# Pocket Cosmos — Game systems

Pods, rolls, names, the appraisal, the economy, the game model and saves. Read `DESIGN.md` §2–§6
first. All code is framework-free TypeScript; everything but the browser glue also runs in Node.

| File | What |
|---|---|
| `src/cosmos/pods.ts` | pod tiers: price, unlock, grade odds, family/archetype biases, hidden luck meter (星运) |
| `src/cosmos/catalog.ts` | the loaded families/archetypes/traits (empty placeholder families are skipped) |
| `src/cosmos/roll.ts` | deterministic discovery roll: tier → grade → archetype → body → identity |
| `src/cosmos/names.ts` | Chinese names, catalogue codes, romanised designations |
| `src/cosmos/appraisal.ts` | features → attributes, resources, traits, value (with breakdown) |
| `src/cosmos/economy.ts` | grade values, provenance, attribute weights, rewards, starting state |
| `src/cosmos/calibration.ts` | generated per-family attribute centres (`--write-calibration`) |
| `src/cosmos/game.ts` | the `Game` model (wallet, pods, pending, museum, codex, rewards, stats, events) |
| `src/cosmos/gameKit.ts` | `GameSystemsKit`: the flow controller's `GameKit` (src/stage/kits.ts) on top of `Game` |
| `src/bodies/terrestrial/measure.ts` (+ `measureWorker.ts`) | canonical terrestrial measurement (worker in the browser, direct in Node) |
| `src/save/` | schema, migrations + repair, two-slot localStorage store, IndexedDB thumbnails |
| `scripts/sim/` | economy simulation; `scripts/register-ts.mjs` lets Node run the TS sources |
| `tests/` | `node --test` suites |

```
node --import ./scripts/register-ts.mjs --test "tests/*.test.ts"   # tests (~1 s)
npx tsc --noEmit -p tests/tsconfig.json                            # typecheck src + tests + sim
node scripts/sim/economy.ts --write-docs                           # re-run the simulation (tables below)
```

## The flow (UI usage)

The flow controller can use the adapter directly:

```ts
import { GameSystemsKit } from './cosmos/gameKit';

const kit = await GameSystemsKit.create();     // loads families + the local save, flushes on page hide
ui.setPods(kit.pods(), 0);                       // PodTierView[] (owned, unlocked, lockNote, affordable)
const spec = await kit.open(tier);               // null if locked/poor/pending (a notice explains why)
// … birth sequence with family.createView(spec) …
const view = await kit.appraise(spec);           // measures in a worker, stores the snapshot, AppraisalView
kit.collect();  /* or */  kit.sellPending();     // seal in an orb / dissolve into stardust
for (const n of kit.drainNotices()) ui.toast(n); // 深空探索舱已解锁 · 收藏 5 件 · 获得深空探索舱 ×2 …
```

After a reload, `kit.pending()` returns the undecided body (with its appraisal if it was already
taken) so the flow resumes it instead of rolling again.

Or the model itself, for finer control:

```ts
const game = new Game({ catalog: await loadCatalog(), store: new SaveStore() });
game.on('balance', ({ balance, delta, reason }) => …);           // also: pods, unlock, pending, collect,
                                                                  // sell, reward, claim, codex, rescue, warning, change
if (game.canOpen(1)) {
  const pending = game.openPod(1);                                // saved immediately (待处置)
  const appraisal = await measureAndAppraise(game.catalog, pending.spec, pending.tier);
  game.setAppraisal(appraisal);                                   // stored once, never recomputed
  if (keep) game.collect(); else game.sell();                     // both saved immediately
}
game.claimRewards();                                              // museum milestones, codex rewards
```

## API summary

**`Game`** (`src/cosmos/game.ts`)

- Queries: `balance`, `discovered` (exploration experience), `pending`, `museum` (newest first),
  `history` (every discovery, compact), `rewards` (claimable), `stats`, `persistent`, `warnings`,
  `item(id)`, `podsOwned(tier)`, `isUnlocked(tier)`, `podStatus(tier)` / `podStatuses()`,
  `canOpen(tier)`, `openBlocker(tier)` (`'pending' | 'locked' | 'poor' | 'no-archetypes' | …`),
  `museumValue()`, `codex()` (seen/total per archetype, trait and family), `getPref`/`setPref`.
- Actions: `buyPod(tier, n)`, `openPod(tier)` (owned pod first, else pays; owned pods open even
  before their tier unlocks), `setAppraisal(a)`, `collect()`, `sell()`, `sellFromMuseum(id)`,
  `claimRewards(id?)`, `exportSave()`, `importSave(text)`, `reset()`, `flush()`.
  Invalid actions throw `GameError` with a `code`.
- Soft-lock rescue is automatic: no pods, nothing pending, nothing to sell, no claimable reward
  and too poor for any unlocked pod → one free 近域 pod (`rescue` event).
- Amounts are integers; critical moments (open, appraise, collect, sell, claim, import, reset) are
  written immediately, everything else is autosaved (debounced 1.2 s).

**`appraise(spec, features, traitDefs, { tier })`** → `Appraisal` (`src/cosmos/appraisal.ts`)

- `scale` {className 袖珍/小型/中型/巨型/超巨, km, massEarths, temperatureK, text `袖珍 · 3,400 km`};
  `ecology`, `minerals`, `energy` {score 0–100, detail, terms}; `minerals.resources` (≤ 2 of
  铁 铜 钛 稀土 铂 晶石 冰晶 氦-3 重氢 奇异物质, only what the features show);
  `civilization` {stage 0–6, name 无…恒星, k 0.0–2.0}; `traits` {name, desc, valueMul, topic};
  `value` ✦; `breakdown` {base, provenance, factors (±% per attribute), traitMul, raw, total};
  `features` (the rounded snapshot it was computed from — re-appraising it gives the same result).
- Every attribute carries a `topic` (`scale`, `ecology`, `civilization`, `minerals`, `energy`,
  `trait`) for pinning on `BodyView.anchors()`. `appraisalRows(a)` gives the card rows in order;
  `valueExplanation(a)` the one-line breakdown (`珍品 ✦300 · 出处星海 ×4.05 · 生态 +6% · 星环 ×1.22`).
- `measureAndAppraise(catalog, spec, tier)` runs the family's `measure` (worker for terrestrial).

**Rolls and names** — `rollBody({ catalog, masterSeed, index, tier, pity, isNameTaken })` →
`{ spec, grade, pity, pityForced, luckBoost, … }`. Seed = `mixSeed(masterSeed, index)`, so a
reload or an imported backup replays the same body. `bodyName(archetype, family, seed, isTaken)`
(2–3 characters, unique per save), `catalogueCode(index)` → `PC-0042`,
`designation(code, nameEn)` → `PC-0042 · OCEAN WORLD`, `romanize('碧澜')` → `Bilan`.

**Saves** — `SaveStore` (`src/save/store.ts`): key `pocketcosmos.save` holds a pointer, the data
lives in `pocketcosmos.save.a` / `.b` (`PCSAVE <version> <seq> <checksum> <length>\n<json>`).
Each write goes to the other slot, then the pointer flips; on load the newest valid slot wins, a
damaged one falls back to the other and is kept aside in `pocketcosmos.save.corrupt`. Saves are
migrated (`migrate.ts`, v1 → v2) and repaired field by field. No storage (private mode, quota) →
the game keeps running in memory with a `warning`. `requestPersistence()` asks for
`navigator.storage.persist()`. `ThumbStore` (`src/save/thumbs.ts`): `put/get/delete/clear` orb
thumbnails (Blob) by body id in IndexedDB, in-memory fallback.

## Economy

Value = grade base × provenance (出处: the pod tier it was charted from) × attribute factor
(1 + Σ per-attribute ±%, clamped 0.7–1.5) × trait multipliers (product, clamped 0.5–4), rounded to
a tidy integer. The attribute factor compares each score with the family's typical score
(`calibration.ts`), weighted by what matters for that family (a star by its energy, a living
world by its ecology), so new families land on the same scale. Provenance keeps each pod's
expected value tied to its price whatever families are loaded.

| Grade | 凡品 | 良品 | 珍品 | 绝品 | 孤品 |
|---|---|---|---|---|---|
| Base ✦ | 105 | 190 | 300 | 750 | 2,300 |

| Provenance | 近域 | 深空 | 星海 | 奇点 |
|---|---|---|---|---|
| × | 1 | 2.1 | 4.05 | 6.5 |

| Family | ecology | civilization | minerals | energy | scale |
|---|---|---|---|---|---|
| terrestrial | 0.34 | 0.20 | 0.24 | 0.12 | 0.10 |
| giant | 0 | 0.05 | 0.30 | 0.45 | 0.20 |
| star | 0 | 0.05 | 0.15 | 0.60 | 0.20 |
| structure | 0.10 | 0.45 | 0.05 | 0.30 | 0.10 |
| anomaly | 0 | 0.05 | 0.35 | 0.45 | 0.15 |

Pods (prices, unlocks, odds, luck meter) are in the simulation tables below. Family shares per
pod (missing families are skipped): 近域 terrestrial 1 · giant 0.25; 深空 terrestrial 1 · giant
0.8 · anomaly 0.05; 星海 terrestrial 0.7 · giant 0.8 · star 1 · structure 0.08 · anomaly 0.15;
奇点 terrestrial 0.35 · giant 0.5 · star 0.8 · structure 1 · anomaly 1. Archetype biases (e.g. no
都市星球 from 近域, black holes and Dyson spheres mostly from 奇点) are in `pods.ts`.

Luck meter (星运, hidden, per tier): after `softStart` dry openings the ≥珍品 chance grows by
`softStep` per opening; the `guarantee`-th dry opening is forced to ≥珍品.

Rewards: start with 3 × 近域. Museum 5 / 10 / 20 / 40 items → 深空 ×2 / 深空 + 星海 / 奇点 / 奇点 ×2.
Codex: 3 / 6 / 10 / 15 / 20 archetypes → 近域 ×2 / 深空 / 星海 / 深空 + 星海 / 奇点; 5 / 10 / 20 / 30
traits → ✦300 / 深空 / 星海 / 奇点; a completed family (≥ 2 archetypes) → 星海 (terrestrial, giant)
or 奇点 (star, structure, anomaly). Each reward is granted once per save.

## Simulation

`node scripts/sim/economy.ts [--players N] [--openings N] [--samples N] [--fresh] [--reuse]
[--write-calibration] [--write-docs]` measures real samples of every loaded archetype × grade
(30 by default, cached in `scripts/sim/.cache/` keyed by a hash of the family, planet and core
sources; `--reuse` takes the newest cache while a family is mid-edit), computes the calibration,
then plays simulated players through the real `Game` with five strategies. Buying is greedy for
every strategy: owned pods first, then the highest tier it can pay for; a stuck player sells its
cheapest museum piece.

<!-- sim:begin -->
_Generated by `node scripts/sim/economy.ts --write-docs` · 600 players × 200 openings per strategy · 30 measured samples per archetype × grade · families: terrestrial (11), giant (6), star (7), structure (4), anomaly (6)._

**Pods**

| Tier | Price | Unlock | 凡/良/珍/绝/孤 (base %) | ≥珍品 with pity | Guarantee | Mean value | Value / price | Forced by pity |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 近域 | ✦120 | 0 | 72.0 / 24.0 / 3.3 / 0.6 / 0.1 | 7.4% | 20 | ✦169 | 1.40 | 1.9% |
| 1 深空 | ✦450 | 6 | 40.0 / 38.0 / 16.0 / 5.0 / 1.0 | 26.4% | 8 | ✦709 | 1.58 | 2.5% |
| 2 星海 | ✦1,500 | 18 | 16.0 / 36.0 / 32.0 / 13.0 / 3.0 | 51.2% | 5 | ✦2,245 | 1.50 | 1.7% |
| 3 奇点 | ✦5,000 | 40 | 3.0 / 17.0 / 42.0 / 29.0 / 9.0 | 82.0% | 3 | ✦6,140 | 1.23 | 1.6% |

**Values by grade** (all simulated appraisals)

| Grade | Base | p10 | Median | Mean | p90 | Mean from 近域 | × attributes | × traits | n |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 凡品 | ✦105 | 81 | 109 | 135 | 230 | 103 | 0.93 | 1.06 | 290642 |
| 良品 | ✦190 | 187 | 305 | 479 | 1,075 | 222 | 1.00 | 1.17 | 152907 |
| 珍品 | ✦300 | 400 | 1,530 | 1,580 | 2,940 | 401 | 1.05 | 1.28 | 99068 |
| 绝品 | ✦750 | 2,010 | 6,070 | 5,928 | 9,390 | 1,277 | 1.10 | 1.47 | 45332 |
| 孤品 | ✦2,300 | 10,340 | 24,900 | 23,923 | 35,900 | 4,821 | 1.13 | 1.72 | 12051 |

**Pacing** — opening number when a tier is first opened (any pod) · first paid for · median (p10–p90), and share of players within the target

| Strategy | 深空 opened | 星海 opened | 奇点 opened | 深空 bought | 星海 bought | 奇点 bought | ≤10 / ≤30 / ≤60 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Sell everything | 7 (7–8) | 19 (15–22) | 41 (39–45) | 7 (7–8) | 19 (19–23) | 41 (41–45) | 99% / 97% / 97% |
| Sells most (keeps the first 绝品+ of each kind) | 7 (7–8) | 19 (15–27) | 71 (43–112) | 7 (7–8) | 20 (19–35) | 102 (45–—) | 99% / 85% / 21% |
| Keeps every ≥珍品 | 7 (7–8) | 23 (16–38) | 177 (94–—) | 7 (7–8) | 130 (29–—) | — (—–—) | 97% / 11% / 0% |
| Collector (best of each archetype) | 8 (6–13) | 26 (16–46) | 175 (116–—) | 13 (9–28) | 124 (48–—) | — (183–—) | 29% / 5% / 0% |
| Keeps everything possible | 6 (6–11) | 16 (11–34) | 107 (77–138) | — (—–—) | — (—–—) | — (—–—) | 1% / 0% / 0% |

**Balance** — median ✦ after N openings (net worth incl. museum in brackets) · museum size

| Strategy | #10 | #20 | #30 | #40 | #60 | #100 | #150 | #200 | Museum @end | Rescues / player |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Sell everything | 1,386 (1,386) | 5,002 (5,002) | 12,241 (12,241) | 22,571 (22,571) | 53,080 (53,080) | 107,935 (107,935) | 171,582 (171,582) | 225,274 (225,274) | 0 | 0.02 |
| Sells most (keeps the first 绝品+ of each kind) | 999 (1,355) | 1,280 (4,381) | 901 (9,308) | 871 (13,436) | 672 (23,005) | 579 (43,129) | 609 (59,533) | 565 (73,857) | 10 | 0.01 |
| Keeps every ≥珍品 | 574 (1,343) | 355 (3,263) | 326 (5,862) | 321 (7,893) | 310 (11,889) | 311 (20,241) | 308 (29,292) | 300 (36,144) | 17 | 0.00 |
| Collector (best of each archetype) | 240 (1,810) | 211 (3,273) | 255 (6,019) | 249 (8,102) | 286 (11,305) | 321 (17,342) | 381 (26,604) | 401 (39,516) | 18 | 0.00 |
| Keeps everything possible | 60 (2,118) | 58 (4,550) | 59 (6,516) | 64 (7,493) | 62 (9,093) | 70 (14,383) | 68 (21,362) | 64 (25,157) | 29 | 0.00 |

**Affordability** — share of openings (after a tier unlocks) at which the player could pay for it

| Strategy | 近域 | 深空 | 星海 | 奇点 |
| --- | --- | --- | --- | --- |
| Sell everything | 99% | 98% | 95% | 93% |
| Sells most (keeps the first 绝品+ of each kind) | 98% | 64% | 21% | 2% |
| Keeps every ≥珍品 | 94% | 24% | 1% | 0% |
| Collector (best of each archetype) | 90% | 24% | 2% | 0% |
| Keeps everything possible | 50% | 0% | 0% | 0% |

**Calibration** — mean attribute scores per family (value factor centres)

| Family | ecology | civilization | minerals | energy | scale |
| --- | --- | --- | --- | --- | --- |
| terrestrial | 0.385 | 0.071 | 0.583 | 0.216 | 0.298 |
| giant | 0.000 | 0.000 | 0.566 | 0.786 | 0.605 |
| anomaly | 0.000 | 0.000 | 0.798 | 0.892 | 0.495 |
| star | 0.000 | 0.000 | 0.544 | 0.846 | 0.486 |
| structure | 0.600 | 0.903 | 0.539 | 0.770 | 0.628 |
<!-- sim:end -->

## Tuning notes

- In the 34-kind simulation above, players who sell everything open 深空, 星海 and 奇点 at median openings 7, 19 and 41. Keeping the first 绝品 or better of each kind moves the last median to 71 and the first paid 奇点 to 102. Gifts can open a pod before it is available to buy.
- Sky Islands and Tempest Giants can appear in 近域. Active comets join in 深空. Magnetars, orbital habitats and galaxies first appear in 星海. The family, grade and archetype weights all apply.
- **Keeping is the sacrifice.** A 绝品 from deep space is worth many pods; strict keepers
  (every ≥珍品, or the best of each archetype) progress through 近域/深空 and the museum/codex gifts
  instead. That is intended: keeping rare finds is real but never a soft-lock (rescue pod,
  milestone pods, and museum pieces can always be sold at their appraised value).
- **Why provenance**: with values that depend only on grade, no odds table can make 近域 grow
  slowly *and* make ✦1,500/✦5,000 pods pay back; the expected value of a pod has to scale with its
  price. Provenance does that independently of which families are loaded, so the economy does not
  break while families land.
- **When a family lands or changes**: run `node scripts/sim/economy.ts --write-calibration
  --write-docs`. Check the pod value/price column (aim ≈ 1.3 / 1.5 / 1.45 / 1.2), the per-grade
  `× traits` column (rich trait sets inflate high grades — compensate in `GRADE_BASE`), and the
  calibration table. Main knobs: `GRADE_BASE`, `PROVENANCE` (economy.ts), pod `odds`/`pity`/
  `families` (pods.ts), milestone grants (economy.ts).
- Saved bodies keep their stored appraisal: retuning only affects new discoveries.
- Determinism: rolls depend on (master seed, discovery index, tier, luck meter); names on the
  roll seed and the names already used in the save; measurement on the spec only (fixed f=64
  mesh, fixed prop budget 6,000). Measurements can differ in the last bit across JS engines, which
  is why the appraisal is a stored snapshot.
