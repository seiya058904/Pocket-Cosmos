# Upstream study: app shell, flight prototype and UI

- **Upstream:** Tiny Planet by lasseastrup, commit `9da3516` (2026-11-23), read-only clone.
- **Read in full:** `src/app/*`, `src/main.ts`, `src/ui/*`, `src/style.css`, `src/export/*`, `src/game/*` (all `.ts` plus `game.css`), `index.html`, `game.html`, `vite.config.ts`, `scripts/sw-template.js`, `public/manifest.webmanifest`, `.github/workflows/deploy.yml`, `package.json`, `tsconfig.json`. `src/render/PlanetView.ts`, `PostFX.ts`, `SpaceBackground.ts`, `SunShadow.ts`, `quality.ts` and `src/planet/GeneratorClient.ts`, `worker.ts`, `params.ts`, `share.ts`, `randomize.ts` were also read because the shell depends on them. The rest of `src/core`, `src/planet` and `src/render` was skimmed (exports, uniforms, call sites).
- **Method:** static reading only. Nothing was built or run. The installed versions in the clone's `node_modules` are three 0.186.1, @types/three 0.186.0, vite 8.3.4 (rolldown 1.2.14) and typescript 7.0.2. The three.js APIs mentioned below (`Timer`, `compileAsync`, `BufferAttribute.addUpdateRange`, `setViewOffset`) were checked in that copy.
- **References:** `path:line`, relative to the upstream root.
- **Applies to Pocket Cosmos too:** on 2026-11-27, Pocket Cosmos's `GlobeControls.ts`, `PlanetView.ts`, `PostFX.ts`, `SpaceBackground.ts`, `GeneratorClient.ts` and `scripts/sw-template.js` were byte-identical to upstream. Every finding about those files therefore applies to the current project. The license status is already recorded in `NOTICE.md`.

## Summary

1. **App loop and camera (§1).** The loop is solid and worth keeping: three's `Timer` with Page Visibility, a 0.1 s dt clamp, pause on hidden or lost context, adaptive pixel ratio that tolerates 30 Hz caps, and a test hook (`manualFrames`/`renderOnce`). For a free "appreciate the body" mode, keep the view-inset trick (`setViewOffset` with FOV compensation), the fit-framing math, the close-up horizon tilt and the detail boost. Make their thresholds relative to the body size, because today they are absolute world units.
2. **Built for one place.** `App` assumes one planet, one scene, one sun, one atmosphere pass, a camera target fixed at the origin, stars placed around the world origin, and planets that are never scaled. The `CameraRig` seam (`App.ts:29-36, 184-199`) is the right hook for a camera director. Keep the pod bay, reveal stage and museum near the origin as logical stages and swap them behind transitions, rather than flying the camera long distances. In the museum, render one live "hero" body and show the others as impostors.
3. **GlobeControls feel (§2).** The model is good: a free tumble over the poles, zoom in log space, and an exact pinch. The feel is not. Damping is a fixed share per frame (about 0.23 s at 60 Hz, half that at 120 Hz, double at 30 Hz). The globe trails the finger by about 14 frames. A flick has no momentum. The rotation speed ignores distance, so close up the globe turns about 6× faster than the surface under the finger. §2.4 lists concrete fixes with sketches.
4. **Cinematic camera math (§5).** `ChaseCamera.apply` (`ChaseCamera.ts:135-177`) holds the best reusable camera math. It blends distance in log space, moves the viewing direction around the subject rather than through it, slerps between look-at orientations, blends FOV and near plane, and defines poses in the body's own frame. `Game.ts` adds a minimal state machine (a string union, `stateTime` and `setState`) and a complete warp sequence: pull out, riser sound, fade curtain, swap the world, wait until ready, dive in.
5. **Synthesized audio (§3).** `Sfx.ts` is a compact WebAudio synth that needs no audio files. It has a master gain into a compressor, a 1-second noise buffer, an exponential attack-decay envelope, filtered noise bursts with frequency sweeps, a pitch-drop "thump", and a detuned sawtooth drone driven by `setTargetAtTime`. Every Pocket Cosmos sound can be built from these parts. Add buses, reverb and voice limits, and fix the unlock: `pointerdown` from a touch does not count as a user activation.
6. **Particles (§4).** `Effects.ts` uses fixed-capacity typed-array pools with swap-remove and no allocation per particle. Additive HDR glow sprites feed the bloom pass (threshold 2.2), dust is alpha-blended, and debris uses an instanced mesh. All of it carries over to dust gathering, birth bursts and teleport effects after a few changes: decouple it from `Surface`, fix the point-size scale when insets are active, and add twinkle and streaks.
7. **UI (§6).** Delete the editor UI: schema, tabs, sliders, swatches and preset logic. Keep these patterns: toast and action toast, one-time hint, hidden-UI photo mode, bottom sheet coupled to view insets, safe-area tokens, glass and gradient styles, the SVG icon helper, the loader orb with canvas fade-in, the WebGL2 gate, the score "bump" animation and the fade curtain.
8. **PWA (§7).** The custom service-worker plugin is small, works natively with Vite 8 and Rolldown, and is safe. It versions by content hash, precaches the whole build, never calls `skipWaiting` on its own, and updates only after the user agrees. Keep it, and change four things for a single-page game: rename the `tinyplanet-` prefixes, add a navigation timeout, reuse unchanged cache entries on update, and only offer updates at safe moments. For local saves, request persistent storage and add save export. On GitHub Pages, every project site of one user shares a single origin, and with it localStorage, IndexedDB and Cache Storage.

---

## 1. App loop and camera (`src/app/App.ts`)

### 1.1 Frame pipeline and pacing

| # | Step | Where | Notes |
|---|---|---|---|
| 1 | Loop driver | `App.ts:164-167` | `renderer.setAnimationLoop` (rAF at the display rate). `THREE.Timer.connect(document)` makes the timer aware of page visibility: delta is 0 while hidden and the timer resets on return. |
| 2 | Guards | `App.ts:211` | Returns early when `disposed` or `paused`. `paused` is set on `visibilitychange` (`App.ts:407-410`) and on context loss (`App.ts:149-152`). rAF keeps firing while paused, which is cheap. |
| 3 | dt | `App.ts:212-213` | `dt = min(timer.getDelta(), 0.1)` in seconds. |
| 4 | Test hook | `App.ts:214`, `169-182` | `manualFrames` makes each loop tick a no-op once the timer has updated. `renderOnce(dt)` renders on demand, finishing any dolly and snapping the insets. Keep it for screenshot and visual tests (debug global at `main.ts:200-205`). |
| 5 | Inset easing | `App.ts:216` | See §1.4. |
| 6 | Dolly | `App.ts:217` | See §1.5. |
| 7 | Detail boost | `App.ts:218` | Uses the previous frame's camera distance. The one-frame lag is harmless. |
| 8 | Planet animation | `App.ts:219` → `PlanetView.ts:653-695` | Spin, cloud pivot, moons, `uPlanetCenter`, `uCloudInvMatrix`, `uRingNormal`. |
| 9 | Camera | `App.ts:192-199` | Calls `CameraRig.update(dt, time)` when a rig is set, otherwise `controls.update()` and then `applyCloseUp()`. |
| 10 | Sun shadow map | `App.ts:221` → `PlanetView.ts:460-473` | Renders a 2048² depth map of terrain, props and cloud puffs every frame on medium and high quality. |
| 11 | Post | `App.ts:222` → `PostFX.ts:271-292` | Renders the scene into a HalfFloat MSAA target with depth, then a ray-marched atmosphere quad, then UnrealBloom (threshold 2.2, `PostFX.ts:227`), then ACES tone mapping, colour grade, vignette and dither. |
| 12 | Adaptive resolution | `App.ts:223`, `450-467` | See §1.3. |

- **Renderer setup.** `antialias:false` (MSAA lives in the post target: 0, 2 or 4 samples by quality, `quality.ts:26-62`), `alpha:false`, `powerPreference:'high-performance'`, `preserveDrawingBuffer:false`, ACES tone mapping and sRGB output (`App.ts:86-95`). The camera has a 35° FOV, near plane 0.05 and far plane 3000 (`App.ts:38, 99`).
- **Pacing.** The timestep is variable. There is no fixed-step simulation, no frame cap and no idle throttling: the app renders at 120 Hz on high-refresh phones even when nothing moves. A museum or idle screen would benefit from a 30–60 fps cap while idle. The planet keeps animating (clouds, spin), so frames cannot simply stop.

### 1.2 dt clamping

- `dt` is clamped to `0.1` s (`App.ts:213`). Exponential smoothers and particle integrators never see huge steps. The ship physics also sub-steps (`Ship.ts:155-161`).
- **Side effect.** Anything that adds up `dt` runs slower than wall-clock time after a hitch. Visual timelines therefore drift behind WebAudio, which keeps real time. For a reveal synced to a crescendo, schedule the audio at absolute `AudioContext.currentTime` offsets and drive the visual timeline from the same start time (or resync it), not from the sum of clamped `dt` values.
- three's `Timer.setTimescale()` exists and could give slow motion at the moment of birth, but `App.timer` is private.

### 1.3 Adaptive resolution (`App.ts:450-467`)

- **Rule.** It averages `dt` over a 90-frame window and waits at least 2.5 s between changes. When the average exceeds 1/28 s (below about 28 fps) it lowers the pixel ratio by 0.25. When the average is below 1/55 s (above about 55 fps) it raises it by 0.25. The range is 0.75 to `maxPixelRatio`. The comment explains that the thresholds tolerate 30 Hz caps such as iOS Low Power Mode.
- **Range.** `maxPixelRatio = min(devicePixelRatio, quality.maxPixelRatio)`, which is 1, 1.6 or 2 for low, medium or high. The pixel ratio starts at that maximum (`App.ts:159`).
- **Cost of a change.** Each change runs `onResize` (`App.ts:412-426`): `renderer.setPixelRatio` and `setSize`, `PostFX.setSize` (which reallocates the MSAA and HDR targets and bloom), and an update of the star point size. That causes a visible hitch when it happens.
- **Only the pixel ratio adapts.** Shader cost (atmosphere steps up to 16×6 per pixel, the 2048² shadow map, cloud octaves, MSAA) is fixed by the quality level. That level is picked at startup by user-agent sniffing: mobile gets medium, desktop gets high (`quality.ts:64-72`).
- **Risk for Pocket Cosmos.** A heavy cinematic frame can trigger a downgrade in the middle of a reveal. Heavy frames come from prop placement on the main thread (§1.11), nebula re-bakes and first-time shader compilation. Freeze adaptation during cinematics and pre-warm the planet shaders while the loader or pod bay is showing (`renderer.compileAsync` exists in r186).

