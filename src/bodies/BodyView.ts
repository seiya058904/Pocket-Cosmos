import type * as THREE from 'three';
import type { QualityLevel } from '../render/quality';

/**
 * The contract every celestial-body renderer implements (terrestrial planets, gas giants, stars,
 * megastructures, anomalies). The stage owns placement: it positions `root`, calls `setScale`,
 * drives `setReveal` during the birth sequence and `update` every frame.
 *
 * Conventions
 * - Body units: the body's nominal radius is 1 at scale 1 (a terrestrial planet's sea-level sphere,
 *   a gas giant's cloud tops, a star's photosphere). `extent` covers everything visible around it
 *   (rings, corona, accretion disc, moons' orbits are NOT included — moons may leave the extent).
 * - Every view must render correctly at any uniform scale and any position (several bodies can be
 *   on screen at once, e.g. in the museum), and must never scale `root` itself from inside.
 * - Lighting comes from the stage's key light: `setSunDirection` (world space, normalised).
 * - `setReveal(t)`: t = 0 is "not yet formed" (nothing or a faint glow), 1 is the finished body.
 *   It is scrubbed continuously by the birth animation, sometimes backwards, so it must be a pure
 *   function of t (no internal state that depends on the path taken).
 */
export interface BodyView {
  readonly family: BodyFamily;
  /** Add to the scene; the stage sets its position (never its scale; use setScale). */
  readonly root: THREE.Object3D;
  /** Visual radius in body units (rings, corona, discs included) used for framing and orb size. */
  readonly extent: number;
  /** Resolves once everything is built (e.g. terrain generated in the worker). */
  readonly ready: Promise<void>;

  setScale(scale: number): void;
  setReveal(t: number): void;
  /**
   * Optional: keep everything (moons, debris, beams) within `radius` body units — the body is
   * sealed inside a glass orb of that radius. `null` lets it roam free again. Must be smooth to
   * animate (the flow calls it every frame while the glass forms), and a pure function of radius.
   */
  setContainment?(radius: number | null): void;
  setSunDirection(dir: THREE.Vector3): void;
  setQuality(level: QualityLevel): void;
  /** Optional: called by Stage.precompile() once shader programs are already compiled against the HDR target. */
  markCompiled?(): void;
  /** Optional: temporary proxy meshes with cloned materials for async offscreen quality precompilation. */
  qualityProbeObjects?(level: QualityLevel): { objects: THREE.Object3D[]; dispose(): void } | null;

  /** Advance animation. `time` and `dt` in seconds. Called once per frame before rendering. */
  update(time: number, dt: number, camera: THREE.PerspectiveCamera): void;
  /** Optional: render shadow maps etc. after update() and before the main render. */
  prerender?(renderer: THREE.WebGLRenderer, scene: THREE.Scene): void;

  /** Atmosphere for the post-process scattering pass (world units, already scaled), or null. */
  atmosphere(): AtmosphereSource | null;
  /** Light the body emits, if it is self-luminous (stars, accretion discs, lava worlds glow a little). */
  emission(): BodyEmission | null;
  /**
   * Points of interest in root-local body units, used by the appraisal to pin attributes to real
   * features (a village for civilisation, a mountain range for minerals, a storm, a panel…).
   */
  anchors(): BodyAnchor[];

  /** Unit sightline to an interesting sunlit detail, accounting for rotation during the approach. */
  tourFocus?(secondsAhead: number): THREE.Vector3 | undefined;
  /** Transfer instance-local animation clocks between views of the same specimen. */
  inheritMotion?(from: BodyView): void;

  /** At flight entry, write the world normal of the disc and return its clearance radius. */
  orbitalPlane?(normal: THREE.Vector3): number;

  dispose(): void;
}

export type BodyFamily = 'terrestrial' | 'giant' | 'star' | 'structure' | 'anomaly';

export interface AtmosphereSource {
  /** A display case may light the atmosphere independently of the sky. */
  sunDir?: THREE.Vector3;
  /** World-space centre. */
  center: THREE.Vector3;
  /** Ground and top of the atmosphere, world units. */
  inner: number;
  outer: number;
  /** Scattering coefficients per world unit. */
  betaR: THREE.Vector3;
  betaM: THREE.Vector3;
  /** Scale heights, world units. */
  scaleR: number;
  scaleM: number;
  /** Overall strength (1 = normal); fades with reveal. */
  intensity: number;
}

export interface BodyEmission {
  color: THREE.Color;
  /** Rough luminous strength, 0..~10 (a star is ~6–10, a lava world ~0.5). */
  intensity: number;
}

export type AnchorTopic = 'ecology' | 'civilization' | 'minerals' | 'energy' | 'scale' | 'trait';

export interface BodyAnchor {
  topic: AnchorTopic;
  /** Root-local position in body units. */
  position: [number, number, number];
  /** Optional trait id when topic is 'trait'. */
  trait?: string;
}
