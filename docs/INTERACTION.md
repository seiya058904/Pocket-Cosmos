# Pocket Cosmos · Interaction

## Discovery — a7bc8cb

Isolated production preview, Chrome 158.0.8127.108 / ANGLE D3D11 / RX 7900 XT.
Ordinary speed, high, 1366 × 768 at DPR 1, master 28 → ocean 685872446.
A second pass used 390 × 844, touch, DPR 2. The unrecorded seed 7 journey
included opening, filters, taking out, returning, selling and backup round-trip.
Local V4 evidence is under `evidence.local/v4` (ignored). Keep recordings
separate from timings. The browser screencast samples compositor output,
so frame numbers below refer to the recording, not to simulation steps.

In priority order:

1. **Flight, both directions, repeatable.** In `before/frames` 96–101 the
   planet drops below frame while the sky and a moon remain visible. On
   return it disappears again around 289. Fade/flash were zero. The
   timeline eased position, the controller eased it again, then eased
   the local turn a third time. The camera looked tangentially from too
   far out. Peak turn reached 22.38° in a 6.2 ms frame. Replacing the
   orbital endpoint during a partial dive also moved the view on cancel.
2. **First launch.** In `ab0/report.json`, building the first session took
   40.7 ms vs 1.4–1.6 ms hot. The first stage step took 51.2 ms, with an
   87.5 ms frame interval. This includes first-use work, not evidence of
   a specific driver stall. The click to next rAF was 96 ms. Both cold
   costs and the recurrent framing defect matter.
3. **Every handoff.** The flight projection cleared the animated offset
   independently, dropping the horizontal projection term by up to 0.164
   in one frame. The take-out card accepted clicks before the controller
   accepted flight. Return replayed a second 1.2 s appraisal timeline.
4. **High-frequency controls.** Four unnamed tier dots, a detached museum
   link and a duplicated price compete with the specimen. Touch telemetry
   can disappear over bright terrain. Cockpit reads 舱外. Hidden pure-view
   controls and the initial reverse journey need explicit focus ownership.

## Interaction contract

| Visible state | Trigger and destination | Ready / ownership | Back, cancellation and focus |
| --- | --- | --- | --- |
| Load | saved pending → appraisal, otherwise observatory | warm kits, restore writer, stage frame | never consume another pod on retry |
| Observatory | tier or gift → open / pay → birth | inventory and unlock guard, claim once | locked and insufficient states stay here |
| Birth → scan | open, tap / Space / Enter to hurry | pending written, hero ready and compiled, then measured values | atomic, recover pending on reload |
| Appraisal | free look, collect or sell | scan complete before disposition | H before Esc, P captures the canvas |
| Seal / put back | glass → selected museum slot | single ownership change, keep travelling glass until docked | atomic, focus the selected exhibit |
| Sale | dust → wallet → observatory or museum | settle once, preserve value and discovery | no second click while settling |
| Museum travel | gallery link ↔ back | camera director, warm near slots | Esc can reverse arrival from current shot |
| Museum | swipe, wheel, arrows, neighbour, filters | one selected exhibit, empty filter can reset | Esc → observatory, controls follow selection |
| Take out | inspect / direct flight | lift while full hero compiles, open glass before release | inspection returns to originating item |
| Flight approach | appraisal / inspection / glass | camera owns framing, pilot after approach | cancel to origin, no second appraisal scan |
| Flight | steer, boost, brake, look, V / L | live surface / orbital guard, HUD and audio | H first, Esc → return, blur clears held input |
| Return | Escape / back | take current pose, retire craft after last frame | restore appraisal or inspection and launch focus |
| Pure view | H / eye, P | canvas plus restore affordance | H / Esc restore UI first |
| Settings / atlas | header, quality, audio, reduced ceremony, backup | modal owns focus, latest quality wins | Tab stays inside, Esc / close returns to opener |
| Hidden / resized | lifecycle | pause clock, reset inputs, reframe in CSS pixels | resume same phase without elapsed catch-up |
