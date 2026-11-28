import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Rng, hashString, mixSeed } from '../../src/core/rng';
import { appraise } from '../../src/cosmos/appraisal';
import { loadAllFamilies } from '../../src/cosmos/archetypes';
import { buildSpec } from '../../src/cosmos/buildSpec';
import { CALIBRATION } from '../../src/cosmos/calibration';
import { createCatalog, type Catalog } from '../../src/cosmos/catalog';
import { GRADE_BASE, VALUE_ATTRIBUTES, type ValueAttribute } from '../../src/cosmos/economy';
import type { BodyFeatures } from '../../src/cosmos/features';
import { Game } from '../../src/cosmos/game';
import { PODS, POD_TIERS, effectiveRareRate } from '../../src/cosmos/pods';
import { archetypeWeights } from '../../src/cosmos/roll';
import type { Grade } from '../../src/cosmos/spec';
import type { BodyFamily } from '../../src/bodies/BodyView';
import { checksum } from '../../src/save/store';
import { STRATEGIES, chooseTier, type Strategy } from './strategies';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CACHE = join(ROOT, 'scripts', 'sim', '.cache');
const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const opt = (name: string, def: number) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? Number(args[i + 1]) : def;
};
const PLAYERS = opt('players', 600);
const OPENINGS = opt('openings', 200);
const SAMPLES = opt('samples', 30);
const CHECKPOINTS = [10, 20, 30, 40, 60, 100, 150, 200].filter((c) => c <= OPENINGS);

// --- Samples -----------------------------------------------------------------------------------------

interface Sample {
  seed: number;
  features: BodyFeatures;
}
type Buckets = Record<string, Partial<Record<Grade, Sample[]>>>;

function sourceHash(family: BodyFamily): string {
  const files: string[] = [];
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir).sort()) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith('.ts')) files.push(p);
    }
  };
  for (const d of [`src/bodies/${family}`, 'src/planet', 'src/core']) walk(join(ROOT, d));
  files.push(join(ROOT, 'src/cosmos/features.ts'));
  return checksum(files.map((f) => `${relative(ROOT, f)}\n${readFileSync(f, 'utf8')}`).join('\n'));
}

