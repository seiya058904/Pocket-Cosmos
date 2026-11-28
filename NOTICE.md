# Notice: upstream code and licensing

Pocket Cosmos is a derivative of **Tiny Planet** by lasseastrup
(https://github.com/lasseastrup/Tinyplanet, studied at commit `9da3516`, 2026-11-23).

## License status (checked 2026-11-27)

The upstream repository has **no license**: there is no LICENSE file, and the GitHub API reports
`license: null`. Without a license the code is "all rights reserved" by default. GitHub's terms let
anyone view and fork a public repository on GitHub, but they grant no right to copy, modify or
redistribute it elsewhere.

What this means for this project:

- This derivative is for **private, local use** only. Do not publish, deploy or redistribute the
  game, its source or builds until the upstream author has given permission or added an open-source
  license (for example by opening an issue on the upstream repository asking for one).
- Code that comes from upstream is kept under its original paths so it is easy to identify:
  `src/core/`, `src/planet/`, `src/render/` and `src/app/GlobeControls.ts`. Those files, and any
  code adapted from them, are marked as derived from Tiny Planet.
- Everything else (`src/cosmos/`, `src/bodies/`, `src/stage/`, `src/audio/`, `src/ui/`,
  `src/save/`, …) is new work for Pocket Cosmos.
- Upstream branding (the Tiny Planet name and icons) is not reused.

## Third-party code inside upstream

- 3D simplex noise in GLSL: [webgl-noise](https://github.com/ashima/webgl-noise) by Ashima Arts and
  Stefan Gustavson (MIT).
- CPU simplex noise based on Stefan Gustavson's public-domain reference implementation.
- [Three.js](https://threejs.org) (MIT) and [Vite](https://vite.dev) (MIT).
