# Pocket Cosmos — Design

For the current catalogue, flight modes and art direction see [V5](V5.md). The brief below records the original design targets. The [game systems](GAME-SYSTEMS.md) document contains the measured economy.

> 口袋宇宙 · a cabinet of tiny worlds. Open exploration pods, watch a world condense out of
> stardust, appraise it, then seal it in a glass orb for your private museum or let it dissolve
> back into stardust.

This document is the shared reference for every workstream. UI copy is Simplified Chinese.

## 1. Pillars

1. **The body is the hero.** Every screen is composed around one celestial body (or the orbs of
   the museum). UI is quiet typography around it, never panels on top of it.
2. **Stardust closes the loop.** Stardust (星尘) is both the currency and the substance of
   creation: opening a pod condenses stardust into a world; selling a world dissolves it back
   into stardust that streams into your balance. One visual language for economy and birth.
3. **Toy-like but precious.** Keep Tiny Planet's cartoon-diorama charm (chunky relief, low-poly
   props, puffy clouds) and add the preciousness of a museum piece: glass, light, restraint.
4. **Every number is visible.** Attributes come from measured features of the generated body,
   and the appraisal pins each attribute to the feature that produced it.
5. **Ceremony that respects repetition.** Openings are cinematic the first times, and can be
   accelerated (tap to speed up ×3.2, or the "简洁演出" setting) without losing the payoff.

## 2. Core loop

```
观星台 (observatory) ── open pod ──▶ birth sequence ──▶ appraisal ──┬─▶ 封装收藏 seal in glass ──▶ museum ring
      ▲                                                            └─▶ 出售 dissolve to stardust ──▶ balance
      └──────── buy pods with stardust · unlock higher pods by exploration experience ◀───────────┘
```

- New players get **3 free 近域 pods**. If a player has no pods, can't afford the cheapest one and
  owns nothing to sell, they receive a free 近域 pod (no soft-lock).
- A discovered body is saved immediately as *pending* (待处置) so a reload never loses it.
- Museum items can be taken out and appreciated again at hero size, or sold later at their
  appraised value. A flight launched from glass returns to the open specimen.
  See the [interaction matrix](INTERACTION.md) for cancellation and focus rules.

## 3. Grades (鉴定等级)

Antique-appraisal vocabulary instead of gacha letters.

| Grade | 名称 | Meaning | Accent |
|---|---|---|---|
| 0 | 凡品 | common | moonstone `#a9b6c6` |
| 1 | 良品 | fine | celadon `#86d4b4` |
| 2 | 珍品 | rare | azure `#78a8ff` |
| 3 | 绝品 | exquisite | amethyst `#b991ff` |
| 4 | 孤品 | one of a kind | aurum `#f2c46d` + prismatic shimmer |

Higher grades unlock rarer archetypes, more traits, higher civilisation and richer sequences.

## 4. Taxonomy (archetypes)

Each archetype must be recognisable at a glance from silhouette, palette and motion, and vary a
lot within itself (sub-variants, palettes, features, traits). Families own their archetypes.

**Terrestrial** (PlanetView based): 生态行星 verdant · 海洋世界 ocean · 冰川世界 glacier ·
熔岩世界 lava · 荒漠世界 desert · 晶体世界 crystal · 荒芜岩星 barren · 异星丛林 xeno ·
都市星球 ecumenopolis · 潮汐锁星 eyeball. Civilisation is an overlay (villages → towns with lights → towers and
orbital rings → planet-wide city).

**Giants**: 类木巨星 jovian · 冰巨星 icegiant · 瑰丽巨星 exoticgiant · 热木星 hotjupiter · 流浪巨星 roguegiant.

**Stars**: 红矮星 reddwarf · 黄矮星 yellowdwarf · 蓝巨星 bluegiant · 白矮星 whitedwarf (with
planetary nebula) · 脉冲星 pulsar · 双星系统 binary.

**Megastructures**: 戴森球 dyson · 环世界 ringworld · 恒星巨盘 alderson.

**Anomalies**: 黑洞 blackhole · 碎裂星 shattered · 星云胚胎 nebula · 原行星盘 protodisc.

Traits (特质) are declared per family; each must be visibly present on the body (rings, extra
moons, aurora, bioluminescent seas, a great storm, ruins, crystal fields, active volcanoes,
flares, …).

## 5. Attributes (鉴定属性)

Derived from `BodyFeatures` (measured, quality-independent) plus grade, traits and civ:

- **规模 Scale**: radius class and km, e.g. `袖珍 · 3,400 km`.
- **生态 Ecology** 0–100: vegetation, biodiversity, habitability, ocean.
- **文明 Civilisation**: stage name and a Kardashev-like index (无 / 部落 / 农耕 / 工业 / 行星 /
  轨道 / 恒星, K 0.0–2.0).
