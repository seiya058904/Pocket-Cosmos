# Notice: upstream code and licensing

Pocket Cosmos is a derivative of **Tiny Planet** by lasseastrup
(https://github.com/lasseastrup/Tinyplanet, studied at commit `9da3516`, 2026-11-23).

## Publication and rights

The Tiny Planet author has given permission to publish this derivative, including its source and
playable build. The upstream repository has no public license. The permission applies to Pocket
Cosmos. The upstream and third-party rights continue to apply to their respective work.

- Code that comes from upstream is kept under its original paths so it is easy to identify:
  `src/core/`, `src/planet/`, `src/render/` and `src/app/GlobeControls.ts`. Those files, and any
  code adapted from them, are marked as derived from Tiny Planet.
- Everything else (`src/cosmos/`, `src/bodies/`, `src/stage/`, `src/explore/`, `src/audio/`, `src/ui/`,
  `src/save/`, …) is new work for Pocket Cosmos.
- Upstream branding (the Tiny Planet name and icons) is not reused.

## Third-party code inside upstream

- 3D simplex noise in GLSL: [webgl-noise](https://github.com/ashima/webgl-noise) by Ashima Arts and
  Stefan Gustavson (MIT).
- CPU simplex noise based on Stefan Gustavson's public-domain reference implementation.
- [Three.js](https://threejs.org) (MIT) and [Vite](https://vite.dev) (MIT).

See [third-party notices](public/third-party-notices.txt) for the license texts accompanying the build.
