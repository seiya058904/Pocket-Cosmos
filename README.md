<!-- project:start -->
# Pocket Cosmos · 口袋宇宙

A real-time 3D browser game about discovering worlds and keeping a cosmos of your own.

**[Play Pocket Cosmos](https://seiya058904.github.io/Pocket-Cosmos/)** · [Source](https://github.com/seiya058904/Pocket-Cosmos)
<!-- project:end -->

<p align="center">
  <a href="https://seiya058904.github.io/Pocket-Cosmos/">
    <img src="docs/media/cover.png" width="100%" alt="Pocket Cosmos cover. A luminous, tilted black hole rendered by the game sits beside the title." />
  </a>
</p>

<div align="center">

**Open a pod. Watch a world form. Decide what stays in your museum.**

<p>
  <img src="https://img.shields.io/badge/specimens-23%20archetypes-d9bc82?style=flat-square&amp;labelColor=14182a" alt="23 archetypes">
  <img src="https://img.shields.io/badge/renderer-Three.js%20%2B%20WebGL%202-8abae0?style=flat-square&amp;labelColor=14182a" alt="Three.js and WebGL 2">
  <img src="https://img.shields.io/badge/saves-local%20%2B%20offline-a4b9a0?style=flat-square&amp;labelColor=14182a" alt="Local saves and offline play">
  <a href="https://github.com/seiya058904/Pocket-Cosmos/actions/workflows/pages.yml"><img src="https://github.com/seiya058904/Pocket-Cosmos/actions/workflows/pages.yml/badge.svg" alt="GitHub Pages build and deployment"></a>
</p>

[Enter the observatory](https://seiya058904.github.io/Pocket-Cosmos/) · [Gameplay](#from-stardust-to-specimen) · [Specimens](#five-families) · [Controls](#controls) · [Run locally](#run-locally)

</div>

## From stardust to specimen

1. **Open an exploration pod.** Watch its dust draw together into a world. Four pod tiers offer different chances of finding rare specimens.
2. **Read the appraisal.** The card records what this particular world is made of, from its minerals and energy to its ecology, civilization and unusual traits where applicable.
3. **Keep or sell it.** Seal the discovery in a glass orb for your museum, or sell it for stardust to fund future expeditions. Take any collected specimen out again for a closer look.

<p align="center">
  <img src="docs/media/appraisal.png" width="100%" loading="lazy" alt="In-game appraisal of a cyan ice giant with a specimen card, measurement dials, traits, and collect and sell buttons." />
</p>

## Five families

| Family | Specimens |
| --- | --- |
| **Terrestrial worlds** | Ocean planets, fractured glaciers, mineral deserts, volcanic worlds and city planets |
| **Gas giants** | Layered cloud bands, ring systems, icy poles and hot Jupiters |
| **Stars** | Dwarf stars, blue giants and pulsars with distinct photospheres and coronas |
| **Megastructures** | Dyson structures and ringworlds built around miniature stars |
| **Anomalies** | Black holes, shattered planets and stellar nurseries |

<p align="center">
  <img src="docs/media/specimens.png" width="100%" loading="lazy" alt="Twelve celestial bodies from all five families rendered together in the specimen lab." />
  <br><sub>Twelve specimens from the procedural catalogue, captured in the live renderer.</sub>
</p>

The viewer, observatory and museum share one 3D scene. Planet surfaces use procedural geometry and materials. Background music and sound effects are synthesized with Web Audio. Collected bodies keep their saved specifications so their measured attributes survive generator upgrades.

## Controls

| Action | Mouse and keyboard | Touch |
| --- | --- | --- |
| Rotate a specimen | Drag | One-finger drag |
| Zoom | Scroll or trackpad pinch | Two-finger pinch |
| Hurry a sequence | Click the scene, `Space` or `Enter` | Tap the scene |
| Browse the museum | Drag or use the arrow keys | Swipe |
| Return to the observatory | `Esc` or **观星台** | **观星台** |

The game interface is in Simplified Chinese. Settings include quality, volume and shorter sequences, and the game follows the browser's reduced-motion preference. Progress stays in the current browser and site origin. Use **设置 → 存档** to export or import a backup, including when moving a local save to the hosted page. The hosted build can play offline once its service worker has cached the assets.

## Run locally

Use Node.js 22.12 or newer and a browser with WebGL 2.

```bash
npm ci
npm run dev       # http://localhost:5173
npm run build     # writes the offline-capable build to dist/
npm run preview   # serves the production build locally
node --import ./scripts/register-ts.mjs --test "tests/*.test.ts"
```

The [specimen lab](lab.html) is served by the development server. Try `/lab.html?arch=ocean&seed=7&grade=3&reveal=0.5`. The [browser QA commands](scripts/qa/README.md) cover rendering, game flow, audio and offline behavior.

| Project notes | Contents |
| --- | --- |
| [Design](docs/DESIGN.md) | Visual language, pacing and interaction |
| [Architecture](docs/ARCHITECTURE.md) | Renderer, procedural families, workers and storage |
| [Game systems](docs/GAME-SYSTEMS.md) | Discovery, appraisal, value and progression |
| [Audio](docs/AUDIO.md) | Synthesized instruments, music and sound cues |

## Credits and publication

Pocket Cosmos builds on the procedural planet renderer of [Tiny Planet](https://github.com/lasseastrup/Tinyplanet) by lasseastrup. The author granted permission to publish this derivative. [NOTICE.md](NOTICE.md) identifies the inherited code and third-party licenses. The browser build also includes [third-party notices](https://seiya058904.github.io/Pocket-Cosmos/third-party-notices.txt).