### 1.4 View insets (`App.ts:264-297`)

- `setViewInsets(right, bottom)` (264-267) only sets a target. `animateInsets` eases towards it with `k = 1 − exp(−9·dt)` (a time constant of about 0.11 s, independent of frame rate) and snaps once within 0.5 px (269-283).
- `applyView` (285-297):
  - clamps the insets to 60 % of the width and 70 % of the height;
  - widens the vertical FOV so the visible `H` pixels still span exactly 35°: `tan(fov/2) = tan(17.5°)·(H+b)/H`;
  - declares a virtual frame of `(W+r)×(H+b)` and shows only its bottom-right `W×H` window via `setViewOffset(W+r, H+b, r, b, W, H)`. The optical axis, and with it the body at the orbit target, then lands in the centre of the uncovered area (left of a side panel, or above a bottom sheet). The camera's direction does not change, and the FOV compensation keeps the scale per pixel;
  - refits the distance with `frameCamera(false)`.
- The UI drives it (`UI.ts:257-268`). A phone bottom sheet sets the bottom inset to 48 % of the height. A desktop panel sets the right inset to the panel width plus 24 px. The value is recomputed on media-query changes, on resize and from a ResizeObserver.
- **Verdict:** keep as-is. This is exactly what an appraisal sheet or a museum info panel needs. Three caveats:
  - The FOV is read from the constant `FOV`, so any FOV animation is overwritten by the next resize or inset step. Turn the base FOV into a field.
  - Particle sizes must be computed from the projection matrix (§4.3).
  - The inset is 48 % while the sheet is `52dvh` tall (`ui.css:308-309`). The body therefore sits 2 % of the height lower than the free area and may slightly overlap the sheet. Decide this on purpose.

### 1.5 Dolly animations (`App.ts:226-247`)

- **Mechanism.** `startDolly(duration, curve)` records the current distance as `base` and then writes `base·curve(t)` as an absolute distance every frame (235-242). The comment at line 239 explains why: absolute values cannot creep against the controls' clamping. A running dolly is finished first (229), and `curve(1)` must equal 1.
- **Intro fly-in** (125). It lasts 2.4 s with `1.9 − 0.9·(1 − (1 − t)³)`: it starts at 1.9× the fit distance and eases out cubically. It is triggered by the first terrain result, which is the low-resolution preview mesh (see §1.11).
- **Swoosh on a new seed or preset** (320-322). It lasts 1.1 s with `1 + 0.14·sin(πt)·(1 − 0.3t)`, a push-out of about 12 % and back.
- **Lifecycle.** Any user input cancels it: the controls' `start` event sets `dolly = null` (109-111), and every wheel event fires `start`. It is suppressed while a rig is active (187, 228). `frameCamera` rescales its `base` (442) so a resize does not jump.
- **Limits.** It animates distance only (no orbit angle, target or FOV), offers no completion callback or promise, and allows only one animation at a time. Keep the idea (curve functions, absolute distances, cancelled by input) and generalise it inside a camera director (§5.5).

### 1.6 Close-up horizon tilt (`App.ts:251-256`)

- **Behaviour.** `t = 1 − smoothstep(dist, minDistance = 1.35, 2.4)`. The rotate speed is multiplied by `1 − 0.6t`, down to 0.22. `camera.rotateX(0.72·t)` pitches the view up by up to about 41° at the minimum distance, which turns the globe view into a low-orbit view of the horizon.
- **Clean layering.** GlobeControls rebuilds the orientation with `lookAt` every frame and keeps its own state in `camera.up` (`GlobeControls.ts:14-16, 86-88`). The extra tilt is therefore re-applied each frame and never accumulates.
- **Keep it.** It is the nicest "appreciate" moment in the app.
- **Must change:**
  - The thresholds (1.35, 2.4, 0.72 rad) are absolute world units tuned for radius-1 bodies. Express them as multiples of the body's radius or extent.
  - `minDistance` is a distance from the centre, not an altitude. Relief can reach 0.32 radii on tiny worlds: `heightScale` goes up to 0.2 (`params.ts:245`) and `effectiveHeightScale` multiplies it by up to 1.6 (`params.ts:373-375`). Together with props, the terrain can reach the near plane. Derive the floor from `terrainInfo.maxHeight·heightScale + 2·propScale + margin`, or sample `Surface` (§8).
- **Housekeeping.** A doc comment is misplaced: `App.ts:249` describes `updateDetailBoost` but sits above `applyCloseUp`.

### 1.7 Detail boost (`App.ts:258-262`)

- **Rule.** `uDetailBoost = clamp((3.9 − dist)/0.9, 0, 2)`, forced to 0 on low quality. It is 0 beyond a distance of 3.9, 1 at 3.0 and 2 at 2.1 or closer.
- **Shader use.** Extra cloud octaves (`clouds.ts:58`), ocean micro-ripples (`ocean.ts:99-102`), terrain detail bump (`terrain.ts:136`) and snow glitter (`terrain.ts:258-260`). The boost is continuous, so detail fades in.
- **Verdict:** keep it, with the distance made relative to the body radius.

### 1.8 Framing (`App.ts:428-448`)

- **Bounding radius.** `R = max(1.22, rings ? 0.92·ringOuter : 0)`. The value 1.22 is sea level plus the default atmosphere.
- **Visible area.** The visible fractions after insets are computed relative to the viewport height. A `fill` factor of `1 + 0.18·(1 − size)` frames tiny worlds closer.
- **Fit distance.** `fit = max(R / (tanHalf·visH·min(0.72·fill, 0.86)), R / (tanHalf·visW·min(0.84·fill, 0.95)))`. The body fills at most 72–86 % of the visible height and 84–95 % of the visible width, so portrait phones become width-bound. Typical fits are about 5.4 on a 16:9 desktop and about 10 on a portrait phone.
- **Reset or keep zoom.** With `reset`, the camera goes to a fixed default pose, offset `(0, 0.26, 1)`, at the fit distance. Otherwise the current distance is scaled by `fit / previousFit`, which keeps the user's relative zoom. Then `maxDistance = max(12, 3·fit)`.
- **Verdict:** keep the formula. Generalise it to `fit(extent, fillH, fillW)` with an arbitrary target. Note that moons are ignored and can orbit out of frame.

### 1.9 Context loss and visibility

- **Handling.** On `webglcontextlost` the app calls `preventDefault()` and pauses. On `webglcontextrestored` it re-bakes the nebula cube (render-target contents are lost), unpauses if the page is visible and resets the timer (`App.ts:148-158`). three itself also prevents default, re-initialises GL state on restore and re-uploads buffers and textures from their JS copies, and `render()` does nothing while the context is lost. The app's own pause mostly saves CPU.
- **Gaps.** There is no user-facing message if the context never comes back (iOS can kill backgrounded contexts), and `webglcontextcreationerror` is not handled. For Pocket Cosmos, keep no game state only in GPU resources: thumbnails rendered to render targets must be read back and stored.
- **Visibility.** The loop pauses when the page is hidden (`App.ts:407-410`). Audio is suspended separately (`Sfx.ts:35-39`).

### 1.10 Screenshot (`App.ts:469-479`)

- **Flow.** Set the insets to zero, `applyView()`, run one `post.render(…, 0)`, call `canvas.toBlob('image/png')` in the same task, then restore the insets. This works without `preserveDrawingBuffer` because the snapshot is taken synchronously. The file is delivered by `deliverFile`: the share sheet on phones, a download elsewhere (`main.ts:128-133`).
- **Issues:**
  - `applyView` calls `frameCamera(false)`, which rescales the distance. When the distance is clamped at its minimum or maximum the round trip is inexact: a screenshot taken zoomed in with a panel open moves the camera (`App.ts:441-446`).
  - The resolution is whatever the adaptive pixel ratio currently is, possibly 0.75.
  - The previous frame's shadow map and close-up tilt are reused, which is fine.
- **For museum cards and thumbnails,** render a fixed-size offscreen target from a fixed camera shot instead.

### 1.11 Editor-only machinery inside `App`

- **Regeneration scheduling** (`App.ts:300-364`). `setParams` diffs the parameters and then regenerates. A shape change first requests a preview mesh (frequency capped at 56, `generator.ts:47-49`) and the full mesh 220 ms later. Soft changes regenerate after 350 ms and prop re-placement runs after 120 ms.
- **Main-thread prop placement.** Every terrain result runs `placeProps` synchronously on the main thread (`App.ts:124, 367-387`), with a budget of up to 6000 instances on high (`quality.ts:58`). That is a likely frame spike at the very moment a reveal would start. A preview-then-full sequence means two terrain swaps and two prop placements.
- **Two-step reveal.** The intro dolly starts on the preview mesh, and the full mesh pops in later.
- **Sky per body.** `space.build` runs on every seed change (`App.ts:313`), generating a new starfield and re-baking the nebula, so the sky changes with every body and the bake causes a hitch.
- **Look.** `applyLook` (`App.ts:400-405`) sets exposure, bloom and the sun billboard from the parameters.
- **Replacement.** In Pocket Cosmos this becomes a one-shot `load(spec) → Promise<ready>` that requests full quality directly and resolves after terrain, props and moons are ready (the `BodyView.ready` contract).

### 1.12 What to keep for a free "appreciate the body" mode

- **Loop skeleton:** `Timer` with visibility, the dt clamp, pausing on hidden or lost context, and the `renderOnce`/`manualFrames` test hook.
- **View insets:** `setViewOffset`, FOV compensation and eased insets (§1.4).
- **Body-relative helpers:** fit framing, the close-up horizon tilt with its slow-down, and the detail boost (§1.6–1.8), once their thresholds are relative to the body.
- **Dolly curves:** the intro fly-in curve also reads well for "settle after birth". User input cancels it.
- **Adaptive pixel ratio:** keep it, but freeze it during cinematics.
- **The `CameraRig` seam** (`App.ts:29-36, 184-199`): a camera director plugs in here.
- **Screenshot → `deliverFile`,** with the fixes from §1.10.

### 1.13 What must change if the camera travels between places (pod bay → reveal stage → museum)