async function samplesFor(catalog: Catalog): Promise<Buckets> {
  mkdirSync(CACHE, { recursive: true });
  const all: Buckets = {};
  for (const fam of catalog.families) {
    let file = join(CACHE, `samples-${fam.family}-${sourceHash(fam.family)}-${SAMPLES}.json`);
    if (flag('reuse') && !existsSync(file)) {
      // While a family is being edited: reuse its newest cache instead of re-measuring.
      const prefix = `samples-${fam.family}-`;
      const latest = readdirSync(CACHE).filter((n) => n.startsWith(prefix) && n.endsWith(`-${SAMPLES}.json`)).map((n) => join(CACHE, n)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
      if (latest) file = latest;
    }
    if (!flag('fresh') && existsSync(file)) {
      Object.assign(all, JSON.parse(readFileSync(file, 'utf8')) as Buckets);
      continue;
    }
    const buckets: Buckets = {};
    const t0 = Date.now();
    const defs = catalog.archetypesOf(fam.family);
    let done = 0;
    const total = defs.reduce((n, d) => n + d.gradeWeights.filter((w) => w > 0).length * SAMPLES, 0);
    for (const def of defs) {
      buckets[def.id] = {};
      for (const g of [0, 1, 2, 3, 4] as Grade[]) {
        if (def.gradeWeights[g] <= 0) continue;
        const list: Sample[] = [];
        for (let i = 0; i < SAMPLES; i++) {
          const seed = mixSeed(hashString(def.id), g * 7919 + i);
          const spec = buildSpec(def, seed, g);
          list.push({ seed, features: await fam.measure(spec) });
          if (++done % 50 === 0) process.stderr.write(`\r  measuring ${fam.family}: ${done}/${total}`);
        }
        buckets[def.id]![g] = list;
      }
    }
    process.stderr.write(`\r  measured ${fam.family}: ${total} samples in ${((Date.now() - t0) / 1000).toFixed(1)} s\n`);
    writeFileSync(file, JSON.stringify(buckets));
    Object.assign(all, buckets);
  }
  return all;
}

// --- Calibration -----------------------------------------------------------------------------------

/** Mean attribute scores per family under the pods' roll distribution (all tiers equally). */
function calibrate(catalog: Catalog, buckets: Buckets): Partial<Record<BodyFamily, Record<ValueAttribute, number>>> {
  const acc = new Map<BodyFamily, { w: number; s: Record<ValueAttribute, number> }>();
  for (const tier of POD_TIERS) {
    for (const g of [0, 1, 2, 3, 4] as Grade[]) {
      const pg = PODS[tier].odds[g];
      const list = archetypeWeights(catalog, tier, g);
      const total = list.reduce((n, c) => n + c.weight, 0);
      for (const { def, weight } of list) {
        const samples = buckets[def.id]?.[g] ?? [];
        if (samples.length === 0 || total <= 0) continue;
        const w = (pg * weight) / total / samples.length;
        const e = acc.get(def.family) ?? { w: 0, s: { ecology: 0, civilization: 0, minerals: 0, energy: 0, scale: 0 } };
        for (const s of samples) {
          const spec = buildSpec(def, s.seed, g);
          const a = appraise(spec, s.features, catalog.traitsOf(def.family));
          for (const k of VALUE_ATTRIBUTES) e.s[k] += w * scoreOf(a, k);
          e.w += w;
        }
        acc.set(def.family, e);
      }
    }
  }
  const out: Partial<Record<BodyFamily, Record<ValueAttribute, number>>> = {};
  for (const [fam, e] of acc) {
    const c = {} as Record<ValueAttribute, number>;
    for (const k of VALUE_ATTRIBUTES) c[k] = Math.round((e.s[k] / e.w) * 1000) / 1000;
    out[fam] = c;
  }
  return out;
}

function scoreOf(a: ReturnType<typeof appraise>, k: ValueAttribute): number {
  return k === 'ecology' ? a.ecology.score / 100 : k === 'minerals' ? a.minerals.score / 100 : k === 'energy' ? a.energy.score / 100 : k === 'scale' ? a.scale.position : a.civilization.k / 2;
}

function writeCalibration(centers: ReturnType<typeof calibrate>, counts: Partial<Record<BodyFamily, number>>): void {
  const file = join(ROOT, 'src/cosmos/calibration.ts');
  const src = readFileSync(file, 'utf8');
  const body = JSON.stringify({ generatedAt: new Date().toISOString().slice(0, 10), samples: counts, centers }, null, 2).replace(/"([a-zA-Z]+)":/g, '$1:').replace(/"/g, "'");
  writeFileSync(file, src.replace(/export const CALIBRATION: Calibration = [\s\S]*?\n};\n/, `export const CALIBRATION: Calibration = ${body};\n`));
}

// --- Player simulation -------------------------------------------------------------------------------

const pct = (sorted: number[], p: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : NaN);
const sortNum = (a: number[]) => [...a].sort((x, y) => x - y);
const fmt = (x: number) => (Number.isFinite(x) ? Math.round(x).toLocaleString('en-US') : '—');
const fmt1 = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : '—');

interface Run {
  strategy: Strategy;
  firstOpen: number[][];
  firstBought: number[][];
  firstAfford: number[][];
  balance: number[][];
  worth: number[][];
  museum: number[][];
  affordAfterUnlock: Array<{ yes: number; n: number }>;
  rescues: number[];
}

interface Global {
  valuesByGrade: number[][];
  traitMulByGrade: number[][];
  attrMulByGrade: number[][];
  t0ValueByGrade: number[][];
  valueByTier: number[][];
  gradesByTier: number[][];
  forcedByTier: number[];
  openedByTier: number[];
}

