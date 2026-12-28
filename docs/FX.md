# Pocket Cosmos — Effects (`src/fx/`)

In V5, `Astrolabe.ts` adds the moving instrument around the pod. `GlassOrb.ts` batches the brass base and inlay. The track and window of active cases live in `stage/Museum.ts`. See [V5](V5.md) for the current timing study.

Three signature effect objects plus helpers. Every visual is a **pure function of its parameters**
(and of an explicit clock), so sequences can scrub them forwards and backwards.

| File | What |
|---|---|
| `src/fx/Pod.ts` | 探索舱 exploration pod: lotus-bud capsule of hinged shell petals, luminous corolla, core, cap, calyx, halo; 4 tiers |
| `src/fx/Stardust.ts` | GPU stardust: burst → disc → condense (birth) and dissolve → stream (sell), all motion in the vertex shader |
| `src/fx/GlassOrb.ts` | `GlassOrb` (glass pass, screen-space refraction) and `OrbStand` (brass armillary holder with a plaque anchor) |
| `src/fx/timeline.ts` | Reference pacing per grade: `birthPlan`, `sampleBirth`, `sellPlan` |
| `src/fx/palette.ts` | Grade accents (DESIGN §3), dust palettes (DESIGN §8), easing helpers |
| `src/fx/lab.ts`, `fx-lab.html` | Dev harness on the real `Stage` |

## Pod

```ts
const pod = new Pod(tier /* 0 近域 · 1 深空 · 2 星海 · 3 奇点 */, { quality: 'high' });
stage.scene.add(pod.group);          // core sits at the group origin
stage.animated.add(pod);             // update(time) = idle float, slow spin, breathing seams
pod.setCharge(t);   // 0..1 anticipation: seams brighten, tremble, petals strain
pod.setOpen(t);     // 0..1 cap lifts and melts, petals bloom in a staggered wave with overshoot, core grows
pod.setDepart(t);   // 0..1 petals fold, the pod sinks, shrinks and burns away top-down into light; hidden at 1
pod.setGradeHint(grade, strength);   // tints seams/core towards the grade accent (孤品 shimmers)
pod.setTier(tier); pod.extent /* ≈0.75 closed */; pod.coreWorldPosition(v); pod.dispose();
```

- Size: closed bud ≈ 1.1 tall, ≈ 0.7 wide; halo radius 0.56; open bloom ≈ 2 wide. Scale `group` freely.
- Tiers: 近域 pearl ceramic, 6 petals, blue seams, silver ring · 深空 anodised titanium, 8 petals, teal
  graduations, beaded ring, spire · 星海 lapis with gold inlay and flecks, amethyst light, armillary rings,
  crown · 奇点 faceted prismatic crystal, 7 petals, dark core with a photon ring, orbiting shards.
- Materials: `MeshPhysicalMaterial` (clearcoat, sheen/iridescence per tier) patched for engraved
  inlay, seam glow, core light on the inner petals and the depart burn. `quality: 'low'` drops
  sheen and iridescence (phones). ≈ 30 draw calls.
- Charge and open don't add up: once the bloom opens, the light belongs to the core.

## Stardust

```ts
const dust = new Stardust({ quality });        // 12k low · 30k medium · 60k high (STARDUST_COUNTS)
stage.scene.add(dust.object);
dust.autoTime = false;                         // drive the swirl clock yourself for scrubbing
dust.setTime(sequenceSeconds);                 // e.g. seconds since the burst started
dust.setGrade(grade);                          // palette, arm count, amethyst→gold (3), prismatic (4)
dust.setOrigin(podCoreLocal);                  // burst origin, object space (pod.coreWorldPosition → worldToLocal)
dust.setRadius(R);                             // protobody radius (condense) / sold body radius (dissolve)
dust.setPhases({ burst, disc, condense });     // birth chain, each 0..1, overlap freely
dust.setPhases({ dissolve, stream });          // sell chain (any value > 0 switches to it)
dust.setSellCenter(bodyCenterLocal);
dust.setStreamTarget(worldPoint, worldBend?);  // e.g. 2.4 units in front of the camera under the balance
dust.setStreamTiming({ travel: 0.4, packets: 14, jitter: 0.65 });
dust.streamArrivals();       // stream value at which each packet arrives → fire a tick / count up
dust.arrivedFraction(u);     // 0..1 of all dust arrived at stream value u → balance = start + value × f
dust.setOpacity(a); dust.setIntensity(i); dust.setDiscShape({ inner, outer, thickness, tilt, tiltAzimuth, twist });
```

