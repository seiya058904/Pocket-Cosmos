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

<p align="center">
  <img src="https://img.shields.io/badge/34-celestial%20archetypes-D7B878?style=flat-square&labelColor=161B2A" alt="34 celestial archetypes" />
  <img src="https://img.shields.io/badge/5-celestial%20families-8AAFE0?style=flat-square&labelColor=161B2A" alt="Five celestial families" />
  <img src="https://img.shields.io/badge/4-exploration%20tiers-B4A4DA?style=flat-square&labelColor=161B2A" alt="Four exploration tiers" />
  <img src="https://img.shields.io/badge/saves-local%20%2B%20exportable-97BDAA?style=flat-square&labelColor=161B2A" alt="Local and exportable saves" />
  <a href="https://github.com/seiya058904/Pocket-Cosmos/actions/workflows/pages.yml"><img src="https://github.com/seiya058904/Pocket-Cosmos/actions/workflows/pages.yml/badge.svg" alt="Build and deploy status" /></a>
</p>

<p align="center">
  <a href="#the-experience">The experience</a> ·
  <a href="#celestial-collection">Celestial collection</a> ·
  <a href="#fly-your-discoveries">Flight &amp; recon</a> ·
  <a href="#exploration-pods">Exploration pods</a> ·
  <a href="#your-museum">Your museum</a> ·
  <a href="#play-controls">Controls</a> ·
  <a href="#development">Development</a>
</p>

<p align="center"><sub>PROCEDURAL WORLDS &nbsp;·&nbsp; CINEMATIC REVEALS &nbsp;·&nbsp; SURFACE &amp; ORBITAL FLIGHT &nbsp;·&nbsp; GLASS-ORB MUSEUM &nbsp;·&nbsp; WEBGL 2</sub></p>

## Six new discoveries

| Sky Islands · 浮岛世界 | Tempest Giant · 雷暴巨星 | Magnetar · 磁星 |
| :---: | :---: | :---: |
| ![Floating gardens above cloud seas](docs/media/v5-skyisles.webp) | ![Turquoise eye framed by rising clouds](docs/media/v5-tempest.webp) | ![Charged filaments above a magnetic star](docs/media/v5-magnetar.webp) |
| **Orbital Habitat · 星海方舟** | **Active Comet · 彗星** | **Galaxy · 星系** |
| ![Paired rotating habitats](docs/media/v5-cylinder.webp) | ![An irregular icy nucleus with two tails](docs/media/v5-comet.webp) | ![Dust lanes and young blue clusters along spiral arms](docs/media/v5-galaxy.webp) |

All six images come from the WebGL renderer. Press **C** during appraisal for a 26-second camera tour. Drag or zoom to take over. In reduced motion, the same control steps through still compositions.