function simulate(catalog: Catalog, buckets: Buckets, strategy: Strategy, global: Global): Run {
  const run: Run = {
    strategy,
    firstOpen: POD_TIERS.map(() => []),
    firstBought: POD_TIERS.map(() => []),
    firstAfford: POD_TIERS.map(() => []),
    balance: CHECKPOINTS.map(() => []),
    worth: CHECKPOINTS.map(() => []),
    museum: CHECKPOINTS.map(() => []),
    affordAfterUnlock: POD_TIERS.map(() => ({ yes: 0, n: 0 })),
    rescues: [],
  };
  for (let p = 0; p < PLAYERS; p++) {
    let clock = 1_700_000_000_000;
    const game = new Game({ catalog, now: () => (clock += 60_000), seed: () => mixSeed(0x5eed + p, hashString(strategy.id)), autoClaim: true });
    const rng = new Rng(mixSeed(0xfea7, p));
    const seenOpen = [-1, -1, -1, -1];
    const seenBought = [-1, -1, -1, -1];
    const seenAfford = [-1, -1, -1, -1];
    let k = 0;
    while (k < OPENINGS) {
      for (const t of POD_TIERS) {
        if (!game.isUnlocked(t)) continue;
        const ok = game.balance >= PODS[t].price;
        if (seenAfford[t] < 0 && ok) seenAfford[t] = k + 1;
        run.affordAfterUnlock[t].n++;
        if (ok) run.affordAfterUnlock[t].yes++;
      }
      const tier = chooseTier(game);
      if (tier === null) {
        // Stuck: sell the least valuable museum piece (keepers pay for their next pod this way).
        const cheapest = [...game.museum].sort((a, b) => a.appraisal.value - b.appraisal.value)[0];
        if (!cheapest) break;
        game.sellFromMuseum(cheapest.id);
        continue;
      }
      const paid = game.podsOwned(tier) === 0;
      const pending = game.openPod(tier);
      k++;
      if (seenOpen[tier] < 0) seenOpen[tier] = k;
      if (paid && seenBought[tier] < 0) seenBought[tier] = k;
      const spec = pending.spec;
      const list = buckets[spec.archetype]?.[spec.grade] ?? [];
      const sample = list[Math.floor(rng.next() * list.length)];
      const appraisal = appraise(spec, sample?.features ?? {}, catalog.traitsOf(spec.family), { tier });
      game.setAppraisal(appraisal);
      global.valuesByGrade[spec.grade].push(appraisal.value);
      global.traitMulByGrade[spec.grade].push(appraisal.breakdown.traitMul);
      global.attrMulByGrade[spec.grade].push(appraisal.breakdown.attributeMul);
      if (tier === 0) global.t0ValueByGrade[spec.grade].push(appraisal.value);
      global.valueByTier[tier].push(appraisal.value);
      global.gradesByTier[tier][spec.grade]++;
      global.openedByTier[tier]++;
      if (pending.pityForced) global.forcedByTier[tier]++;
      if (strategy.keep(game, spec, appraisal)) {
        const replaced = strategy.replaces?.(game, spec, appraisal);
        game.collect();
        if (replaced) game.sellFromMuseum(replaced);
      } else game.sell();
      const ci = CHECKPOINTS.indexOf(k);
      if (ci >= 0) {
        run.balance[ci].push(game.balance);
        run.worth[ci].push(game.balance + game.museumValue());
        run.museum[ci].push(game.museum.length);
      }
    }
    for (const t of POD_TIERS) {
      run.firstOpen[t].push(seenOpen[t] < 0 ? Infinity : seenOpen[t]);
      run.firstBought[t].push(seenBought[t] < 0 ? Infinity : seenBought[t]);
      run.firstAfford[t].push(seenAfford[t] < 0 ? Infinity : seenAfford[t]);
    }
    run.rescues.push(game.stats.rescues);
  }
  return run;
}

// --- Report ------------------------------------------------------------------------------------------

