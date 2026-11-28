# Upstream rendering notes (Tiny Planet materials, as adapted for Pocket Cosmos)

Read this instead of re-reading the shaders. Paths are under `src/render/`. "Planet units": the
sea-level-ish sphere has radius ≈ 1 (terrain radius = `1 + height × heightScale`).

## Scene graph (`PlanetView`)

```
root (stage positions it; never scaled)
└─ scaleGroup (uniform body scale; also the formation's accretion)        ← Pocket Cosmos
   └─ tilt (axial tilt: rotation.z = −axialTilt)   rings, moons, orbitalPivot (civ 5)
      ├─ spin (planet rotation)   terrain, ocean (same geometry), props, contact shadows, aurora
      └─ cloudPivot (spin + slow drift)   cloud layer, cirrus, puffs
```

All materials are `ShaderMaterial`s that spread one shared uniform object (`SharedUniforms`), so
setting e.g. `uSunDir` once updates every material of that planet. Each `PlanetView` has its own
uniforms and materials; compiled programs are shared through Three's program cache.

## Scale handling (Pocket Cosmos)

- `setScale(s)` scales `scaleGroup`; `uBodyScale = s`. Every fragment shader starts with
  `P = toPlanetUnits(vWorldPos)` / `camP = toPlanetUnits(cameraPosition)` (in `shaders/common.ts`)
  and uses them for all planet-unit math: atmosphere transmittance, ring/moon/cloud shadows,
  `perturbNormal` (bump heights are planet units), specular view vectors, puff near-fade.
- The sun shadow map stays in **world** space: `sunShadowMap(vWorldPos, n)`; `SunShadow.render`
  gets the radius × s and a `unit = s` that scales its near/far padding (constant depth bias).
- `uMoons` (xyz, radius) are converted to planet units in `update()`; `uCloudInvMatrix` is the
  inverse of the cloud pivot's world transform **without** its scale (directions only).
- `TerrestrialView.atmosphere()` returns world units (inner/outer/scale heights × s, β ÷ s).
- Verified: scale 1 is pixel-identical to upstream; scale 0.3 differs only in the background.

## Shared GLSL (`shaders/common.ts`, `shaders/noise.ts`)

| Helper | What / cost |
|---|---|
| `snoise` (Ashima 3D simplex), `fbm(p, oct)` (≤ 8 oct), `hash12` | the only noise; ~40 ALU per `snoise` |
| `sunTransmittance(P)` | `SUN_STEPS` (3/4/6) optical-depth samples towards the sun: reddens light at the terminator |
| `sunShadowMap(Pworld, n)` | 4×4 hardware-PCF taps (64 effective) on a 2048² depth map; fades out on surfaces facing away; multiplied by `uShadowOn` |
| `sphereShadow`, `moonShadow` (≤ 4 moons), `ringShadow` | analytic soft shadows (planet on rings/moons, moons on everything, rings on the planet via `uRingTex` alpha) |
| `cloudFieldDual(dir, oct, extra)` | the cloud density: 4 storm vortices (`uStorms`) + Pocket Cosmos `uGreatStorm`, domain warp, "systems" modulation, un-normalised fBm (`CLOUD_OCTAVES` 3/4/5, `uDetailBoost` adds up to 2 more when close) |
| `cloudShadow(P)` | one ray–sphere hit + `SHADOW_OCTAVES` cloud field |
| `perturbNormal(pos, n, h)` | derivative bump (Mikkelsen); `pos` and `h` must share units |
| `faceNormal` | derivative face normal (low-poly mode) |

Quality defines (`quality.ts`): SUN_STEPS, CLOUD_OCTAVES, SHADOW_OCTAVES, CLOUD_SHADOWS, SUN_SHADOWS.
`SUN_SHADOWS` is compiled in only after the view has drawn its map once (`shadowLive`): binding a
never-drawn depth texture to a `sampler2DShadow` is a GL error that drops the draw.

## Materials

- **Terrain** (`materials/terrain.ts`): vertex `aData` = (height, base temperature, moisture,
  rock). Fragment: biome LUT (64², moisture × temperature) + detail noise (`uDetailFreq = 12 + 9·size`),
  slope/ridge rock, village plazas and fields (≤ 16 `uVillages`), beaches and wet sand, snow (temp vs
  `uSnowLine` with lapse 0.45 per height unit), seabed + caustics, then lighting: sun × transmittance ×
  shadows × AO, sky dome light, snow/wet specular, night lights (village glow, habitability-masked
  city lights). The heaviest shader: ~6–10 `snoise` per pixel plus the shadow taps.
  Pocket Cosmos: `uWaterLevel` (water line, separate from the climate sea level while oceans flood),
  `uSeedOffset` (seeds city-light clusters and lava cracks), formation block (`uFormOn`), and
  feature branches skipped at 0: dunes (`uDunes`), crystal facets (3×3×3 Voronoi, `uCrystal`),
  ecumenopolis grid (cube-face projected blocks/streets/highways, `uCity`, `uCityFreq`), volcanic
  fissures (`uVolcanism`), reefs in the shallows (`uReefs`), settlement light spill (`uCivLights`).
  The moon variant (`MOON` define) shares the shader (maria from `aData.z`, planet shadow, planetshine,
  formation heat glow `uMoonHeat`).
