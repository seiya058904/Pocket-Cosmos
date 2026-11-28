/**
 * Economy simulation for Pocket Cosmos. Run from the project root:
 *   node scripts/sim/economy.ts [--players 600] [--openings 200] [--samples 30]
 *                               [--fresh] [--write-calibration] [--write-docs]
 * Measures real samples of every loaded archetype (cached in scripts/sim/.cache/), then plays
 * thousands of simulated players through the real Game model. See docs/GAME-SYSTEMS.md.
 */
await import(new URL('../register-ts.mjs', import.meta.url).href);
await import(new URL('./main.ts', import.meta.url).href);
