<p align="center">
  <a href="https://seiya058904.github.io/Pocket-Cosmos/"><img src="docs/media/readme-cover.svg" width="100%" alt="Pocket Cosmos — Fine arcs of amber light fold around the dark center of a black hole." /></a>
</p>

<!-- project:start -->
<div align="center">

# ✦ Pocket Cosmos · V5.3
<sub>口袋宇宙 · A little universe to call your own</sub>

**Discover worlds. Fly their skies. Keep them in glass.**

Open an exploration pod, witness a procedural celestial body take shape, pilot a scout skiff across its surface or horizon, and curate your own glass-orb observatory.<br />
A real-time WebGL 2 cosmic collecting &amp; flight experience — playable straight in your browser.

**[▶ Enter the Observatory](https://seiya058904.github.io/Pocket-Cosmos/)** · [Explore the source](https://github.com/seiya058904/Pocket-Cosmos)

</div>
<!-- project:end -->

[Six new discoveries](#six-new-discoveries) · [Celestial collection](#celestial-collection) · [Flight & recon](#fly-your-discoveries) · [Exploration pods](#exploration-pods) · [Museum](#your-museum) · [Controls](#play-controls) · [Development](#development)

34 archetypes · 5 celestial families · 4 exploration tiers · 88 traits · WebGL 2 · Local & exportable saves

<a id="six-new-discoveries"></a>
## Six new discoveries

| Sky Islands · 浮岛世界 | Tempest Giant · 雷暴巨星 | Magnetar · 磁星 |
| :---: | :---: | :---: |
| ![Floating gardens above cloud seas](docs/media/v5-skyisles.webp) | ![Turquoise eye framed by rising clouds](docs/media/v5-tempest.webp) | ![Charged filaments above a magnetic star](docs/media/v5-magnetar.webp) |
| **Orbital Habitat · 星海方舟** | **Active Comet · 彗星** | **Galaxy · 星系** |
| ![Paired rotating habitats](docs/media/v5-cylinder.webp) | ![An irregular icy nucleus with two tails](docs/media/v5-comet.webp) | ![Dust lanes and young blue clusters along spiral arms](docs/media/v5-galaxy.webp) |

All six images come from the WebGL renderer. Press `C` during appraisal for a 26-second camera tour, or drag/zoom to take over. With reduced motion enabled, the same control steps through still compositions.

| Fly to a landmark with `G` | Search your museum with `/` |
| :---: | :---: |
| ![Chase camera above a sky island](docs/media/v5-flight.webp) | ![Museum index sorted by appraisal](docs/media/v5-catalogue.webp) |

Field notes: [V5.3 performance & stability](docs/V5.3.md) · [V5.2 art, motion & measurements](docs/V5.2.md) · [V5.1 performance & camera](docs/V5.1.md) · [V5 overview](docs/V5.md)

<a id="the-experience"></a>
## The experience

Every expedition generates a seeded celestial specimen with its own geometry, shader materials, grade seal, and measurable traits. Inspect its story, fly across it, and either seal it inside a glass orb on a brass stand or dissolve it back into stardust to fund the next voyage.

<details>
<summary>Earlier gameplay and interface captures (V4)</summary>

<p align="center">
  <a href="https://seiya058904.github.io/Pocket-Cosmos/">
    <img src="docs/media/observatory-tour.webp" width="100%" alt="Real-time V4 gameplay: opening a Singularity pod, stardust collapsing into a binary star system, and sealing the discovery inside a glass orb." />
  </a><br />
  <sub>11 seconds of continuous V4 gameplay — Singularity pod reveal, appraisal, and glass-orb museum capture.</sub>
</p>

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/media/observatory.webp" width="100%" alt="V4 Observatory displaying the Singularity exploration pod and four-tier selector." /><br />
      <strong>01 · Launch an expedition</strong><br />
      <sub>Four exploration tiers, from nearby worlds to deep-space singularities.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/media/appraisal.webp" width="100%" alt="V4 Appraisal interface inspecting a rare verdant world with ecology, mineral, and energy dials, crimson seal, and surface-flight button." /><br />
      <strong>02 · Appraise every specimen</strong><br />
      <sub>Chinese name, grade seal, scale, civilization, minerals, and pinned surface traits.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/media/museum.webp" width="100%" alt="V4 Glass Museum displaying a binary star system, a black hole, and a hexagonal Dyson sphere inside illuminated glass orbs on brass stands." /><br />
      <strong>03 · Curate your museum</strong><br />
      <sub>Kept specimens stay live and interactive inside glass orbs on brass stands.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/media/codex.webp" width="100%" alt="V4 Codex modal tracking discovered celestial archetypes and rare traits across five families." /><br />
      <strong>04 · Chart the atlas</strong><br />
      <sub>Track discovered archetypes and traits inside the <strong>图鉴</strong> codex.</sub>
    </td>
  </tr>
</table>
</details>

<a id="celestial-collection"></a>
## Celestial collection

Each of the five families carries its own material language: diorama relief for terrestrial worlds, fluid marbling for gas giants, turbulent plasma for stars, horological metalwork for megastructures, and relativistic optics for anomalies.

<table>
  <tr>
    <td width="33.3%" valign="top">
      <img src="docs/media/specimen-binary.webp" width="100%" alt="Interacting crimson and sapphire binary stars connected by a glowing Roche plasma stream and accretion halo." /><br />
      <strong>Binary Stars · 双星系统</strong><br />
      <sub>Roche plasma bridge &amp; twin polar jets</sub>
    </td>
    <td width="33.3%" valign="top">
      <img src="docs/media/specimen-star.webp" width="100%" alt="Electric blue giant star with turbulent plasma convection, flare loops, and radial coronal streamers." /><br />
      <strong>Blue Giant · 蓝巨星</strong><br />
      <sub>Turbulent plasma, flare loops &amp; streamers</sub>
    </td>
    <td width="33.3%" valign="top">
      <img src="docs/media/specimen-planet.webp" width="100%" alt="Verdant terrestrial world with oceans, forests, puffy clouds, glowing crystal spires, and polar aurora." /><br />
      <strong>Verdant World · 生态行星</strong><br />
      <sub>Diorama relief, crystal spires &amp; aurora</sub>
    </td>
  </tr>
  <tr>
    <td width="33.3%" valign="top">
      <img src="docs/media/specimen-giant.webp" width="100%" alt="Starless crimson rogue gas giant cracked by glowing thermal rifts and a polar storm vortex." /><br />
      <strong>Rogue Giant · 流浪巨星</strong><br />
      <sub>Thermal rifts, storm eye &amp; lightning</sub>
    </td>
    <td width="33.3%" valign="top">
      <img src="docs/media/specimen-structure.webp" width="100%" alt="Concentric gilded Alderson disc with oceans and city networks orbiting a glowing central star." /><br />
      <strong>Alderson Disc · 恒星巨盘</strong><br />
      <sub>Concentric oceanic disc around a live star</sub>
    </td>
    <td width="33.3%" valign="top">
      <img src="docs/media/specimen-anomaly.webp" width="100%" alt="Flared golden protoplanetary disc with ALMA-style carved planetary lanes and polar jet." /><br />
      <strong>Protoplanetary Disc · 原行星盘</strong><br />
      <sub>Carved orbital lanes &amp; newborn protoplanets</sub>
    </td>
  </tr>
</table>

| Family | Archetypes | Signature discoveries |
| :--- | :---: | :--- |
| Terrestrial worlds | 11 | Sky islands, verdant biospheres, oceans, glaciers, volcanic worlds, crystal spires, ecumenopolises, tidally locked eyeball worlds |
| Gas giants | 6 | Tempest giants, banded Jovians, polar vortices, grand ring systems, ice giants, starless rogue giants split by thermal rifts |
| Stars | 7 | Magnetars, red/yellow dwarfs, sapphire blue giants, white dwarfs, magnetic pulsars, interacting binaries with Roche streams |
| Megastructures | 4 | Counter-rotating habitats, gilded hexagonal Dyson spheres, habitable ringworlds, concentric Alderson discs |
| Anomalies | 6 | Galaxies, active comets, relativistic black holes, stellar nurseries, shattered molten worlds, protoplanetary discs |

Each discovery receives a procedurally composed Chinese name, catalogue serial, and grade seal: **凡品 → 良品 → 珍品 → 绝品 → 孤品**.

<a id="fly-your-discoveries"></a>
## Flight & recon

Launch your scout skiff from any appraisal or glass orb—skimming coastal villages, forests, and cloud decks on terrestrial worlds, or banking across planetary rings, Dyson lattices, and black hole horizons across all 34 archetypes.

<p align="center">
  <a href="https://seiya058904.github.io/Pocket-Cosmos/">
    <img src="docs/media/explore-flight.webp" width="100%" alt="Real-time V4 flight reel: low-altitude terrestrial surface cruise, Dyson sphere megastructure recon, and black hole event-horizon flight." />
  </a><br />
  <sub>10 seconds of live V4 flight — surface cruise, Dyson megastructure, and black hole horizon.</sub>
</p>

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/media/explore-surface.webp" width="100%" alt="Scout skiff cruising low over a coastal red-roofed village, turquoise cove, and pine forests." /><br />
      <strong>Surface cruise</strong><br />
      <sub>Terrain-following flight over coastlines, villages, ridges, and clouds.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/media/explore-giant.webp" width="100%" alt="Scout skiff banking past marbled storm bands, polar aurora, and golden rings of a gas giant." /><br />
      <strong>Close orbit</strong><br />
      <sub>Storm bands, polar aurorae, shepherd moons, and planetary rings.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/media/explore-dyson.webp" width="100%" alt="Scout skiff gliding over a violet-and-gold hexagonal Dyson lattice enclosing a blazing star." /><br />
      <strong>Megastructure recon</strong><br />
      <sub>Geodesic lattices, solar sails, and starlift beams around living stars.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/media/explore-blackhole.webp" width="100%" alt="Scout skiff arcing above a glowing orange-gold black hole accretion disc and photon ring." /><br />
      <strong>Horizon recon</strong><br />
      <sub>Accretion discs and polar jets; toggle chase/cockpit (<code>V</code>), clean view (<code>H</code>), or PNG snapshot (<code>P</code>).</sub>
    </td>
  </tr>
</table>

Heading reads clockwise from local north and landmark arrows point relative to your skiff. Hold `Space` (or **缓行**) to hover-brake, press `L` for daylight/terminator lighting, or open **?** anytime for controls.

<a id="exploration-pods"></a>
## Exploration pods

Discovery count unlocks higher tiers while stardust (`✦`) opens pods; sold specimens still count toward unlocks.

| Pod | Unlock at | Cost | Beyond the horizon |
| :--- | ---: | ---: | :--- |
| **近域 · Near Field** | Start | ✦ 120 | Terrestrial planets and gas giants |
| **深空 · Deep Space** | 6 discoveries | ✦ 450 | More giants, active comets, and shattered worlds |
| **星海 · Stellar Sea** | 18 discoveries | ✦ 1,500 | Stars, binaries, and rarer celestial families |
| **奇点 · Singularity** | 40 discoveries | ✦ 5,000 | Highest odds for megastructures and anomalies |

**星运 · Exploration luck** tracks dry streaks per tier with rising odds and an eventual guaranteed **珍品**-or-better find. See [Game Systems](docs/GAME-SYSTEMS.md) for probabilities, appraisal formulas, and progression.

<a id="your-museum"></a>
## Your museum

Kept discoveries orbit inside a circular observatory of glass orbs and brass stands.

- **Search (`/` or 查找):** combine names, catalogue numbers, resources, or traits; sort by date, grade, or value; press `Enter` to visit.
- **Local saves & portable backups:** museum, codex, and stardust auto-save in your browser with write-failure warnings and retry/export recovery; compare and back up under **设置 → 存档**.
- **Pod inventory & codex:** hold gifted pods before unlocking a tier; inspect rewards, pod clues, and discovered trait descriptions.
- **Offline & installable:** works offline once cached and supports PWA installation where offered.

> [!IMPORTANT]
> Saves belong to the browser profile and site address you used. Export a backup before clearing site data or switching devices.

<a id="play-controls"></a>
## Play & controls

**[Play Pocket Cosmos in your browser](https://seiya058904.github.io/Pocket-Cosmos/)** — Simplified Chinese UI, WebGL 2 required, responsive across desktop, landscape, and portrait touch screens.

| Action | Mouse / keyboard | Touch |
| :--- | :--- | :--- |
| Rotate / zoom | Drag / scroll or pinch | One-finger drag / two-finger pinch |
| Choose a pod / shorten reveal | Click or `←`/`→` · `Space`/`Enter` | Tap a tier / tap |
| Browse the museum | Drag, scroll, click neighbor, or `←`/`→` | Swipe or tap neighbor orb |
| Fly a specimen | `WASD`/Arrows, `Shift` boost, `Space` brake, `V` view, `L` lighting | Left thumbstick + **缓行** / **加速** |
| Camera tour / landmark | `C` tour · `G` landmark guidance | Camera tour icon / **地标导览** |
| Search / pure view / photo | `/` search · `H` HUD · `P` PNG snapshot | **查找** / eye / camera icons |
| Leave flight / put back | `Esc` or **放回** / **观星台** | **返回** / **放回** / **观星台** |

**设置** adjusts graphics quality, music/SFX volume, and **简洁演出** (shorter reveals). Respects reduced-motion preferences; procedural Web Audio starts on first interaction.

<details>
<summary>Portrait mobile layout preview (V4)</summary>
<p align="center">
  <img src="docs/media/phone-appraisal.webp" width="290" alt="V4 portrait mobile appraisal showing a verdant crystal world above its dials, traits, and touch controls." />
</p>
</details>

## Under the stars

Pocket Cosmos runs inside one continuous Three.js scene rather than disconnected modals. Pod reveals, camera choreography, particle formation, flight envelopes, glass museum displays, and synthesized audio share one stage (**TypeScript · Three.js · Vite · WebGL 2 · Web Audio**).

Deep dives: [Architecture](docs/ARCHITECTURE.md) · [Visual Design](docs/DESIGN.md) · [Game Systems](docs/GAME-SYSTEMS.md) · [Audio](docs/AUDIO.md) · [Browser QA](scripts/qa/README.md)

<a id="development"></a>
## Development

Requires **Node.js 24** (matching CI) and a WebGL 2 browser.

```bash
git clone https://github.com/seiya058904/Pocket-Cosmos.git
cd Pocket-Cosmos
npm ci
npm run dev        # also exposes /lab.html for inspecting individual bodies
```

```bash
npm run typecheck
npx --no-install tsc --project tests/tsconfig.json --noEmit
node --import ./scripts/register-ts.mjs --test "tests/*.test.ts"
npm run build
npm run preview
```

Production builds write to `dist/`; the [GitHub Pages workflow](.github/workflows/pages.yml) deploys `main` automatically.

<details>
<summary>Source directory guide</summary>

| Directory | Responsibility |
| :--- | :--- |
| [`src/bodies/`](src/bodies/) | Celestial archetypes, renderers, traits, and measurements |
| [`src/planet/`](src/planet/) · [`src/render/`](src/render/) | Terrain, shaders, materials, and lighting |
| [`src/cosmos/`](src/cosmos/) | Discovery, appraisal, and economy |
| [`src/stage/`](src/stage/) · [`src/fx/`](src/fx/) | Scenes, cameras, sequences, and effects |
| [`src/explore/`](src/explore/) | Surface flight, orbital recon, scout craft, and controls |
| [`src/ui/`](src/ui/) · [`src/audio/`](src/audio/) | Interface, accessibility, and sound |
| [`src/save/`](src/save/) | Persistence and backups |
| [`tests/`](tests/) · [`scripts/qa/`](scripts/qa/) | Tests and browser verification |

</details>

## Origin & credits

Pocket Cosmos is a derivative of [Tiny Planet](https://github.com/lasseastrup/Tinyplanet) by **lasseastrup**, whose author granted permission to publish this derivative. The observatory, collection game, additional celestial families, flight system, appraisal, and synthesized audio are part of Pocket Cosmos.

See [NOTICE.md](NOTICE.md) and [third-party notices](public/third-party-notices.txt) for upstream attribution and applicable rights.