function table(head: string[], rows: Array<Array<string | number>>): string {
  const line = (cells: Array<string | number>) => `| ${cells.join(' | ')} |`;
  return [line(head), line(head.map(() => '---')), ...rows.map(line)].join('\n');
}

const within = (xs: number[], n: number) => xs.filter((x) => x <= n).length / Math.max(1, xs.length);

function report(catalog: Catalog, runs: Run[], g: Global, centers: ReturnType<typeof calibrate>): string {
  const out: string[] = [];
  const families = catalog.families.map((f) => `${f.family} (${catalog.archetypesOf(f.family).length})`).join(', ');
  out.push(`_Generated by \`node scripts/sim/economy.ts --write-docs\` · ${PLAYERS} players × ${OPENINGS} openings per strategy · ${SAMPLES} measured samples per archetype × grade · families: ${families}._`);

  out.push('\n**Pods**\n');
  out.push(
    table(
      ['Tier', 'Price', 'Unlock', '凡/良/珍/绝/孤 (base %)', '≥珍品 with pity', 'Guarantee', 'Mean value', 'Value / price', 'Forced by pity'],
      POD_TIERS.map((t) => {
        const d = PODS[t];
        const v = g.valueByTier[t];
        const mean = v.reduce((a, b) => a + b, 0) / Math.max(1, v.length);
        return [
          `${t} ${d.name}`,
          `✦${fmt(d.price)}`,
          d.unlockAt,
          d.odds.map((o) => fmt1(o * 100)).join(' / '),
          `${fmt1(effectiveRareRate(t) * 100)}%`,
          d.pity.guarantee,
          v.length ? `✦${fmt(mean)}` : '—',
          v.length ? (mean / d.price).toFixed(2) : '—',
          g.openedByTier[t] ? `${fmt1((g.forcedByTier[t] / g.openedByTier[t]) * 100)}%` : '—',
        ];
      }),
    ),
  );

  out.push('\n**Values by grade** (all simulated appraisals)\n');
  out.push(
    table(
      ['Grade', 'Base', 'p10', 'Median', 'Mean', 'p90', 'Mean from 近域', '× attributes', '× traits', 'n'],
      [0, 1, 2, 3, 4].map((gr) => {
        const v = sortNum(g.valuesByGrade[gr]);
        const mean = v.reduce((a, b) => a + b, 0) / Math.max(1, v.length);
        const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
        return [['凡品', '良品', '珍品', '绝品', '孤品'][gr], `✦${fmt(GRADE_BASE[gr])}`, fmt(pct(v, 0.1)), fmt(pct(v, 0.5)), fmt(mean), fmt(pct(v, 0.9)), fmt(avg(g.t0ValueByGrade[gr])), avg(g.attrMulByGrade[gr]).toFixed(2), avg(g.traitMulByGrade[gr]).toFixed(2), v.length];
      }),
    ),
  );

  out.push('\n**Pacing** — opening number when a tier is first opened (any pod) · first paid for · median (p10–p90), and share of players within the target\n');
  const targets = [0, 10, 30, 60];
  out.push(
    table(
      ['Strategy', ...POD_TIERS.slice(1).map((t) => `${PODS[t].name} opened`), ...POD_TIERS.slice(1).map((t) => `${PODS[t].name} bought`), `≤10 / ≤30 / ≤60`],
      runs.map((r) => {
        const cell = (xs: number[]) => {
          const s = sortNum(xs);
          return `${fmt(pct(s, 0.5))} (${fmt(pct(s, 0.1))}–${fmt(pct(s, 0.9))})`;
        };
        return [
          r.strategy.name,
          ...POD_TIERS.slice(1).map((t) => cell(r.firstOpen[t])),
          ...POD_TIERS.slice(1).map((t) => cell(r.firstBought[t])),
          POD_TIERS.slice(1)
            .map((t) => `${Math.round(within(r.firstBought[t], targets[t]) * 100)}%`)
            .join(' / '),
        ];
      }),
    ),
  );

  out.push('\n**Balance** — median ✦ after N openings (net worth incl. museum in brackets) · museum size\n');
  out.push(
    table(
      ['Strategy', ...CHECKPOINTS.map((c) => `#${c}`), 'Museum @end', 'Rescues / player'],
      runs.map((r) => [
        r.strategy.name,
        ...CHECKPOINTS.map((_, i) => `${fmt(pct(sortNum(r.balance[i]), 0.5))} (${fmt(pct(sortNum(r.worth[i]), 0.5))})`),
        fmt(pct(sortNum(r.museum[r.museum.length - 1] ?? []), 0.5)),
        (r.rescues.reduce((a, b) => a + b, 0) / Math.max(1, r.rescues.length)).toFixed(2),
      ]),
    ),
  );

  out.push('\n**Affordability** — share of openings (after a tier unlocks) at which the player could pay for it\n');
  out.push(table(['Strategy', ...POD_TIERS.map((t) => PODS[t].name)], runs.map((r) => [r.strategy.name, ...POD_TIERS.map((t) => (r.affordAfterUnlock[t].n ? `${Math.round((r.affordAfterUnlock[t].yes / r.affordAfterUnlock[t].n) * 100)}%` : '—'))])));

  out.push('\n**Calibration** — mean attribute scores per family (value factor centres)\n');
  out.push(table(['Family', ...VALUE_ATTRIBUTES], Object.entries(centers).map(([f, c]) => [f, ...VALUE_ATTRIBUTES.map((k) => c![k].toFixed(3))])));
  return out.join('\n');
}

