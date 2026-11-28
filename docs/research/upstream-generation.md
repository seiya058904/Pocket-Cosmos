# Upstream "Tiny Planet" procedural generation: how it works

Scope: the procedural generation code of the upstream Tiny Planet project (TypeScript, Three.js r186.1), read from the local clone at commit `9da3516`. Files read in full: `src/core/{math,noise,rng}.ts`, `src/planet/{generator,icosphere,params,props,biomes,colors,presets,randomize,names,rings,ao,worker,GeneratorClient,protocol,share}.ts` and `src/render/propGeometry.ts`. Also read: `render/PlanetView.ts`, `render/materials/{terrain,ocean,props}.ts`, the cloud field in `render/shaders/common.ts`, `app/App.ts`, `render/quality.ts`, `export/exportGLB.ts` and `game/worlds.ts`.

All `file:line` references are to upstream `src/`. All timings were measured on the upstream code: a copy with only the import paths rewritten (see Appendix), run with Node 24.19 (V8) on an Intel i7‑12700H laptop under Windows 11, single-threaded. Repeated runs vary by about ±15%.

---

## 0. Key findings

1. **The generator is pure, DOM-free TypeScript.** One call, `generateTerrain(ShapeParams)`, returns plain typed arrays. Each vertex carries four channels: height, base temperature, moisture and rockiness. Most of what you see is computed by shaders at render time from those four channels: biome colour, snow, beaches, sea level, the temperature and humidity offsets, sea ice, lava glow, city lights, village fields and clouds. This is why sea level and climate sliders update instantly.
2. **Cost is about 1.6–1.7 µs per vertex.** Timings by mesh frequency: f=32 takes 17 ms, f=64 about 70 ms, f=120 about 230 ms, f=192 about 650 ms. Noise evaluation takes about 70% of the time and climate about 20%. Each crater adds roughly 2.5–4 ns per vertex: Luna's 227 craters add about 134 ms at f=120. Placing props on a fresh mesh takes 30–210 ms, and **upstream does it on the main thread, twice per regeneration** (once for the preview mesh, once for the full mesh).
3. **Output is byte-identical within one JS engine.** I verified this with SHA-256 hashes, both within one process and across separate processes. There is no `Math.random` or time input anywhere in generation. Three things still vary:
   - **Share links round every number to 4 decimals**, so a randomized planet does not reproduce exactly from its link. In 40 of 40 tests the decoded mesh differed.
   - **The returned statistics depend on mesh frequency.** At f=24 Terra's `maxHeight` is 1.40; at f=192 it is 1.50.
   - **Prop counts depend on the quality level's instance budget.** With a budget of 1,500 or 3,500, a large forested world gets 0 bushes and 0 rocks.

   So game attributes must be computed from a **canonical frequency with a fixed budget, off the render path**, and then stored.
4. **Variety is narrow.** The 13 presets are 13 structural archetypes. `randomPlanet` only jitters shape and climate numbers, shifts hues, and adds or removes moons and rings. Across 20,000 random seeds there were exactly 13 distinct combinations of preset, liquid, lowPoly, cloud style and the trees/craters/terraces on-off switches. **Changing only the seed** changes Terra's surface-class proportions (ocean, ice, snow, rock, beach and the biomes) by about 8.5%. Most of Pocket Cosmos's body types do not exist yet and need new generators, shaders or props: gas giants, stars, crystal worlds, megastructures, Dyson spheres, anomalies and high-civilization worlds.
5. **The name space is small.** There are about 48k effectively equiprobable names, and the first duplicate among sequential seeds appears at seed 114.

---

## 1. Terrain pipeline

### 1.1 Entry point and mesh frequency

`generateTerrain(s: ShapeParams, preview = false, frequencyOverride?)` is at `planet/generator.ts:47-188`.

- The frequency is `frequencyOverride ?? terrainFrequency(s)` (`params.ts:383-386`):
  - Smooth meshes: `40 + 150·detail`, capped at `maxFrequency`.
  - Low-poly meshes: `10 + 38·detail`, capped at 64 (so the cap is never reached).
  - The result is rounded, with a minimum of 8.
- `maxFrequency` comes from the quality level: low 80, medium 120, high 192 (`render/quality.ts:35,46,57`). With the default `detail` of 0.55, presets render at f=123 on high, 120 on medium and 80 on low.
- Preview mode clamps the frequency to 56 for smooth meshes only (`generator.ts:49`).
- GLB export uses fixed frequencies of 32, 64 or 112 (`main.ts:12`).

### 1.2 Topology: shared-vertex icosphere

`buildIcosphere(f)` is at `icosphere.ts:28-134`. It produces V = 10f²+2 vertices and T = 20f² triangles with no seams.

- Vertices are allocated in this order: 12 corners, then each edge's vertices once (canonically from the lower to the higher corner index), then the interior vertices of each face.
- Points are interpolated linearly on the flat icosahedron face and then normalized. As a result, the area each vertex represents varies by **2.3–2.4×** (I measured this at f=32 and f=120). Cells are largest at face centres and smallest at the 12 valence‑5 corners.
- Triangle winding is forced to face outward (`136-152`).
- Topologies are cached per frequency. The cache holds at most 7 entries and is cleared all at once (`131`), not evicted one by one.
- `buildNeighbors` (`155-177`) builds a fixed 6-slot neighbour list per vertex, padded with -1. It silently drops any neighbour beyond the sixth, which is fine for this topology.

### 1.3 Noise primitives (`core/noise.ts`)

- **`Simplex3`** (`18-142`) is 3D simplex noise after Gustavson.
  - Each instance shuffles a 256-entry permutation with a Fisher–Yates pass over the supplied RNG. That is **255 RNG draws per instance** (`22-35`).
  - The kernel radius² is 0.5, which avoids the seams of the classic 0.6 (`15`). Output is multiplied by 72, giving roughly [-1, 1] (`16`, `105`).