1. **One body, one scene, target at the origin.** `controls.target` never moves, and `frameCamera`, the close-up tilt and the boost all assume a body of radius about 1 at the target. Add a camera director with shots `{target, direction, log-distance, up, fov}` (§5.5). In free mode it orbits the current stage's focus point.
2. **Hand-off.** `setCameraRig(null)` snaps to the default pose via `frameCamera(true)` (`App.ts:189, 444`), and GlobeControls keeps any movement it had not applied yet. Instead, seed the controls from the current camera (target, up, distance), clear the pending movement, then refit without resetting.
3. **FOV constant** (`App.ts:38, 290-291, 433`). Replace it with a base-FOV field so FOV punches and dolly-zooms survive resizes.
4. **Absolute distances.** The limits 1.35 and 30 (`App.ts:107-108`), the tilt (2.4), the boost (3.9 and 0.9) and the frame radius (1.22) should all be relative to `BodyView.extent` and scale.
5. **Background.** Stars sit at radius 900 and the sun billboard at 800 around the world origin (`SpaceBackground.ts:93, 150`). Once the camera travels, the stars show parallax and the sun billboard no longer matches `uSunDir`. Move the group with the camera every frame, like a skybox. Seed the sky per stage, not per body (`App.ts:313`).
6. **One atmosphere pass.** `PostFX` binds the atmosphere uniforms of a single PlanetView (`PostFX.ts:181-208`), so only one body per frame can have the scattered atmosphere. Other bodies need a mesh-based rim atmosphere or none.
7. **Unit scale only.** Lighting, shadows and scattering are computed in world units against radii stored in uniforms (`PlanetView.ts:493-634`). The upstream README even says "move it anywhere, but keep it unscaled" (`README.md:185`). This conflicts with Pocket Cosmos's `BodyView` contract ("render correctly at any uniform scale"). §9 item 2 lists what must scale.
8. **Light belongs to the stage.** Shadows and the sun are per PlanetView and global, and the sun comes from the body's parameters (§9 item 3). The stage must own the key light.
9. **Depth range.** A near plane of 0.05 and far plane of 3000 are fine for one subject. Keep stations within about ±100 units of the origin, for both depth and float precision.

**Recommendation.** Treat the pod bay, reveal stage and museum as logical stages placed near the origin, and switch between them behind a transition (a camera swoop plus warp curtain or flash, an FOV kick, streak particles and a riser sound) instead of flying long distances. The effects create the sense of travel. In the museum, keep one live hero body and show every other orb as an impostor: a fixed-size snapshot or a turntable sprite sheet rendered at encapsulation time and stored as Blobs. The baked nebula cube (`SpaceBackground.ts:219-234`) can double as the environment map for the glass orbs.

---

## 2. `GlobeControls` (`src/app/GlobeControls.ts`)

### 2.1 Exact behaviour

| Aspect | Behaviour | Code |
|---|---|---|
| Input | Pointer Events on the canvas with `touch-action:none`. Every pointer is captured (`setPointerCapture`) and tracked in a `Map`. Any mouse button rotates; there is no pan. | 39-50, 114-120 |
| 1 pointer | Rotate. | 129-130 |
| 2 pointers | Each finger adds half of its own movement, so the globe rotates with the midpoint of the two fingers. Pinch zoom adds `ln(prevSpread/spread)` to the pending log-distance. | 131-137 |
| 3+ pointers | Ignored: no branch handles them. Lifting back to 2 re-initialises the pinch. | 129-137, 143 |
| Rotation model | Pending yaw turns about the camera's **current** up axis and pending pitch about its right axis (screen-space axes). `up` is rotated by the same quaternion and re-orthogonalised against the view direction every update. There are no pole limits, the view rolls naturally over a pole (a "ball in hand" tumble), and the camera never re-levels. | 62-65, 75-80 |
| Rotation speed | `2π·rotateSpeed` per canvas height. App sets 0.55, which is about 198° per screen height. Close up, `applyCloseUp` lowers it to 0.22 (about 79°). | 102-107; `App.ts:105, 254` |
| Damping | Each update applies a fixed share `f = 0.07` of the pending yaw, pitch and zoom and keeps the rest. Values below 1e-6 snap to zero. | 26-27, 67-73; `App.ts:103-104` |
| Inertia | None: no velocity is estimated. The glide after release is only the part of the drag not yet applied. | — |
| Wheel zoom | Log-distance. Lines count as 16 px and pages as the canvas height. 100 px gives `×1.047` (4.7 %) at App's `zoomSpeed` 0.9. Damped like rotation. | 147-155; `App.ts:106` |
| Pinch zoom | Exactly proportional: camera distance ∝ 1/finger spread. Damped. | 135 |
| Limits | Hard clamp to `[minDistance, maxDistance]` (App: 1.35 and `max(12, 3·fit)`). Pending zoom pushing into a limit is discarded, so reversing responds immediately. | 82-84; `App.ts:107-108, 447` |
| Events | `start` on the first pointer down and on every wheel event; `end` when the last pointer lifts and after every wheel event. There is no `change` event. | 118, 144, 150, 154 |
| `enabled` | Blocks new pointers and moves. Pending movement is not cleared, and there is no `stop()`, `reset()` or `setState()`. | 115, 124 |
| Misc | The context menu is suppressed. The wheel listener is non-passive and always calls `preventDefault`. There is no keyboard support, no pan, no auto-rotate and no double-tap. Two-finger trackpad scrolling zooms. | 48-49, 149, 157-159 |

### 2.2 Quality of feel (computed from the constants)

- **Frame-rate dependent.** The time constant is −1/ln(0.93) ≈ 13.8 frames: about 0.23 s at 60 Hz, 0.115 s at 120 Hz and 0.46 s at 30 Hz (95 % settled after about 41 frames). ProMotion phones feel twice as snappy as Low Power Mode phones.
- **Lag while dragging.** At a steady drag the pending amount converges to the per-frame input divided by 0.07, so the globe trails the finger by about 14 frames of movement (about 0.23 s at 60 Hz). It feels smooth and heavy but floaty rather than direct.
- **No momentum.** A fast flick stops exactly where the finger's total travel says. You cannot "spin the globe" with a flick, which is the most satisfying gesture for showing off an object.
- **Rotation ignores distance.** For the surface straight below to stick to the finger you need about `2·(d − R)·tan(fov/2)/R` radians per screen height:

  | Situation | Distance `d` | Needed | Upstream | Effect |
  |---|---|---|---|---|
  | Portrait phone at fit | ≈10 | ≈325° | 198° | The finger outruns the globe by about 1.6× |
  | 16:9 desktop at fit | ≈5.4 | ≈158° | 198° | The globe turns about 1.25× faster than the finger |
  | Close-up (the point below, ignoring tilt) | 1.35 | ≈13° | 79° | The globe turns about 6× faster than the finger |

- **Zoom.** Wheel and pinch zoom feel good: log-space, smooth and exactly proportional. The hard stop at the limits feels abrupt, though un-banking avoids the classic "stuck" feeling.
- **Tumbling.** Free tumbling suits a collectible held in the hand, but nothing recovers an upside-down view, and the planet's tilted spin axis (`PlanetView.ts:633`) can end up at any angle on screen.

### 2.3 Defects and limitations

- The damping is frame-rate dependent (67-73), so the feel varies by device.
- There is no `stop()`: pending movement survives `enabled = false` and gets applied when a rig hands control back.
- There is no API to set the state (direction, distance, up) for smooth hand-off after a cinematic.
- Trackpad pinch arrives as `wheel` with `ctrlKey` and small deltas, which zooms slowly. Two-finger trackpad scrolling zooms instead of rotating.
- `minDistance` is a centre distance, not an altitude (§1.6).

### 2.4 Improvements, in priority order

1. **Time-based smoothing (P1).** Pass `dt` into `update(dt)` and use `f = 1 − exp(−dt/τ)` so every device feels the same.
2. **Direct drag with release momentum (P1).** Smooth the drag only lightly (τ about 30 ms) so it tracks the finger. On release, estimate the angular velocity from the last ~80 ms of pointer samples. Coast with friction (τ about 0.6–1.0 s) and cap the speed (about 6 rad/s). Give no momentum if the finger rested for more than about 60 ms before lifting.
3. **Speed that depends on distance (P1).** Option one: `k = clamp(2·tan(fov/2)·(d − R)/(R·heightPx), kMin, kMax)`. Option two, a true "grab": raycast the bounding sphere on pointer down and rotate so the grabbed point stays under the finger, falling back to angle mapping off the sphere.
4. **Rubber-band zoom limits (P2).** Keep an unclamped log-distance, show a softened overshoot past the limits, and spring back on release. Add a haptic tick at the limit (`navigator.vibrate`, Android only).
5. **Double-tap to focus (P2).** Raycast the body, then tween the orbit direction to the tapped normal (slerp of unit vectors, about 0.6 s, ease in-out) and zoom to the close-up distance. A second double-tap goes back to the fit distance.
6. **Idle auto-rotate (P2).** After N seconds without input, ease into a slow turntable, and stop it on `start`. This also suits the museum.
7. **Hand-off API (P2).** Add `stop()`, `setState({dir, dist, up})` and a `change` event.
8. **Zoom towards the cursor or pinch midpoint (P3),** for inspecting a region.
9. **Re-level (P3).** After release, slowly slerp `up` towards the body axis projected on screen, except near a pole. Offer an optional turntable mode that yaws about the body's axis.
10. **Trackpad handling (P3).** Scale `ctrlKey` wheel events (pinch), and optionally rotate on two-finger scroll.
11. **Accessibility (P3).** Keyboard rotate and zoom. Reduce momentum when `prefers-reduced-motion` is set.

Sketches (not drop-in code):

```ts
// update(dt): same feel at any frame rate, direct drag, release momentum
const follow = 1 - Math.exp(-dt / 0.03);              // ~30 ms smoothing while dragging
let dYaw = this.pendYaw * follow, dPitch = this.pendPitch * follow;
this.pendYaw -= dYaw; this.pendPitch -= dPitch;
if (this.pointers.size === 0) {                       // released: coast on the measured velocity
  dYaw += this.velYaw * dt; dPitch += this.velPitch * dt;
  const decay = Math.exp(-dt / 0.8);                  // ~0.8 s spin-down
  this.velYaw *= decay; this.velPitch *= decay;
}
// pointerup: vel = (angle deltas of the last ~80 ms) / Δt, clamped to ±6 rad/s; 0 if the finger rested
```