- `burst`: particles leave the core over the first 55% of the control, rise through the open
  petals and spiral out into a puffy swirl. Nothing is visible while `burst = 0`.
- `disc`: the swirl flattens into a tilted Keplerian disc (inner dust faster) with density-wave
  spiral arms (they never wind up) and a hot inner core. Default radii 0.14–2.6, tilt 0.32 rad.
- `condense`: inner dust first, spiralling in to a bright ring at R, then wrapping onto the sphere.
  At 1 the dust is a glowing shell of radius R spinning about the disc axis.
- `dissolve`: grains lift off a sphere of radius R, rim first as seen from the camera, and drift.
- `stream`: packets fly along curved paths to the target and vanish on arrival (ease-in, so the
  arrival moment is crisp). Grains keep their start size so they don't balloon near the camera.
- Look: soft sprites with a bright core, most grains dim and a few bright, 7% large haze puffs for a
  gaseous glow, rare sparkles with tiny cross spikes, occasional twinkles, per-grain brightness capped
  so bloom never makes blobs; sub-2px grains keep their energy without aliasing. Light per grain
  scales with the count so every quality level reads the same.

## GlassOrb and OrbStand

```ts
const orb = new GlassOrb(stage.post.glassUniforms, { radius, detail: 'hero' | 'museum', seed });
orb.group.position.copy(center); stage.scene.add(orb.group); stage.animated.add(orb);
orb.setKeyLight(stage.sunDir, stage.sunColor);
orb.setForm(t);   // seal: ring of light traces the equator (0–0.2), glass grows to both poles with a
                  // glowing edge and shimmer (0.17–0.86), a brief glint sweeps across (0.86–1)
orb.setOpen(t);   // take out: the glass parts at the top and retracts down, breaking into light
orb.setAccent(gradeAccent(grade), 0.35);   // tint of the sealing light
orb.setLook(refract = 1, glow = 1);        // refraction strength, rim/inner glow
stage.setGlassVisible(orbs.some((o) => o.visible));   // every frame; the glass pass is skipped otherwise

const stand = new OrbStand({ radius, detail, anchorGap: 0.06 });
stand.group.position.copy(center);         // same centre as the orb
stand.anchor / stand.anchorWorldPosition(v);   // just below the plinth: hang the plaque from here
stand.setAnchorGap(g);                     // gap below the plinth in orb radii; OrbStand.BASE_DEPTH = 1.3
```

- Drawn on `GLASS_LAYER` with premultiplied blending; back faces first (fainter), then front faces.
- Manual occlusion against `tDepth` (linearised, epsilon relative to distance), so the body inside
  stays sharp and anything in front of the orb hides it.
- Refraction is tiny in the middle and grows towards the rim (scaled by the projected radius, so it
  reads the same at hero and museum size) with a little dispersion; Fresnel reflection of a soft
  procedural studio (a key softbox towards the key light, a cool strip opposite) with a faint thin
  film; a small crisp key-light point (peak ≈ 3.6 HDR so it never blooms over the body); a thin
  bright silhouette line; very subtle inner rim glow.

## Reference timings (`birthPlan(grade)`, seconds)