// --- Main --------------------------------------------------------------------------------------------

const catalog = createCatalog(await loadAllFamilies());
if (catalog.archetypes.length === 0) {
  console.error('No archetypes loaded; nothing to simulate.');
  process.exit(1);
}
console.error(`Families: ${catalog.families.map((f) => `${f.family}(${catalog.archetypesOf(f.family).length})`).join(' ')}`);
const buckets = await samplesFor(catalog);
const centers = calibrate(catalog, buckets);
if (flag('write-calibration')) {
  const counts: Partial<Record<BodyFamily, number>> = {};
  for (const f of catalog.families) counts[f.family] = catalog.archetypesOf(f.family).reduce((n, d) => n + Object.values(buckets[d.id] ?? {}).reduce((m, l) => m + (l?.length ?? 0), 0), 0);
  writeCalibration(centers, counts);
  console.error('Wrote src/cosmos/calibration.ts');
}
// Simulate with the measured centres (what the game uses once calibration is written).
CALIBRATION.centers = { ...CALIBRATION.centers, ...centers };

const global: Global = {
  valuesByGrade: [[], [], [], [], []],
  traitMulByGrade: [[], [], [], [], []],
  attrMulByGrade: [[], [], [], [], []],
  t0ValueByGrade: [[], [], [], [], []],
  valueByTier: [[], [], [], []],
  gradesByTier: POD_TIERS.map(() => [0, 0, 0, 0, 0]),
  forcedByTier: [0, 0, 0, 0],
  openedByTier: [0, 0, 0, 0],
};
const runs: Run[] = [];
for (const s of STRATEGIES) {
  const t0 = Date.now();
  runs.push(simulate(catalog, buckets, s, global));
  console.error(`  ${s.name}: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}
const md = report(catalog, runs, global, centers);
console.log(md);
if (flag('write-docs')) {
  const file = join(ROOT, 'docs/GAME-SYSTEMS.md');
  const doc = existsSync(file) ? readFileSync(file, 'utf8') : '<!-- sim:begin -->\n<!-- sim:end -->\n';
  writeFileSync(file, doc.replace(/<!-- sim:begin -->[\s\S]*?<!-- sim:end -->/, `<!-- sim:begin -->\n${md}\n<!-- sim:end -->`));
  console.error('Updated docs/GAME-SYSTEMS.md');
}