| Fly to a landmark with **G** | Search your museum with **/** |
| :---: | :---: |
| ![Chase camera above a sky island](docs/media/v5-flight.webp) | ![Museum index sorted by appraisal](docs/media/v5-catalogue.webp) |

[V5.3 performance and stability](docs/V5.3.md) · [V5.2 art, motion and measurements](docs/V5.2.md) · [V5.1 performance and camera checks](docs/V5.1.md) · [V5 field notes](docs/V5.md)

---

<a id="the-experience"></a>

## ✨ The experience

**From the first spark to the glass orb.** Every expedition generates a unique celestial specimen with its own seeded geometry, shader materials, grade, and measurable traits. Inspect its story, fly across it, and decide whether it earns a brass stand in your museum — or dissolves back into stardust for your next voyage.

<details>
<summary>Earlier gameplay and interface · V4</summary>

<p align="center">
  <a href="https://seiya058904.github.io/Pocket-Cosmos/">
    <img src="docs/media/observatory-tour.webp" width="100%" alt="Real-time V4 gameplay: opening a Singularity pod, stardust collapsing into a binary star system, and sealing the discovery inside a glass orb." />
  </a><br />
  <sub>11 seconds of continuous V4 gameplay · Singularity pod reveal, appraisal &amp; glass-orb museum capture · Click to play</sub>
</p>

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/media/observatory.webp" width="100%" alt="V4 Observatory displaying the Singularity exploration pod and four-tier selector." /><br />
      <strong>01 · Launch an expedition</strong><br />
      <sub>Choose from four exploration tiers — from nearby worlds to deep-space singularities.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/media/appraisal.webp" width="100%" alt="V4 Appraisal interface inspecting a rare verdant world with ecology, mineral, and energy dials, crimson seal, and surface-flight button." /><br />
      <strong>02 · Appraise every specimen</strong><br />
      <sub>Read its Chinese name, grade seal, scale, civilization, minerals, and pinned surface traits.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/media/museum.webp" width="100%" alt="V4 Glass Museum displaying a binary star system, a black hole, and a hexagonal Dyson sphere inside illuminated glass orbs on brass stands." /><br />
      <strong>03 · Curate your museum</strong><br />
      <sub>Seal favorites inside glass orbs on brass stands — every kept specimen stays live and interactive.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/media/codex.webp" width="100%" alt="V4 Codex modal tracking discovered celestial archetypes and rare traits across five families." /><br />
      <strong>04 · Chart the atlas</strong><br />
      <sub>Track discovered archetypes and traits in the <strong>图鉴</strong> codex as your reach expands.</sub>
    </td>
  </tr>
</table>
</details>

---

<a id="celestial-collection"></a>

## 🌌 Celestial collection

**34 archetypes · Five families · 88 distinct traits** Each family has its own material language — handcrafted diorama relief for terrestrial worlds, fluid marbling for gas giants, turbulent plasma for stars, horological metalwork for megastructures, and relativistic optics for anomalies.

<table>
  <tr>
    <td width="33.3%" valign="top">
      <img src="docs/media/specimen-binary.webp" width="100%" alt="Interacting crimson and sapphire binary stars connected by a glowing Roche plasma stream and accretion halo." /><br />
      <strong>Binary Stars · 双星系统</strong><br />
      <sub>Stars · Curved Roche plasma bridge &amp; twin polar jets.</sub>
    </td>
    <td width="33.3%" valign="top">
      <img src="docs/media/specimen-star.webp" width="100%" alt="Electric blue giant star with turbulent plasma convection, flare loops, and radial coronal streamers." /><br />
      <strong>Blue Giant · 蓝巨星</strong><br />
      <sub>Stars · Turbulent plasma, flare loops &amp; coronal streamers.</sub>
    </td>
    <td width="33.3%" valign="top">
      <img src="docs/media/specimen-planet.webp" width="100%" alt="Verdant terrestrial world with oceans, forests, puffy clouds, glowing crystal spires, and polar aurora." /><br />
      <strong>Verdant World · 生态行星</strong><br />
      <sub>Terrestrial · Diorama relief, crystal spires &amp; aurora.</sub>
    </td>
  </tr>
  <tr>
    <td width="33.3%" valign="top">
      <img src="docs/media/specimen-giant.webp" width="100%" alt="Starless crimson rogue gas giant cracked by glowing thermal rifts and a polar storm vortex." /><br />
      <strong>Rogue Giant · 流浪巨星</strong><br />
      <sub>Gas Giants · Deep thermal rifts, storm eye &amp; lightning.</sub>
    </td>
    <td width="33.3%" valign="top">
      <img src="docs/media/specimen-structure.webp" width="100%" alt="Concentric gilded Alderson disc with oceans and city networks orbiting a glowing central star." /><br />
      <strong>Alderson Disc · 恒星巨盘</strong><br />
      <sub>Megastructures · Concentric oceanic disc around a live star.</sub>
    </td>
    <td width="33.3%" valign="top">
      <img src="docs/media/specimen-anomaly.webp" width="100%" alt="Flared golden protoplanetary disc with ALMA-style carved planetary lanes and polar jet." /><br />
      <strong>Protoplanetary Disc · 原行星盘</strong><br />
      <sub>Anomalies · Carved orbital lanes &amp; newborn protoplanets.</sub>
    </td>
  </tr>
</table>

| Family | Archetypes | Signature discoveries |
| :--- | :---: | :--- |
| 🪐 **Terrestrial worlds** | 11 | Sky islands, verdant biospheres, oceans, glaciers, volcanic worlds, crystal spires, ecumenopolises, and tidally locked eyeball worlds. |
| ☁️ **Gas giants** | 6 | Tempest giants, banded Jovians, polar vortices, grand ring systems, ice giants, and starless rogue giants split by thermal rifts. |
| ☀️ **Stars** | 7 | Magnetars, red/yellow dwarfs, sapphire blue giants, white dwarfs, magnetic pulsars, and interacting binary pairs with Roche plasma streams. |
| ◈ **Megastructures** | 4 | Counter-rotating habitats, gilded hexagonal Dyson spheres, habitable ringworlds, and concentric Alderson discs around bobbing central stars. |
| ✧ **Anomalies** | 6 | Galaxies, active comets, relativistic black holes, stellar nurseries, shattered molten worlds, and flared protoplanetary discs. |

Every discovery receives a procedurally composed Chinese name, catalogue serial, and grade seal — **凡品 → 良品 → 珍品 → 绝品 → 孤品**. Keep a humble world you fell in love with, or trade a prized find for stardust to fund deeper expeditions.

---

<a id="fly-your-discoveries"></a>

## 🧭 Fly your discoveries

**Every specimen is a place you can fly.** Launch your scout skiff directly from an appraisal or any glass orb in your museum — skimming low over coastal villages, forests, ridges, and sunlit cloud decks on terrestrial worlds, or banking across planetary rings, Dyson shells, and relativistic event horizons across all 34 archetypes.

<p align="center">
  <a href="https://seiya058904.github.io/Pocket-Cosmos/">
    <img src="docs/media/explore-flight.webp" width="100%" alt="Real-time V4 flight reel: low-altitude terrestrial surface cruise, Dyson sphere megastructure recon, and black hole event-horizon flight." />
  </a><br />
  <sub>10 seconds of live V4 flight · Surface cruise → Dyson megastructure → Black hole horizon · Click to play</sub>
</p>

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/media/explore-surface.webp" width="100%" alt="Scout skiff cruising low over a coastal red-roofed village, turquoise cove, and pine forests." /><br />
      <strong>Surface cruise · Terrestrial worlds</strong><br />
      <sub>Terrain-following low-altitude flight over coastlines, villages, ridges, and dynamic cloud decks.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/media/explore-giant.webp" width="100%" alt="Scout skiff banking past marbled storm bands, polar aurora, and golden rings of a gas giant." /><br />
      <strong>Close orbit · Gas giants</strong><br />
      <sub>Sweep past marbled storm bands, polar aurorae, shepherd moons, and grand planetary rings.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/media/explore-dyson.webp" width="100%" alt="Scout skiff gliding over a violet-and-gold hexagonal Dyson lattice enclosing a blazing star." /><br />
      <strong>Megastructure recon · Dyson spheres</strong><br />
      <sub>Glide above gilded geodesic lattices, solar sails, and starlift beams built around living stars.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/media/explore-blackhole.webp" width="100%" alt="Scout skiff arcing above a glowing orange-gold black hole accretion disc and photon ring." /><br />
      <strong>Horizon recon · Black holes &amp; anomalies</strong><br />
      <sub>Trace relativistic accretion discs and polar jets — toggle chase/cockpit (<code>V</code>), pure view (<code>H</code>), or PNG snapshots (<code>P</code>).</sub>
    </td>
  </tr>
</table>

> **Flight tips:** Heading is measured clockwise from local north, and landmark arrows point relative to your skiff. Hold `Space` (or **缓行**) to hover-brake and tilt toward the surface, press `L` to switch daylight/terminator lighting, or open **?** anytime for controls.

---

<a id="exploration-pods"></a>

## 🚀 Exploration pods

Progress from nearby space toward rare cosmic wonders. Your **discovery count** unlocks new tiers while **stardust (✦)** pays for openings — sold specimens still count toward unlocks.

| Pod | Unlock at | Cost | Beyond the horizon |
| :--- | ---: | ---: | :--- |
| **近域 · Near Field** | Start | ✦ 120 | Terrestrial planets and gas giants |
| **深空 · Deep Space** | 6 discoveries | ✦ 450 | More giants, active comets and shattered worlds |
| **星海 · Stellar Sea** | 18 discoveries | ✦ 1,500 | Stars, binaries, and rarer celestial families |
| **奇点 · Singularity** | 40 discoveries | ✦ 5,000 | Highest odds for megastructures and anomalies |

**星运 · Exploration luck** softens dry streaks: each tier tracks its own streak with rising odds and an eventual guaranteed **珍品**-or-better find. For exact probabilities, appraisal formulas, and progression, see [Game Systems](docs/GAME-SYSTEMS.md).

---

<a id="your-museum"></a>

## 🏛️ Your museum

Your kept discoveries live inside a circular observatory of glass orbs and brass stands. Glide through the ring, filter by family, lift any specimen out to rotate and inspect up close, or launch straight into **surface flight** and **orbital recon**.

- **Find an exhibit** with `/` or **查找**. Combine names, catalogue numbers, resources or traits. Sort by date, grade or value. Press Enter to visit a match.
- **Automatic local saves** preserve your museum, codex progress, and stardust in your browser. If a write fails, export a backup or retry from the warning.
- **Portable backups** via **设置 → 存档** let you compare progress and export your current save before confirming a replacement.
- **Pod inventory** shows free pods, including gifts received before a tier unlocks. Switching tiers never spends stardust.
- **Codex** shows upcoming rewards, pod clues and links to matching exhibits. Tap a discovered trait in the codex or appraisal to read its description.
- **Offline &amp; installable:** works offline once cached, and installable as a PWA where supported.

> [!IMPORTANT]
> Saves belong to the browser profile and site address you used. Export a backup before clearing browser data or switching devices.

---

<a id="play-controls"></a>

## 🎮 Play & controls

**[▶ Play Pocket Cosmos in your browser](https://seiya058904.github.io/Pocket-Cosmos/)**

The interface is in **Simplified Chinese** and adapts smoothly across desktop, landscape, and portrait touch screens. Requires a browser with **WebGL 2**.

| Action | Mouse / keyboard | Touch |
| :--- | :--- | :--- |
| Rotate a specimen | Drag | One-finger drag |
| Zoom in or out | Scroll / trackpad pinch | Two-finger pinch |
| Choose a pod | Click a tier or `←` / `→` | Tap a tier |
| Shorten a reveal | Click, `Space`, or `Enter` | Tap |
| Browse the museum | Drag, scroll, click a neighbour orb, or `←` / `→` | Swipe or tap a neighbour orb |
| Fly a specimen | **地表巡航** / **近轨巡航** (`WASD`/Arrows steer &amp; climb, `Shift` boost, `Space` hover-brake, `V` chase/cockpit, `L` lighting) | Floating left thumbstick + **缓行** / **加速** |
| Camera tour | `C` to start or stop, drag to take over | Tap the camera tour icon |
| Landmark guidance | `G` on supported surface flights, steer to take over | Tap **地标导览** |
| Find an exhibit | `/` to search, arrows to select, Enter to visit | Tap **查找** |
| Pure viewing &amp; photo | `H` toggle HUD · `P` save PNG snapshot | Tap eye / camera icons |
| Leave flight / put back | `Esc` or **放回** / **观星台** | Tap **返回** / **放回** / **观星台** |

In **设置**, tune graphics quality, music and effects volume, and **简洁演出** (shorter reveals). Respects reduced-motion preferences; procedural Web Audio starts on first interaction.

<details>
<summary><strong>Preview the V4 portrait mobile layout</strong></summary>
<p align="center">
  <img src="docs/media/phone-appraisal.webp" width="290" alt="V4 portrait mobile appraisal showing a verdant crystal world above its dials, traits, and touch controls." />
  <br /><sub>Touch-friendly V4 portrait layout.</sub>
</p>
</details>

---

## 🛠️ Under the stars

Pocket Cosmos is a single continuous Three.js scene — not a stack of disconnected modals. Pod reveals, camera choreography, particle formation, flight envelopes, glass museum displays, and synthesized audio all share one unified stage.

| Layer | Responsibility |
| :--- | :--- |
| **Procedural celestial bodies** | Seeded terrain, custom GLSL shaders, materials, traits, and deterministic measurements |
| **Discovery &amp; economy** | Weighted rolls, five grades, appraisals, stardust economy, and luck protection |
| **Cinematic stage &amp; flight** | Camera timelines, particle reveals, glass-orb museum, and 34-archetype flight envelopes |
| **Collection &amp; persistence** | Museum ring, 34-archetype / 88-trait codex, local saves, and portable JSON backups |
| **Procedural audio** | Real-time Web Audio ambient music and interaction foley synthesized in-browser |

Built with **TypeScript · Three.js · Vite · WebGL 2 · Web Audio**.

Deep-dive docs: [Architecture](docs/ARCHITECTURE.md) · [Visual Design](docs/DESIGN.md) · [Game Systems](docs/GAME-SYSTEMS.md) · [Audio](docs/AUDIO.md) · [Browser QA](scripts/qa/README.md).

---

<a id="development"></a>

## ⚙️ Development

Use **Node.js 24** (as in CI) and a WebGL 2-capable browser.

```bash
git clone https://github.com/seiya058904/Pocket-Cosmos.git
cd Pocket-Cosmos
npm ci
npm run dev
```

Open the local address printed by Vite (the dev server also exposes `/lab.html` for inspecting individual bodies).

```bash
npm run typecheck
npx --no-install tsc --project tests/tsconfig.json --noEmit
node --import ./scripts/register-ts.mjs --test "tests/*.test.ts"
npm run build
npm run preview
```

Production assets build to `dist/`. The [GitHub Pages workflow](.github/workflows/pages.yml) deploys `main` automatically.

<details>
<summary><strong>Source directory guide</strong></summary>

| Directory | Responsibility |
| :--- | :--- |
| [`src/bodies/`](src/bodies/) | Celestial archetypes, renderers, traits, and measurements |
| [`src/planet/`](src/planet/) · [`src/render/`](src/render/) | Terrain, shaders, materials, and lighting |
| [`src/cosmos/`](src/cosmos/) | Discovery, appraisal, and economy |
| [`src/stage/`](src/stage/) · [`src/fx/`](src/fx/) | Scenes, cameras, sequences, and effects |
| [`src/explore/`](src/explore/) | Surface flight, orbital recon, scout craft, and flight controls |
| [`src/ui/`](src/ui/) · [`src/audio/`](src/audio/) | Interface, accessibility, and sound |
| [`src/save/`](src/save/) | Persistence and backups |
| [`tests/`](tests/) · [`scripts/qa/`](scripts/qa/) | Tests and browser verification |

</details>

## 📜 Origin & credits

Pocket Cosmos is a derivative of [Tiny Planet](https://github.com/lasseastrup/Tinyplanet), a procedural planet generator by **lasseastrup**, whose author granted permission to publish this derivative. The observatory, collection game, additional celestial families, flight system, appraisal, and synthesized audio are part of Pocket Cosmos.

For upstream attribution and applicable rights, read [NOTICE.md](NOTICE.md) and the [third-party notices](public/third-party-notices.txt). The original project's rights and third-party terms remain in effect.

---

<p align="center">
  <strong>Somewhere out there is a world only you will find.</strong><br /><br />
  <a href="https://seiya058904.github.io/Pocket-Cosmos/"><strong>✦ Enter the Observatory ↗</strong></a>
</p>