```ts
// rubber-band limits in log space: `raw` is unclamped, shown distance is softened
const soft = (x: number) => x / (1 + Math.abs(x) * 5);          // diminishing overshoot
const over = raw > hi ? raw - hi : raw < lo ? raw - lo : 0;      // lo/hi = log(min/max distance)
if (!this.interacting && over !== 0) raw -= over * (1 - Math.exp(-dt * 12)); // spring back
dist = Math.exp(over === 0 ? raw : raw - over + soft(over));
```

---

## 3. `Sfx.ts`: synthesized sound (`src/game/Sfx.ts`)

### 3.1 Graph and building blocks

- **Graph.** `AudioContext → master Gain` (0.8, or 0 when muted) `→ DynamicsCompressor` (default settings) `→ destination` (51-55). The compressor acts as a glue limiter when sounds pile up.
- **Noise.** One 1-second mono white-noise buffer is created once (57-60). Each burst gets a random `playbackRate` between 0.8 and 1.2 (189) and a random start offset of 0–0.5 s (195). That is a cheap way to avoid audible repetition.
- **`envelope(ctx, t, peak, attack, end)`** (161-167): an exponential attack-decay shape from 0.0001 up to `peak` and back down to 0.0001. It never targets 0, which exponential ramps cannot reach. There is no sustain, release or cancellation.
- **`noiseBurst(…)`** (177-198): noise into a biquad (type, frequency, Q), then the envelope, then the master. It **returns the filter** so the caller can sweep its cutoff, which is the core of every whoosh.
- **`thump(…)`** (200-208): a sine whose pitch drops exponentially, a kick or thud.
- **`panner(ctx, pan)`** (169-175): a `StereoPannerNode` when available, otherwise straight to the master.
- **`live` guard** (86-88): returns null when muted or when the context is not running, so **no nodes are created** while muted.

### 3.2 Recipes in upstream

| Sound | Graph | Envelope and automation | Code |
|---|---|---|---|
| `shoot(pan)` | Square oscillator → low-pass 2.8 kHz → envelope → panner | Pitch 1500–1750 Hz sweeping exponentially to 240 Hz in 0.11 s; peak 0.055, attack 4 ms, end 0.12 s | 100-115 |
| `impact()` | Noise → band-pass 900 Hz, Q 0.8; plus a thump 140 → 50 Hz | Peak 0.09 over 0.14 s; thump 0.08 over 0.12 s | 118-124 |
| `splash()` | Noise → low-pass sweeping 5 kHz → 700 Hz | Peak 0.08 over 0.3 s | 126-132 |
| `pop()` | Noise → low-pass 2.6 kHz → 180 Hz; plus a thump 170 → 42 Hz | 0.22 over 0.5 s; thump 0.3 over 0.3 s | 135-142 |
| `warp()` | Sine 160 → 1300 Hz exponential over 0.9 s with a 0.5 s attack; plus noise band-pass 300 → 3000 Hz, Q 1.5, with a 0.6 s attack | Peaks 0.09 and 0.08: a **riser and whoosh** | 145-159 |
| Engine drone | Three sawtooths at 55, 82.5 and 110 Hz (root, fifth, octave) detuned −6, +7 and +3 cents → low-pass 200 Hz, Q 2 → gain | `engine(level, boost)`: gain `setTargetAtTime` τ 0.15 s; cutoff 170–430 Hz, τ 0.2 s | 62-77, 91-97 |

### 3.3 Unlock, mute and visibility

- **Unlock.** `unlock` listens for `pointerdown` and `keydown` on `window` (33-34). On the first event it lazily creates the context and the whole graph, including the drone (42-78). Later events resume a suspended context (43-45). The listeners are never removed.
- **Risk.** Under the HTML user-activation rules, `pointerdown` from touch or pen does **not** count as a user activation; the triggering events are a mouse `pointerdown`, a non-mouse `pointerup`, `touchend`, `mousedown` and `keydown`. On phones the context created by the first tap probably starts suspended and only resumes on the **second** tap. Verify on devices. The fix is to also listen for `pointerup`, `touchend` and `click` and resume there. For Pocket Cosmos this matters because the first "Open pod" tap must make a sound.
- **iOS silent switch.** The hardware switch mutes Web Audio by default. `navigator.audioSession.type = 'playback'` (Safari 16.4+) is worth testing.
- **Mute.** `setMuted` ramps the master gain to 0 or the volume with τ 0.05 s and stores the flag in `localStorage['tinyplanet.game.muted']` (1, 80-84). The drone keeps running at gain 0.
- **Visibility.** The context is suspended when the page is hidden and resumed when it is visible (35-39).

### 3.4 Gaps

- No buses: music, sound effects and UI cannot be mixed or set separately.
- No reverb or delay, which matters for "space" ambience.
- No voice limiting or rate limiting, although blasters fire 8 shots per second plus impacts.
- No cancellation of scheduled automation, needed to skip a cinematic. `cancelAndHoldAtTime` is not available in every browser, so use `cancelScheduledValues` plus `setValueAtTime(current)`.
- No helpers for scheduled sequences (arpeggios, coin cascades).
- No positional audio and no volume settings.
- The default compressor (−24 dB threshold, ratio 12) pumps under dense layers.
- The drone's oscillators run forever once unlocked.

### 3.5 Reusable patterns for a Pocket Cosmos audio engine

Proposed structure: build the context lazily, with a master gain into a tuned compressor (as a limiter) into the destination. Feed it from separate `music`, `sfx` and `ui` buses, plus a shared reverb send: a `ConvolverNode` with a procedurally generated impulse response (stereo noise × exponential decay, 2–3 s). That reuses the noise-buffer idea and still needs no audio files. Keep the `live` guard and the persisted mute, add per-bus volumes to the save, and add a voice cap per sound.

| Needed sound | Upstream building block | Recipe |
|---|---|---|
| Ambient pads per stage | Engine drone + `setTargetAtTime` (62-77, 91-97) | 3–4 voices (root, fifth, octave, ninth), sawtooth or triangle, detuned ±5–8 cents → low-pass 400–1200 Hz modulated by a slow LFO (0.05–0.15 Hz, ±200 Hz) → gain about 0.05. Change chords per stage by gliding each voice's gain and frequency with τ 2–4 s. |
| UI ticks | `envelope` + oscillator; `noiseBurst` with high-pass | A 1.8–2.4 kHz sine with a 2 ms attack and 25–40 ms decay, optionally plus a 3 ms high-passed noise click. Jitter the pitch by ±3 % and limit to about 30 per second. |
| Whooshes | `noiseBurst` with a swept band-pass (`warp`, 157-158) | Band-pass at Q about 1.2 sweeping 300 → 2500 Hz (or downwards for "away") over 0.5–1 s, with an attack of about 40 % of the length. Sweep the `StereoPanner` from −0.6 to 0.6. |
| Chimes | `envelope` per oscillator | Bell partials at frequency ratios 1, 2, 2.76, 5.4 and 8.93, amplitudes 1, 0.6, 0.45, 0.25 and 0.12, decaying over 2.5 down to 0.5 s, slightly detuned, sent to the reverb. FM (oscillator → gain → `carrier.frequency`) also works. |
| Crystalline shimmer | `envelope` + scheduling at `ctx.currentTime` offsets | Random sine "grains" at 3–9 kHz, 20–80 ms each, 20–60 per second for 1–2 s → high-pass → feedback delay (0.13 s, feedback 0.45) → reverb. |
| Reveal crescendo | `warp()` riser + `thump` + `noiseBurst` | Over 3–4 s: band-passed noise sweeping 200 → 4000 Hz while its gain rises; a cluster of sines rising exponentially; a tremolo LFO speeding up from 4 to 16 Hz; the pad bus ducked by about 12 dB. At the birth beat: a thump from 120 to 35 Hz over 0.5 s, a chime and a shimmer tail, then swell the pad back. Schedule everything on `AudioContext` time (§1.2). |
| Coin and payout sounds | `envelope` + square or triangle oscillator | A two-note blip: about 988 Hz for 70 ms, then about 1319 Hz for 250 ms decaying. For a cascade, schedule N coins 40–70 ms apart, rising a semitone each up to a cap, with random ±10 cents and a voice cap. Finish with a chime. |
| Teleport away (sell) | `warp()` + `noiseBurst` with high-pass | A riser with an upward high-pass sweep, then a short "zap" (square 1.5 → 3 kHz in 80 ms), then the coin cascade. |

A more robust unlock (sketch):

```ts
const UNLOCK = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'] as const;
const unlock = () => {
  const ctx = (this.ctx ??= this.createGraph());       // build the graph once
  if (ctx.state !== 'running') void ctx.resume();      // resume from any gesture
};
UNLOCK.forEach((t) => window.addEventListener(t, unlock, { capture: true, passive: true }));
// keep the listeners: iOS can drop to 'interrupted'/'suspended' after calls or alarms
```

---

## 4. `Effects.ts`: particles and debris (`src/game/Effects.ts`, `src/game/materials.ts`)

### 4.1 `Particles`: CPU simulation, point sprites (`Effects.ts:26-168`)

- **Storage.** Fixed capacity stored as structure-of-arrays `Float32Array`s: position, velocity, life, maximum life, start and end size, RGBA, and drag/gravity (46-53). The GPU attributes (`position`, `aColor`, `aSize`) use `DynamicDrawUsage`, and `drawRange` starts at 0 (54-61).
- **Spawn** (68-87) appends at index `n`. When the pool is full, spawns are **silently dropped** (69).
- **Step** (95-114): a compacting loop. A dead particle is replaced by the last live one (`move(n, i)`, 154-162), which is O(n), allocates nothing and does not keep order. Physics is explicit Euler: exponential drag `exp(−drag·dt)` plus "gravity" along `−p̂`, which pulls towards the local origin (105-111).
- **Upload** (121-152): every frame the CPU writes position, size (lerped from start to end by normalised age) and colour × light × fade.
  - Glow fades as `(1 − t)²`.
  - Dust fades in fast (`min(1, 12t)`), fades out as `(1 − t)^1.5`, and is dimmed on the night side by `smoothstep(dot(p̂, sun), −0.12, 0.25)`, where `sun` is a direction in planet-local space (132-141).
  - All three attributes get `needsUpdate` without update ranges, so the **whole capacity** is uploaded each frame (147-149): about 45 KB for the glow pool. That is acceptable, but easy to trim with `addUpdateRange(0, n·itemSize)`.
- **Draw order.** `renderOrder` is 11 for dust and 12 for glow. Frustum culling is off.

### 4.2 `Debris`: instanced shards (`Effects.ts:171-308`)

