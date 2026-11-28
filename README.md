# Pocket Cosmos (口袋宇宙)

A small browser game about collecting worlds. Open an exploration pod, watch a celestial body
condense out of stardust, appraise it, then seal it in a glass orb for your private museum or let
it dissolve back into stardust to fund better pods.

Built on the procedural planet renderer of [Tiny Planet](https://github.com/lasseastrup/Tinyplanet)
(see [NOTICE.md](NOTICE.md): the upstream code has no license, so this project is for private,
local use until the author grants permission).

## Play

```bash
npm ci
npm run dev        # http://localhost:5173
```

| Action | Mouse / keyboard | Touch |
| --- | --- | --- |
| Turn the body | drag (flick to spin) | one-finger drag |
| Zoom | scroll / trackpad pinch | pinch |
| Hurry a sequence | click, `Space` or `Enter` | tap |
| Browse the museum | drag, `←` `→` | swipe |
| Leave the museum | `Esc` or 观星台 | 观星台 |

Progress is saved in the browser (local storage). Settings → 存档 exports and imports a backup.

## How it works

- One continuous 3D space: the observatory (where pods open and bodies are born) sits above a
  ring-shaped museum of glass orbs. The camera travels between them; nothing cuts.
- Bodies come from families: terrestrial worlds (Tiny Planet's generator, extended), gas giants,
  stars, megastructures and anomalies. Each family declares archetypes, traits, a renderer and a
  measurement of its features; the appraisal turns measured features into the attributes and
  value shown on the label.
- Every body is fully described by a saved spec, so collected worlds never change when the
  generators evolve.

More detail: [docs/DESIGN.md](docs/DESIGN.md) (game and art direction) and
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (code layout and contracts). Research notes on the
upstream code are in [docs/research/](docs/research/).

## Development

```bash
npm run typecheck  # tsc --noEmit
npm run build      # type-check + production build into dist/ (with an offline service worker)
npm run preview    # serve the production build
```

- `lab.html` (dev server only) renders any archetype by URL for visual work:
  `/lab.html?arch=ocean&seed=7&grade=3&reveal=0.5`, or a grid with `?grid=verdant,ocean&seeds=1,2`.
- `node scripts/make-icons.mjs` regenerates the app icons.

Requires Node 20.19+ (22+ recommended) and a browser with WebGL 2.

## Credits

- Planet generator and renderer: Tiny Planet by lasseastrup (see NOTICE.md).
- GLSL simplex noise: [webgl-noise](https://github.com/ashima/webgl-noise) by Ashima Arts and Stefan Gustavson (MIT).
- [Three.js](https://threejs.org) and [Vite](https://vite.dev).
