<p align="center">
  <a href="https://seiya058904.github.io/Pocket-Cosmos/">
    <img src="docs/media/cover.png" width="100%" alt="Pocket Cosmos cover with the title and a luminous black hole rendered in the game." />
  </a>
</p>

<!-- project:start -->
<div align="center">

# Pocket Cosmos

<sub>口袋宇宙</sub>

**Every expedition brings back a different world.**

A real-time 3D browser game about discovering worlds, appraising them, and building a museum of your own.

**[▶ Play Pocket Cosmos](https://seiya058904.github.io/Pocket-Cosmos/)** · [Source](https://github.com/seiya058904/Pocket-Cosmos)

</div>
<!-- project:end -->

<div align="center">

<p>
  <img src="https://img.shields.io/badge/catalogue-28%20archetypes-d9bc82?style=flat-square&amp;labelColor=151926" alt="28 archetypes" />
  <img src="https://img.shields.io/badge/exploration-4%20pod%20tiers-9dbde0?style=flat-square&amp;labelColor=151926" alt="Four exploration pod tiers" />
  <img src="https://img.shields.io/badge/play-local%20saves%20%2B%20offline-9cb8a1?style=flat-square&amp;labelColor=151926" alt="Local saves and offline play" />
  <a href="https://github.com/seiya058904/Pocket-Cosmos/actions/workflows/pages.yml"><img src="https://github.com/seiya058904/Pocket-Cosmos/actions/workflows/pages.yml/badge.svg" alt="GitHub Pages build and deployment" /></a>
</p>

<p>
  <a href="#your-first-expedition">First expedition</a>
  &nbsp;·&nbsp; <a href="#the-specimen-atlas">Atlas</a>
  &nbsp;·&nbsp; <a href="#the-museum">Museum</a>
  &nbsp;·&nbsp; <a href="#controls-and-access">Controls</a>
  &nbsp;·&nbsp; <a href="#run-locally">Run locally</a>
</p>

</div>

<details open>
<summary><strong>Watch an 11-second in-game tour</strong></summary>

<p align="center">
  <a href="https://seiya058904.github.io/Pocket-Cosmos/">
    <img src="docs/media/observatory-tour.webp" width="100%" alt="A live game recording showing an exploration pod opening, stardust forming an ice giant, its appraisal, and the specimen entering its glass display." />
  </a>
  <br /><sub>Captured in the published game with shorter sequences enabled. WebP animation, 1.6 MiB.</sub>
</p>

</details>

## Your first expedition

The observatory is your starting point. The pod in front of you is the instrument you use to reach a new patch of sky. The museum below it is where the worlds you decide to keep collect over time.

<table>
  <tr>
    <td width="50%" valign="top"><img src="docs/media/observatory.webp" width="100%" alt="The starting observatory with its gold-and-glass exploration pod and tier selector." /><br /><sub><strong>Observatory</strong> · Choose a pod and send it out.</sub></td>
    <td width="50%" valign="top"><img src="docs/media/appraisal.png" width="100%" alt="A cyan ice giant beside its appraisal card, with dials, traits and collect and sell buttons." /><br /><sub><strong>Appraisal</strong> · Read the world before you decide what to do with it.</sub></td>
  </tr>
</table>

1. **Open the pod.** Start with **近域** (Near Field). The shell opens, a dust disc takes shape, and the camera follows the body as it forms. Tap or press `Space` if you want to move the sequence along.
2. **Inspect the discovery.** Drag to turn it or scroll to move closer. The card assembles its name, type, grade, measurements and traits. Pins connect some of those details to features on the body itself.
3. **Choose `收藏` or `出售`.** Collect to seal the body in a glass orb, or sell it for stardust. Selling funds later pods. Collecting adds the discovery to your museum.
4. **Follow the catalogue.** **图鉴** tracks discovered types. Each opening also counts toward the next pod tier, including discoveries you sell.

### Reading the appraisal

The grade stamp runs from **凡品** through **良品**, **珍品**, **绝品**, and **孤品**. The details depend on the specimen. A terrestrial planet can have an ecology and civilization score, while an ice giant can report no ecology and still have significant mineral and energy readings. A name, serial number, radius, material list and traits give each world its own record.

**Stardust** ties the collection loop together. Value reflects the grade, the pod that reached the specimen, its measured attributes and its traits. A distinctive low-grade world can be worth keeping for its appearance. A higher-value find can fund more exploration. [Read the appraisal and economy rules](docs/GAME-SYSTEMS.md).

## The specimen atlas

**28 archetypes across five families.** A specimen's seed, grade and variant shape what you see. Two examples of the same archetype can have different terrain, rings, moons, material palettes or other traits.

<p align="center">
  <img src="docs/media/family-atlas.webp" width="100%" alt="Five specimens from the game: a ringed glacier world, a banded Jovian giant, a blue giant star, a golden Dyson structure, and a purple nebula." />
</p>

| Family | Catalogue | What to look for |
| --- | --- | --- |
| **Terrestrial planets** | 10 archetypes | Ice shelves, dunes, volcanic flows, faceted minerals, city networks and tidally locked eyeball worlds. Rings and moons can appear around a rocky world. |
| **Gas giants** | 5 archetypes | Banded clouds, polar vortices, ring systems, hot Jupiters, ice giants and starless rogue giants cracked by deep thermal rifts. |
| **Stars** | 6 archetypes | Granulated surfaces, coronal loops, winds, pulses, glowing shells and interacting binary pairs with curved Roche plasma streams. |
| **Megastructures** | 3 archetypes | Dyson swarms, lattices and shells, ringworlds, and concentric Alderson discs built around a bobbing central star. |
| **Anomalies** | 4 archetypes | Lensed accretion discs, drifting nebular clouds, planetary fragments with exposed interiors and flared protoplanetary discs with carved planetary lanes. |

<details>
<summary><strong>Open a 12-specimen contact sheet</strong></summary>

<p align="center">
  <img src="docs/media/specimens.png" width="100%" alt="Twelve differently shaped specimens from all five families, shown together in the rendering lab." />
  <br /><sub>Mixed-family group captured in the development lab.</sub>
</p>

</details>

## Four exploration pods

Your discovery count unlocks the route, and stardust pays for the trip. Later tiers change the set of worlds you can encounter as well as your odds of getting a higher grade.

| Pod | Unlocks after | Cost | What it opens |
| --- | ---: | ---: | --- |
| **近域 · Near Field** | 0 discoveries | ✦ 120 | Nearby terrestrial planets and gas giants. |
| **深空 · Deep Space** | 6 discoveries | ✦ 450 | More giant planets and the first chance of finding a shattered world. |
| **星海 · Stellar Sea** | 18 discoveries | ✦ 1,500 | Stars and rare discoveries from other families. |
| **奇点 · Singularity** | 40 discoveries | ✦ 5,000 | A stronger chance of megastructures, black holes and other anomalies. |

Each tier tracks a dry streak. Its **星运** (exploration luck) rises after repeated openings below **珍品**, eventually guaranteeing a discovery of **珍品** or better. [See tier odds and progression](docs/GAME-SYSTEMS.md#economy).

## The museum

The museum is a ring of brass stands and glass orbs. Every specimen in it was one you chose to keep. The plaque records its name and serial number. The object inside it is still the world you opened, down to its original seed and traits.

<p align="center">
  <img src="docs/media/museum.webp" width="100%" alt="The collected cyan ice giant in a glass orb on a brass mount, with museum filters and the take-out control." />
  <br /><sub>The ice giant from the tour after it has been sealed and displayed.</sub>
</p>

- **Browse** by dragging, scrolling the wheel, clicking a visible neighbour orb or using the arrow controls. Filters group planets, giants, stars and wonders.
- **Take a specimen out** with **取出鉴赏** to rotate it, zoom in and return to its appraisal. Choose **放回** when you are finished, or sell it from inspection.
- **Keep your records.** The catalogue tracks discovered types, while the museum only holds specimens you collected. Your collection and wallet are saved automatically.

## Controls and access

The interface is in **Simplified Chinese**. The same game runs in portrait and landscape as well as on desktop. The appraisal moves beneath the specimen on narrow screens.

| Action | Mouse and keyboard | Touch |
| --- | --- | --- |
| Rotate | Drag | Drag with one finger |
| Zoom | Scroll or pinch on a trackpad | Pinch with two fingers |
| Hurry an effect | Click the scene, `Space` or `Enter` | Tap the scene |
| Browse the museum | Drag, scroll, click a neighbour orb or press `←` / `→` | Swipe or tap a neighbour orb |
| Return to the observatory | Select **观星台** or press `Esc` | Tap **观星台** |

In **设置**, you can adjust graphics quality and the separate music and effects levels, mute sound, or enable **简洁演出** for shorter sequences. The game follows your system's reduced-motion preference. Audio begins on interaction.

<details>
<summary><strong>See the portrait layout</strong></summary>

<p align="center">
  <img src="docs/media/phone-appraisal.webp" width="275" alt="Portrait phone layout with a ringed desert planet above its appraisal and touch-friendly collect and sell controls." />
  <br /><sub>Touch appraisal in the published game.</sub>
</p>

</details>

### Saves, backups and offline play

- **Automatic saves.** Progress lives in this browser profile on this site. Opening the game in another profile or at a different address gives you a separate save.
- **Portable backups.** Open **设置 → 存档** and use **导出** or **导入**. Export from your current browser first if you want to move an existing collection to the hosted site.
- **Offline play.** The hosted build caches its own files on your first successful online visit. Once the cache completes, you can reopen it offline. A browser that supports app installation can offer an install option.

## Inside the observatory

The observatory, the birth sequence and the museum share a continuous 3D scene. The camera pulls away from the pod as the body takes shape, then follows the collected orb down to its stand. A seed determines what you discover. Different renderers make the five families behave and look like different objects.

| System | How it works |
| --- | --- |
| **Planet surfaces** | Workers generate deterministic terrain and bake height detail. Materials combine the resulting height field with procedural microtextures. |
| **Bodies and traits** | Each family defines its archetypes, renderer and measurements. A saved body specification preserves its parameters for future views. |
| **Birth and appraisal** | Timelines drive the pod, dust, camera, reveal, scan and sound cues together. |
| **Museum rendering** | The ring loads the specimens near the camera and keeps their rendering budget separate from the featured body. |
| **Sound** | Web Audio synthesizes the underscoring and effects, including the pod charge, appraisal ticks and glass chime. |

<details>
<summary><strong>Source map and verification</strong></summary>

| Location | What lives there |
| --- | --- |
| [`src/bodies/`](src/bodies/) | Family catalogue, traits, measurements and views |
| [`src/planet/`](src/planet/) · [`src/render/`](src/render/) | Terrain generation, shadows, materials and post-processing |
| [`src/cosmos/`](src/cosmos/) · [`src/save/`](src/save/) | Seeded discovery, appraisal, economy and local saves |
| [`src/stage/`](src/stage/) · [`src/fx/`](src/fx/) | Camera, flow, museum, pod and formation effects |
| [`src/ui/`](src/ui/) · [`src/audio/`](src/audio/) | Interface, preferences, sound synthesis and mix |
| [`tests/`](tests/) · [`scripts/qa/`](scripts/qa/) | Determinism and legacy-save guards, motion checks, rendering and browser QA |

Further reading includes [visual and interaction design](docs/DESIGN.md), [engineering architecture](docs/ARCHITECTURE.md), [game systems](docs/GAME-SYSTEMS.md), and [audio synthesis](docs/AUDIO.md).

</details>

## Run locally

Use **Node.js 22.12 or newer** and a browser with **WebGL 2**.

```bash
git clone https://github.com/seiya058904/Pocket-Cosmos.git
cd Pocket-Cosmos
npm ci
npm run dev
```

Open the localhost URL printed by Vite. The development server also serves **`/lab.html`** for direct specimen inspection. For example, `/lab.html?arch=ocean&seed=7&grade=3&reveal=0.5` opens a seeded ocean planet halfway through its reveal.

```bash
npm run typecheck
node --import ./scripts/register-ts.mjs --test "tests/*.test.ts"
npm run build
npm run preview
```

The build writes to `dist/`. `npm run preview` serves that production output locally, including its service worker. The [browser QA guide](scripts/qa/README.md) covers catalogue captures, GPU timing, game flow, audio and offline checks. The [Pages workflow](.github/workflows/pages.yml) builds and deploys the published `main` branch.

## Origin and credits

Pocket Cosmos builds on [Tiny Planet](https://github.com/lasseastrup/Tinyplanet), the procedural planet generator and renderer by **lasseastrup**, whose author granted permission to publish this derivative. Pocket Cosmos adds the observatory, collection game, expanded celestial families, appraisal system, and synthesized sound.

See [NOTICE.md](NOTICE.md) for the upstream and third-party attribution and [third-party notices](https://seiya058904.github.io/Pocket-Cosmos/third-party-notices.txt) for the license texts served with the game.

<p align="center"><a href="https://seiya058904.github.io/Pocket-Cosmos/"><strong>Enter the observatory ↗</strong></a></p>