- **Mesh.** An `InstancedMesh` of a flattened octahedron (capacity 220). It calls `setColorAt(0, …)` in the constructor (204) so `instanceColor` exists before the first render and the shader compiles with instance colours. That is a useful three.js trick.
- **Physics** (238-275). Drag of 0.6 per second, gravity towards the planet centre, collision with `Surface.ground` (terrain mesh or sea) with restitution 0.35 and tangential friction 0.55, and spin damping. On water the shard sinks (life capped at 0.3 s). `step()` **requires a `Surface`**.
- **Upload** (278-291). Composes a matrix per shard, shrinking it during its last 0.4 s, and writes the colour per instance.
- **Material** (`materials.ts:124-178`). Flat lit by the sun, sky and ambient through **shared planet uniforms**, which couples it to PlanetView. Debris is not on the shadow layer.

### 4.3 Shaders (`materials.ts:180-225`)

- **Vertex.** `gl_PointSize = clamp(aSize·uScale / −mv.z, 1, 256)` gives world-sized sprites with perspective. `uScale` is the number of pixels per world unit at distance 1, computed in `Game.ts:173` as `canvasHeight / (2·tan(fov/2))`.
- **Fragment.** A round sprite that discards outside the circle. `GLOW` uses a Gaussian `exp(−3.2·d²)` with additive blending; dust uses a soft disc with normal blending. Both set `depthWrite:false` and `transparent` (204-210, 221-223).
- **Colours are HDR:** glow particles use values up to 5. With the bloom threshold at 2.2 (`PostFX.ts:227`), sparks bloom by design.
- **Caveats:**
  - Point sizes are capped at 256 px, and by the hardware limit, so huge sprites close to the camera get clamped. Use instanced quads for big birth flashes.
  - There are no soft particles (no depth fade), so large puffs intersect terrain hard.
  - Particles write no depth, so the atmosphere pass hazes them as if they were at the depth of the surface behind them. This is minor.
  - **Bug with insets:** the `uScale` formula ignores `setViewOffset`. With a bottom inset `b`, particles render `H/(H+b)` too small, about 32 % smaller when the sheet is open. Use the projection matrix instead:

    ```ts
    const pxScale = (camera.projectionMatrix.elements[5] * renderer.domElement.height) / 2; // correct with view offsets
    ```

### 4.4 The `Effects` facade and its recipes (`Effects.ts:322-510`)