| | 凡品 0 | 良品 1 | 珍品 2 | 绝品 3 | 孤品 4 |
|---|---|---|---|---|---|
| charge | 0–0.8 | 0–1.0 | 0–1.2 | 0–1.9 | 0–1.6 |
| darkness beat (`transition.fade`) | – | – | – | – | 1.4–2.9 |
| open | 0.65–1.77 | 0.85–2.21 | 1.05–2.61 | 1.75–3.45 | 2.55–4.39 |
| burst | 1.15–2.80 | 1.45–3.45 | 1.74–4.04 | 2.5–5.0 | 3.36–6.06 |
| disc | 1.74–3.46 | 2.17–4.55 | 2.57–5.46 | 3.4–7.4 | 4.33–8.74 |
| depart | 2.14–3.59 | 2.65–4.41 | 3.12–5.14 | 4.0–6.2 | 4.98–7.36 |
| condense | 3.29–5.01 | 4.35–6.43 | 5.23–7.62 | 7.15–10.15 | 8.47–11.68 |
| body `setReveal` | 4.64–6.36 | 5.99–8.07 | 7.12–9.51 | 9.6–12.2 | 11.08–13.89 |
| dust opacity 1→0 | 4.84–5.57 | 6.23–7.11 | 7.39–8.40 | 9.9–11.0 | 11.41–12.60 |

`sampleBirth(plan, t)` returns every control at `t` (charge eased, the others linear — the effects
ease internally), plus `hint` for `setGradeHint` and `darkness` for `postFX.transition.fade`. Drive
`dust.setTime(t - plan.burst.start)`. `birthPlan(grade, speed)` scales everything (×3 tap-to-speed,
简洁演出). Seal: `orb.setForm` over ~3.2 s after the reveal. Take out: `orb.setOpen` over ~2.2 s.
Sell: `sellPlan(dust.streamArrivals())` → dissolve 0–1.7 s, stream 0.7–3.6 s, 14 ticks between
≈1.9 s and ≈3.5 s (`arrivals`, seconds).

## Performance (RTX 3070 laptop, 1920×1080, quality high, GPU timer queries)

| Scene | GPU ms/frame | Effect cost |
|---|---|---|
| Space background + post (baseline) | 0.66 | – |
| Pod 星海 closed / open, 奇点 open | 0.70 / 0.76 / 0.82 | +0.04 / +0.10 / +0.16 |
| Dust disc 60k / condensed / streaming | 0.88 / 0.83 / 0.68 | +0.22 / +0.17 / +0.02 |
| Dust disc 30k (medium), 12k (low) | 0.61, 0.44 | (different baselines) |
| Planet + orb at 1/3 screen | 2.46 vs 2.40 | +0.06 |
| Planet + orb at 85% screen | 4.90 vs 4.47 | +0.43 (incl. the glass copy pass) |
| Museum row, 11 orbs + stands | 0.75 vs 0.69 | +0.06 |

Zero per-frame CPU work for the dust; the pod and orb update a few uniforms and transforms.

## Lab

`fx-lab.html?mode=pod|dust|orb|museum|seq|empty&tier=&charge=&open=&depart=&hint=&hintS=&grade=
&burst=&disc=&condense=&dissolve=&stream=&form=&orbOpen=&fill=0.33&body=planet|sphere&seed=&t=&q=&ui=0`

`window.__fx`: `ready`, `set(params)` (awaits mode/body changes), `freeze(t | null)`, `play(kind)`
and `seek(kind, t)` for `birth | sell | seal | unseal | seq`, `settle(frames)`, `frameMs()`,
`bench(frames)` (synchronised frames; GPU ms via timer queries when available), and the `pod`,
`dust`, `orb`, `stand` objects.

## Known limitations

- Screen-space refraction only bends what is on screen, and glass doesn't refract other glass.
- Orbs are sorted back to front but don't occlude each other per pixel (fine unless they intersect).
- The dust swirl depends on the clock you pass (`setTime`); use sequence-local time to scrub.
- The birth chain shows nothing until `burst > 0`; the sell chain takes over whenever
  `dissolve` or `stream` is above 0.
- Pod petals are rigid (hinged); the depart burn is a shader dissolve (no separate motes).