- **Ocean** (`materials/ocean.ts`): draws the terrain geometry again pushed to `uOceanRadius`;
  discards where land is above the water line, so coasts follow the mesh. Depth absorption,
  Fresnel sky reflection, GGX glint, surf foam (≤ 0.02 depth), sea ice (no lapse), bioluminescence
  (`uGlow`), lava branch (drifting crust plates, now seeded). Pocket Cosmos: glowing surf bands at
  night (`uShoreGlow`, `uGlowColor`). Transparent, renderOrder 1.
- **Clouds** (`materials/clouds.ts`): a 40-frequency icosphere at `uRadius` (18 in low-poly mode),
  transparent, no depth write; cirrus is a second pass with `CIRRUS` (stretched streaks).
  Pocket Cosmos: iridescent thin edges (`uIridescence`).
- **Props** (`materials/props.ts` + `propGeometry.ts`): instanced, flat-shaded low-poly models;
  per-vertex `aPart` picks the colour source (0 wood, 1 instance tint, 2/5 per-instance secondary
  `aTint2`, 3 window glass (glows at night), 6 stone, 7 accent; Pocket Cosmos: 8 glow (emissive in
  `aTint2`), 9 crystal (iridescent + inner light), 10 ice, 11 smoke, 12 metal, 14 bone), `aAO`,
  `aSway` (wind in model xz). `PUFF` = cloud puffs, `ORBITAL` = lit by planet shadow only (orbital
  ring). Contact-shadow discs share the props' instance matrices.
  Pocket Cosmos: per-instance `aBirth` + `uGrow` (staggered pop-up with 5 % overshoot), `uLightsOn`
  (windows switch on house by house). Model geometry is built once per app and shared by all views
  (per-view wrapper geometries carry the instanced attributes; never dispose the shared buffers).
- **Rings** (`materials/rings.ts`): one annulus (`aT`, `aAngle`, radii in the vertex shader) drawn
  twice (back half before clouds, front half after) so they sort around the planet; 512×1 profile
  texture (`planet/rings.ts`). Pocket Cosmos: `uRingSpread` (dust band → full rings).
- **Aurora** (`materials/aurora.ts`): two additive curtain loops (seeded wobble) scaled to the ocean
  radius; visible on the night side only.
- **Post** (`PostFX.ts`, lead): single-scattering atmosphere composited from depth (up to 4 bodies),
  bloom (threshold ≈ 2.2 luminance), ACES tone mapping. Planet shaders output linear HDR.

## Formation (`PlanetView.setReveal`, `FORMATION` table)

Pure function of t (scrub both ways): accretion 0–0.16 (scale 0.45 → 1), cooling front 0.07–0.40,
cracks 0.32–0.62, relief rises 0.20–0.47 (vertex shader lerps each vertex from `uRiseBase`),
weathering 0.30–0.56, flood 0.44–0.64 (`uWaterLevel` from the deepest basin), atmosphere 0.30–0.74,
clouds 0.54–0.78, life spreads 0.50–0.84 (wet lowlands first), props 0.62–0.92 (`aBirth`), village
fields 0.72–0.90, lights 0.86–0.97, rings 0.24–0.70, moons condense 0.16–0.50 (staggered, glowing),
aurora 0.86–1, sun shadows 0.90–1, orbital ring 0.86–1. At t = 1 every branch is skipped.

## Costs and pitfalls

- Program variants depend on the render target (tone mapping, output colour space): warm up with
  `renderer.compileAsync(root, camera, scene)` while an offscreen target is current (done in
  `TerrestrialView`), and draw the first shadow pass with all casters visible (depth variants).
- Terrain mesh: f = 123 on high ≈ 151k vertices (~10 MB); museum orbs use f = 36.
- Worker (terrain + moons + props + landmarks): ≈ 0.55–0.65 s for a hero world, ≈ 70 ms for f = 36.
- Each visible `kind:variant` costs 2 draws (+ the shadow pass); empty ones are never created.
- The shadow-map radius now uses the tallest placed prop (`propTop`), fixing upstream §10.12.
- Moons: `setContainment(r)` squeezes orbits (in order) inside r × 0.92 for the glass orb.