- **Pools.** One glow pool (1400), one dust pool (500) and the debris (220) (325-333). `unit` is the typical prop height (`propScale`), so effects scale with the world (329).
- **Frame protocol.** Call `step(dt)` before spawning and `upload()` after (344-355; `Game.ts:156, 174`), so new particles render in the frame they are spawned.
- **Recipes:** `muzzle` (358), `exhaust` (364), `trail` (380), `fizzle` (386), `impact` (395: flash, 10 sparks, 5 dust), `splash` (428: flash, 14 droplets, 4 mist puffs) and `burst` (464: flash, 14 sparks, 10–25 shards in the prop's two colours, 7 dust puffs).
- **Helpers.** `hemi(n, focus)` gives a random direction in the hemisphere around `n`, biased towards it, which makes cone emission easy (316-320). There is also `rand(a, b)` (310).
- **Allocation.** Each `spawn` call allocates a `ParticleSpec` object literal, which causes small GC churn. Reuse the spec objects for big bursts.
- **Related pattern in `Game.ts:298-315`.** An emission-rate "debt" accumulator emits `floor(rate·dt + carry)` particles per frame and spreads them along the path travelled that frame. It gives continuous emitters that look the same at any frame rate. Use it for dust streams and teleport beams.

### 4.5 Reuse for Pocket Cosmos

| Effect | Upstream building block | Changes needed |
|---|---|---|
| Cosmic dust gathering (accretion) | `Particles` with `gravity` (pull towards the local origin) and `drag` (105-111); the emission-debt accumulator (`Game.ts:298-315`) | Spawn on a shell or disc with tangential velocity so particles spiral in. Add an absorb radius (an explicit kill) instead of relying only on lifetime. Use HDR colours. Disable night dimming or use the stage's key light. Parent it under the stage group, not `planet.spin`, unless it should co-rotate with the body. |
| Birth burst | `burst()` (464-503): flash, sparks, dust, shards | Scale it by the body extent. Add a shockwave ring (a new expanding mesh or shader). Make debris ground collision optional (`Debris.step` needs a `Surface`). Add a twinkle phase per particle (as in `SpaceBackground.ts:17`). Use instanced quads for the big flash. |
| Teleport away (sell) | Glow pool with `hemi()` cones; the stretched-instance pattern from `Blasters.ts:126-142` | Velocity-aligned streak sprites (instanced quads stretched along velocity), emitted from the surface (`Surface.ground`, or random directions × radius) with upward or outward drift, then a final flash while the body is hidden. |
| Pod opening | `impact()` sparks plus `Debris` shards | Shell fragments coloured like the pod, without ground collision. |
| Ambient motes (pod bay, museum) | Dust pool with long lifetimes | Slow noise drift and twinkle. |
| Coins flying to the counter | `Hud.addScore` bump (`Hud.ts:84-91`) | Project the body's position to screen space, animate DOM coin sprites to the counter, and bump on arrival. |

Required refactors: drop the `Surface` and `SharedUniforms` dependencies (make them optional), fix `uScale` (§4.3), add update ranges, make overflow behaviour configurable (overwrite the oldest particle, or raise the caps), and reuse spec objects.

---

## 5. `Game.ts` and `ChaseCamera.ts`: patterns for cinematic transitions

### 5.1 State machine (`Game.ts:19, 129-154, 200-204`)

- **Shape.** `type State = 'loading' | 'arriving' | 'flying' | 'leaving'`. `setState()` resets `stateTime` and toggles input. `update(dt)` switches on the state and derives progress from `stateTime / DURATION` (`blend = stateTime / ARRIVE_TIME`). Transitions are either timed (`stateTime ≥ LEAVE_TIME`) or conditional (`terrainReady && surface.ready`).
- **Verdict.** It is simple and deterministic, and fits Pocket Cosmos's flow: pod bay → opening → gathering → birth → appraise → selling or encapsulating → museum. Add enter and exit hooks, a skip or cancel path, and an awaitable timeline for cinematics. Keep the "progress from `stateTime`" approach for per-frame interpolation.

### 5.2 The warp between worlds, as a timeline

| Time | Event | Code |
|---|---|---|
| 0 | `nextWorld()`: pick the next family; `camera.setOrbit(dir − 0.55·fwd, 3.6, fwd)` (above and behind the ship); state `leaving`; `sfx.warp()` | `Game.ts:119-127` |
| 0 → 1.2 s | Flight input ignored; `blend = 1 − t/1.2` pulls the camera out from chase to orbit | 146-151 |
| 0.48 s | `hud.setFade(true, 'Warping to …')`: the CSS opacity fades to black over 0.5 s | 149; `game.css:164-183` |
| 1.2 s | `load()`: hide the ship, clear bolts and effects, `app.setParams(newWorld)` (preview then full generation); state `loading` | 214-227 |
| Loading | Behind the curtain, the orbit pose turns slowly (`turnOrbit(dt·0.06)`) until the **full-quality** terrain and the surface are ready (`!app.generating`) | 136-139, 113-116 |
| Arrive | Choose a start near a village (`pickStart`), spawn the ship, light it from behind-left, compute the chase pose, set the orbit pose above and behind, `blend = 0`, `setFade(false)` | 230-259, 262-295 |
| +0 → 2.6 s | Dive from orbit (`blend = t/2.6`); flight input ignored for the first 1.3 s | 141-145 |

The recipe: move the camera to a neutral pose, cover it with a riser sound and a curtain, swap the content behind the curtain, wait for "ready" (which hides generation time), uncover and move in. This is exactly the shape of a Pocket Cosmos travel or reveal transition.

### 5.3 `ChaseCamera` techniques

- **Frame-rate-independent smoothing everywhere:** `lerp(want, 1 − exp(−dt·k))` (94, 99-100, 116).
- **Blend from orbit to shot** (`apply`, 135-177), with `e = easeInOut(t)` (cubic, line 42):
  - the **direction from the centre** is lerped from the orbit direction to the chase direction (slightly ahead, `e·1.15`) and normalised. The camera travels **around** the subject, never through it (160);
  - the **distance is interpolated in log space**, `exp(lerp(log a, log b, e))`, so the ground does not rush up at the end: the approach speed is constant relative to distance (161);
  - **orientation** is a `slerp` between the look-at quaternion of the orbit pose and that of the chase pose, `easeInOut(min(1, 1.05·t))` (165-166);
  - **FOV and near plane** blend from 40° and 0.05 to the chase values (167-168);
  - the quaternion is written directly, and the projection is only updated when FOV or near changed (170-176).
- **Poses live in the planet's local frame** and are mapped through `frame = planet.spin.matrixWorld` (135). The camera rides along with a spinning or tilted body, which is useful when the camera should track a moving or turning body during a reveal or sell animation.
- **Orbit helpers.** `setOrbit(dir, distance, up)` orthogonalises `up` (74-78). `turnOrbit(angle)` gives an idle turntable during loading (81-84).
- **Composition by screen fractions** (105-117). Pitch is chosen so the horizon sits at a set share of the half-screen height, and clamped so the subject stays between two other shares. Framing by screen percentages rather than fixed angles also suits "body at 60 % of the visible height, whatever the aspect ratio".
- **Portrait FOV widening.** `fovFor(aspect)` guarantees a 52° minimum horizontal FOV, capped at 82° vertical (128-132).
- **Roll and FOV kick.** The camera rolls 25 % of the ship's bank angle (121-122). The FOV widens with boost (123). An FOV kick is a cheap way to sell speed for warp transitions.
- **Caveat.** Lerping the direction degenerates when the two directions are nearly opposite (160). That is fine in the game but unsafe for generic shots, so slerp unit vectors instead.

### 5.4 Other techniques from the game worth keeping

- **`carrySun`** (`Game.ts:179-198`; `worlds.ts:112-113` sets `GAME_SPIN = 0`). Rather than spinning the planet under a fixed sun, the sun moves with the subject at a fixed elevation and azimuth. For appraisal, a key light fixed relative to the camera (three-quarter light from behind-left) keeps every body flattering. Optionally let the user reach the night side for city lights.
- **Pop animation** (`updatePops`, 344-352). Swell to 1.3× in 60 ms, then shrink to 0 in 100 ms, applied through `PlanetView.setPropScale`. A squash-and-stretch template.
- **Choosing a good view** (`pickStart`, 262-295). Sample candidate directions and score them (land, near a village, plus a random tie-breaker). Reuse it to pick a hero side of a newly born body: villages, rings, coastlines.
- **`advance(dir, fwd, angle)`** (`Ship.ts:45-52`). Moves along a great circle. Useful for anything that travels over a sphere.
- **Loader dismissal on first arrival** (`game/main.ts:80-85`) and focus blur on `pointerup` so Space and Enter don't trigger buttons (`Hud.ts:76`).

### 5.5 Mapping to Pocket Cosmos cinematics

| Phase | Camera | VFX | Audio | Upstream source |
|---|---|---|---|---|
| Pod bay idle | Slow turntable | Ambient motes | Pad | `turnOrbit`; dust pool; drone pattern |
| Open pod (tap) | Small push-in and FOV kick | Flash, sparks, shell shards | UI tick and thump | `burst`/`impact`, `Debris`; `thump` |
| To the reveal stage | Swoop (log distance) or warp curtain | Streaks | Riser or whoosh | `ChaseCamera.apply`; `Blasters` stretch pattern; `warp()`; `Hud.setFade` |
| Gathering (hides generation time) | Slow orbit around the seed point | Accretion particles | Crescendo and shimmer | `Particles` gravity and drag; `loading` state |
| Birth | FOV punch or shake | Big flash, shockwave, shards | Thump, chime, shimmer | `burst`, `Debris`; bloom threshold 2.2 |
| Settle → appraise | Cubic ease-out dolly to the fit distance, then hand-off to GlobeControls with no snap | Lingering glitter | Pad swell | Intro curve `App.ts:125`; `frameCamera`; §1.13 item 2 |
| Sell (teleport away) | Hold, slight pull-out | Rising glow and streaks, flash, coins to the counter | Whoosh, zap, coin cascade | Glow pool; `warp()`; `Hud.addScore` bump |
| Encapsulate | Orbit to a three-quarter view, pull back | Glass orb (Fresnel) scales in, sparkle | Chime and shimmer | New; the nebula cube serves as the environment map |

A generic shot blend derived from `ChaseCamera.apply` (sketch):

```ts
interface Shot { target: Vector3; dir: Vector3; dist: number; up: Vector3; fov: number }
function blendShots(a: Shot, b: Shot, t: number, cam: PerspectiveCamera): void {
  const e = easeInOut(t);
  const target = tmpT.copy(a.target).lerp(b.target, e);
  const dir = slerpUnit(a.dir, b.dir, Math.min(1, e * 1.15));           // around the subject, never through it
  const dist = Math.exp(lerp(Math.log(a.dist), Math.log(b.dist), e));   // constant relative approach speed
  cam.position.copy(target).addScaledVector(dir, dist);
  cam.up.copy(a.up).lerp(b.up, e).normalize();
  cam.lookAt(target);  // subject-centred; or slerp the look-at quaternions as upstream does for "centre → horizon"
  cam.fov = lerp(a.fov, b.fov, e); cam.updateProjectionMatrix();
}
```

---

## 6. UI inventory

Verdicts: **Delete** means drop it; **Pattern** means drop the file but reuse the technique or style; **Keep** means keep it with re-theming.

| Element | Where | Verdict | Notes |
|---|---|---|---|
| Overlay root (`.ui` with `pointer-events:none`, children `auto`) | `ui.css:20-38` | Pattern | Keeps the canvas interactive under the HUD. |
| Design tokens (glass, lines, text, accents, radius, rounded display font) | `ui.css:1-18` | Pattern (re-theme) | |
| Safe areas (`--safe-*` from `env(safe-area-inset-*)`, `viewport-fit=cover`) | `ui.css:13-16`, `index.html:5` | Keep | Used by the top bar, bottom bar, panel and toast paddings. |
| Top bar: brand, gradient-text title, subtitle, busy spinner | `UI.ts:65-84`; `ui.css:41-134` | Pattern | Body-name reveal; "generating" indicator. |
| Inline name editing (`contentEditable`, select all, Enter/Esc) | `UI.ts:279-322` | Pattern only | Renaming **re-seeds the planet** (`UI.ts:290`). Never do that for a collected body. |
| Glass icon buttons (`aria-label` + `title`) | `UI.ts:30-36`; `ui.css:141-168` | Pattern | |
| Fly, screenshot, share and panel buttons | `UI.ts:78-83, 130-133` | Delete | Move screenshot and share to the museum card. |
| Preset strip (scroll-snap chips, masked edges, CSS "planet dot") | `UI.ts:86-99`; `ui.css:197-245` | Pattern | Pod selector, museum filters. |
| "Surprise me" gradient CTA (rotates on press) | `UI.ts:100-104`; `ui.css:246-271` | Pattern | Primary "Open pod" button. |
| Side panel or mobile bottom sheet with tabs and pages | `UI.ts:106-123`; `ui.css:273-426` | Delete the content; keep the sheet mechanics | Sheet: `52dvh`, `translateY(105%)` when closed, rounded top. |
| Sheet drag handle (pointer capture, 40 px threshold, click suppressed after a drag) | `UI.ts:324-343, 134-141` | Pattern, improve | It only toggles on release. Make it follow the finger, snap by velocity and support several detents for the appraisal sheet. |
| View insets coupling | `UI.ts:257-268`, `146-149` | Keep | See §1.4. |
| Control schema and builders (heading, slider, swatches, segmented, seed, actions) | `schema.ts`; `UI.ts:346-509`; `ui.css:428-645` | Delete | At most a developer "lab" panel. |
| Slider styling (`--fill` gradient, WebKit and Firefox) | `ui.css:469-520` | Pattern | Volume sliders in settings. |
| Toast and action toast | `UI.ts:198-219`; `ui.css:670-708` | Keep | Needed for the SW update prompt and share retries. Add a queue: a later toast currently overwrites a pending action toast. |
| One-time gesture hint (wording depends on pointer type) | `UI.ts:176-196`; `ui.css:648-669` | Pattern | Onboarding. The flag is stored before the hint is shown (178-179). |
| Hidden-UI mode with a faint "show interface" eye | `UI.ts:126-127, 252-255`; `ui.css:709-726` | Pattern | Photo mode in appraisal and museum. |
| Keyboard shortcuts with an input/`contentEditable`/modifier guard | `UI.ts:270-277`; `Input.ts:207-212` | Pattern | |
| Haptics (`navigator.vibrate(8–10)`) | `UI.ts:225, 235` | Pattern | Android only; iOS ignores it. |
| Loader orb and canvas fade-in | `index.html:25-28`; `style.css:30-69`; `main.ts:150-157` | Keep | |
| WebGL2 gate and "unsupported" message | `main.ts:54-70`; `style.css:74-87` | Keep | |
| Base CSS (dark scheme, no overscroll, no tap highlight or callout, `touch-action:manipulation` on buttons) | `style.css:1-28, 70-72` | Keep | |
| Responsive tweaks (≤760 px, ≤380 px, landscape ≤520 px), reduced motion, iOS 16 px input font | `ui.css:728-801` | Pattern | |
| Icons (`svg()` helper, typed `IconName`, inline stroke icons) | `icons.ts:1-38` | Adapt | Keep the helper plus sound, mute, camera, share, close, eye, refresh, burst, ring and sun; replace the rest. |
| HUD score chip with a "bump" (restarted by a forced reflow) | `Hud.ts:84-91`; `game.css:56-85` | Pattern | Currency counter. |
| Warp fade curtain with text | `Hud.ts:98-102`; `game.css:164-183` | Pattern | Or move fades and flashes into the `PostFX` final pass (a `uFade`/`uFlash` uniform next to `uVignette`, `PostFX.ts:215`), which avoids DOM compositing and allows white birth flashes. |
| Mute toggle | `Hud.ts:52-53, 93-96` | Pattern | |
| Touch stick, fire and boost buttons, key-hint chip | `Input.ts`; `game.css:115-155, 186-259` | Delete | |

**Performance note.** `backdrop-filter` glass (`ui.css:149, 220, 280, 657, 679`; `game.css:65, 129, 232`) over a WebGL canvas that redraws every frame costs GPU time on low-end phones. Keep the glass area small during heavy scenes.

---

## 7. Build and PWA

### 7.1 `vite.config.ts`

- **Base path.** `base: './'` (58) makes the build work under any sub-path, such as GitHub Pages `/<repo>/`.
- **Multi-page input.** `PAGES = { main: 'index.html', game: 'game.html' }` is used as `rolldownOptions.input` (8, 63-64). `output.codeSplitting.groups: [{ name: 'shared', minShareCount: 2 }]` (66) puts every module used by both pages (three.js, the renderer, the app core) into one chunk named `shared`. That is valid Rolldown 1.2 API (`CodeSplittingGroup` supports `name`, `test`, `priority` and `minShareCount`).
  - With a single page that group does nothing. Pocket Cosmos's config already uses one input.
  - Recommended instead: `{ name: 'three', test: /node_modules[\\/]three/ }`, so the large three.js chunk keeps its hash across app-only releases.
- **Workers.** `worker.format: 'es'` (69-71), used by `new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })` (`GeneratorClient.ts:20`). The worker is emitted as a separate hashed file. Keep it, but check in a real build that the file appears in the generated precache list; that was not verified here. If it is missing, offline start only works after a visit in which the service worker cached it at runtime.
- **Other settings.** `target: 'es2022'`, `chunkSizeWarningLimit: 1200`, and `server.host: true` for testing on phones over the LAN.
- **Toolchain.** TypeScript 7 (the native compiler) and Vite 8 with Rolldown (`rolldownOptions`) are cutting edge. Third-party PWA plugins may lag behind Vite 8, and the custom plugin avoids depending on them.

### 7.2 Service-worker generation (`vite.config.ts:24-54`, `scripts/sw-template.js`)

- **How it works.** The plugin only runs on build. In `generateBundle` it collects every emitted file except `.map` files, adds every file in `public/`, and adds `'./'` plus the other pages. It hashes the names and contents with SHA-256 and uses the first 12 hex characters as `VERSION`. It then fills `__VERSION__` and `__PRECACHE__` in the template and emits `sw.js`.
- **Install** (6-11). Precaches everything with `cache: 'reload'`, which bypasses the HTTP cache so one install cannot mix files from two deployments. It deliberately does **not** call `skipWaiting()`, because taking over open tabs would delete the cache their lazily loaded chunks come from.
- **Message** (13-15). `SKIP_WAITING` activates the new worker on request.
- **Activate** (17-24). Deletes old caches with the `tinyplanet-` prefix only (21), then `clients.claim()`.
- **Fetch** (28-70). Only same-origin GET requests are handled.
  - **Navigations** use network first and cache the page under its URL without query or hash. When offline they fall back to the cached page or `./` (36-54).
  - **Everything else** uses cache first (`ignoreSearch`) and caches successful same-origin responses at runtime (57-69).
- **Update flow** (`main.ts:175-198`). The worker is registered on `load` in production builds. If a waiting worker exists and the page already has a controller, or when a new install finishes, the app shows an action toast "A new version is ready / Update" for 20 s. Tapping it posts `SKIP_WAITING`. `controllerchange` reloads only if the user asked, which avoids a reload on first install, since `clients.claim` also fires `controllerchange` then. The game page registers without any update UI (`game/main.ts:92-96`).
- **Issues:**
  1. **Slow on bad connections.** Navigations wait for the network with no timeout (36-53), so on a flaky connection the app can hang before the cache fallback kicks in. Race the network against a timeout of about 3 s.
  2. **Full re-download on every update.** Each update re-downloads the whole precache, unchanged hashed files included (8). Copy entries whose URLs are unchanged from the old cache before fetching the rest.
  3. **Lost update offers.** A later toast can overwrite the update offer, which then won't come back until the next load (`UI.ts:198-219`).
  4. **Leftover branding.** The `tinyplanet-` cache prefix (3, 21) is still in Pocket Cosmos's copy, and so are the `tinyplanet.*` localStorage keys in upstream (`main.ts:11-13`, `UI.ts:178`, `Sfx.ts:1`). Rename them.
  5. **Social preview image.** `og:image` is relative (`index.html:18`), but Open Graph needs an absolute URL. The 250 KB OG image is also precached for no benefit.

### 7.3 Manifest, icons and meta tags

- **Manifest** (`public/manifest.webmanifest`). Name, description, `id`/`start_url`/`scope` set to `./`, `display: standalone`, `orientation: any`, background and theme colour `#04050b`, categories, and icons at 192 and 512 for both `any` and `maskable`. Consider adding `screenshots` (richer install UI on Android), `lang`, and an orientation choice for the game.
- **Icons** (`public/icons/`). A 32 px favicon, a 180 px apple-touch icon, 192 and 512 px icons, maskable 192 and 512, and a 1200×630 OG image. **Surprise:** the maskable icons are byte-identical to the regular ones, with no safe-zone padding, so circular launcher masks crop the ring tips. All of them carry Tiny Planet branding and must be replaced (per NOTICE.md).
- **iOS meta tags** (`index.html:8-15`). `apple-mobile-web-app-capable` (Chrome treats it as deprecated; `mobile-web-app-capable` is also set), status bar `black-translucent`, app title, apple-touch icon. The viewport has `user-scalable=no` and `viewport-fit=cover`. iOS page pinch is also blocked through `gesturestart` (`main.ts:165`).

### 7.4 Deploy workflow (`.github/workflows/deploy.yml`)

- It runs on pushes to `main`, on pull requests (build only) and manually (3-7). Steps: checkout, Node 22 with the npm cache, `npm ci`, `npm run build` (`tsc --noEmit && vite build`), configure Pages, upload `dist`, `deploy-pages` (18-45). It takes per-ref concurrency with cancel-in-progress (14-16).
- For Pocket Cosmos, `NOTICE.md` forbids publishing until the upstream author gives permission. Keep only the build job, as CI (typecheck, build and later tests), and leave the deploy job out or manual-only until that changes.

### 7.5 Single-page game: what to keep and what to adapt

- **Keep:**
  - the SW plugin (content-hash version, full precache);
  - the template's "never call `skipWaiting` automatically" plus the user-consented update;
  - network-first navigations (plus a timeout) and cache-first hashed assets;
  - the prefix-scoped cleanup of old caches;
  - the relative `base` and the ES-module worker;
  - the manifest structure and the size set of the icons (with new artwork and real maskable variants).
- **Adapt:**
  - single input (already done);
  - a vendor `three` chunk group;
  - a unique cache prefix and storage keys;
  - offer the update toast only at safe moments (never during a reveal or sale), and flush the save before `location.reload()`;
  - reuse unchanged cache entries on update;
  - remove `game.html`.
- **Local saves:**
  - Use IndexedDB with a unique database name for the collection; thumbnails go in as Blobs.
  - Call `navigator.storage.persist()`.
  - Add save **export and import** through `deliverFile` and `copyText` (`deliver.ts:22-81`).
  - Version the save schema.
  - Reuse `share.ts`'s compact, append-only encoding (`share.ts:4-51`) for share codes.
- **Hosting note.** All GitHub Pages project sites of one user share the origin `https://<user>.github.io`, and with it localStorage, IndexedDB, Cache Storage and storage quota. Service-worker scopes stay per path. A custom domain or a separate origin protects the saves.

---

## 8. Upstream files: keep as-is, adapt or remove

| File | Verdict | Reason |
|---|---|---|
| `.github/workflows/deploy.yml` | Adapt | Keep the build job as CI; drop or disable the Pages deploy until publishing is allowed (NOTICE.md). |
| `.gitignore` | Keep as-is | Standard ignores (node_modules, dist, .vite, coverage). |
| `README.md` | Remove | Upstream product documentation. Write a Pocket Cosmos README; keep the credits in NOTICE.md. |
| `docs/flight.jpg` | Remove | Upstream screenshot. |
| `docs/presets.jpg` | Remove | Upstream screenshot. |
| `docs/screenshot.jpg` | Remove | Upstream screenshot. |
| `docs/tiny-worlds.jpg` | Remove | Upstream screenshot. |
| `game.html` | Remove | Second page of the flight game. |
| `index.html` | Adapt | Keep the shell (PWA meta tags, `#viewport`/`#ui`/`#loader`); replace branding and copy; make `og:image` absolute. |
| `package.json` | Adapt | Rename (done in Pocket Cosmos); add test scripts later; keep the locked dependency versions. |
| `package-lock.json` | Adapt | Regenerate for the new name only; keep the locked versions. |
| `public/icons/apple-touch-icon.png` | Remove | Tiny Planet branding. Replace with new art at the same size (180 px). |
| `public/icons/favicon-32.png` | Remove | Branding. Replace (32 px). |
| `public/icons/icon-192.png` | Remove | Branding. Replace. |
| `public/icons/icon-512.png` | Remove | Branding. Replace. |
| `public/icons/icon-maskable-192.png` | Remove | Duplicate of the regular icon, not a real maskable icon. Replace with a padded version. |
| `public/icons/icon-maskable-512.png` | Remove | Same as above. |
| `public/icons/og-image.png` | Remove | Branding. Replace (1200×630) and leave it out of the precache. |
| `public/manifest.webmanifest` | Adapt | Name, description, colours, categories, orientation, screenshots. |
| `scripts/sw-template.js` | Adapt | Cache prefix, navigation timeout, reuse of unchanged entries on update. |
| `tsconfig.json` | Keep as-is | `strict`, `noUnused*`, bundler resolution. |
| `vite.config.ts` | Adapt | Single entry (done); keep the SW plugin; add a `three` vendor group. |
| `src/main.ts` | Remove | Editor bootstrap. Salvage the WebGL2 gate (54-70), storage helpers (15-28), SW update flow (169-198), `gesturestart` block (165) and debug hook (200-205). |
| `src/style.css` | Adapt | Keep the base reset, canvas fade-in, loader and unsupported message. |
| `src/app/App.ts` | Adapt | Keep the loop, insets, fit, close-up, boost, adaptive pixel ratio and context-loss handling. Remove the editor's parameter diffing and regeneration scheduling and the per-seed sky. Add a camera director and body-relative thresholds. |
| `src/app/GlobeControls.ts` | Adapt | A good model with the wrong feel: time-based damping, momentum, distance-aware speed, rubber band, double-tap, `stop`/`setState`. |
| `src/core/math.ts` | Keep as-is | Small math and colour helpers used throughout. |
| `src/core/noise.ts` | Keep as-is | Seeded CPU simplex noise for the generator. |
| `src/core/rng.ts` | Keep as-is | Deterministic seeded RNG; needed for reproducible bodies and saves. |
| `src/export/deliver.ts` | Keep as-is | Share sheet, download and clipboard with a fresh-tap retry: save export, share cards. |
| `src/export/exportGLB.ts` | Remove | Editor GLB export (heavy, lazily loaded). Could return later as "export your body". |
| `src/game/Blasters.ts` | Remove | Combat. Salvage the velocity-aligned instance matrices (126-142) for streaks. |
| `src/game/ChaseCamera.ts` | Adapt | Extract the orbit-to-shot swoop (135-177), `setOrbit`/`turnOrbit` and `fovFor` into a generic camera-shot module; drop the chase logic. |
| `src/game/Effects.ts` | Adapt | Reusable pools. Decouple them from `Surface` and the shared uniforms, fix the point-size scale, add new recipes. |
| `src/game/Game.ts` | Remove | Flight game. Salvage the state machine, the warp sequence, `carrySun`, pops, the emission debt and `pickStart` scoring. |
| `src/game/Hud.ts` | Remove | Salvage the score bump, fade curtain and mute button. |
| `src/game/Input.ts` | Remove | Flight controls. Optionally salvage the key guard, the reset on blur and the gamepad deadzone. |
| `src/game/PropField.ts` | Remove | Collision cylinders for the blasters; not needed unless props become interactive. |
| `src/game/Sfx.ts` | Adapt | Becomes the core of the audio engine (buses, reverb, voice limits, robust unlock). |
| `src/game/Ship.ts` | Remove | Salvage `advance()` (45-52). |
| `src/game/Surface.ts` | Adapt | Ground queries for a terrain-aware minimum distance, spawn points on the surface, points of interest. |
| `src/game/game.css` | Remove | Salvage `.warp-fade` and the `.score-chip` bump keyframes. |
| `src/game/main.ts` | Remove | Flight bootstrap. |
| `src/game/materials.ts` | Adapt | Keep the particle (180-225) and debris (122-178) materials; drop the ship and bolt materials. |
| `src/game/shipGeometry.ts` | Remove | Salvage the approach: model a pod procedurally with the props' `Builder`, no asset files. |
| `src/game/worlds.ts` | Adapt | The family + environment + weighted size pattern maps onto pod tiers and rarity tables; drop `GAME_SPIN`. |
| `src/planet/GeneratorClient.ts` | Adapt | Single listener with request coalescing. Add per-request promises and routing so the next body can be generated in the background; avoid the main-thread fallback for large meshes. |
| `src/planet/ao.ts` | Keep as-is | Baked cavity ambient occlusion. |
| `src/planet/biomes.ts` | Keep as-is | Biome lookup table. |
| `src/planet/colors.ts` | Keep as-is | CPU albedo, only used by the GLB export; harmless, and could feed colour statistics for appraisal. |
| `src/planet/generator.ts` | Keep as-is | Deterministic, DOM-free terrain and moons. |
| `src/planet/icosphere.ts` | Keep as-is | Seamless geodesic sphere. |
| `src/planet/names.ts` | Keep as-is | Deterministic names; optionally extend the vocabulary. |
| `src/planet/params.ts` | Keep as-is | Parameter schema, ranges and `sanitizeParams`, which also validates loaded saves. |
| `src/planet/presets.ts` | Keep as-is | 13 presets usable as archetype bases. |
| `src/planet/props.ts` | Keep as-is | Prop placement plus `sampleSurface` (cached triangle grid in a WeakMap). |
| `src/planet/protocol.ts` | Keep as-is | Worker messages; extend it with request routing. |
| `src/planet/randomize.ts` | Adapt | Replace the weighted preset table (7-21) with weights driven by rarity and pod tier. |
| `src/planet/rings.ts` | Keep as-is | Ring band profile. |
| `src/planet/share.ts` | Adapt | Compact, append-only parameter encoding, reused for the save format and share codes. |
| `src/planet/worker.ts` | Keep as-is | Generation worker with transferable buffers. |
| `src/render/PlanetView.ts` | Adapt | Scale support, a stage-owned sun and reveal uniforms (the `BodyView` contract); the sun is reset from params today. |
| `src/render/PostFX.ts` | Adapt | Take the atmosphere from `BodyView.atmosphere()`; add fade, flash and kick to the final pass. |
| `src/render/SpaceBackground.ts` | Adapt | Follow the camera; seed per stage; reuse the nebula cube as the glass environment map. |
| `src/render/SunShadow.ts` | Keep as-is | Generic ortho shadow map on a layer. |
| `src/render/quality.ts` | Adapt | Detect quality from the GPU, not the user agent; allow changing it at runtime. |
| `src/render/propGeometry.ts` | Keep as-is | Low-poly prop models and the `Builder`. |
| `src/render/materials/aurora.ts` | Keep as-is | Change only for scale or reveal hooks. |
| `src/render/materials/clouds.ts` | Keep as-is | Same as above. |
| `src/render/materials/ocean.ts` | Keep as-is | Same as above. |
| `src/render/materials/props.ts` | Keep as-is | Same as above. `uNearFade` is a ready dissolve pattern. |
| `src/render/materials/rings.ts` | Keep as-is | Same as above. |
| `src/render/materials/terrain.ts` | Keep as-is | Same as above. |
| `src/render/shaders/common.ts` | Keep as-is | Change only the world-unit constants if scaling is added. |
| `src/render/shaders/noise.ts` | Keep as-is | webgl-noise (MIT); keep the notice. |
| `src/ui/UI.ts` | Remove | Editor UI. Salvage the toast, action toast, hint, hidden mode, sheet drag, insets coupling and haptics. |
| `src/ui/icons.ts` | Adapt | Keep the `svg()` helper and typed registry; swap the glyph set. |
| `src/ui/schema.ts` | Remove | Editor slider and tab schema. |
| `src/ui/ui.css` | Adapt | Keep the tokens, safe areas, glass buttons, CTA, toast, hint and sheet basics; delete the panel, tabs, sliders, swatches, presets and seed styles. |

---

## 9. Fragile, buggy or surprising

Impact for Pocket Cosmos: **H** = core experience or data, **M** = visible quality, **L** = minor.

1. **H — No license upstream.** Already recorded in `NOTICE.md`: private use only until the author gives permission. Keep upstream-derived code identifiable.
2. **H — Unit scale and a single planet are baked in.**
   - Radii and scale heights are world-unit uniforms: `uAtmoInner`/`uAtmoOuter`, `uPlanetRadius`, `uScaleR`/`uScaleM`, `uBetaR`/`uBetaM` (per unit length), `uCloudRadius` and the cloud and ocean `uRadius`, the ring inner and outer radii, and the moon sizes in `uMoons` (`PlanetView.ts:493-634`, 690).
   - The shadow sphere radius and texel size are world units too (466-472).
   - Some softness constants are hard-coded: `PostFX.ts:93`, `rings.ts:50`, `terrain.ts:226`, `common.ts:141`.
   - `PostFX` serves exactly one atmosphere (181-208).
   - Scaling `planet.root` therefore breaks lighting, shadows and scattering. The README says so (`README.md:185`), and it conflicts with the `BodyView` contract ("any uniform scale, several bodies on screen").
3. **H — The sun belongs to the body's parameters.** `applyParams` rebuilds `uSunDir` from `sunAzimuth` and `sunElevation` (`PlanetView.ts:501-504`). It also runs inside `setTerrain` (274) and `setMoons` (290), so any terrain or moon result that arrives mid-scene resets the stage's key light. Set the light after every `applyParams`, or move it out of the parameters.
4. **H — The generator client has one listener and coalesces requests.**
   - `onResult` takes a single callback (`GeneratorClient.ts:36-38`). Requests coalesce: when busy, a newer request replaces the queued one (48-60).
   - Pre-generating the next pod's body while the current one is on screen would deliver it straight into the displayed planet.
   - The fallback to the main thread (62-83) freezes the UI for large meshes.
5. **H — The first tap may be silent on touch devices.** Unlock only listens to `pointerdown` and `keydown` (`Sfx.ts:33-34`); see §3.3.
6. **H — Controls feel depends on frame rate.** The damping is a fixed share per frame (`GlobeControls.ts:67-73`); see §2.2.
7. **H — Reveal pop and hitch.** Generation runs preview then full (`App.ts:337-359`): two terrain swaps and two prop placements, both on the main thread (366-387), and the intro dolly starts on the preview (125). Request full quality once, place props off the critical frame (in the worker or before the reveal), and start the birth beat only when everything is ready.
8. **M — Animating parameters per frame is expensive.** `applyParams` allocates several `THREE.Color`s per call. Colour or climate keys rebuild the biome lookup texture (542-547), and coverage changes re-place the cloud puffs (410-425). Reveal effects need dedicated uniforms (`setReveal`), not parameter tweens.
9. **M — Leaving a cinematic snaps the camera.** `setCameraRig(null)` jumps to the default pose (`App.ts:189, 444`), and pending control movement survives.
10. **M — The FOV constant wins.** `App.ts:38, 290-291, 433`: FOV animations are overwritten by resizes and inset steps.
11. **M — Particles shrink while insets are active** (`Game.ts:173`; fix in §4.3).
12. **M — Resolution can drop in the middle of a cinematic,** and the first use of the large planet shaders compiles them synchronously. Freeze adaptation during cinematics and pre-warm with `renderer.compileAsync`.
13. **M — The sky changes with every body and stars sit around the world origin.** `App.ts:313`, `SpaceBackground.ts:93, 150, 155-235`: a re-bake hitch per body, and parallax once the camera travels.
14. **M — Service worker.** No navigation timeout, a full re-download per update, update offers that can be overwritten, and no update UI on the game page (§7.2).
15. **M — Storage collisions.** The `tinyplanet.*` keys and the `tinyplanet-` cache prefix are still present in Pocket Cosmos's copy. GitHub Pages shares one origin across a user's project sites (§7.5).
16. **M — Renaming re-seeds the planet** (`UI.ts:290`). Do not reuse that behaviour for naming collected bodies.
17. **L — Screenshots can move the camera** when the distance was clamped, and they use the current adaptive resolution (`App.ts:469-479`).
18. **L — Misplaced doc comment** (`App.ts:249-250`).
19. **L — Sheet and inset mismatch.** The inset is 48 % while the sheet is 52dvh (`UI.ts:264` vs `ui.css:308-309`).
20. **L — The hint flag is written before the hint shows** (`UI.ts:177-180`).
21. **L — Relative `og:image`** (`index.html:18`), and maskable icons that duplicate the regular icons (§7.3).
22. **L — Particle housekeeping.** Full-capacity uploads every frame (`Effects.ts:147-149`), silent overflow (69, 208), and an allocation per spawn.
23. **L — Audio housekeeping.** The drone oscillators run forever once unlocked (`Sfx.ts:70-77`), and the default compressor pumps (51).
24. **L — `ChaseCamera` direction lerp degenerates** for opposite directions (160).
25. **L — Quality is picked by user agent** and only the pixel ratio adapts (`quality.ts:64-72`).
26. **L — Continuous rendering** at the display rate with no idle cap: a battery cost on idle museum screens.
27. **L — No UI when the WebGL context never comes back,** and no handling of `webglcontextcreationerror`.
28. **L — Wheel events** fire `start` and `end` each, two-finger trackpad scrolling zooms, and three or more pointers are ignored (`GlobeControls.ts:129-155`).
29. **Surprise — the game stops the planet spinning** (`GAME_SPIN = 0`, `worlds.ts:112-113`) and moves the sun instead (`Game.ts:179-198`). In the editor the planet spins under a fixed sun.
30. **Surprise — bleeding-edge toolchain:** TypeScript 7 (native compiler) and Vite 8 with Rolldown (`rolldownOptions`, `codeSplitting`). Pin the versions and prefer the custom SW plugin over third-party PWA plugins.

---

## Suggested next steps

1. **Camera director plus reworked controls.** Build the director on the `CameraRig` seam with log-distance shot blends and a snap-free hand-off. Rework `GlobeControls` with time-based damping, flick momentum and distance-aware speed. These two decide how "appreciate the body" feels.
2. **Audio engine.** Write it from the `Sfx` building blocks: buses, procedural reverb, the robust unlock, and the reveal crescendo scheduled on `AudioContext` time.
3. **Rendering hardening before the first reveal.** Make the sun owned by the stage, generate once at full quality with per-request routing, place props off the critical frame, pre-warm shaders, freeze adaptive resolution during cinematics, and fix the point-size scale for particles.