- **`fbm(x, y, z, octaves, lacunarity = 2, gain = 0.5)`** (`109-121`) offsets each octave by `(o·17.31, −o·9.17, o·4.73)` and divides by Σamp.
- **`ridged(..., octaves, lacunarity = 2.1, gain = 0.5)`** (`124-141`) is Musgrave-style.
  - Each octave computes `v = (1−|n|)²` and multiplies it by `weight`, where weight = clamp(1.6 × the previous octave's v, 0, 1).
  - The sum is divided by Σamp, so the output lies in [0, 1] but is usually well below 1.

### 1.4 Height field, step by step (`generator.ts:54-115`)

**Random number setup.** One `Rng(mixSeed(seed, 0x7e11a))` seeds nine `Simplex3` instances **in this order**: warpX, warpY, warpZ, continents, ridges, mask, hills, temperature, moisture (`54-64`).

**Per-vertex steps.** `p` is the unit direction and `sf` is the size factor (§1.5).

| Step | Line | Formula |
|---|---|---|
| Domain warp | 85-92 | `q = p + 0.45·warp · (fbmX, fbmY, fbmZ)(p·wf, 2 oct)`, with `wf = (1.1 + 0.6·continentScale)·sf` |
| Continents | 95-97 | `c = 2.2·fbm(q·cf, 6 oct)`, with `cf = continentScale·sf`<br>`c = smoothMax(c, −0.85, 0.35)` gives flat abyssal plains<br>`land = c > 0 ? 0.6·c : c` |
| Inland weight | 100 | `inland = smoothstep(−0.04, 0.32, c)` |
| Mountain-range mask | 103 | `smoothstep(−0.25, 0.3, fbm(p·1.3sf + (3.1, −1.7, 0), 2 oct))`. Uses **unwarped** coordinates. |
| Ridged mountains | 105-106 | `mtn = ridged(q·mf, 5)^2.4 · 1.35 · rangeMask · inland · mountainHeight`, with `mf = 1.4·mountainScale·sf`. Evaluated only where both the inland weight and the range mask are above 0. |
| Hills | 111 | `fbm(p·7sf, 4 oct, lac 2.1) · 0.24·roughness · (0.35 + 0.65·inland)`. Unwarped. |
| Height | 113 | `h = land + mtn + hills` |
| Rock channel | 114 | `rock = clamp(1.1·mtn, 0, 1)` |

Measured distributions on Terra at f=64:

| Channel | p5 | median | p95 | max |
|---|---|---|---|---|
| height | −0.76 | −0.01 | 0.62 | 1.42 |
| base temperature | 0.08 | 0.68 | 1.00 | — |
| moisture | 0.22 | 0.61 | 1.0 (clamped) | — |
| rock | — | 0 | 0.29 | — |

The default sea level is 0.05, so about 44% of Terra is land.

### 1.5 Size-dependent scaling

The `size` parameter (0 = tiny diorama, 1 = large planet) acts through four functions:

- `sizeFrequencyFactor = 0.42 + 0.58·size` (`params.ts:368-370`) multiplies **every** feature frequency: continents, warp, mountains, mask, hills and the climate noise. Tiny worlds therefore have a few large continents and hills.
- Crater radii are multiplied by `sf^−0.7` (`generator.ts:117`), which is ×1.83 at size 0.
- Relief is `effectiveHeightScale = heightScale·(1.6 − 0.6·size)` (`params.ts:373-375`). Tiny worlds look chunkier.
- Props are `propScale = 0.058 − 0.042·size` planet radii tall (`params.ts:378-380`).

Some things are **not** size-scaled: the mesh frequency, the reach of the coast-moisture effect (0.42 rad), the terrace step and the crater count.

Tiny worlds vary much more from seed to seed. Across 60 seeds at f=32, Pocket's land fraction ranges from 22% (p5) to 51% (p95). Terra's ranges from 37% to 52%.

### 1.6 Craters (`generator.ts:190-243`)

**Count and shape.**

- Count = `round(craters^1.4 · 260) + 3` (`199`). That gives 13 craters at 0.1, 40 at 0.25, 102 at 0.5, 227 at 0.9 and 263 at 1.0.
- Each crater uses 4 RNG draws: 2 for its direction, 1 for its radius and 1 for its floor depth.
  - Radius: `r = (0.025 + U^3.2·0.3)·sizeScale`, so there are many small craters and a few large ones.
  - Influence reaches out to an angle of `1.9·r`.
  - Floor: a value in [−0.7, −0.35].
- The profile is a function of `t = chord/r`:
  - The cavity is `t²−1`, smooth-maxed with the floor (k = 0.3).
  - That result is smooth-minned with a rim term `0.45·min(t−1.75, 0)²`.
  - The whole profile is scaled by `0.12 + 1.6·r`, so bigger craters are deeper.
- Contributions from overlapping craters are summed and then softly clamped at −0.9 (`240`).
- Craters raise the rock channel to `0.6·(1 − smoothstep(0.7, 1.35, t))`.

**Cost and RNG.**

- The loop is brute force, O(V · count), with only a dot-product test for culling. That makes it the dominant extra cost on cratered worlds.
- Craters use their own RNG, `Rng(mixSeed(seed, 0xc4a7e5))`. The list is **prefix-stable**: raising `craters` adds craters without moving the existing ones.
- The whole catalogue can be **replayed from the seed without the mesh** (§8.3). Positions and radii replay exactly. Depths are only approximate, because of overlaps and the smooth clamps.

### 1.7 Terraces (`119-128`)

With `step = 0.12` terrain units:

```
stepped = (floor(h / 0.12) + smoothstep(0.38, 0.62, frac(h / 0.12))) · 0.12
h = lerp(h, stepped, terraces)
```

Terraces are applied after craters and everywhere, including the sea floor. Their steep risers then pick up slope-based rock colour at render time.

### 1.8 Climate

**Temperature** (`140`):

```
t0 = 1 − |y|^1.6 + 0.14 · fbm(p · 2.2sf, 2 oct)
```

- It depends only on latitude in planet-local coordinates, plus noise. Axial tilt is purely a rendering rotation (`PlanetView.ts:633`), so it has no effect on climate.
- There is **no altitude term here**. The lapse rate is applied wherever the temperature is used: `temp = t0 + temperature − 0.45 · max(h − seaLevel, 0)`. This appears in the terrain shader (`terrain.ts:160`), prop placement (`props.ts:326`) and CPU baking (`colors.ts:50`).

**Moisture** (`142`):

```
m = 0.5 + 0.95 · fbm(p·1.7sf + (11, 0, 0), 3 oct) + 0.12 · cos(6·lat)
```

The `cos(6·lat)` term creates Hadley and Ferrel-style bands: +0.12 at the equator, −0.12 at ±30°, +0.12 at ±60° and −0.12 at the poles.

**Distance to the coast** (`coastDistance`, `246-281`):

- A multi-source breadth-first search runs over the neighbour graph, starting from every vertex with `h ≤ seaLevel`.
- Distance = `hops · 1.1071487 / f` radians, where 1.107 is the arc length of an icosahedron edge.
- That distance feeds the final moisture (`153-154`):

  ```
  near = hasOcean ? 1 − smoothstep(0, 0.42, dist) : 0
  m = clamp(m + 0.26·near − 0.11, 0, 1)
  ```

  Coasts get +0.15. Interiors more than about 24° from the sea get −0.11. Worlds with `liquid: 'none'` get −0.11 everywhere.
- The search has no connectivity test. Any basin below sea level counts as "sea", including crater floors, and it also renders as water: you get lakes for free.
- Because moisture depends on `seaLevel` and `liquid`, both are `SOFT_REGEN_KEYS` (`params.ts:128`). Changing either updates the GPU at once, and the mesh is regenerated 350 ms later (`App.ts:325`).

### 1.9 Rockiness

The `w` channel holds mountain amount and crater rims. Slope-based rock is added at render time:

```
rockAmt = max(smoothstep(0.09, 0.2, slope), smoothstep(0.35, 0.85, rock))
```

This appears in `terrain.ts:168` (with noise jitter) and `colors.ts:58`.

**Slope depends on resolution.** Finer meshes have steeper local facets, so rock coverage and rock props vary with frequency (§2.7).

### 1.10 Ambient-occlusion baking (`ao.ts:5-33`)

- The height field is blurred with a repeated one-ring box blur. The number of iterations is `max(2, round(8·(f/120)²))` (`8`), which keeps the blur radius constant on the sphere. That is 2 iterations at f ≤ 60, 8 at f=120 and 20 at f=192.
- `cavity = blurred − h`, and `ao = clamp(1 − cavity·(cavity > 0 ? 2.4 : 0.9), 0.5, 1.08)` (`30`). On Terra the measured range is 0.50 to 1.08, with a mean of 0.96.
- AO is computed in **terrain units**, independent of `heightScale`. A planet with `heightScale = 0` still has darkened "valleys".
- How it is used:
  - Terrain shader: `albedo·(sun·diff·mix(1, ao, 0.45) + (ambient + sky)·ao)` (`terrain.ts:248`).
  - GLB export bakes `0.3 + 0.7·ao` into the vertex colours.
  - Moons call it with `freq·1.5` (`generator.ts:400`).

### 1.11 Mesh assembly (`161-178`)

- Each vertex sits at radius `r = 1 + h·relief`, where `relief = effectiveHeightScale`.
- **Smooth style:** an indexed mesh. Normals are area-weighted, accumulated from unnormalised cross products (`computeNormals`, `283-312`).
- **Low-poly style:** `toFlatMesh` (`315-356`) produces a non-indexed mesh with 3 vertices per face, face normals, and face-averaged `data` and `ao`.

### 1.12 What `generateTerrain` returns

**`MeshData`** (`generator.ts:12-21`)

| Field | Type and size | Contents |
|---|---|---|
| `positions` | Float32Array, V×3 | Planet-local positions. Radius 1 is the base sphere. |
| `normals` | Float32Array, V×3 | Smooth area-weighted normals, or per-face normals for low-poly. |
| `data` | Float32Array, V×4 | `x` = height in terrain units (compare with `seaLevel`; multiply by the relief to get radii).<br>`y` = base temperature (latitude + noise; no lapse, no global offset).<br>`z` = moisture, 0..1 (includes the coast term; no global offset).<br>`w` = rockiness, 0..1. |
| `ao` | Float32Array, V | Ambient occlusion, 0.5..1.08 |
| `indices` | Uint32Array (T×3), or `null` | `null` for low-poly meshes |

**`TerrainResult`** (`23-30`)

| Field | Contents |
|---|---|
| `mesh` | The `MeshData` above |
| `frequency` | The frequency actually used |
| `vertexCount` | `positions.length/3`. For flat meshes this is 60f², not the topology's 10f²+2. |
| `minHeight`, `maxHeight` | In terrain units, over the topology vertices |
| `landFraction` | Unweighted share of vertices with `h > seaLevel`, or 1 when there is no ocean |

**Not returned:** the crater list, the coast distances, neighbour lists, the separate continent/mountain/hill parts, biome information, any metadata about which traits were rolled, and any generator version.

**`MoonResult`** (`32-42`) holds `mesh`, `sizeFactor`, `orbitFactor`, `inclination`, `node`, `phase` and `speedFactor`.

**Output size per terrain:**

| f | 32 | 56 | 64 | 80 | 120 | 192 |
|---|---|---|---|---|---|---|
| Vertices | 10,242 | 31,362 | 40,962 | 64,002 | 144,002 | 368,642 |
| MB | 0.66 | 2.03 | 2.66 | 4.15 | 9.34 | 23.9 |

The data channels depend only on direction and the shape parameters, so the planet can be resampled at any resolution. The two exceptions depend weakly on the mesh: the moisture coast term (computed by search over the mesh graph) and AO (a blur over the mesh). In practice, `x`, `y` and `w` are pure functions of `(direction, ShapeParams)`.

---

## 2. Determinism

### 2.1 Random number primitives (`core/rng.ts`)

| Function | Lines | What it is |
|---|---|---|
| `hashString` | 4-11 | FNV‑1a. The UI uses it to turn a typed name into a seed (`ui/UI.ts:290`, `496`), after lowercasing. |
| `mixSeed(a, b)` | 14-19 | A murmur3-style finalizer |
| `mulberry32` | 22-31 | The pseudo-random generator |
| `Rng` | 33-69 | `range`, `int`, `chance`, `pick`; `normal` (Irwin–Hall with 4 samples rescaled to σ = 1, bounded at ±3.46σ); `unitVector` (2 draws) |
| `randomSeed()` | 71-76 | `crypto.getRandomValues`, falling back to `Math.random` |

### 2.2 Every seed path (salts)

| Consumer | Seed | Location |
|---|---|---|
| Terrain noise (all 9 `Simplex3` instances, one stream) | `mixSeed(seed, 0x7e11a)` | generator.ts:54 |
| Craters | `mixSeed(seed, 0xc4a7e5)` | generator.ts:117 |
| Moon *i* (two noises, bumpiness, craters, orbit, from one stream) | `mixSeed(seed, 0x300 + i·7919)` | generator.ts:367 |
| Prop sample pool (directions and per-sample seeds) | `mixSeed(seed, 0x7ee6)` | props.ts:375 |
| Forest-patch noise | `mixSeed(seed, 0xf0e5)` | props.ts:376 |
| Village *v* | `mixSeed(v.seed, 0x7111)` | props.ts:612 |
| Each house candidate; each tree decision | `new Rng(sample.seed)`, unsalted | props.ts:643, 676 |
| Rock decision | `mixSeed(s.seed, 0x50c4)` | props.ts:763 |
| Bush decision | `mixSeed(s.seed, 0xb005)` | props.ts:793 |
| Puff clouds (placement / noise) | `mixSeed(seed, 0x9f0f)` / `0x9f10` | props.ts:825-826 |
| Ring profile | `mixSeed(seed, 0x41a65)` | rings.ts:10 |
| Name | `mixSeed(seed, 0xa11ce)` | names.ts:14 |
| Cloud-field offset / storms | `mixSeed(seed, 0x5707)` / `0x5708` | PlanetView.ts:598, 637 |
| Stars and nebula | `mixSeed(seed, 0x5ca1ab1e)` | SpaceBackground.ts:158 |
| Aurora shape | `seed·0.0001` used as a phase | aurora.ts:76 |
| `randomPlanet` | `new Rng(seed)`, unsalted | randomize.ts:79 |
| Game worlds | `mixSeed(seed, 0x9a3e)` | game/worlds.ts:117 |

### 2.3 Sources of non-determinism

- **`Math.random` and `crypto`** appear only in `randomSeed()`, which invents new seeds (the UI reroll, `randomPlanet`'s default argument, game worlds). Outside generation they appear in game effects and sound (`src/game/*`).
- **Time** is not used by generation at all. Rendering animates with `uTime`: cloud drift, waves, lava, caustics and cloud rotation. Moon angles accumulate `dt` from a fixed start (the first moon starts at 1.25 rad, `PlanetView.ts:287`). The **planet** is reproducible; an exact frame is not.
- **Shader patterns that ignore the seed** (§10): the large-scale pattern of city lights (`terrain.ts:272-273`), the lava plates (`ocean.ts:64-67`), and fine detail noise.

### 2.4 Measured: byte identity

I hashed the full output of each case with SHA-256: Terra, Pocket, Luna, Toybox and Dune, each with props on. That covered terrain at f=120, `placeProps` with a budget of 6,000, 3 moons, the biome lookup table, the ring profile, puffs, `randomPlanet(123456)` and six names.

- Repeated calls within one process: **identical**.
- Two separate Node processes: **identical** for every hash.
- The generator never mutates the cached topology. It copies indices (`topo.indices.slice()`), so transferring results never detaches the cache.

### 2.5 Hazards when changing the random streams (important once we extend the generator)

1. **The nine terrain noise instances are drawn in sequence from one stream** (`generator.ts:54-64`). Inserting a new noise layer anywhere but at the end changes every later layer, and with it every existing planet. Append new layers at the end, or better, give them their own `Rng(mixSeed(seed, NEW_SALT))`.
2. **Craters** are prefix-stable (§1.6).
3. **Props.**
   - Pool directions are prefix-stable: 3 draws per sample (`props.ts:380-382`), consumed even when the ray misses.
   - Each sample carries its own seed, so each decision stays local to its sample.
   - However, everything is coupled through the spacing grid, the **shared budget**, and the pass order: villages, then trees, then rocks, then bushes. Moving a village moves the trees around it, and the budget cuts off later passes (§5.5).
4. **`randomPlanet(presetId, seed)`** spends its first draw choosing a preset, but only when no preset id is given (`randomize.ts:80`). So `randomPlanet('terra', s)` differs from `randomPlanet(undefined, s)` even when the second call happens to pick Terra.
5. **Moons:** each index has its own salt. Within one moon, the orbit parameters are drawn after the crater list, from the same stream. That is deterministic, but changing the moon's crater count would shift its orbit.

### 2.6 Worker and main thread

- The worker (`worker.ts:17-37`) and the fallback path on the main thread (`GeneratorClient.ts:65-81`) run the same module code. The only difference is that the worker transfers its arrays (`worker.ts:12-15`). In the same engine the results are identical.
- **Across engines:** ECMAScript leaves `Math.pow`, `asin`, `cos` and `exp` implementation-approximated.
  - V8 (Chrome, Edge, Node, Android WebView) uses its own fdlibm-derived code everywhere, so V8 platforms agree with each other.
  - Firefox and Safari can differ in the last bit.
  - Rounding to Float32 usually hides such differences, but they can still flip threshold decisions: crater culling, which vertices count as sea for the coast search, and prop probabilities. **Do not treat statistics recomputed in a browser as authoritative** (for value or trading). Persist the appraisal snapshot.

### 2.7 Two-pass generation (preview, then full) and resolution dependence

**Flow** (`App.ts:337-359`). A shape change on a smooth mesh does this:

1. A preview request is sent at f ≤ 56.
2. `scheduleFull` sets a **220 ms** timer, which sends the full request.

Supporting rules:

- `GeneratorClient` keeps at most one request in flight. A newer request **replaces** the queued one and merges its terrain/moons flags (`48-60`). Low-poly meshes skip the preview pass.
- Every terrain result calls `setTerrain`, then `updateProps()`, then `events.generated`. This happens **for both passes** (`App.ts:121-127`), so props are placed twice and visibly "pop" after the full pass. `TerrainResult` itself carries no preview flag; only `frequency` tells the passes apart.
- The full pass starts at least 220 ms after the request even though the worker sits idle. At f=120 on desktop, the final mesh appears after about 450 ms.
- Debounces: sea level and `liquid` trigger a full regeneration after 350 ms. `PROP_KEYS` trigger prop re-placement after 120 ms (`App.ts:325-327`).

**Measured resolution dependence:**

| Preset | Land fraction, f=24…192 | `maxHeight` f=24 → f=192 |
|---|---|---|
| Terra | 43.94–44.16% | 1.398 → 1.499 |
| Pocket | 41.51–41.57% | 1.264–1.355, not monotonic |
| Oceania | 17.89–18.30% | 1.134 → 1.304 |
| Luna | 100% | 1.065 → 1.148 |

Terra with props, budget 6,000, at f = 56 / 80 / 120 / 192:

| Kind | f=56 | f=80 | f=120 | f=192 |
|---|---|---|---|---|
| Rocks | 205 | 236 | 281 | 327 |
| Houses | 73 | 72 | 70 | 68 |
| Conifers | 1,600 | 1,607 | 1,569 | 1,545 |

Rocks are the most resolution-sensitive because their probability depends on slope.

### 2.8 Share links are not exact

`encodeParams` rounds every non-integer number to 4 decimals (`share.ts:45`). `randomPlanet` produces full-precision values (for example `continentScale·(1 + U·0.6 − 0.3)`). I round-tripped 40 random planets:

- Parameters changed for 40 of 40.
- The terrain mesh bytes differed for 40 of 40.
- Prop counts differed for 2 of 40.

The README's claim that "a link reproduces it exactly" holds only for hand-made planets whose values have at most 4 decimals.

---

## 3. Performance

Timings use `generateTerrain` on the Terra preset with no craters, with the topology cached, and take the median of 9–15 runs.

| f | Vertices | ms | ns per vertex |
|---|---|---|---|
| 24 | 5,762 | 9.7 | 1,685 |
| 32 | 10,242 | 17.0 | 1,661 |
| 48 | 23,042 | 37.6 | 1,633 |
| 56 (preview) | 31,362 | 48–61 | ~1,700 |
| 64 | 40,962 | 67–70 | 1,698 |
| 80 | 64,002 | 100–110 | 1,571 |
| 96 | 92,162 | 146 | 1,579 |
| 120 | 144,002 | 206–250 | 1,596 |
| 123 (natural on high) | 151,292 | ~263 | — |
| 160 | 256,002 | 417 | — |
| 192 | 368,642 | 654 | — |
| Low-poly f=18 (Toybox) | 3,242 topology vertices (19,440 flat) | 5–7 | — |

**Phase breakdown** (instrumented copy, ms):

| Case | noise | climate | craters | AO | normals / flat | neighbours | coast search | rest | total |
|---|---|---|---|---|---|---|---|---|---|
| Terra f=64 | 49.4 | 13.1 | – | 1.2 | 2.3 | 1.7 | 1.0 | 1.1 | ~70 |
| Terra f=120 | 140 | 42 | – | 10.5 | 6.8 | 5.0 | 4.0 | 2 | ~203 |
| Terra f=192 | 422 | 105 | – | 81 | 24 | 18 | 10 | 5 | ~658 |
| Luna f=120 (227 craters) | 167 | 49 | 134 | 15 | 9 | 9 | 0.2 | 2 | ~376 |
| Dune f=120 (craters 0.12, terraces 0.35) | 158 | 40 | 10.5 | 10 | 8 | 5 | 3 | 3.3 | ~246 |

Each vertex costs about 23–28 simplex evaluations: 6 for the warp, 6 for continents, 2 for the mask, 5 for ridges, 4 for hills, and 5 for climate.

**Crater cost at f=64:**

| `craters` | 0 | 0.1 | 0.25 | 0.5 | 0.75 | 1.0 |
|---|---|---|---|---|---|---|
| Crater count | 0 | 13 | 40 | 102 | 177 | 263 |
| ms | 69.8 | 67.5 | 70.8 | 78.4 | 86.9 | 96.6 |

**First call versus warm.** In a fresh process, the first call at f=64 took about 106 ms and the second about 65 ms (f=32: about 48 vs 28 ms; f=120: about 260 vs 230 ms). JIT warm-up therefore costs about 20–40 ms once per worker. Building a topology for a new frequency costs about 3 ms at f=33, 5 ms at f=65, 10 ms at f=121 and 29 ms at f=193.

**Presets at their natural frequency** (f=123 on high, 120 on medium):

- Most presets take 194–272 ms.
- Luna takes 336–357 ms.
- Toybox takes 5–7 ms.
- Preview passes (f=56) take 43–70 ms.

**Everything else:**

| Item | Measured |
|---|---|
| Moons | 1 smooth moon (f=40, 16k vertices, 88–210 craters): 13.6 ms. 2 moons: 34 ms. 4 moons: 66 ms. 4 low-poly moons: 1.7 ms. |
| `placeProps`, Pocket (tiny world, 5.2k-sample pool) | Fresh mesh: 26 ms at f=56, 39 ms at f=64, 63–70 ms at f=120, 165 ms at f=192.<br>Re-placement on the same mesh (cached locator and pool): 3–5 ms. |
| `placeProps`, Terra with props on (size 1, 42k-sample pool) | Fresh mesh: 83 ms at f=64, 139 ms at f=120, 210 ms at f=192. Cached: about 21–23 ms. |
| `placeProps`, Toybox with props on (flat f=18) | 54 ms fresh, 21.5 ms cached |
| Biome lookup table (64×64) | 5.3 ms |
| Ring profile | 0.2 ms |
| Puffs | 0.3 ms |
| `randomPlanet` | ~9.6 µs |
| Share encode + decode | ~22 µs |
| Building all 20 prop models (3,511 triangles) | 22 ms |
| `appraise()` prototype (§8, unoptimised) | 21 ms at f=64, 80–90 ms at f=120 |

**Phones (an estimate, not measured).** Expect 2–4× slower on mid-range phones: about 150–300 ms at f=64 and 0.5–1 s at f=120.

**Rendering cost.** The terrain is 82k triangles at f=64 and 288k at f=120. Six thousand props of about 100–400 triangles each add up to about 1M triangles, and the sun-shadow pass draws them again. Each `kind:variant` combination is one instanced draw call, plus one for its contact shadow: about 40 draw calls today.

**Recommendations for Pocket Cosmos:**

- Reveal at f=64–80, with an optional preview at f=32 (17 ms). Start the full pass immediately rather than after 220 ms.
- Move `placeProps` into the worker. It is DOM-free; run it before transferring the arrays.
- Use f=24–32 with no props for orbs on a shelf. Each costs 0.4–0.7 MB and 10–17 ms, or render thumbnails to textures instead.
- Noise and climate parallelise perfectly. Splitting the vertex range across 3–4 workers would give about 3× before reaching for WASM or GPU generation.
- `GeneratorClient` is **not a batch queue**: it drops intermediate requests. Generating several pods at once needs a real job queue.

---

## 4. Biomes and colour baking

### 4.1 Whittaker lookup (`planet/biomes.ts`)

Ten anchor points in (temperature, moisture) space map onto 7 biome colours (`14-25`):

| t | m | Biome key | Notes |
|---|---|---|---|
| 0.20 | 0.25 | cTundra | |
| 0.30 | 0.78 | cTaiga | |
| 0.42 | 0.05 | cTundra | Temperate and very dry: plays the role of cold steppe or desert |
| 0.55 | 0.32 | cGrass | |
| 0.56 | 0.72 | cForest | |
| 0.72 | 0.55 | cForest | |
| 0.88 | 0.06 | cDesert | |
| 0.68 | 0.10 | cDesert | |
| 0.83 | 0.36 | cSavanna | |
| 0.90 | 0.84 | cJungle | |

- **Colour at a point** (`biomeColorSrgb`, `30-51`): each anchor gets the weight `exp(−38·(Δt² + (0.85·Δm)²))`. Colours are blended in linear RGB and normalised, a soft Voronoi. Any point therefore resolves to the nearest anchor's colour, never to a gap.
- **Lookup table** (`buildBiomeLut`, `58-74`): a 64×64 RGBA8 sRGB texture, with moisture on x and temperature on y.
- **Rebuilding:** the rebuild key is the 10 anchor colours (`77-79`). `PlanetView` rebuilds the table only when the key changes (`PlanetView.ts:542-547`). The texture is tagged `SRGBColorSpace` with linear filtering (`189-193`).
- **Not in the table:** snow, rock, sand and the seabed are separate uniform colours. The seabed is `sand·0.35` lerped towards `cDeep` by 0.45.
- **Adding biomes is cheap on the colour side:** add anchors and palette keys, and the table and shader need no other changes. Props, however, have their own hard-coded climate rules (§5.4).

### 4.2 Terrain fragment shader, in order (`render/materials/terrain.ts:116-288`)

1. `elev = h − uSeaLevel`. A point is underwater if there is an ocean and `elev < 0`. Then `temp = data.y + uTempOffset − max(elev, 0)·0.45` and `moist = clamp(data.z + uHumidOffset)` (`157-161`).
2. Biome lookup at `uv = (moist + nd·0.06, temp + nd·0.04)`, multiplied by `0.9 + 0.2·noise` (`163-165`). Here `nd` is unseeded detail noise at `uDetailFreq = 12 + 9·size`.
3. `rockAmt` (`168`), computed with noise jitter.
4. Villages: a packed-earth plaza out to about 0.5R and a ring of fields from 0.85R to 1.5R in four crop colours. Fields need `smoothstep(0.08, 0.16, moist)·smoothstep(0.2, 0.3, temp)·(1 − smoothstep(0.12, 0.22, slope))` (`170-176`, `61-102`).
5. The rock colour is mixed in by `rockAmt` (`177`).
6. Beach: `1 − smoothstep(0.012, 0.045, elev)`, or `1 − smoothstep(0, 0.02, elev)` on low-poly meshes. Wet, darker sand sits within 0.014 above the waterline (`179-189`).
7. Snow: `1 − smoothstep(snowLine ± 0.025, temp)`, reduced on steep slopes (`191-192`).
8. Underwater: sand fades to seabed as depth goes from 0 to 0.3, with animated caustics (`194-206`).
9. Lighting, in this order:
   - Sun light passes through the atmosphere and is shadowed by rings, moons, the shadow map and clouds. Ambient and sky light come from the atmosphere colour, and AO is applied.
   - Snow gets a specular term and glitter.
   - Village glow, and city lights limited by a habitability mask: `temp` 0.3–1.05, `moist` > 0.14, not snow or rock, and `elev` < about 0.5 (`262-276`).
   - Lava cracks glow on land within 0.22 of the lava level (`277-282`).

### 4.3 Ocean shader (`render/materials/ocean.ts`)

- The ocean draws **the terrain geometry again, pushed out to the ocean radius** (`VERT 13-20`). It discards fragments where `seaLevel − h < −0.004` (`42-43`), so coastlines follow the triangles of the mesh.
- Water: `deepT = 1 − exp(−7·depth)` and `alpha = 1 − exp(−depth·lerp(42, 5, clarity))`. Also Fresnel sky reflection, a GGX sun glint, and surf foam within a depth of 0.02.
- Sea ice: `temp = data.y + offset` with **no lapse**. Ice appears where `temp < snowLine − ~0.035`, with noise (`158-172`).
- Lava branch (`62-84`): drifting crust plates and molten pools. Molten colour goes from `cDeep` to `cShallow`, and the crust is fixed near-black.
- Bioluminescence (`174-179`): `oceanGlow` multiplied by `cShallow`.

### 4.4 CPU mirror (`planet/colors.ts`)

- `terrainAlbedo` (`37-82`) repeats the shader's steps 1, 3 and 5–8 in linear RGB for GLB export (`exportGLB.ts:42-57`).
- It **omits** the noise jitter, village fields, wet sand, caustics, the flat-shading beach variant and all lighting.
- `waterColor` (`85-95`) gives the export's per-vertex water colour and alpha (+0.15).

### 4.5 Where each parameter takes effect

| Parameter | Baked on the CPU at generation | Applied live on the GPU | Re-run when it changes |
|---|---|---|---|
| Shape keys (`seed`, `size`, `lowPoly`, `detail`, `heightScale`, `continentScale`, mountains, `roughness`, `warp`, `terraces`, `craters`) | Everything | — | Preview pass, then full pass |
| `seaLevel` | Moisture coast term, `landFraction` | Elevation, beaches, ocean radius and depth, atmosphere and cloud radii | Instant, then full regeneration at 350 ms and props at 120 ms |
| `liquid` | `hasOcean` (coast term) | Ocean shown, lava branch | Same as `seaLevel` |
| `temperature`, `humidity` | — | Offsets into the lookup table, snow, sea ice, city lights | Instant; props at 120 ms |
| `snowLine` | — | Snow, sea ice | Instant; props |
| Biome colours | — | Lookup table rebuild (5 ms) | Props (foliage tints), because colour keys are in `PROP_KEYS` |
| Atmosphere, clouds, rings, lights, sun | — | Uniforms | — (puffs are re-placed when a puff key changes) |

---

## 5. Props

### 5.1 Kinds, variants and placement climate

Model size and colour data come from `props.ts` and `propGeometry.ts`, with triangle counts measured. Heights are in model units, where a tree is about 1.

| Kind | Variants: triangles, height | Where it grows | Tint (`colors`) | Secondary tint (`colors2`) |
|---|---|---|---|---|
| conifer | 0 spruce, 4 star tiers: 116, 1.08<br>1 tall pine, 3 tiers: 92, 1.13 | `temp` < 0.4, or < 0.5 inside forest patches (patch value > 0.25). The tall variant is 60% when `temp` > 0.32, otherwise 20%. | `vary(cTaiga, 0.14)` | Dark trunk `#4b3527` |
| broadleaf | 0 oak: 200<br>1 birch/poplar: 120<br>2 fruit tree: 160, 0.70 | Temperate (the default case). Birch share is 40% when `temp` < 0.52, otherwise 18%. | `mix(cForest, cGrass, U·0.25) ± 0.16`; birches get +35% grass | `#5e4330`; birch `#ddd6c8` |
| jungle | 0: 164<br>1 two canopies: 154 | `temp` > 0.74 and `moist` > 0.5 | `vary(cJungle)` | `#6b5946` |
| palm | 0 leaning, 8 fronds: 404<br>1: 376 | Warm coast: ocean present, `elev` < 0.075, `temp` > 0.72, `moist` > 0.18, not snowy; 75% of the time | `mix(cJungle, cGrass, 0.45)` | `#8f6e4c` |
| cactus | 0 saguaro: 176<br>1 barrel with blossoms: 120 | `temp` > 0.68 and `moist` < 0.24 | `mix(cGrass, cSavanna, 0.35)` | (unused) |
| bush | 0: 120<br>1 flowering: 220 | Forest edges and meadows. Not in tundra (`temp` < 0.25) or desert. | `mix(cForest, cGrass, 0.3–0.6)` | Same as tint |
| rock | 0 boulder: 80<br>1 cluster: 60<br>2 standing stone: 20, 0.75 | Ridges, slopes, deserts | `vary(cRock, 0.18)` | Same as tint |
| house | 0 cottage: 184<br>1 long house: 238<br>2 two-storey town house: 270, 1.25 | Villages | `vary(cRoof, 0.12)`, roof and shutters | One of 6 wall creams, ±0.04 (`props.ts:560`) |
| tower (chapel) | 0: 237, 1.86 | Village centre, when 8 or more houses are planned | `vary(cRoof, 0.08)`, roof and spire | `#ece8df` |

Snowy trees (`temp < snowLine + 0.02`) are mixed 50% towards `cSnow`.

### 5.2 Data layout

- **`PropSet`** (`props.ts:27-44`), one per kind, even when empty. All arrays are flat and planet-local:

  | Field | Type | Meaning |
  |---|---|---|
  | `positions` | Float32, ×3 | Base point, already sunk into the ground by `sink·scale` |
  | `ups` | Float32, ×3 | Unit vector for the model's +Y. A blend of the radial direction and the surface normal, controlled by `upMix`. |
  | `forwards` | Float32, ×3 | Unit vector for the model's +Z, perpendicular to `ups` |
  | `scales` | Float32 | Planet radii |
  | `colors`, `colors2` | Float32, ×3 | Linear RGB |
  | `variants` | Uint8 | Model variant |

- **`PropPlacement`** = `{ sets: PropSet[] in PROP_KINDS order, villages: VillageSite[] }`.
- **`VillageSite`** = `{ dir: unit vector, radius }`. Every site gets the same radius, `villageR`.
- The instance transform is `propMatrix` (`propGeometry.ts:757-775`), with X = up × forward.
- `upMix` per kind: trees 0.3, cactus 0.15, houses 0.25, chapel 0.15, bushes 0.5, rocks 0.7.
- `sink` per kind: trees and bushes 0.06, houses 0.04, rocks 0.15.

### 5.3 Sampling

- **Triangle locator** (`TriangleLocator`, `115-228`). Triangles are bucketed on a cube-map grid with `n = clamp(round(√(T/30)), 2, 160)` cells per face side. A triangle goes into every cell its projected bounding box overlaps. A ray from the centre is located with triple products, and the triangle test falls back to an exhaustive scan on a miss.
  - The locator is cached in a `WeakMap` keyed by the `positions` array (`234-243`).
  - `sampleSurface()` (`262-281`) reuses it for per-frame game queries. It never falls back, so it can return `false`.
- **Sample pool** (`samplePool`, `370-391`):
  - Size: `poolSize = clamp(round(4π·1.3 / scale²), 3000, 42000)`. That is about 5.2k samples on Pocket, 4.9k on Isle, and the 42k cap on a large world.
  - Each sample is a uniform random direction with a 32-bit per-sample seed.
  - Each sample also stores a forest-patch value: `fbm(dir · lerp(2.2, 6, size), 3 oct)`.
  - The pool is cached per mesh, seed and size, and **reused across climate changes**. `derive()` (`324-329`) reapplies sea level, temperature, humidity and the lapse rate to every sample on each call.
  - On worlds without an ocean, elevation is `max(h − seaLevel, 0.05)`.

### 5.4 Placement passes, in order (`placeProps`, `567-819`)

**Setup.** `scale = propScale(size)`. A spacing grid (`SpacingGrid`, `394-441`) with cell size `0.6·scale` keeps props apart; each point keeps its own radius and the spacing check is symmetric. One shared `budget = maxInstances` covers every pass. The function exits early when `trees + rocks + houses ≤ 0.001` (`574`).

**1. Villages** (`598-666`)

- Village radius: `villageR = scale·(2.6 + 2.4·houses)`. Number wanted: `max(1, round(houses·lerp(5, 14, size)))`, so at most 14.
- **Finding sites:** the first suitable samples, in pool order (the pool is uniformly random). A sample must be on land with a margin of 0.03 and have slope ≤ 0.1, rock ≤ 0.35 and `elev` ≤ 0.45. It must be farther than `3.2·villageR` from every other village. There is **no climate test**: villages can sit on snow or desert, but their fields only render where the climate is farmable.
- **Per village:**
  - Houses: `target = 5 + round((6 + U·10)·houses)`. At `houses` = 0.6 that is 9–15.
  - If `target ≥ 8`, a chapel goes at the centre.
  - The village then draws `40 + 14·target` candidates uniformly within the cap of radius `villageR`, multiplies each candidate's distance by a jitter of 0.7–1.3, and sorts nearest first. That yields a ragged edge.
  - A candidate is accepted if it is on land (margin 0.025) with slope ≤ 0.16, rock ≤ 0.5, and a free spot in the spacing grid.
  - Variant: within 0.45R, 45% become town houses (variant 2) and the rest cottages. Farther out, 30% become long houses (variant 1) and the rest cottages.
  - Houses get a scale of 0.8–1.1× and face the village square, ±0.4 rad.
- **Measured:** Pocket has 3 villages, 33 houses and 3 chapels. Snowglobe has 4, 54 and 4. Isle has 2, 18 and 2.

**2. Trees** (`669-755`), taken in pool order:

- Land margin 0.012. No trees within `0.85·villageR` of a village. Within `1.55·villageR` (the fields), 90% of trees are skipped.
- **Palms:** the warm-coast rule in §5.1, with `prob = trees·0.65·(1 − slope term)`.
- **Everything else:**
  - Skip beaches (`elev` < 0.035).
  - Probability: `prob = smoothstep(0.02, 0.3, forest + (moist − 0.45)·0.7)·(0.2 + 0.8·smoothstep(0.1, 0.6, moist))·trees·1.25`, multiplied by `(1 − smoothstep(0.2, 0.36, slope))` and `(1 − smoothstep(0.45, 0.85, rock))`, and by 0.45 when snowy. These **patches and meadows** come from the forest noise plus moisture.
  - Kind: chosen by the climate rules in §5.1. Cactus replaces the probability with `trees·0.18·(1 − slope term)`, ignoring forest patches.
- Accept when `U < prob`.
- Size: `scale·(0.75–1.25)` times a kind factor (jungle 1.15, cactus 0.75, palm 1.05).
- Spacing: `ts · {cactus 0.9, palm 0.4, others 0.42}`.

**3. Rocks** (`757-783`), taken in **reverse** pool order:

- Land margin −0.005, so rocks can sit just below the waterline. Not within `1.4·villageR` of a village.
- Probability: `rocks·(0.04 + 0.5·smoothstep(0.3, 0.85, rock) + 0.4·smoothstep(0.12, 0.3, slope) + 0.3·desert)`, multiplied by 0.6.
- Variants: 50% boulder, 32% cluster, 18% standing stone. Size `scale·(0.35–0.9)`. Spacing 0.7×.

**4. Bushes** (`785-816`):

- Land margin 0.04. Not within `0.75·villageR` of a village. Not in tundra or desert.
- Probability: `trees·0.4·smoothstep(−0.3, 0.05, forest + (moist − 0.45)·0.7)·wet`. Inside the fields ring the probability is `trees·0.12·wet`.
- 25% of bushes are the flowering variant. Size 0.38–0.63. Spacing 0.45×.

### 5.5 Budgets and caps

- `maxInstances` is the quality level's `maxProps`: low 1,500, medium 3,500, high 6,000 (`quality.ts:36,47,58`), passed in by `App.updateProps` (`App.ts:383`). Export uses the same value.
- **Tiny worlds never reach the budget.** Pocket placed 996 props at every budget.
- **Large prop-heavy worlds do**, and later passes are starved. Terra with trees 0.8, rocks 0.4 and houses 0.5:

  | Budget | Placed | Bushes | Rocks |
  |---|---|---|---|
  | 1,500 | Villages and about 1,430 trees | 0 | 0 |
  | 3,500 | Villages and about 3,430 trees | 0 | 0 |
  | 6,000 | 5,944 in total | 1,053 | 281 |

  Prop counts are therefore **device-dependent**.
- Other caps:
  - Up to 14 villages are placed, but the shader paints only 16 (`MAX_VILLAGES`, `PlanetView.ts:723`).
  - Puffs are capped at 260.
  - The sun-shadow radius assumes props are at most `propScale·1.9` tall (`PlanetView.ts:467`). Taller props are clipped out of the shadow map. The chapel is already 1.86.

### 5.6 Puffy clouds (`placePuffs`, `822-866`)

- Puffs are built with a `SetBuilder('rock')`; the kind label is meaningless here.
- Size: `scale = propScale·2.5·(0.7 + 0.3·min(2, cloudScale/1.6))`.
- Count target: `min(260, round(cloudCoverage·4π / (scale²·6)))`. Up to `target·40` tries.
- A try is kept where `fbm(dir·1.8, 2 oct) ≥ 0.08 − (coverage − 0.5)·0.7 + 0.25·|y|`. That gives weather clusters, with fewer clouds near the poles.
- Puffs sit on the cloud shell with spacing 0.9×, are white, and get a random rotation.
- Pocket gets 48 puffs in 0.3 ms. Large worlds hit the cap and look sparse; puffs are designed for tiny worlds.

### 5.7 How the renderer consumes props (`PlanetView.ts`)

- The constructor builds every `kind × variant` geometry and contact-shadow disc from `PROP_KINDS` and `PROP_VARIANTS` (`216-221`).
- `setProps` (`307-326`):
  - Writes the village uniforms (at most 16).
  - Groups instances by variant into one `InstancedMesh` per `kind:variant`. Each mesh is allocated with capacity `max(32, 1.25·count)` and grows when needed. Instance colour comes from `colors`. The `aTint2` instanced attribute on the shared geometry carries `colors2`.
  - Adds a contact-shadow `InstancedMesh` that shares the prop mesh's `instanceMatrix` (`345-394`).
- `setPropScale` lets a game hide or knock over a single prop (`332-343`).
- `src/game/PropField.ts` derives collision cylinders from each geometry's bounding box automatically.

### 5.8 The Builder API (`render/propGeometry.ts:68-238`)

**Model space.** +Y is up, the base sits at y=0, the front faces +Z, and a tree is about 1 unit tall. Instances are scaled by `PropSet.scales`.

**Output.** Every model is **non-indexed and flat-shaded by default** (3 vertices per triangle), with these attributes:

| Attribute | Meaning |
|---|---|
| `position`, `normal` | Standard |
| `aPart` | Colour channel |
| `aAO` | Baked ambient occlusion |
| `aSway` | Wind amplitude |

**Builder state.** Set these before emitting primitives:

| Property | Default | Effect |
|---|---|---|
| `ao: (p: V3) => number` | `1` | Per-vertex AO from the model-space position. Helper: `heightAO(y0, y1, low)` (`242`). |
| `sway: (p) => number` | `0` | Wind weight. Helpers: `trunkSway`, `crownSway` (`244-245`). The shader moves xz by `gust·aSway·uWind`. |
| `facet` | 0.05 | ± random brightness per facet, seeded by the `Builder(seed)` constructor |
| `xf: (p) => V3` | identity | A transform applied to every vertex, e.g. to build a roof and rotate it (`tower`, `619`) |
| `normalFn: ((p) => V3) \| null` | `null` | Per-vertex normals, which gives **smooth shading** (cloud puffs use ellipsoid normals, `661`). `null` means flat face normals. |

**Primitives.**

| Primitive | What it builds |
|---|---|
| `tri(a, b, c, part, twoSided?, ao?: V3)` | One triangle. The optional `ao` sets explicit per-corner AO. |
| `quad(a, b, c, d, part, twoSided?)` | Two triangles |
| `frustum(p0, p1, r0, r1, sides, part, phase = 0, caps = true)` | A cylinder or cone (cone when `r1 = 0`) along any axis |
| `box(x0, x1, y0, y1, z0, z1, part)` | Axis-aligned box |
| `panel(side: '+x' \| '-x' \| '+z' \| '-z', plane, c, hw, y0, y1, part, e = 0.006)` | A decal rectangle just in front of an axis-aligned wall (windows, doors, frames) |
| `blob(c, r, scale: V3, jitter, seed, part, detail = 0)` | A jittered icosahedron (`THREE.IcosahedronGeometry`) |
| `tier(y, r, h, points, part, rnd, phase)` | A conifer star tier |
| `frond(base, angle, len, width, droop, rise, segs, part)` | A two-sided drooping leaf |
| `build()` | Returns a `THREE.BufferGeometry` |

Composite helpers, private to the module: `gableRoof`, `windowAt` (glass, frame, muntins, optional shutters), and `house(HouseSpec, seed)`.

**Tint channels** (the `PART` table at `13-29`, resolved in `render/materials/props.ts:112-119`):

| `aPart` | Name | Colour source |
|---|---|---|
| 0 | wood | Fixed `#6b4a33` |
| 1 | tint | Per-instance `colors` (`instanceColor`). With `aSway` > 0.01 it is lit as foliage (wrap and translucency); otherwise it gets a faint sheen. |
| 2 | wall | Per-instance `colors2` |
| 5 | trunk | Per-instance `colors2` (the same as wall) |
| 3 | window | Fixed glass `#2c3a4d` with Fresnel sky reflection; **glows `#ffb85c` at night** |
| 6 | stone | Fixed `#8f8a82` |
| 4 | cloud | Puffs only |
| 7 | accent | Fixed blossom `#ff9db8`. Any id not listed above also falls through to this colour. |

Parts 0, 2 and 6 also get a faint warm bounce at night.

**Limits.** There are only **2 per-instance colours**, and wall and trunk share one. There is no emissive channel except windows, no transparency, no metalness and no animation besides sway. Export (`exportGLB.ts:321-333`) handles exactly the listed parts.

**Other pieces.** Contact shadows come from `SHADOW_SHAPE` (`695-732`), an ellipse per variant `[rx, rz, cz, groundY]`. Model variants are chosen with `propGeometry(kind, variant)` (`670-692`), an exhaustive `switch` that clamps the variant.

### 5.9 Adding a new prop kind, end to end

Example kinds: skyscraper, glass dome, antenna, crystal spire, ruins, wind turbine, space-elevator base. I built the three sketches below with the upstream `Builder`, without a browser, to confirm the API. Measured sizes: skyscraper 144 triangles (v0) and 200 (v1), glass dome 204, crystal spire 40.

**Step 1: the model** (`render/propGeometry.ts`).

```ts
function skyscraper(variant: number): THREE.BufferGeometry {
  const b = new Builder(1101 + variant);
  b.facet = 0.02;
  const w = variant === 0 ? 0.16 : 0.12;
  const h = variant === 0 ? 1.4 : 2.1;
  b.ao = heightAO(0, 0.3, 0.6);
  b.box(-w - 0.03, w + 0.03, 0, 0.06, -w - 0.03, w + 0.03, PART.stone); // plinth
  b.box(-w, w, 0.06, h, -w, w, PART.wall);                              // body, uses colors2
  b.ao = () => 0.95;
  for (let y = 0.12; y < h - 0.08; y += 0.1)
    for (const side of ['+x', '-x', '+z', '-z'] as const)
      b.panel(side, w, 0, w * 0.8, y, y + 0.05, PART.window, 0.004);     // glowing window bands
  b.box(-w * 0.7, w * 0.7, h, h + 0.05, -w * 0.7, w * 0.7, PART.tint);  // roof cap, uses colors
  b.frustum([0, h + 0.05, 0], [0, h + 0.45, 0], 0.012, 0.004, 4, PART.stone); // antenna
  return b.build();
}
// Glass dome: set b.normalFn to the sphere normal (smooth shading), quads with PART.window,
// sitting on a PART.stone frustum ring.
// Crystal spire: several b.frustum(base, tip, r, 0, 6, PART.tint) cones leaning outwards, b.facet = 0.12.
```

Then add a `case` to `propGeometry()` and an entry to `SHADOW_SHAPE`. TypeScript's `Record<PropKind, …>` reminds you of the shadow entry.

**Step 2: registration.**

- In `planet/props.ts`, extend the `PropKind` union, `PROP_KINDS` and `PROP_VARIANTS` (`12-25`). `PlanetView`, `PropField` and the export then pick the kind up automatically.
- In `export/exportGLB.ts`, add the kind to `KIND_NAMES` and `TINT_NAMES` (`254-276`).

**Step 3: placement.** Add a pass in `placeProps`:

- Put it **after** the existing passes, or give it a reserved budget. Otherwise every existing planet changes (spacing grid and budget order, §2.5).
- Use the per-sample seed with a **new salt**: `new Rng(mixSeed(s.seed, 0x5c15))`.
- Add each placed prop to the `SpacingGrid` and decrement `budget`.

Where candidates can come from:

- The pool.
- `capDirection` around anchor sites, as villages do. A city core could be an "uber-village" with skyscrapers near the centre and houses outside.
- Global features: an antenna on the highest peak, a space-elevator base on the equator.

**Step 4: parameters.** If a density slider is needed (for example `cities`):

- Add it to `PlanetParams`, `DEFAULT_PARAMS` and `RANGES` (`params.ts`).
- Add it to `PROP_KEYS`.
- **Append** it to `SHARE_KEYS`; the list is append-only.
- Add it to the UI schema.
- Raise the shortcut test `trees + rocks + houses ≤ 0.001` (`props.ts:574`) to include it.

**Step 5: special looks.**

- **Emissive crystals:** add a part id (for example 8 = glow), an `else if (part == 8)` branch in `render/materials/props.ts` and an export material.
- **Transparent glass domes:** need their own material or `InstancedMesh`. The prop material is opaque.
- **Turbine rotors:** need a new vertex attribute and shader rotation, or per-frame instance matrices updated on the CPU. `aSway` only sways in xz.
- **Tall structures** (skyscrapers 2.5 units, elevator bases): raise the prop-height term in `PlanetView.renderShadows` (`467`) and in the game's ship clearance.

**Budget per prop.** Keep each model at about 50–400 triangles. Each variant adds 2 draw calls plus its share of the shadow pass.

---

## 6. Moons and rings

### Moons

**Mesh** (`generateMoons` / `generateMoon`, `generator.ts:360-413`):

- Seeded with `mixSeed(seed, 0x300 + i·7919)`.
- Mesh: f=40, or f=6 for low-poly.
- Height: `fbm(p·1.6, 4 oct)·bumpiness` (0.15–0.4).
- Craters: `applyCraters` with an amount of 0.45–0.85, i.e. **88–210 craters**, and a size scale of 1.
- Relief 0.09. `data.z` holds the dark maria mask: `smoothstep(−0.1, 0.35, fbm(p·1.2, 3 oct))`. `data.y` = 0.

**What varies per seed:**

| Value | Range |
|---|---|
| `sizeFactor` | 0.65–1.25 |
| `orbitFactor` | 0–1 |
| `inclination` | ±0.3 rad |
| `node`, `phase` | 0–2π |
| `speedFactor` | 0.8–1.2, retrograde 15% of the time |

**From parameters** (shared by all moons): `moons` (0–4), `moonSize` and `cMoon`. There is one colour and one material (the terrain shader with `MOON` defined) for every moon.

**Orbits** are computed at render time (`PlanetView.ts:653-695`):

- The innermost orbit starts at `max(1.62, atmosphereOuter + 0.35, ringOuter + 0.2)`.
- Each moon's radius is `previous + size + 0.12 + 0.3·orbitFactor`, so orbits never collide.
- Angular speed is `0.3·speedFactor / (r/2.2)^1.5`, which is Kepler-like.
- Moons are tidally locked, and their eclipse shadows are limited to 4 moons.

### Rings

**Profile** (`buildRingProfile`, `rings.ts:9-42`):

- A 512×1 RGBA8 texture whose alpha is density.
- Built from a broad 2-octave fbm, ringlets at a band frequency of 14–26 and ×4.1, and 1–2 gaps (positions 0.3–0.8, widths 0.012–0.035).
- The outer part fades by a factor of 0.6–0.85, and both edges are soft.
- Tint comes from noise between `cRing1` and `cRing2`.
- **What varies per seed:** only the profile (gap positions, band frequency, fade and noise).
- **What parameters control:** `rings` (opacity), `ringInner`, `ringOuter` and the two colours.

**Geometry and lighting:**

- Rings are always **equatorial**: their normal is the tilt group's +Y, so they tilt with `axialTilt`.
- The ring is a flat annulus rendered in a back pass and a front pass.
- The planet casts shadows on the ring, and the ring casts shadows on the planet (`common.ts:146-156`).
- There is one ring system, with no particles.

---

## 7. Presets and randomize

### 7.1 Presets (`presets.ts:17-455`)

A preset is `DEFAULT_PARAMS` plus a patch, run through `sanitizeParams`. Every preset renders at f=123 on high quality except Toybox (f=18). The table lists the non-colour parameters each preset changes; the measured columns are at f=64.

| Preset | Kind and seed | Defining parameters | Measured surface | Props |
|---|---|---|---|---|
| **terra** | Terran, 1337 | Defaults: size 1, sea level 0.05, mountain height 0.8, mountain scale 1.6, warp 0.6, 1 moon, no props | Land 44%: forest 9.7, jungle 5.1, taiga 4.6; snow 8.6; sea ice 2.4 | — |
| **pocket** | Tiny, 5150 | Size 0.05, heightScale 0.06, sea level 0.1, temperature +0.08, humidity +0.22, trees 0.85, rocks 0.35, houses 0.6, puffs, bright greens | Land 42% | 873 trees, 3 villages, 33 houses |
| **isle** | Tiny, 777777 | Size 0, heightScale 0.07, sea level 0.34, continentScale 1.6, temperature +0.28, humidity +0.35, snowLine 0.02, clarity 0.85, foam 0.9, trees 0.9, houses 0.35, 0 moons | Land 17.5%, 10 islands | 337 trees, 2 villages |
| **snowglobe** | Tiny, 2412 | Size 0.08, temperature −0.3, snowLine 0.3, trees 0.9, houses 0.7, aurora 0.9 | Snow 30%, sea ice 17.5% | 784 trees, 4 villages, 54 houses |
| **oceania** | Ocean, 90210 | Sea level 0.33, continentScale 1.7, warp 0.85, temperature +0.15, humidity +0.3, storms 0.8, 2 moons | Land 18.6% in 281 pieces | — |
| **dune** | Desert, 4242 | Sea level −0.42, temperature +0.35, humidity −0.55, terraces 0.35, craters 0.12, mountain scale 2.2, orange sky and haze, 2 moons | Land 81%, desert 41% | — |
| **rust** | Arid, 2024 | `liquid: 'none'`, humidity −0.4, craters 0.45, mountain height 0.9, red palette, atmosphere 0.45, haze 0.75 | Rock 22%, snow 13.5% | — |
| **glacia** | Frozen, 777 | Temperature −0.42, snowLine 0.22, mountain height 1.0, aurora 1, rings 0.55 | Snow 31%, sea ice 22% | — |
| **inferno** | Volcanic, 666 | `liquid: 'lava'`, mountain height 1.1, mountain scale 2.4, roughness 0.75, warp 1.0, craters 0.25, near-black palette, orange sky, haze 0.8, bloom 0.8 | Lava 52% | — |
| **xeno** | Alien, 31337 | Warp 1.2, mountain scale 2.8, terraces 0.2, purple palette, ocean glow 0.35, green sky, cyan city lights, pink aurora, rings 0.7 | — | — |
| **candy** | Pastel, 1234 | heightScale 0.04, roughness 0.25, terraces 0.3, pastel palette, pink sea, rings 0.85 | — | — |
| **luna** | Barren, 1969 | `liquid: 'none'`, craters 0.9, atmosphere 0, no clouds, heightScale 0.036, greys | Rock 33.5% | — |
| **toybox** | Low-poly, 8086 | `lowPoly`, detail 0.22 (f=18), heightScale 0.07, waves 0 | — | — |

**What drives visual identity:**

1. **The palette** (10 biome colours, sea colours, sky and haze) separates Terra, Xeno, Candy and Inferno more than any shape parameter.
2. **Liquid type plus sea level.**
3. **Temperature, humidity and snow line**, which control snow, ice and desert.
4. **Style:** `size` and `lowPoly`.
5. **Atmosphere:** colour and density.
6. **Clouds:** coverage and layer versus puffs.
7. **Rings and moons.**

Measured one-at-a-time sensitivity: base Terra at f=40, each parameter swept across the range in the table. The score is the total-variation distance between the two surface-class distributions (ocean, sea ice, snow, rock, beach and the 7 biomes).

| Parameter | Sweep | Distance |
|---|---|---|
| seaLevel | −0.4 → 0.4 | 63% |
| temperature | −0.4 → 0.4 | 49% |
| humidity | −0.4 → 0.4 | 28% |
| snowLine | 0 → 0.3 | 17% |
| continentScale | 0.6 → 2.2 | 15% |
| craters | 0 → 1 | 14% |
| size | 0 → 1 | 10% |
| **seed** | 1 → 2 | **8.5%** |
| mountainHeight | 0 → 1.4 | 7% |
| warp | 0 → 1.4 | 4% |
| terraces | 0 → 1 | 2% |
| mountainScale | 0.8 → 3 | 1.3% |
| roughness | 0 → 1 | 0.9% |

Warp, mountain scale and roughness change the *texture* of the terrain (coastline swirls, ridge density, hilliness) but barely change the class proportions.

### 7.2 `randomPlanet` (`randomize.ts:78-126`)

**Steps:**

1. Pick a preset, weighted (`WEIGHTS`, `7-21`; total 19.2). Measured over 20,000 seeds:

   | Preset | Share |
   |---|---|
   | terra | 21.0% |
   | pocket | 13.1% |
   | oceania | 10.1% |
   | isle | 7.8% |
   | glacia | 7.6% |
   | dune | 7.3% |
   | snowglobe | 6.6% |
   | xeno | 6.0% |
   | candy | 5.2% |
   | rust | 5.1% |
   | inferno | 4.9% |
   | toybox | 2.7% |
   | luna | 2.6% |

2. Set `seed`, `name = planetName(seed)` and `preset`.
3. **Jitter** (multiplicative `v·(1 ± spread)`): `continentScale`, `mountainHeight` and `mountainScale` ±30%; `roughness` ±25%; `warp` ±35%; `cloudScale` ±20%.
4. **Add normal noise:** `seaLevel` σ0.06, `temperature` σ0.06, `humidity` σ0.08. If clouds are on, `cloudCoverage` gets σ0.07, clamped to 0.03–0.8.
5. **Replace outright:** `cloudStorms` 0.15–0.9, `axialTilt` 4–32°, sun azimuth 52–78°, sun elevation 4–22°.
6. **Size:** presets with size < 0.5 get `size + N(0, 0.05)`, clamped to [0, 0.3]. Large presets stay at 1.
7. **Colours:** a 16% chance (never for Luna or Inferno) of `alienPalette`, which spreads harmonious HSL hues over the biomes, sea, sky, city lights and aurora (`57-75`). Otherwise a hue shift of N(0, 7°) on the biome, sea and snow colours.
8. **Moons:** 0/1/2/3 with probability 25/40/25/10% (Luna gets at most 1). `moonSize` 0.1–0.24.
9. **Rings:** a preset without rings gains them with probability 22% (opacity 0.5–0.9, inner radius 1.35–1.7, width 0.5–1.2, colours derived from sand and rock). A preset with rings loses them 30% of the time. Measured: 30.1% of random planets have rings.
10. Finally `sanitizeParams`, which clamps the jittered values and piles some up at the range edges (for example Xeno's warp at 1.5).

**Never randomized:** `liquid`, `lowPoly`, `detail`, `heightScale`, `terraces`, `craters`, `snowLine`, `trees`, `rocks`, `houses`, `cloudStyle`, the atmosphere (density, height, haze, sky colour; the sky colour changes only inside the alien palette), `cityLights`, `aurora`, `oceanGlow`, `cRoof`, sun intensity and the sizes of large presets. The structure always comes from the preset: 13 combinations over 20,000 seeds. The game's flight mode adds three "environments" per tiny family (`game/worlds.ts:33-104`), a useful pattern for adding variety.

### 7.3 Gaps for much richer variety

| Pocket Cosmos body | Available upstream today | Missing |
|---|---|---|
| Ecological planet | Yes: terra, pocket, isle | Rivers, lakes (only basins below sea level), erosion, seasons, rain shadow |
| Ocean world | Yes: oceania, or sea level near 1 | Seabed features (trenches, reefs), archipelago-scale control |
| Ice world | Partly: glacia and snowglobe are cold terran worlds | Ice-sheet terrain (crevasses, pressure ridges), cryovolcanoes, ice as a solid shell |
| Lava world | Yes: inferno | Volcanoes, calducts, calderas, lava rivers, emissive land, a **seeded** lava-plate pattern |
| Desert | Yes: dune, rust | Dune fields (ripple or barchan noise), mesas beyond terraces, dust storms |
| Crystal world | No | Faceted cellular (Voronoi) terrain, emissive veins, crystal props, a glint or refraction shader |
| Gas giant | No | A separate body renderer: zonal bands with shear and domain warp, vortices (`uStorms` can be reused), no terrain mesh, deep atmosphere, many moons and rings |
| Star | No | An emissive sphere (granulation, limb darkening, corona), a spectral-class colour, and lighting that comes from the body itself (the scene assumes an external sun with a fixed colour `(1, 0.96, 0.9)`, `PlanetView.ts:504`) |
| Moon or asteroid as a find | Partly: the luna preset; `generateMoon` is minimal | Irregular shapes (all bodies are radially displaced spheres), ray craters, icy lineae |
| High-civilization world | Weak: at most 14 villages, plus city-light noise on the night side | Cities and skyscrapers, roads and networks, a daytime urban texture, light maps driven by the settlement map, orbital stations and satellites |
| Dyson sphere or megastructure | No | New geometry layers: lattice shells, orbital rings, elevators, ringworlds; emissive panels |
| Anomaly | No | Non-spherical shapes (cube, torus, shattered, hollow), floating islands, glitch shaders |

Gaps that cut across all body types:

- The biome taxonomy has 7 entries and the prop climate rules are hard-coded.
- Climate does not depend on axial tilt, tidal locking or star type.
- All moons share one material and one colour, with a maximum of 4.
- There is one equatorial ring system.
- There is one cloud deck plus cirrus.
- `randomPlanet` never changes structural switches.
- There is **no output of rolled traits or a generator version**, for example whether the alien palette was applied.

---

## 8. Measurable features for game attributes

### 8.1 Area weighting

Each vertex represents an area of 1/3 of the summed area of its adjacent triangles, measured on the unit sphere. The sum checks out at 12.5661 for f=120, against 4π = 12.5664. Unweighted vertex counts (which `landFraction` uses) are within 0.4 percentage points for smooth meshes, but 1.5 points off for low-poly meshes. Use weights.

The height field does not depend on `lowPoly` or `detail`. **Always appraise a smooth canonical mesh** (for example f=64 with `lowPoly: false`), whatever the display style.

### 8.2 Formulas and code (these mirror the shader thresholds)

For each topology vertex *v* with weight *a*, `(h, t0, m0, rk) = data[v]`, and slope `s = 1 − n·r̂`:

```ts
const elev  = h - p.seaLevel;
const ocean = p.liquid !== 'none' && elev < 0;
const temp  = t0 + p.temperature - Math.max(elev, 0) * 0.45;      // land temperature with lapse
const moist = clamp01(m0 + p.humidity);
const rockAmt  = Math.max(smoothstep(0.09, 0.2, s), smoothstep(0.35, 0.85, rk));
const snowAmt  = (1 - smoothstep(p.snowLine - 0.025, p.snowLine + 0.025, temp)) * (1 - 0.8 * smoothstep(0.22, 0.5, s));
const seaIce   = ocean && t0 + p.temperature < p.snowLine - 0.035;  // ocean.ts: no lapse
const beachAmt = p.liquid !== 'none' ? (1 - smoothstep(0.012, 0.045, elev)) * (1 - 0.7 * rockAmt) : 0;
const habit    = smoothstep(0.3, 0.46, temp) * (1 - smoothstep(0.92, 1.05, temp)) * smoothstep(0.14, 0.34, moist)
               * (1 - snowAmt) * (1 - 0.85 * rockAmt) * (1 - smoothstep(0.08, 0.5, elev)); // city-light mask
// Classify land as snow > rock > beach > biome. Biome = argmax over the summed Whittaker weights per key (§4.1).
```

| Feature | Formula or source | Cost |
|---|---|---|
| Ocean / land / lava fraction | Σa over ocean vertices ÷ 4π. Lava fraction = ocean fraction when `liquid === 'lava'`. | O(V) |
| Per-biome area fractions | The classification above | O(V·10) |
| Ice cover | Land snow (`snowAmt` > 0.5) plus sea ice | O(V) |
| Mountain relief | `(maxHeight − seaLevel)·effectiveHeightScale`, in planet radii. Also the p95 of land elevation, and mountain coverage = Σa where `rk` > 0.3. Use a canonical f, because `maxHeight` is resolution-sensitive. | O(V) |
| Ocean depth | Mean or maximum of `seaLevel − h` over ocean vertices | O(V) |
| Continents and islands; coastline | Breadth-first search over land using `buildNeighbors` on the canonical topology. Coastline = number of land–ocean edges × `1.107/f`. | O(V) |
| Crater count and sizes | Replay without the mesh (§8.3). Exact count, positions and radii. | O(count) |
| Forest cover and tree count | Σ counts of conifer, broadleaf, jungle, palm and cactus from `PropSet.count`. Cover = trees ÷ (land area / propScale²). Per-kind counts give the forest type (boreal, temperate, tropical, desert). Use a **fixed budget** (e.g. 6,000) and the canonical mesh. | Props pass |
| Villages, houses, chapels | `villages.length`, plus the `house` and `tower` counts | Props pass |
| Habitability | Σ(a·habit) ÷ 4π. Gate it on `atmoDensity` > 0 and liquid ≠ none. The raw mask gives Luna 12.9% "habitable". | O(V) |
| Atmosphere and clouds | Parameters: `atmoDensity`, `atmoHeight`, `haze`, `cSky`, `cloudCoverage`, `cloudStorms`, `aurora`. The real cloud coverage exists only on the GPU (`common.ts:167-205`, using a *different* GLSL simplex), so use the parameter. | O(1) |
| Rings | `rings` (opacity), width `ringOuter − ringInner`, and the mean alpha of `buildRingProfile` for "mass" | 0.2 ms |
| Moons | `moons`, size `moonSize·sizeFactor`, retrograde (`speedFactor` < 0), `inclination` | O(1) |
| Possible energy inputs | Stellar: `sunIntensity·(1 − cloudCoverage·cloudOpacity)`. Geothermal: lava fraction and mountain relief. Tidal: Σ moon size³ / orbit radius³. Wind: `cloudSpeed` and `cloudStorms`. Hydro: relief × moisture. | O(1) |
| Possible mineral inputs | Rock fraction, relief, crater count and large-crater count, desert fraction, low vegetation | — |

### 8.3 Replaying the crater catalogue (verified against the mesh)

```ts
function craterCatalog(seed: number, craters: number, size: number) {
  if (craters <= 0.001) return [];
  const rng = new Rng(mixSeed(seed, 0xc4a7e5));
  const sizeScale = 1 / Math.pow(sizeFrequencyFactor(size), 0.7);
  const count = Math.round(Math.pow(craters, 1.4) * 260) + 3;
  return Array.from({ length: count }, () => {
    const dir = rng.unitVector();                                  // 2 draws, same order as applyCraters
    const radius = (0.025 + Math.pow(rng.next(), 3.2) * 0.3) * sizeScale;
    const floor = rng.range(-0.7, -0.35);
    return { dir, radius, depth: -floor * (0.12 + radius * 1.6) }; // depth approximate (overlaps)
  });
}
```

For Luna this gives 227 craters, 54 of them with radius > 0.15 rad and 20 with radius > 0.25 rad. For an isolated crater, the predicted depth matched the measured change in height exactly (0.412). This works only for planets: a moon's craters share the moon's random stream.

### 8.4 Measured on every preset (f=64, budget 6,000, percentages of the whole sphere)

| Preset | Land | Ocean or lava | Sea ice | Snow | Rock | Habitable (raw) | Relief, % of radius | Mean land temp / moisture | Land masses > 0.1%, largest | Top biomes |
|---|---|---|---|---|---|---|---|---|---|---|
| terra | 44.2 | 55.8 | 2.4 | 8.6 | 2.8 | 14.1 | 5.8 | 0.48 / 0.58 | 10, 29.2% | forest 9.7, jungle 5.1, taiga 4.6 |
| pocket | 41.8 | 58.2 | 0.5 | 4.0 | 0.5 | 17.6 | 11.8 | 0.58 / 0.89 | 6, 38.1% | jungle 15.4, taiga 9.4, forest 8.0 |
| isle | 17.5 | 82.5 | 0 | 0 | 0.9 | 8.1 | 7.5 | 0.79 / 0.82 | 10, 5.2% | jungle 6.4, forest 5.2 |
| snowglobe | 57.9 | 42.1 | 17.5 | 30.2 | 0.6 | 16.2 | 9.8 | 0.21 / 0.78 | 5, 56.7% | forest 15.6, taiga 7.0 |
| oceania | 18.6 | 81.4 | 0.1 | 0.8 | 2.4 | 6.3 | 3.5 | 0.71 / 0.89 | 42, 1.4% | jungle 7.1, forest 3.6 |
| dune | 80.8 | 19.2 | 0 | 1.7 | 6.4 | 2.6 | 7.7 | 0.70 / 0.10 | 2, 80.2% | desert 41.1, tundra 18.9 |
| rust | 100 | 0 | 0 | 13.5 | 21.6 | 4.2 | 11.7 | 0.56 / 0.09 | — | desert 35.9, tundra 21.1 |
| glacia | 51.7 | 48.3 | 21.6 | 31.1 | 1.3 | 6.8 | 7.6 | 0.05 / 0.68 | — | taiga 11.9 |
| inferno | 47.7 | 52.3 (lava) | 0 | 0.2 | 10.1 | 9.5 | 7.5 | 0.81 / 0.62 | — | "jungle" 11.5 (dark rock colours) |
| luna | 100 | 0 | 0 | 3.2 | 33.5 | 12.9 (airless) | 10.3 | 0.67 / 0.39 | — | savanna 14.9 (grey colours) |

Pocket's trees: 873. Snowglobe's: 784, with 54 houses in 4 villages. Isle's: 337. These counts come from the props pass at budget 6,000.

**Biome names come from climate; the look comes from the palette.** Inferno's "jungle" is painted black-brown, and Luna's "savanna" is grey. An ecology score must use climate together with the life parameters (`trees`, `liquid`, atmosphere), not biome names.

### 8.5 Recommended appraisal pipeline

**In a worker:**

1. Generate with `generateTerrain({...shape, lowPoly: false}, false, 64)`, about 70 ms on desktop.
2. Run `placeProps(mesh, params, 6000)`, about 40–80 ms.
3. Do one area-weighted pass for the fractions in §8.2. My prototype takes 21 ms unoptimised; less than 5 ms is realistic.
4. Run the land-mass search and the crater replay.
5. **Store** the snapshot `{generatorVersion, seed, typeId, full-precision params, appraisal}`.

**Separately:** render at the device's quality level. Never derive value from the render mesh or the quality budget.

---

## 9. Names and share links

### Names

`planetName(seed)` (`names.ts:13-19`) uses `Rng(mixSeed(seed, 0xa11ce))` to build the name:

- one of 46 starting syllables;
- with 55% probability, one of 18 middle syllables;
- one of 18 endings;
- one of 16 suffixes, 5 of them empty, the rest such as " Prime", " II" and "-9".

There are about 189k possible strings, but only **83,549 distinct names among 200,000 seeds**. The entropy is 15.6 bits, equivalent to about 48k equiprobable names. Among sequential seeds the first duplicate is at **seed 114** (Belon).

A typed name becomes the seed through `hashString(name.toLowerCase())` (`UI.ts:290`). In that case the typed text is kept as the name; `planetName` is not called.

For a collection game, add a catalogue designation (for example `KX‑4127 b`) or use a bigger grammar.

### Share links

Format (`share.ts`):

- A link is `#p=1.<base64url(JSON array)>`.
- `SHARE_KEYS` (`8-20`) has 73 slots, covering every `PlanetParams` key, and is **append-only**. The v1.1 additions are size, trees, rocks, houses, cRoof and cloudStyle.
- Encoding rules: integers are stored exactly, other numbers rounded to 4 decimals, booleans as 0/1, and colours without the `#`.

Decoding (`53-77`):

- The decoded object is laid over the **named preset's parameters** (or the defaults), then sanitized. Missing trailing values therefore take that preset's *current* values.
- Links without the `1.` prefix are read as legacy diffs against a preset.

Pocket's link is 556 characters long, and encode plus decode takes about 22 µs.

Pitfalls:

- Links lose precision (§2.8).
- `sanitizeParams` cuts strings to 40 characters, does not validate `preset`, and recognises colour keys by the `c[A-Z]` naming convention.
- Invalid hex colours decode to magenta (`math.ts:30`).

For Pocket Cosmos, a short code of `{version, seed, typeId}` with all parameters derived from it would be around 12 characters and exact.

---

## 10. Fragile, buggy or surprising

1. **Prop counts depend on quality.** The budget (1,500 / 3,500 / 6,000) is filled in pass order, so bushes and rocks starve first on large worlds (§5.5).
2. **`placeProps` runs on the main thread** (`App.ts:367-387`): 30–210 ms per fresh mesh, twice per regeneration (once each for preview and full). Expect jank during reveals.
3. **Share links do not reproduce randomized planets exactly** (4-decimal rounding). The README says they do.
4. **Statistics depend on resolution** (`maxHeight`, rocks, slopes). `events.generated` fires for both the preview and the full pass, and `TerrainResult` carries no preview flag.
5. **There is no generator version.** Changing any constant, the noise order, or the prop pass order silently changes every saved planet. The nine noise instances share one random stream (§2.5).
6. **Some large-scale shader patterns ignore the seed.**
   - City-light clusters use `snoise(dir·4.5 + 3.7)` (`terrain.ts:272`), so every planet with city lights has the same city layout.
   - Lava plates (`ocean.ts:64-67`) are identical on every lava world at a given time.
7. **`GeneratorClient` coalesces requests**: the newest one replaces the queued one. It is unsuitable for generating many planets in a batch.
8. **Lakes have no connectivity test.** Any basin below sea level, including crater floors, becomes water and counts as "coast" for moisture.
9. **AO is computed in terrain units.** It ignores `heightScale`, so a flat sphere still shows darkened valleys.
10. **Climate ignores axial tilt.** The poles are always planet-local ±Y, and every planet has the same latitudinal zones, shifted only by the global temperature and humidity offsets.
11. **`TerrainResult.vertexCount` for low-poly meshes** is 3·T (60f²), while `landFraction` counts topology vertices.
12. **The sun shadow assumes props are at most `propScale·1.9` tall** (`PlanetView.ts:467`). Taller props are clipped out of the shadow map; the chapel spire is 1.86.
13. **The shader paints at most 16 villages**, and the placement constant can request up to 14. They are not linked.
14. **Mutating mesh arrays in place leaves stale caches.** `WeakMap` caches keyed by the `positions` array (the triangle locator and the sample pool) would be reused for a modified mesh, for example after terraforming or craters. Allocate new arrays.
15. **`sampleSurface()` can return `false`** (it never falls back to an exhaustive search). Game code has to handle that.
16. **`buildNeighbors` silently keeps only 6 neighbours.** That is fine for the icosphere but breaks on other topologies.
17. **`randomPlanet(preset, seed)` and `randomPlanet(undefined, seed)` diverge** even when both end up with the same preset. Whether the alien palette was applied is not recorded anywhere.
18. **Puffs are built with `SetBuilder('rock')`**, which is cosmetic. The `tower` (chapel) is placed before any houses, so a village could end up as a bare chapel.
19. **Results are byte-identical only within V8.** Firefox and Safari may differ in the last bit of transcendental functions, which can flip thresholds.
20. **Coast distance comes from a search over the mesh graph**: hop count × mean edge arc. It is anisotropic, with errors of up to about 15% plus 2.3× variation in cell area. That is fine for moisture but should not be used as a "distance to sea" statistic.

---

## Appendix: benchmark harness (scratch; may be cleared)

Folder: `C:/Users/lenovo/AppData/Local/Temp/claude/11ef2edca5f5881f/2302ddfd-ea07-4569-90d1-67a71daeb291/scratchpad/bench-gen/`

| Script | What it does |
|---|---|
| `setup.mjs` | Copies the upstream sources, converts CRLF to LF, adds `.ts` to relative imports, and points `three` at the clone's installed copy (read-only, no new dependencies) |
| `instrument.mjs` | Builds `generatorTimed.ts` with phase timers |
| `bench.ts`, `bench2.ts` | Timings |
| `determinism.ts` | Hashes; resolution and budget dependence |
| `misc.ts` | Share-link round trip, randomize statistics, name space |
| `appraise.ts`, `features.ts`, `landmass.ts`, `craters.ts`, `sensitivity.ts`, `seedvar.ts` | §8 measurements |
| `presetdiff.ts` | Preset table |
| `propmodels.ts` | Prop triangle counts and the new-model sketches |

Run any script with plain `node <file>.ts`; Node 24 strips the types itself.