- **矿产 Minerals** 0–100 plus up to two notable resources (铁, 铜, 钛, 稀土, 晶石, 氦-3, 奇异物质…).
- **能源 Energy** 0–100: luminosity, volcanism, gas reserves, exotic physics.
- **特质 Traits**: names with one-line descriptions.
- **估值 Value** in stardust ✦: grade base × attribute factors × trait multipliers, deterministic.

## 6. Economy targets

- Pods (探索舱): 近域 (near) · 深空 (deep) · 星海 (stellar sea) · 奇点 (singularity), roughly
  ✦120 / ✦450 / ✦1,500 / ✦5,000. Higher pods have better grade odds and exclusive archetypes.
- Unlock by exploration experience (bodies discovered), e.g. 6 / 18 / 40, then pay.
- Selling everything from 近域 pods must slowly grow the balance (positive expected value);
  keeping rare finds should be a real but affordable sacrifice.
- Soft pity: each pod tier guarantees ≥珍品 within N openings (hidden "星运" meter).
- Museum milestones (5/10/20/40 items) and codex completion grant free pods.
- Target pacing (tuned by simulation): 深空 within ~10 openings, 星海 within ~30, 奇点 within
  ~60 for a player who sells most commons.

## 7. Space and flow

One continuous 3D space; the camera travels, nothing cuts.

- **观星台 Observatory** (origin): the selected pod floats at the centre; the museum ring of
  collected orbs glimmers below the horizon.
- **Birth**: the pod blooms open, stardust pours out into a spiral disc, collapses into a molten
  protobody, which cools into the final body (terrain rises, oceans flood in, clouds form,
  forests sprout, lights come on). Each family has its own formation (giants: bands spin up;
  stars: ignition; Dyson: panels assemble; black hole: collapse and lensing ring).
- **Appraisal**: a thin ring of light scans the body pole to pole; attribute pins appear on the
  features that produced them; values count up; the grade seal lands last.
- **Seal (封装收藏)**: a ring of light traces the orb's outline, glass grows from the equator
  over the body, a crystalline chime seals it; the orb shrinks and glides down to its place on
  the museum ring, where its plaque lights up.
- **Museum (收藏馆)**: the ring of orbs around the observatory, seen from inside; swipe to
  browse, tap to inspect; 取出鉴赏 brings an orb back to the centre where the glass opens and the
  body grows back to hero size.
- **Sell (出售)**: the body dissolves into stardust from its rim inwards; the dust streams into
  the stardust balance, which counts up with soft ticks.

## 8. Rarity in the sequence

| Grade | Dust | Extras |
|---|---|---|
| 凡品 | soft white-blue | single chime, ~3 s |
| 良品 | celadon tint | slightly longer swirl |
| 珍品 | azure | halo ring flash, string swell |
| 绝品 | amethyst → gold | pod trembles, shockwave ripple, choir pad, slow orbit |
| 孤品 | gold → prismatic | a beat of silence and darkness, then a prismatic burst, god rays, long sustain |

## 9. Art direction

- Use a dark field (`#05060c`), ivory type (`#f6f0e2`), brass for the next
  collection action and pale cyan for flight. Reserve the seal for grade.
- Set Chinese names in a Song typeface with a serif fallback, controls in
  the system sans and measurements in tabular numerals. Keep the value
  beside the sale action. Selling a museum piece requires confirmation.
- On wide displays the specimen has its own column with viewing tools
  underneath. Its adjacent label contains readings and disposition controls.
  A horizontal strip competed with the horizon and left less room for long
  traits in the two initial compositions. Portrait uses a lower label with
  readings beside the name. The details scroll independently of actions.
- The observatory shows the four tier names and unlock states together.
  The museum puts filters at the top, with the selected position and actions
  below the glass. Keep the centre clear in flight. Put heading, distance
  and speed on one backing plate, with touch propulsion on the opposite side.
- **Motion**: eased (expo/quint out for arrivals, sine in-out for camera), springs only for small
  UI feedback, every camera move has a purpose; nothing blinks.
- **Timing**: 120 ms for immediate feedback, 200 ms for a quick change, 320 ms for standard UI,
  480 ms for slower entrances and 720 ms for a scene transition. Exits take 70% of the matching
  entrance. Reduced motion removes camera lift and sharp flashes while preserving feedback.
- **Specimen materials**: terrestrial bodies are handmade relief models, giants read as flowing
  marble, stars as plasma, structures as precision jewellery, and anomalies as optical objects.
  Assess all five together under shared display-case lighting, exposure and bloom.
- **Avoid**: gacha banners, rainbow gradients, card frames, heavy glassmorphism stacks, emoji
  icons, particle confetti, dashboards.

## 10. Audio

All sound is synthesized with WebAudio (no files): an evolving ambient pad in the observatory,
a quieter, reverberant variant in the museum; risers, chimes and swells for the sequences,
glass tones for sealing, soft granular ticks for stardust payouts, tiny clicks for UI. Mute and
volume are remembered.
