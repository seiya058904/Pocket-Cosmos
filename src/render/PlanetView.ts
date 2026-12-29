/*
 * Adapted from Tiny Planet (src/render/PlanetView.ts) for Pocket Cosmos: renders at any scale and
 * position (scaleGroup + uBodyScale, several bodies on screen), plays a formation time-lapse
 * (setReveal), shares prop geometry between views, lazily compiles the sun-shadow path, and seeds
 * patterns that upstream left unseeded. See NOTICE.md and docs/research/upstream-rendering.md.
 */
import * as THREE from 'three';
import { RingSwarm } from './RingSwarm';
import { createSurfaceMotes } from './SurfaceMotes';
import { WeatherMap } from './WeatherMap';
import { acquireCellular } from './cellular';
import { acquireNoise3D } from './noise3d';
import { acquireOpticalDepth, MIE_HEIGHT, RAYLEIGH_HEIGHT } from './opticalDepth';
import { Rng, mixSeed } from '../core/rng';
import { buildBiomeLut, biomeLutKey, LUT_SIZE } from '../planet/biomes';
import type { HeightField, MeshData, MoonResult, TerrainResult } from '../planet/generator';
import { buildIcosphere } from '../planet/icosphere';
import { propScale, type PlanetParams } from '../planet/params';
import { placePuffs, type PropKind, type PropPlacement, type PropSet } from '../planet/props';
import { buildRingProfile, RING_TEX_SIZE } from '../planet/rings';
import { createAuroraGeometry, createAuroraMaterial } from './materials/aurora';
import { createCumulusMaterial } from './materials/cumulus';
import { createCloudMaterial } from './materials/clouds';
import { acquireTerrainMicroTexture } from './materials/microTexture';
import { createOceanMaterial } from './materials/ocean';
import { createPropMaterial, createPropShadowMaterial } from './materials/props';
import { createRingGeometry, createRingMaterial } from './materials/rings';
import { createTerrainMaterial, SPECIMEN_SURFACES } from './materials/terrain';
import { cloudPuffGeometry, modelCount, modelIndex, orbitalSegmentGeometry, propGeometry, propMatrix, satelliteGeometry, shadowGeometry } from './propGeometry';
import type { QualityDefines } from './quality';
import { SHADOW_LAYER, SunShadow } from './SunShadow';

const DEG = Math.PI / 180;

function createHeightCube(field: HeightField): THREE.CubeTexture {
  const faces = field.faces.map((data) =>
    new THREE.DataTexture(data, field.size, field.size, THREE.RGFormat, THREE.HalfFloatType));
  const cube = new THREE.CubeTexture(faces, THREE.CubeReflectionMapping, THREE.ClampToEdgeWrapping,
    THREE.ClampToEdgeWrapping, THREE.LinearFilter, THREE.LinearFilter, THREE.RGFormat, THREE.HalfFloatType);
  cube.internalFormat = 'RG16F';
  cube.generateMipmaps = false;
  cube.unpackAlignment = 1;
  cube.needsUpdate = true;
  return cube;
}

export interface SharedUniforms {
  [name: string]: THREE.IUniform;
  uTime: THREE.IUniform<number>;
  uDetailBoost: THREE.IUniform<number>;
  uHeightField: THREE.IUniform<THREE.CubeTexture | null>;
  uHeightFieldInset: THREE.IUniform<number>;
  uHeightFieldRelief: THREE.IUniform<number>;
  uSurfaceFrame: THREE.IUniform<THREE.Matrix3>;
  uSunDir: THREE.IUniform<THREE.Vector3>;
  uSunColor: THREE.IUniform<THREE.Color>;
  uAmbient: THREE.IUniform<THREE.Color>;
  uSkyLight: THREE.IUniform<THREE.Color>;
  uPlanetCenter: THREE.IUniform<THREE.Vector3>;
  uPlanetRadius: THREE.IUniform<number>;
  uBodyScale: THREE.IUniform<number>;
  uAtmoOn: THREE.IUniform<number>;
  uAtmoInner: THREE.IUniform<number>;
  uAtmoOuter: THREE.IUniform<number>;
  uBetaR: THREE.IUniform<THREE.Vector3>;
  uBetaM: THREE.IUniform<THREE.Vector3>;
  uScaleR: THREE.IUniform<number>;
  uScaleM: THREE.IUniform<number>;
  tOpticalDepth: THREE.IUniform<THREE.Data3DTexture>;
  uSeaLevel: THREE.IUniform<number>;
  uWaterLevel: THREE.IUniform<number>;
  uHasOcean: THREE.IUniform<number>;
  uTempOffset: THREE.IUniform<number>;
  uHumidOffset: THREE.IUniform<number>;
  uSnowLine: THREE.IUniform<number>;
  uSeedOffset: THREE.IUniform<THREE.Vector3>;
  uLightsOn: THREE.IUniform<number>;
  uTidalLock: THREE.IUniform<number>;
  uWeatherNoise: THREE.IUniform<THREE.Data3DTexture>;
  uWeatherMap: THREE.IUniform<THREE.Texture | null>;
  uWeatherMapped: THREE.IUniform<boolean>;
  uCells: THREE.IUniform<THREE.Data3DTexture>;
  uCloudRadius: THREE.IUniform<number>;
  uCloudInvMatrix: THREE.IUniform<THREE.Matrix4>;
  uCloudCoverage: THREE.IUniform<number>;
  uCloudScale: THREE.IUniform<number>;
  uCloudTime: THREE.IUniform<number>;
  uCloudOpacity: THREE.IUniform<number>;
  uCloudShadow: THREE.IUniform<number>;
  uCloudOffset: THREE.IUniform<THREE.Vector3>;
  uStorms: THREE.IUniform<THREE.Vector4[]>;
  uGreatStorm: THREE.IUniform<THREE.Vector4>;
  uRingOn: THREE.IUniform<number>;
  uRingNormal: THREE.IUniform<THREE.Vector3>;
  uRingInner: THREE.IUniform<number>;
  uRingOuter: THREE.IUniform<number>;
  uRingOpacity: THREE.IUniform<number>;
  uRingTex: THREE.IUniform<THREE.Texture | null>;
  uMoonCount: THREE.IUniform<number>;
  uMoons: THREE.IUniform<THREE.Vector4[]>;
  uShadowMap: THREE.IUniform<THREE.Texture | null>;
  uShadowMatrix: THREE.IUniform<THREE.Matrix4>;
  uShadowTexel: THREE.IUniform<THREE.Vector2>;
  uShadowOn: THREE.IUniform<number>;
}

function createSharedUniforms(): SharedUniforms {
  return {
    uTime: { value: 0 },
    uDetailBoost: { value: 0 },
    uHeightField: { value: null },
    uHeightFieldInset: { value: 1 },
    uHeightFieldRelief: { value: 0 },
    uSunDir: { value: new THREE.Vector3(1, 0, 0) },
    uSunColor: { value: new THREE.Color(1, 1, 1) },
    uAmbient: { value: new THREE.Color(0.02, 0.03, 0.05) },
    uSkyLight: { value: new THREE.Color(0.1, 0.12, 0.16) },
    uPlanetCenter: { value: new THREE.Vector3() },
    uPlanetRadius: { value: 1 },
    uBodyScale: { value: 1 },
    uAtmoOn: { value: 1 },
    uAtmoInner: { value: 1 },
    uAtmoOuter: { value: 1.2 },
    uBetaR: { value: new THREE.Vector3() },
    uBetaM: { value: new THREE.Vector3() },
    uScaleR: { value: 0.05 },
    uScaleM: { value: 0.02 },
    tOpticalDepth: { value: acquireOpticalDepth() },
    uSeaLevel: { value: 0 },
    uWaterLevel: { value: 0 },
    uHasOcean: { value: 1 },
    uTempOffset: { value: 0 },
    uHumidOffset: { value: 0 },
    uSnowLine: { value: 0.12 },
    uSeedOffset: { value: new THREE.Vector3() },
    uLightsOn: { value: 1 },
    uTidalLock: { value: 0 },
    uCloudRadius: { value: 1.07 },
    uCloudInvMatrix: { value: new THREE.Matrix4() },
    uCloudCoverage: { value: 0.5 },
    uCloudScale: { value: 1.6 },
    uSurfaceFrame: { value: new THREE.Matrix3() },
    uWeatherNoise: { value: acquireNoise3D() },
    uWeatherMap: { value: null },
    uWeatherMapped: { value: false },
    uCells: { value: acquireCellular() },
    uCloudTime: { value: 0 },
    uCloudOpacity: { value: 1 },
    uCloudShadow: { value: 0.5 },
    uCloudOffset: { value: new THREE.Vector3() },
    uStorms: { value: [new THREE.Vector4(0, 1, 0, 0), new THREE.Vector4(0, 1, 0, 0), new THREE.Vector4(0, 1, 0, 0), new THREE.Vector4(0, 1, 0, 0)] },
    uGreatStorm: { value: new THREE.Vector4(0, 1, 0, 0) },
    uRingOn: { value: 0 },
    uRingNormal: { value: new THREE.Vector3(0, 1, 0) },
    uRingInner: { value: 1.5 },
    uRingOuter: { value: 2.4 },
    uRingOpacity: { value: 0 },
    uRingTex: { value: null },
    uMoonCount: { value: 0 },
    uMoons: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
    uShadowMap: { value: null },
    uShadowMatrix: { value: new THREE.Matrix4() },
    uShadowTexel: { value: new THREE.Vector2(1 / 1024, 0.002) },
    uShadowOn: { value: 0 },
  };
}

interface MoonInstance {
  mesh: THREE.Mesh;
  info: MoonResult;
  angle: number;
}

// --- Geometry shared by every PlanetView (built once, never disposed) --------------------------

interface SharedPropGeometry {
  model: THREE.BufferGeometry;
  shadow: THREE.BufferGeometry;
}
const sharedProps = new Map<string, SharedPropGeometry>();
let sharedPuff: THREE.BufferGeometry | null = null;
let sharedEnvelope: THREE.BufferGeometry | null = null;
let sharedRing: THREE.BufferGeometry | null = null;
let sharedOrbital: { segment: THREE.BufferGeometry; satellite: THREE.BufferGeometry } | null = null;
const ORBITAL_SEGMENTS = 44;
const SATELLITES = 6;
const sharedSpheres = new Map<number, THREE.BufferGeometry>();

function sharedProp(kind: PropKind, variant: number): SharedPropGeometry {
  const key = `${kind}:${variant}`;
  let g = sharedProps.get(key);
  if (!g) {
    g = { model: propGeometry(kind, variant), shadow: shadowGeometry(kind, variant) };
    sharedProps.set(key, g);
  }
  return g;
}

/** Height of a prop model's top above its base (model units). */
function propMaxHeight(kind: PropKind, variant: number): number {
  const g = sharedProp(kind, variant).model;
  if (!g.boundingBox) g.computeBoundingBox();
  return g.boundingBox!.max.y;
}

function sharedSphere(freq: number): THREE.BufferGeometry {
  let g = sharedSpheres.get(freq);
  if (!g) {
    g = sphereGeometry(freq);
    sharedSpheres.set(freq, g);
  }
  return g;
}

/**
 * A per-view geometry that reuses a shared geometry's vertex buffers (uploaded once) and can carry
 * its own per-instance attributes. Free it with disposeView(), which leaves shared buffers alone.
 */
function viewGeometry(base: THREE.BufferGeometry, extraShared: Record<string, THREE.BufferAttribute> = {}): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const shared: string[] = [];
  for (const [name, attr] of Object.entries(base.attributes)) {
    g.setAttribute(name, attr);
    shared.push(name);
  }
  for (const [name, attr] of Object.entries(extraShared)) {
    g.setAttribute(name, attr);
    shared.push(name);
  }
  if (base.index) g.setIndex(base.index);
  if (!base.boundingSphere) base.computeBoundingSphere();
  g.boundingSphere = base.boundingSphere!.clone();
  g.userData.shared = shared;
  g.userData.sharedIndex = !!base.index;
  return g;
}

function disposeView(g: THREE.BufferGeometry): void {
  for (const name of (g.userData.shared as string[] | undefined) ?? []) g.deleteAttribute(name);
  if (g.userData.sharedIndex) g.setIndex(null);
  g.dispose();
}

// --- Formation timeline -------------------------------------------------------------------------

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const easeOutCubic = (x: number): number => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
/** Ease out with a small overshoot (things "pop" into place). */
const easeOutBack = (x: number, k = 1.2): number => {
  const t = Math.min(1, Math.max(0, x)) - 1;
  return 1 + (k + 1) * t * t * t + k * t * t;
};

/**
 * Phases of the birth time-lapse as pure functions of t (recommended stage timing ≈ 7–9 s for
 * t = 0 → 1; the ranges below are in t).
 */
export const FORMATION = {
  /** Protoplanet accretes from a small ember to full size. */
  accrete: [0, 0.16],
  /** Cooling front sweeps across the magma ocean. */
  cool: [0.07, 0.4],
  /** Cracks in the young crust glow, then close. */
  cracks: [0.32, 0.62],
  /** Mountains rise out of the smooth sphere. */
  rise: [0.2, 0.47],
  /** Bare crust weathers to the world's rock and sand. */
  weather: [0.3, 0.56],
  /** Oceans flood the basins. */
  flood: [0.44, 0.64],
  /** Atmosphere fades in. */
  atmosphere: [0.3, 0.74],
  /** Clouds form. */
  clouds: [0.54, 0.78],
  /** Life and the final palette spread from wet lowlands. */
  life: [0.5, 0.84],
  /** Props: rocks, then forests, then settlements (each instance staggered). */
  props: [0.62, 0.92],
  /** Village squares and fields appear. */
  civ: [0.72, 0.9],
  /** Night lights flicker on. */
  lights: [0.86, 0.97],
  /** Rings spread out of a dust band. */
  rings: [0.24, 0.7],
  /** Moons condense (staggered per moon). */
  moons: [0.16, 0.5],
  /** Aurora curtains fade in. */
  aurora: [0.86, 1],
  /** Sun shadow map fades in once the geometry is final. */
  shadows: [0.9, 1],
} as const;

const phase = (name: keyof typeof FORMATION, t: number): number => smooth(FORMATION[name][0], FORMATION[name][1], t);
/** Progress (0..1) of one formation phase at reveal t. */
export const formationPhase = phase;

export class PlanetView {
  /** Add this to your scene. */
  readonly root = new THREE.Group();
  /** Pocket Cosmos: uniform body scale (root itself is never scaled; see setScale). */
  readonly scaleGroup = new THREE.Group();
  /** Holds everything aligned with the planet's spin axis (rings, moons' orbital plane). */
  readonly tilt = new THREE.Group();
  /** Rotates with the planet surface. */
  readonly spin = new THREE.Group();
  readonly cloudPivot = new THREE.Group();

  readonly uniforms: SharedUniforms = createSharedUniforms();

  readonly terrain: THREE.Mesh;
  readonly ocean: THREE.Mesh;
  readonly clouds: THREE.Mesh;
  readonly cirrus: THREE.Mesh;
  readonly ringBack: THREE.Mesh;
  readonly ringFront: THREE.Mesh;
  readonly aurora: THREE.Mesh;

  private readonly terrainMat: THREE.ShaderMaterial;
  private readonly oceanMat: THREE.ShaderMaterial;
  private detailedOcean: THREE.BufferGeometry | null = null;
  private rubble: RingSwarm | null = null;
  private readonly moonMat: THREE.ShaderMaterial;
  private readonly cloudMat: THREE.ShaderMaterial;
  private readonly cirrusMat: THREE.ShaderMaterial;
  private readonly ringBackMat: THREE.ShaderMaterial;
  private readonly ringFrontMat: THREE.ShaderMaterial;
  private readonly auroraMat: THREE.ShaderMaterial;
  private readonly propMat: THREE.ShaderMaterial;
  private readonly puffMat: THREE.ShaderMaterial;
  private readonly cumulusMat: THREE.ShaderMaterial;
  private readonly shadowMat: THREE.ShaderMaterial;
  private readonly orbitalMat: THREE.ShaderMaterial;
  private sunShadow: SunShadow | null = null;
  private weather: WeatherMap | null = null;
  /** Civilisation stage 5: an orbital ring and a few satellites (created on demand). */
  readonly orbitalPivot = new THREE.Group();
  private readonly satellitePivot = new THREE.Group();
  private orbitalRing: THREE.InstancedMesh | null = null;
  private satellites: THREE.InstancedMesh | null = null;
  private orbitalRadius = 0;
  private readonly orbitalGrow: THREE.IUniform<number> = { value: 1 };

  /** Prop meshes and contact shadows keyed by "kind:variant" (geometry wraps the shared models). */
  private readonly propMeshes = new Map<string, THREE.InstancedMesh>();
  private readonly shadowMeshes = new Map<string, THREE.InstancedMesh>();
  private puffs: THREE.InstancedMesh | null = null;
  private cumulus: THREE.InstancedMesh | null = null;
  private puffKey = '';
  /** Latest prop placement (kept for export and anchors). */
  propSets: PropSet[] = [];
  /** Per prop kind: the instance slot of each prop in its "kind:variant" mesh. */
  private readonly propSlots = new Map<PropKind, Int32Array>();
  /** Tallest placed prop (model units × scale), for the shadow-map bounds. */
  private propTop = 0;
  private motes: ReturnType<typeof createSurfaceMotes> = null;
  /**
   * Sun shadows cover everything within this distance of the planet centre, even when it is
   * further out than the terrain, props and clouds (e.g. a game's ship flying high).
   */
  shadowReach = 0;

  private readonly biomeTex: THREE.DataTexture;
  private readonly ringTex: THREE.DataTexture;
  private lutKey = '';
  private ringKey = '';
  private auroraSeed = -1;
  private stormSeed = -1;

  private moons: MoonInstance[] = [];
  private params: PlanetParams | null = null;
  private meshHeightScale = 0.06;
  private flat = false;

  terrainInfo: TerrainResult | null = null;

  /** Quality defines as requested; SUN_SHADOWS is only compiled in once the map has been drawn. */
  private quality: QualityDefines;
  /**
   * True once this view's sun shadow map exists and has been drawn. Until then the materials are
   * compiled without the shadow sampler: binding a never-drawn depth texture to a shadow sampler is
   * a GL error that drops the draw (several bodies on screen, only the stage's hero draws shadows).
   */
  private shadowLive = false;

  // Formation (see setReveal).
  private reveal = 1;
  private userScale = 1;
  private readonly growUniform: THREE.IUniform<number> = { value: 1 };
  private readonly ringSpread: THREE.IUniform<number> = { value: 1 };
  /** Which meshes the parameters ask for (formation may still hide them). */
  private readonly wants = { ocean: false, clouds: false, cirrus: false, puffs: false, rings: false, aurora: false };
  private readonly formDir = new THREE.Vector3(0, 1, 0);

  private effectiveDefines(): QualityDefines {
    return { ...this.quality, SUN_SHADOWS: this.shadowLive ? this.quality.SUN_SHADOWS : 0 };
  }

  constructor(qualityIn: QualityDefines) {
    this.quality = { ...qualityIn };
    const quality = this.effectiveDefines();
    this.root.name = 'TinyPlanet';
    this.root.add(this.scaleGroup);
    this.scaleGroup.add(this.tilt);
    this.tilt.add(this.spin);
    this.tilt.add(this.cloudPivot);

    this.biomeTex = new THREE.DataTexture(new Uint8Array(LUT_SIZE * LUT_SIZE * 4), LUT_SIZE, LUT_SIZE);
    this.biomeTex.colorSpace = THREE.SRGBColorSpace;
    this.biomeTex.magFilter = THREE.LinearFilter;
    this.biomeTex.minFilter = THREE.LinearFilter;
    this.biomeTex.wrapS = this.biomeTex.wrapT = THREE.ClampToEdgeWrapping;

    this.ringTex = new THREE.DataTexture(new Uint8Array(RING_TEX_SIZE * 4), RING_TEX_SIZE, 1);
    this.ringTex.colorSpace = THREE.SRGBColorSpace;
    this.ringTex.magFilter = THREE.LinearFilter;
    this.ringTex.minFilter = THREE.LinearMipmapLinearFilter;
    this.ringTex.generateMipmaps = true;
    this.ringTex.wrapS = this.ringTex.wrapT = THREE.ClampToEdgeWrapping;
    this.uniforms.uRingTex.value = this.ringTex;

    const u = this.uniforms;
    this.terrainMat = createTerrainMaterial(u, quality, { flat: false, moon: false });
    this.terrainMat.uniforms.uBiomeLUT.value = this.biomeTex;
    this.terrainMat.uniforms.uMicroTerrain.value = acquireTerrainMicroTexture();
    this.oceanMat = createOceanMaterial(u, quality, { flat: false });
    this.moonMat = createTerrainMaterial(u, quality, { flat: false, moon: true });
    this.cloudMat = createCloudMaterial(u, quality, { cirrus: false });
    this.cirrusMat = createCloudMaterial(u, quality, { cirrus: true });
    this.ringBackMat = createRingMaterial(u, quality, false);
    this.ringFrontMat = createRingMaterial(u, quality, true);
    this.ringBackMat.uniforms.uRingSpread = this.ringSpread;
    this.ringFrontMat.uniforms.uRingSpread = this.ringSpread;
    this.auroraMat = createAuroraMaterial(u);
    this.propMat = createPropMaterial(u, quality, { puff: false });
    this.puffMat = createPropMaterial(u, quality, { puff: true });
    this.cumulusMat = createCumulusMaterial(this.puffMat.uniforms, quality);
    this.shadowMat = createPropShadowMaterial(u);
    this.propMat.uniforms.uGrow = this.growUniform;
    this.shadowMat.uniforms.uGrow = this.growUniform;
    this.orbitalMat = createPropMaterial(u, quality, { puff: false, orbital: true });
    this.orbitalMat.uniforms.uGrow = this.orbitalGrow;
    this.tilt.add(this.orbitalPivot);
    this.orbitalPivot.add(this.satellitePivot);

    const placeholder = new THREE.BufferGeometry();
    this.terrain = new THREE.Mesh(placeholder, this.terrainMat);
    this.terrain.name = 'Terrain';
    this.ocean = new THREE.Mesh(placeholder, this.oceanMat);
    this.ocean.name = 'Ocean';
    this.ocean.renderOrder = 1;
    this.spin.add(this.terrain, this.ocean);
    this.terrain.layers.enable(SHADOW_LAYER);
    this.configureShadows();

    const sphere = sharedSphere(40);
    this.clouds = new THREE.Mesh(sphere, this.cloudMat);
    this.clouds.name = 'Clouds';
    this.clouds.renderOrder = 3;
    this.cirrus = new THREE.Mesh(sphere, this.cirrusMat);
    this.cirrus.name = 'Cirrus';
    this.cirrus.renderOrder = 4;
    this.cloudPivot.add(this.clouds, this.cirrus);

    sharedRing ??= createRingGeometry(256);
    this.ringBack = new THREE.Mesh(sharedRing, this.ringBackMat);
    this.ringBack.renderOrder = 2;
    this.ringFront = new THREE.Mesh(sharedRing, this.ringFrontMat);
    this.ringFront.renderOrder = 5;
    this.ringBack.name = 'RingsBack';
    this.ringFront.name = 'Rings';
    this.tilt.add(this.ringBack, this.ringFront);

    this.aurora = new THREE.Mesh(new THREE.BufferGeometry(), this.auroraMat);
    this.aurora.name = 'Aurora';
    this.aurora.renderOrder = 6;
    this.spin.add(this.aurora);
  }

  get currentParams(): PlanetParams | null {
    return this.params;
  }

  /** Pocket Cosmos: draw the body at a uniform scale (1 = radius 1 in world units). */
  setScale(scale: number): void {
    this.userScale = Math.max(scale, 1e-6);
    this.applyBodyScale();
  }

  /** The scale set with setScale() (the formation briefly shrinks the protoplanet below it). */
  get scale(): number {
    return this.userScale;
  }

  private applyBodyScale(): void {
    // The protoplanet accretes from a small ember to full size.
    const k = 0.45 + 0.55 * easeOutCubic(phase('accrete', this.reveal) * 1.0001);
    const s = this.userScale * (this.reveal >= 1 ? 1 : k);
    this.scaleGroup.scale.setScalar(s);
    this.uniforms.uBodyScale.value = s;
  }

  /** Pocket Cosmos: world-space sun direction from the stage (null = use the params' azimuth/elevation). */
  private sunOverride: THREE.Vector3 | null = null;

  setSunDirection(dir: THREE.Vector3 | null): void {
    this.sunOverride = dir ? (this.sunOverride ?? new THREE.Vector3()).copy(dir).normalize() : null;
    if (this.sunOverride) this.uniforms.uSunDir.value.copy(this.sunOverride);
    else if (this.params) this.applyParams(this.params);
  }

  /** The worker's requested layout is known before any of its vertices arrive. */
  planSurface(lowPoly: boolean, hasField: boolean): void {
    this.setFlat(lowPoly);
    setDefine(this.moonMat, 'FLAT_SHADED', lowPoly);
    setDefine(this.terrainMat, 'HEIGHT_FIELD', hasField);
    setDefine(this.oceanMat, 'HEIGHT_FIELD', hasField);
    setDefine(this.oceanMat, 'OCEAN_SPHERE', hasField);
  }

  /**
   * Link the real hero materials while the worker builds terrain. These
   * compile-only meshes need the same attribute flags as the final geometry.
   * They share materials with the specimen, so no temporary program can
   * disappear between this stage and the final shadow/instance warm-up.
   */
  surfaceProbes(): THREE.Mesh[] {
    this.applyDefines(this.quality);
    const surface = new THREE.BufferGeometry();
    const attr = new THREE.BufferAttribute(new Float32Array(0), 3);
    surface.setAttribute('position', attr);
    surface.setAttribute('normal', attr);
    const sphere = this.clouds.geometry;
    // Weather is rendered by a fullscreen triangle without normals or lights.
    // A sphere would compile an unrelated program that is never drawn.
    return [
      new THREE.Mesh(surface, this.terrainMat),
      new THREE.Mesh(this.oceanMat.defines.OCEAN_SPHERE === undefined ? surface : sphere, this.oceanMat),
      new THREE.Mesh(sphere, this.cloudMat),
      new THREE.Mesh(this.cirrus.geometry, this.cirrusMat),
    ];
  }

  /** Swap in a freshly generated terrain mesh. */
  setTerrain(result: TerrainResult, heightScale: number, lowPoly: boolean): void {
    const old = this.terrain.geometry;
    // The worker already found the extrema before radially displacing the
    // unit sphere. Reuse them instead of walking the vertex buffer twice on
    // the frame that also installs the moons and instanced props.
    const outer = 1 + Math.max(0, result.maxHeight) * heightScale;
    const g = meshToGeometry(result.mesh, outer);
    this.terrain.geometry = g;
    const field = lowPoly ? undefined : result.heightField;
    const useOceanSphere = !lowPoly && !!field;
    // Ocean projects onto a sphere of radius uOceanRadius; when the heightfield cubemap is available,
    // a shared medium icosphere (~26k tris) replaces the 300k-512k terrain mesh with pixel-identical shores.
    this.ocean.geometry = useOceanSphere ? sharedSphere(36) : g;
    this.detailedOcean = field && field.size > 128 && this.wants.ocean ? sharedSphere(76) : null;
    old.dispose();
    this.uniforms.uHeightField.value?.dispose();
    this.uniforms.uHeightField.value = field ? createHeightCube(field) : null;
    this.uniforms.uHeightFieldInset.value = field ? (field.size - 1) / field.size : 1;
    this.uniforms.uHeightFieldRelief.value = heightScale;
    this.planSurface(lowPoly, useOceanSphere);
    this.terrainInfo = result;
    this.meshHeightScale = heightScale;
    if (this.params) this.applyParams(this.params);
  }

  setMoons(results: MoonResult[]): void {
    for (const m of this.moons) {
      this.tilt.remove(m.mesh);
      m.mesh.geometry.dispose();
    }
    this.moons = results.map((info, i) => {
      const mesh = new THREE.Mesh(meshToGeometry(info.mesh), this.moonMat);
      mesh.name = `Moon${i + 1}`;
      this.tilt.add(mesh);
      // The first moon starts front-right of the planet (sunlit and in view); others are random.
      return { mesh, info, angle: i === 0 ? 1.25 : info.phase };
    });
    if (this.params) this.applyParams(this.params);
  }

  get moonMeshes(): THREE.Mesh[] {
    return this.moons.map((m) => m.mesh);
  }

  private setFlat(flat: boolean): void {
    if (flat === this.flat) return;
    this.flat = flat;
    setDefine(this.terrainMat, 'FLAT_SHADED', flat);
    setDefine(this.oceanMat, 'FLAT_SHADED', flat);
    setDefine(this.cloudMat, 'FLAT_SHADED', flat);
    this.clouds.geometry = sharedSphere(flat ? 18 : 40);
  }

  /** Show trees, rocks and villages (positions in planet-local space). */
  setProps(placement: PropPlacement, hero = false): void {
    const sets = placement.sets;
    this.propSets = sets;
    // Village squares and fields are painted by the terrain shader.
    const tu = this.terrainMat.uniforms;
    const sites = placement.villages.slice(0, MAX_VILLAGES);
    sites.forEach((v, i) => (tu.uVillages.value as THREE.Vector4[])[i].set(v.dir[0], v.dir[1], v.dir[2], v.radius));
    tu.uVillageCount.value = sites.length;
    let top = 0;
    for (const set of sets) {
      const byVariant: number[][] = Array.from({ length: modelCount(set.kind) }, () => []);
      const slots = new Int32Array(set.count);
      const heights = byVariant.map((_, v) => propMaxHeight(set.kind, v));
      for (let i = 0; i < set.count; i++) {
        const v = modelIndex(set, i);
        slots[i] = byVariant[v].length;
        byVariant[v].push(i);
        top = Math.max(top, set.scales[i] * heights[v]);
      }
      this.propSlots.set(set.kind, slots);
      byVariant.forEach((indices, v) => this.updatePropMesh(set, v, indices));
    }
    this.propTop = top;
    this.releaseMotes();
    this.rubble?.dispose();
    this.rubble = null;
    if (hero && this.params) {
      const p = this.params;
      if (this.wants.rings) {
        this.rubble = new RingSwarm(p.seed, p.ringInner, p.ringOuter, this.ringTex.image.data as Uint8Array,
          this.uniforms, this.ringSpread);
        this.tilt.add(this.rubble.root);
      }
      this.motes = createSurfaceMotes(this.params, sets, this.uniforms, this.growUniform);
      if (this.motes) this.spin.add(this.motes);
    }
    this.applyReveal();
  }

  private releaseMotes(): void {
    if (!this.motes) return;
    this.motes.removeFromParent();
    this.motes.geometry.dispose();
    this.motes.material.dispose();
    this.motes = null;
  }

  /**
   * Scale one prop of the current placement about its base (1 = as placed, 0 = hidden), e.g. to
   * let a game knock trees over. Its contact and sun shadows follow. Placing props again resets it.
   */
  setPropScale(kind: PropKind, index: number, scale: number): void {
    const set = this.propSets.find((s) => s.kind === kind);
    const slots = this.propSlots.get(kind);
    if (!set || !slots || index < 0 || index >= set.count) return;
    const variant = modelIndex(set, index);
    const mesh = this.propMeshes.get(`${kind}:${variant}`);
    if (!mesh) return;
    propMatrix(set, index, tmpM);
    if (scale !== 1) tmpM.scale(tmpV.setScalar(scale));
    mesh.setMatrixAt(slots[index], tmpM);
    mesh.instanceMatrix.needsUpdate = true;
  }

  private updatePropMesh(set: PropSet, variant: number, indices: number[]): void {
    const key = `${set.kind}:${variant}`;
    let mesh = this.propMeshes.get(key);
    if (indices.length === 0 && !mesh) return;
    if (!mesh || mesh.instanceMatrix.count < indices.length) {
      if (mesh) {
        this.spin.remove(mesh);
        disposeView(mesh.geometry);
        mesh.dispose();
      }
      const capacity = Math.max(32, Math.ceil(indices.length * 1.25));
      // Per-view geometry: the model's buffers are shared by every view; the secondary colour
      // (trunks, walls) and birth time are per instance.
      const geo = viewGeometry(sharedProp(set.kind, variant).model);
      geo.setAttribute('aTint2', new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3));
      geo.setAttribute('aBirth', new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1));
      mesh = new THREE.InstancedMesh(geo, this.propMat, capacity);
      mesh.name = `Props_${set.kind}${variant}`;
      mesh.layers.enable(SHADOW_LAYER);
      this.propMeshes.set(key, mesh);
      this.spin.add(mesh);
    }
    const geo = mesh.geometry;
    const tint2 = geo.getAttribute('aTint2') as THREE.InstancedBufferAttribute;
    const birth = geo.getAttribute('aBirth') as THREE.InstancedBufferAttribute;
    indices.forEach((i, k) => {
      mesh.setMatrixAt(k, propMatrix(set, i, tmpM));
      mesh.setColorAt(k, tmpC.setRGB(set.colors[i * 3], set.colors[i * 3 + 1], set.colors[i * 3 + 2]));
      tint2.setXYZ(k, set.colors2[i * 3], set.colors2[i * 3 + 1], set.colors2[i * 3 + 2]);
      birth.setX(k, set.births ? set.births[i] : 0);
    });
    mesh.count = indices.length;
    mesh.userData.has = indices.length > 0;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    tint2.needsUpdate = true;
    birth.needsUpdate = true;
    mesh.computeBoundingSphere();

    // Contact shadows share the props' instance matrices and birth times.
    let shadow = this.shadowMeshes.get(key);
    if (!shadow || shadow.instanceMatrix !== mesh.instanceMatrix) {
      if (shadow) {
        this.spin.remove(shadow);
        disposeView(shadow.geometry);
        shadow.dispose();
      }
      const sg = viewGeometry(sharedProp(set.kind, variant).shadow, { aBirth: birth });
      shadow = new THREE.InstancedMesh(sg, this.shadowMat, 1);
      shadow.instanceMatrix = mesh.instanceMatrix;
      shadow.name = `PropShadows_${set.kind}${variant}`;
      shadow.frustumCulled = false;
      this.shadowMeshes.set(key, shadow);
      this.spin.add(shadow);
    }
    shadow.count = mesh.count;
  }

  get propMeshList(): THREE.InstancedMesh[] {
    return [...this.propMeshes.values()].filter((m) => m.count > 0 && m.visible);
  }

  get puffMesh(): THREE.InstancedMesh | null {
    return this.puffs && this.puffs.visible && this.puffs.count > 0 ? this.puffs : null;
  }

  private showPuffs(show: boolean): void {
    if (!this.puffs || !this.cumulus) return;
    const useVolume = !this.flat && this.quality.CLOUD_OCTAVES >= 4;
    // The sculpted lobes stay on the shadow layer in either mode. The
    // volume's convex bounds are never drawn into a depth map.
    if (useVolume) this.puffs.layers.disable(0);
    else this.puffs.layers.enable(0);
    this.puffs.visible = show;
    this.cumulus.visible = show && useVolume;
  }

  private updatePuffs(p: PlanetParams, cloudRadius: number): void {
    const show = p.cloudStyle === 'puffs' && p.cloudCoverage > 0.001 && p.cloudOpacity > 0.001;
    this.wants.puffs = show;
    if (!show) return;
    const key = `${p.seed}|${p.size}|${p.cloudCoverage}|${p.cloudScale}|${cloudRadius.toFixed(4)}`;
    if (key !== this.puffKey || !this.puffs) {
      this.puffKey = key;
      const set = placePuffs(p, cloudRadius);
      if (!this.puffs || this.puffs.instanceMatrix.count < set.count) {
        if (this.puffs) {
          this.cloudPivot.remove(this.puffs);
          disposeView(this.puffs.geometry);
          this.puffs.dispose();
        }
        if (this.cumulus) {
          this.cloudPivot.remove(this.cumulus);
          this.cumulus.dispose();
        }
        sharedPuff ??= cloudPuffGeometry();
        this.puffs = new THREE.InstancedMesh(viewGeometry(sharedPuff), this.puffMat, Math.max(64, set.count));
        this.puffs.name = 'CloudPuffs';
        this.puffs.layers.enable(SHADOW_LAYER);
        sharedEnvelope ??= new THREE.SphereGeometry(1.055, 14, 10);
        this.cumulus = new THREE.InstancedMesh(sharedEnvelope, this.cumulusMat, Math.max(64, set.count));
        this.cumulus.name = 'Cumulus';
        this.cumulus.renderOrder = 3;
        this.cloudPivot.add(this.puffs, this.cumulus);
      }
      writeInstances(this.puffs, set);
      if (this.cumulus) writeInstances(this.cumulus, set);
    }
    (this.puffMat.uniforms.uPuffColor.value as THREE.Color).set(p.cCloud);
  }

  setQuality(quality: QualityDefines): void {
    this.quality = { ...quality };
    if (!quality.SUN_SHADOWS) this.shadowLive = false;
    this.showPuffs(this.puffs?.visible ?? false);
    this.applyDefines();
    this.configureShadows();
  }

  /** Temporary proxy meshes for async offscreen compilation of the next quality tier's shaders. */
  createQualityProbe(next: QualityDefines, extras: readonly SurfaceProbe[] = []): { objects: THREE.Object3D[]; dispose(): void } | null {
    const nextDefines: QualityDefines = { ...next, SUN_SHADOWS: next.SUN_SHADOWS > 0 ? next.SUN_SHADOWS : 0 };
    const entries: SurfaceProbe[] = [
      ...extras,
      { mesh: this.terrain, mat: this.terrainMat },
      { mesh: this.wants.ocean ? this.ocean : null, mat: this.oceanMat },
      { mesh: this.moons[0]?.mesh ?? null, mat: this.moonMat },
      { mesh: this.wants.clouds ? this.clouds : null, mat: this.cloudMat },
      { mesh: this.wants.cirrus ? this.cirrus : null, mat: this.cirrusMat },
      { mesh: this.wants.rings ? this.ringBack : null, mat: this.ringBackMat },
      { mesh: this.wants.rings ? this.ringFront : null, mat: this.ringFrontMat },
      { mesh: this.propMeshes.values().next().value ?? null, mat: this.propMat },
      { mesh: this.wants.puffs ? this.puffs : null, mat: this.puffMat },
      { mesh: this.wants.puffs && next.CLOUD_OCTAVES >= 4 && !this.flat ? this.cumulus : null, mat: this.cumulusMat },
      { mesh: this.orbitalRing, mat: this.orbitalMat },
    ];
    const objects: THREE.Object3D[] = [];
    const mats: THREE.ShaderMaterial[] = [];
    const instanced: THREE.InstancedMesh[] = [];
    for (const { mesh, mat, variant } of entries) {
      if (!mesh) continue;
      if (!variant && Object.entries(nextDefines).every(([key, value]) => mat.defines[key] === value)) continue;
      // A compile probe never draws or owns textures. Cloning uniforms
      // would also try to duplicate the live weather and shadow targets.
      const clone = new THREE.ShaderMaterial({
        name: mat.name, vertexShader: mat.vertexShader, fragmentShader: mat.fragmentShader,
        defines: variant ?? { ...mat.defines, ...nextDefines }, uniforms: mat.uniforms,
        side: mat.side, transparent: mat.transparent, vertexColors: mat.vertexColors,
        toneMapped: mat.toneMapped, blending: mat.blending, glslVersion: mat.glslVersion,
      });
      mats.push(clone);
      if (mesh instanceof THREE.InstancedMesh) {
        const im = new THREE.InstancedMesh(mesh.geometry, clone, 1);
        // USE_INSTANCING_COLOR is part of the program key. A one-slot mesh
        // without colour silently misses the cache for every tree and cloud.
        if (mesh.instanceColor) im.setColorAt(0, tmpC);
        instanced.push(im);
        objects.push(im);
      } else {
        objects.push(new THREE.Mesh(mesh.geometry, clone));
      }
    }
    if (!objects.length) return null;
    return {
      objects,
      dispose: () => {
        for (const im of instanced) im.dispose();
        for (const m of mats) m.dispose();
      },
    };
  }

  private get allMaterials(): THREE.ShaderMaterial[] {
    return [this.terrainMat, this.oceanMat, this.moonMat, this.cloudMat, this.cirrusMat, this.ringBackMat, this.ringFrontMat, this.propMat, this.puffMat, this.cumulusMat, this.orbitalMat];
  }

  private applyDefines(d = this.effectiveDefines()): void {
    for (const m of this.allMaterials) {
      let changed = false;
      for (const [k, v] of Object.entries(d)) {
        if (m.defines[k] !== v) {
          m.defines[k] = v;
          changed = true;
        }
      }
      if (changed) m.needsUpdate = true;
    }
  }

  /** Pocket Cosmos: how much of the sun shadow map to use once it is drawn (formation fades it in). */
  shadowFade = 1;

  /** Blend between "no shadow map" (stronger contact discs) and "shadow map drawn this frame". */
  private setShadowMapUse(on: number): void {
    const k = this.sunShadow ? on : 0;
    this.uniforms.uShadowOn.value = k;
    // With real shadows the contact discs only darken where props meet the ground.
    this.shadowMat.uniforms.uOffset.value = 0.35 * (1 - k);
    this.shadowMat.uniforms.uStrength.value = 0.75 - 0.35 * k;
  }

  private weatherMap(): WeatherMap | null {
    if (!this.wants.clouds || this.flat || this.quality.CLOUD_OCTAVES < 4) {
      this.weather?.dispose();
      this.weather = null;
    } else {
      this.weather ??= new WeatherMap(this.uniforms, this.weatherSize());
    }
    return this.weather;
  }

  private weatherSize(): number {
    return this.quality.CLOUD_OCTAVES >= 5 ? 768 : 512;
  }

  private configureShadows(): void {
    // The map itself is created on the first renderShadows() call (only the stage's hero draws one).
    if (this.quality.SUN_SHADOWS <= 0) {
      this.sunShadow?.dispose();
      this.sunShadow = null;
    }
    this.uniforms.uShadowMap.value = this.sunShadow ? this.sunShadow.texture : null;
    this.setShadowMapUse(0);
  }

  /**
   * Render the sun's shadow map; call once per frame after update() and before the main render.
   * It must be redrawn every frame: the planet turns under a fixed sun, so a stale map shows
   * shadows that lag behind their casters.
   */
  renderShadows(renderer: THREE.WebGLRenderer, scene: THREE.Scene): void {
    const p = this.params;
    if (!p) return;
    const weather = this.weatherMap();
    if (weather && (this.clouds.visible || !this.uniforms.uWeatherMapped.value)) weather.render(renderer, this.weatherSize());
    if (this.quality.SUN_SHADOWS <= 0) return;
    // Mid-formation the geometry is still moving; skip the map (it is drawn once early so the
    // shadow-sampling shaders are compiled before the climax, not during it).
    if (this.shadowFade <= 0 && this.shadowLive) return;
    // A 1024 map is too coarse for tiny trees: their shadows crawl in texel steps as the planet turns.
    if (!this.sunShadow) this.sunShadow = new SunShadow(2048);
    const sh = this.sunShadow;
    const u = this.uniforms;
    // Tightest sphere around every caster: terrain peaks, the tallest props and the puffy clouds.
    const peak = 1 + Math.max(this.terrainInfo?.maxHeight ?? 1, p.seaLevel) * this.meshHeightScale;
    let radius = peak + Math.max(this.propTop, p.trees + p.rocks + p.houses > 0.001 ? propScale(p.size) * 1.9 : 0);
    if (this.puffs?.visible) radius = Math.max(radius, u.uCloudRadius.value + 0.05);
    radius = Math.max(radius, this.shadowReach);
    const s = u.uBodyScale.value;
    // The first pass draws every caster (even ones still hidden by the formation), so the depth
    // programs for all of them are compiled up front rather than mid-sequence.
    const hidden: THREE.Object3D[] = [];
    if (!this.shadowLive) {
      for (const m of [...this.propMeshes.values(), this.puffs]) {
        if (m && !m.visible && m.count > 0) {
          m.visible = true;
          hidden.push(m);
        }
      }
    }
    sh.render(renderer, scene, u.uPlanetCenter.value, u.uSunDir.value, (radius + 0.02) * s, s);
    for (const m of hidden) m.visible = false;
    u.uShadowMatrix.value.copy(sh.matrix);
    u.uShadowTexel.value.set(1 / sh.mapSize, sh.texelWorld);
    u.uShadowMap.value = sh.texture;
    if (!this.shadowLive) {
      this.shadowLive = true;
      this.applyDefines();
    }
    this.setShadowMapUse(this.shadowFade);
  }

  /**
   * Clouds (puffs, layer and cirrus) closer to the camera than `distance` (planet units) fade
   * out softly, so a camera flying or inspecting near the surface never clips through opaque clouds.
   */
  setCloudNearFade(distance: number): void {
    this.puffMat.uniforms.uNearFade.value = distance;
    this.cloudMat.uniforms.uNearFade.value = distance;
    this.cirrusMat.uniforms.uNearFade.value = distance * 0.85;
  }

  /** Oceans sit at this radius (also the reference "ground" for the atmosphere). */
  get oceanRadius(): number {
    const p = this.params;
    return 1 + (p ? p.seaLevel : 0) * this.meshHeightScale;
  }

  get atmosphereRadius(): number {
    return this.uniforms.uAtmoOuter.value;
  }

  /** Relief applied to the current mesh (radius = 1 + height × this). */
  get heightScale(): number {
    return this.meshHeightScale;
  }

  applyParams(p: PlanetParams): void {
    this.params = p;
    const u = this.uniforms;
    u.uWeatherMapped.value = false;
    const oceanR = 1 + p.seaLevel * this.meshHeightScale;
    const hasOcean = p.liquid !== 'none';
    const lava = p.liquid === 'lava';

    // Sun (Pocket Cosmos: the stage's key light overrides the per-planet sun position)
    if (this.sunOverride) {
      u.uSunDir.value.copy(this.sunOverride);
    } else {
      const az = p.sunAzimuth * DEG;
      const el = p.sunElevation * DEG;
      u.uSunDir.value.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).normalize();
    }
    u.uSunColor.value.setRGB(1.0, 0.96, 0.9).multiplyScalar(2.0 * p.sunIntensity);

    // Atmosphere: scattering coefficients derived from the chosen sky colour.
    const sky = new THREE.Color(p.cSky);
    const mx = Math.max(sky.r, sky.g, sky.b, 1e-4);
    const scaleR = p.atmoHeight * RAYLEIGH_HEIGHT;
    const scaleM = p.atmoHeight * MIE_HEIGHT;
    const kR = (0.2 * p.atmoDensity) / scaleR;
    u.uBetaR.value.set(Math.pow(sky.r / mx, 0.6) * kR, Math.pow(sky.g / mx, 0.6) * kR, Math.pow(sky.b / mx, 0.6) * kR);
    const haze = new THREE.Color(p.cHaze);
    const kM = (0.1 * p.haze * p.atmoDensity) / scaleM;
    u.uBetaM.value.set(haze.r * kM, haze.g * kM, haze.b * kM);
    u.uScaleR.value = scaleR;
    u.uScaleM.value = scaleM;
    u.uAtmoInner.value = oceanR;
    u.uAtmoOuter.value = oceanR + p.atmoHeight;
    u.uAtmoOn.value = p.atmoDensity > 0.001 ? 1 : 0;
    u.uPlanetRadius.value = oceanR;

    const atmoAmbient = Math.min(1, p.atmoDensity);
    u.uAmbient.value
      .setRGB(0.012, 0.014, 0.02)
      .add(new THREE.Color(p.cSky).multiplyScalar(0.05 * atmoAmbient));
    // Daylight from the sky dome (tinted by the scattering colour); airless worlds keep a little fill.
    u.uSkyLight.value
      .setRGB(1, 1, 1)
      .lerp(new THREE.Color(p.cSky), 0.55)
      .multiplyScalar((0.05 + 0.24 * atmoAmbient) * p.sunIntensity);
    this.propMat.uniforms.uWind.value = 0.008 + 0.022 * p.cloudSpeed;

    // Climate
    u.uSeaLevel.value = p.seaLevel;
    u.uWaterLevel.value = p.seaLevel;
    u.uHasOcean.value = hasOcean ? 1 : 0;
    u.uTempOffset.value = p.temperature;
    u.uHumidOffset.value = p.humidity;
    u.uSnowLine.value = p.snowLine;
    u.uTidalLock.value = p.tidalLock ?? 0;
    // Pocket Cosmos: large-scale shader patterns (city-light clusters, lava plates) follow the seed.
    const seedRng = new Rng(mixSeed(p.seed, 0x5eed0));
    u.uSeedOffset.value.set(seedRng.range(-60, 60), seedRng.range(-60, 60), seedRng.range(-60, 60));
    const [fx, fy, fz] = seedRng.unitVector();
    this.formDir.set(fx, fy, fz);

    // Surface
    const lutKey = biomeLutKey(p);
    if (lutKey !== this.lutKey) {
      this.lutKey = lutKey;
      (this.biomeTex.image.data as Uint8Array).set(buildBiomeLut(p));
      this.biomeTex.needsUpdate = true;
    }
    const tu = this.terrainMat.uniforms;
    const surface = SPECIMEN_SURFACES.get(p.preset) ?? 0;
    tu.uSpecimenSurface.value = surface;
    setDefine(this.terrainMat, 'SPECIMEN_SURFACE', surface > 0);
    tu.uMareBasins.value = p.mareBasins ?? 0;
    tu.uImpacts.value = p.preset === 'barren' || p.atmoDensity < 0.03 ? Math.min(1., p.craters * 1.65) : 0;
    tu.uGlacialRelief.value = p.glacialRelief ?? 0;
    tu.uAlienFlora.value = p.preset === 'xeno' ? p.alienFlora : 0;
    tu.uSnowColor.value.set(p.cSnow);
    tu.uRockColor.value.set(p.cRock);
    tu.uSandColor.value.set(p.cSand);
    (tu.uSeabedColor.value as THREE.Color).set(p.cSand).multiplyScalar(0.35).lerp(new THREE.Color(p.cDeep), 0.45);
    tu.uDetailBump.value = 0.0028 * Math.max(0.3, this.meshHeightScale / 0.06) * (0.3 + 0.7 * p.size);
    tu.uDetailFreq.value = 12 + 9 * p.size;
    tu.uCityLights.value = p.cityLights;
    tu.uCityColor.value.set(p.cCity);
    tu.uLava.value = lava ? 1 : 0;
    tu.uLavaColor.value.set(p.cShallow);
    tu.uMagmaBase.value.set(p.cDeep);
    this.propMat.uniforms.uVolcanoHeat.value.set(lava ? p.cDeep : '#ff4709');
    tu.uFormDir.value.copy(this.formDir);
    tu.uRiseBase.value = oceanR;
    // Pocket Cosmos surface features.
    tu.uCrystal.value = p.crystalTerrain;
    tu.uCrystalColor.value.set(p.cCrystal);
    tu.uGlowColor.value.set(p.cGlow);
    tu.uDunes.value = p.dunes;
    tu.uVolcanism.value = p.volcanism;
    tu.uCity.value = p.city;
    tu.uCityFreq.value = (70 + 80 * p.size) * (p.cityGridScale ?? 1);
    tu.uCivLights.value = p.houses > 0.001 ? (p.civ >= 5 ? 1 : p.civ === 4 ? 0.8 : p.civ === 3 ? 0.45 : 0) : 0;
    tu.uReefs.value = hasOcean && !lava ? p.reefs : 0;

    this.moonMat.uniforms.uMoonColor.value.set(p.cMoon);
    this.moonMat.uniforms.uDetailBump.value = .0024;
    this.moonMat.uniforms.uMareBasins.value = .84;

    // Ocean
    this.wants.ocean = hasOcean;
    const ou = this.oceanMat.uniforms;
    const oceanWorld = p.preset === 'ocean';
    const iceWorld = p.preset === 'glacier';
    ou.uOpenOceanFlow.value = oceanWorld ? (p.seaLevel > 0.5 ? 0.86 : 0.48) : p.preset === 'verdant' ? 0.19 : 0;
    ou.uSeaIceBias.value = iceWorld ? -0.26 : oceanWorld ? 0.18 : 0;
    ou.uOceanRadius.value = oceanR;
    ou.uShallow.value.set(p.cShallow);
    ou.uDeep.value.set(p.cDeep);
    ou.uClarity.value = p.oceanClarity;
    ou.uFoam.value = lava ? 0 : p.foam * (oceanWorld ? 0.62 : 1);
    ou.uWaves.value = p.waves;
    ou.uGlow.value = p.oceanGlow;
    ou.uLava.value = lava ? 1 : 0;
    (ou.uIceColor.value as THREE.Color).set(p.cSnow).lerp(new THREE.Color('#bfe3ff'), 0.25);
    ou.uSkyTint.value.set(p.cSky).multiplyScalar(0.5 * atmoAmbient).add(new THREE.Color(0.01, 0.012, 0.02));
    ou.uShoreGlow.value = lava ? 0 : p.shoreGlow;
    ou.uGlowColor.value.set(p.cGlow);

    // Clouds
    const cloudR = oceanR + p.cloudAltitude;
    u.uCloudRadius.value = cloudR;
    u.uCloudCoverage.value = p.cloudCoverage;
    u.uCloudScale.value = p.cloudScale;
    u.uCloudOpacity.value = p.cloudOpacity * (oceanWorld ? 0.72 : 1);
    u.uCloudShadow.value = p.cloudShadows;
    this.cloudMat.uniforms.uRadius.value = cloudR;
    this.cirrusMat.uniforms.uRadius.value = cloudR + 0.022;
    this.cloudMat.uniforms.uCloudColor.value.set(p.cCloud);
    this.cirrusMat.uniforms.uCloudColor.value.set(p.cCloud);
    this.cirrusMat.uniforms.uCirrus.value = p.cirrus;
    this.cirrusMat.uniforms.uLayerOpacity.value = 0.5;
    this.cloudMat.uniforms.uIridescence.value = p.iridescence;
    this.cirrusMat.uniforms.uIridescence.value = p.iridescence;
    const layer = p.cloudStyle === 'layer';
    this.wants.clouds = layer && p.cloudCoverage > 0.001 && p.cloudOpacity > 0.001;
    this.wants.cirrus = layer && p.cirrus > 0.001 && p.cloudOpacity > 0.001 && !this.flat;
    if (!layer) u.uCloudShadow.value = 0;
    this.updatePuffs(p, cloudR);
    if (this.stormSeed !== p.seed) {
      this.stormSeed = p.seed;
      const rng = new Rng(mixSeed(p.seed, 0x5707));
      u.uCloudOffset.value.set(rng.range(-40, 40), rng.range(-40, 40), rng.range(-40, 40));
    }
    this.updateStorms(p);

    // Rings
    const ringsOn = p.rings > 0.001;
    this.wants.rings = ringsOn;
    u.uRingOn.value = ringsOn ? 1 : 0;
    u.uRingInner.value = p.ringInner;
    u.uRingOuter.value = Math.max(p.ringOuter, p.ringInner + 0.05);
    u.uRingOpacity.value = p.rings;
    const ringKey = `${p.seed}|${p.cRing1}|${p.cRing2}`;
    if (ringsOn && ringKey !== this.ringKey) {
      this.ringKey = ringKey;
      (this.ringTex.image.data as Uint8Array).set(buildRingProfile(p.seed, p.cRing1, p.cRing2));
      this.ringTex.needsUpdate = true;
    }

    // Aurora
    if (this.auroraSeed !== p.seed) {
      this.auroraSeed = p.seed;
      this.aurora.geometry.dispose();
      this.aurora.geometry = createAuroraGeometry(p.seed);
    }
    const au = this.auroraMat.uniforms;
    au.uAurora.value = p.aurora * (p.atmoDensity > 0.001 ? 1 : 0.35);
    au.uColorA.value.set(p.cAurora);
    const hsl = { h: 0, s: 0, l: 0 };
    new THREE.Color(p.cAurora).getHSL(hsl);
    au.uColorB.value.setHSL((hsl.h + 0.42) % 1, Math.min(1, hsl.s * 1.1), hsl.l * 0.8);
    this.wants.aurora = p.aurora > 0.001;
    this.aurora.scale.setScalar(oceanR);

    // Orientation
    this.tilt.rotation.set(0, 0, -p.axialTilt * DEG);

    this.updateOrbital(p, oceanR + p.atmoHeight);
    this.applyReveal();
  }

  /** Radius of the orbital ring (0 = none). */
  get orbitalRingRadius(): number {
    return this.orbitalRing ? this.orbitalRadius : 0;
  }

  private updateOrbital(p: PlanetParams, atmoOuter: number): void {
    if (p.orbital <= 0.001) {
      if (this.orbitalRing) this.orbitalRing.visible = false;
      if (this.satellites) this.satellites.visible = false;
      this.orbitalRadius = 0;
      return;
    }
    sharedOrbital ??= { segment: orbitalSegmentGeometry(), satellite: satelliteGeometry() };
    const R = Math.max(1.3, atmoOuter + 0.1);
    this.orbitalRadius = R;
    const rng = new Rng(mixSeed(p.seed, 0x0b17));
    const make = (base: THREE.BufferGeometry, n: number, name: string): THREE.InstancedMesh => {
      const g = viewGeometry(base);
      g.setAttribute('aTint2', new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3));
      g.setAttribute('aBirth', new THREE.InstancedBufferAttribute(new Float32Array(n), 1));
      const m = new THREE.InstancedMesh(g, this.orbitalMat, n);
      m.name = name;
      m.frustumCulled = false;
      return m;
    };
    if (!this.orbitalRing) {
      this.orbitalRing = make(sharedOrbital.segment, ORBITAL_SEGMENTS, 'OrbitalRing');
      this.orbitalPivot.add(this.orbitalRing);
      this.satellites = make(sharedOrbital.satellite, SATELLITES, 'Satellites');
      this.satellitePivot.add(this.satellites);
    }
    const panel = new THREE.Color('#1d3566');
    const hull = new THREE.Color('#e9ecef');
    const set: PropSet = {
      kind: 'building',
      count: 1,
      positions: new Float32Array(3),
      ups: new Float32Array([0, 1, 0]),
      forwards: new Float32Array(3),
      scales: new Float32Array(1),
      colors: new Float32Array(3),
      colors2: new Float32Array(3),
      variants: new Uint8Array(1),
      births: new Float32Array(1),
    };
    const fill = (mesh: THREE.InstancedMesh, i: number, a: number, r: number, y: number, s: number, birth: number): void => {
      set.positions.set([Math.cos(a) * r, y, Math.sin(a) * r]);
      set.forwards.set([-Math.sin(a), 0, Math.cos(a)]);
      set.scales[0] = s;
      mesh.setMatrixAt(i, propMatrix(set, 0, tmpM));
      mesh.setColorAt(i, panel);
      (mesh.geometry.getAttribute('aTint2') as THREE.InstancedBufferAttribute).setXYZ(i, hull.r, hull.g, hull.b);
      (mesh.geometry.getAttribute('aBirth') as THREE.InstancedBufferAttribute).setX(i, birth);
    };
    const seg = (2 * Math.PI * R) / ORBITAL_SEGMENTS;
    for (let i = 0; i < ORBITAL_SEGMENTS; i++) fill(this.orbitalRing, i, (i / ORBITAL_SEGMENTS) * Math.PI * 2, R, 0, seg * 1.02, (i / ORBITAL_SEGMENTS) * 0.75);
    for (let i = 0; i < SATELLITES; i++) {
      const a = rng.range(0, Math.PI * 2);
      fill(this.satellites!, i, a, R + rng.range(0.12, 0.3), rng.range(-0.25, 0.25), 0.04, rng.range(0, 0.75));
    }
    for (const m of [this.orbitalRing, this.satellites!]) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      m.geometry.getAttribute('aTint2').needsUpdate = true;
      m.geometry.getAttribute('aBirth').needsUpdate = true;
      m.visible = true;
    }
    this.orbitalPivot.rotation.set(rng.range(-0.18, 0.18), 0, rng.range(-0.12, 0.12));
  }

  /** Cloud-local direction of the great cyclone (see the greatStorm parameter). */
  readonly greatStormDir = new THREE.Vector3(0, 1, 0);

  private updateStorms(p: PlanetParams): void {
    const g = new Rng(mixSeed(p.seed, 0x5709));
    const gh = g.chance(0.5) ? 1 : -1;
    const glat = g.range(14, 30) * DEG * gh;
    const glon = g.range(0, Math.PI * 2);
    this.greatStormDir.set(Math.cos(glat) * Math.cos(glon), Math.sin(glat), Math.cos(glat) * Math.sin(glon));
    this.uniforms.uGreatStorm.value.set(this.greatStormDir.x, this.greatStormDir.y, this.greatStormDir.z, p.greatStorm * gh);
    const rng = new Rng(mixSeed(p.seed, 0x5708));
    const storms = this.uniforms.uStorms.value;
    for (let i = 0; i < 4; i++) {
      const hemi = rng.chance(0.5) ? 1 : -1;
      const lat = rng.range(8, 42) * DEG * hemi;
      const lon = rng.range(0, Math.PI * 2);
      const strength = rng.range(0.55, 1.0) * p.cloudStorms * (i < 2 || rng.chance(0.5) ? 1 : 0);
      storms[i].set(Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon), strength * hemi);
    }
  }

  // --- Formation ---------------------------------------------------------------------------------

  /**
   * Birth time-lapse, a pure function of t (0 = a small molten ember, 1 = the finished world; it
   * can be scrubbed both ways). At t = 1 every formation branch in the shaders is skipped.
   */
  setReveal(t: number): void {
    this.reveal = Math.min(1, Math.max(0, t));
    this.applyReveal();
  }

  get revealT(): number {
    return this.reveal;
  }

  private applyReveal(): void {
    const t = this.reveal;
    const done = t >= 1;
    const p = this.params;
    const u = this.uniforms;
    this.applyBodyScale();

    // Terrain: magma → cooling crust with glowing cracks → rising relief → weathering → life.
    const tu = this.terrainMat.uniforms;
    tu.uFormOn.value = done ? 0 : 1;
    (tu.uForm.value as THREE.Vector4).set(
      phase('cool', t),
      1 - phase('cracks', t),
      phase('weather', t),
      phase('life', t),
    );
    tu.uFormGlow.value = 0.35 + 0.65 * smooth(0, 0.06, t);
    tu.uRise.value = done ? 1 : phase('rise', t);
    tu.uCivOn.value = done ? 1 : phase('civ', t);
    u.uLightsOn.value = done ? 1 : phase('lights', t);

    if (!p) return;
    const hasOcean = p.liquid !== 'none';
    const flood = done ? 1 : phase('flood', t);
    const rise = tu.uRise.value as number;
    // Oceans rise out of the deepest basins.
    const minH = this.terrainInfo ? this.terrainInfo.minHeight : p.seaLevel - 0.5;
    const level = done ? p.seaLevel : minH - 0.02 + (p.seaLevel - minH + 0.02) * flood;
    u.uWaterLevel.value = level;
    const relief = this.meshHeightScale;
    const oceanFinal = 1 + p.seaLevel * relief;
    this.oceanMat.uniforms.uOceanRadius.value = done ? oceanFinal : oceanFinal + (1 + level * relief - oceanFinal) * rise;
    this.ocean.visible = this.wants.ocean && flood > 0;

    // Clouds gather.
    const cl = done ? 1 : phase('clouds', t);
    u.uCloudCoverage.value = done ? p.cloudCoverage : p.cloudCoverage - 0.55 * (1 - cl);
    u.uCloudOpacity.value = p.cloudOpacity * (p.preset === 'ocean' ? 0.72 : 1) * cl;
    this.clouds.visible = this.wants.clouds && cl > 0;
    this.cirrus.visible = this.wants.cirrus && cl > 0;
    this.puffMat.uniforms.uGrow.value = cl;
    this.showPuffs(this.wants.puffs && cl > 0);

    // Rings spread out of a dust band; moons condense (see update()); aurora at the very end.
    const rg = done ? 1 : phase('rings', t);
    this.ringSpread.value = rg;
    u.uRingOpacity.value = p.rings * Math.min(1, rg * 1.6);
    this.ringBack.visible = this.ringFront.visible = this.wants.rings && rg > 0;
    const ar = done ? 1 : phase('aurora', t);
    this.auroraMat.uniforms.uAurora.value = p.aurora * (p.atmoDensity > 0.001 ? 1 : 0.35) * ar;
    this.aurora.visible = this.wants.aurora && ar > 0;
    this.moonMat.uniforms.uMoonHeat.value = done ? 0 : 1 - smooth(FORMATION.moons[0] + 0.12, FORMATION.moons[1] + 0.12, t);

    // Props sprout, staggered per instance (aBirth); the shadow map fades in at the end.
    const grow = done ? 1 : Math.min(1, Math.max(0, (t - FORMATION.props[0]) / (FORMATION.props[1] - FORMATION.props[0])));
    this.growUniform.value = grow;
    if (this.motes) this.motes.visible = grow > 0.32;
    for (const [key, m] of this.propMeshes) {
      m.visible = !!m.userData.has && grow > 0;
      const s = this.shadowMeshes.get(key);
      if (s) s.visible = m.visible;
    }
    this.shadowFade = done ? 1 : phase('shadows', t);
    if (!hasOcean) this.ocean.visible = false;
    // The orbital ring assembles segment by segment once the lights are on.
    const og = done ? 1 : smooth(0.86, 1, t);
    this.orbitalGrow.value = og;
    this.orbitalPivot.visible = og > 0;
  }

  /** Keep moons within this radius (planet units), e.g. inside a glass orb; null = free orbits. */
  private containment: number | null = null;

  /** Pocket Cosmos: squeeze the moons' orbits (smoothly, in order) to fit within `radius`. */
  setContainment(radius: number | null): void {
    this.containment = radius !== null && radius > 0 ? radius : null;
  }

  /** Moon i's condensation (0 = not yet formed, 1 = full size). */
  private moonGrowth(i: number): number {
    if (this.reveal >= 1) return 1;
    const [a, b] = FORMATION.moons;
    const d = i * 0.06;
    return easeOutBack(smooth(a + d, b + d, this.reveal), 1.0);
  }

  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpAxis = new THREE.Vector3();

  inheritMotion(from: PlanetView): void {
    this.spin.rotation.y = from.spin.rotation.y;
    this.orbitalPivot.rotation.y = from.orbitalPivot.rotation.y;
    this.satellitePivot.rotation.y = from.satellitePivot.rotation.y;
    for (let i = 0; i < Math.min(this.moons.length, from.moons.length); i++) {
      this.moons[i].angle = from.moons[i].angle;
    }
  }

  /** Advance animation. `time` in seconds. */
  update(time: number, dt: number, cameraDistance = Infinity): void {
    const p = this.params;
    if (!p) return;
    const u = this.uniforms;
    u.uTime.value = time;

    this.spin.rotation.y += dt * p.spinSpeed * 0.35;
    if (this.orbitalRing) {
      this.orbitalPivot.rotation.y += dt * 0.04;
      this.satellitePivot.rotation.y += dt * 0.09;
    }
    this.cloudPivot.rotation.y = this.spin.rotation.y + time * p.cloudSpeed * 0.012;
    u.uCloudTime.value = time * p.cloudSpeed * 0.006;

    // The shadow map is only valid in frames where renderShadows() draws it.
    this.setShadowMapUse(0);
    this.root.updateMatrixWorld(true);
    u.uSurfaceFrame.value.setFromMatrix4(this.spin.matrixWorld);
    this.rubble?.update(cameraDistance, p.ringOuter, this.ringSpread.value, this.quality.CLOUD_OCTAVES);
    if (this.detailedOcean) {
      this.ocean.geometry = u.uDetailBoost.value > 0.34 ? this.detailedOcean : sharedSphere(36);
    }
    // Cloud-local directions from planet-unit points: invert the pivot's transform without its scale.
    this.cloudPivot.matrixWorld.decompose(this.tmpVec, this.tmpQuat, this.tmpAxis);
    u.uCloudInvMatrix.value.compose(this.tmpVec, this.tmpQuat, UNIT_SCALE).invert();
    u.uRingNormal.value.set(0, 1, 0).transformDirection(this.tilt.matrixWorld);
    this.root.getWorldPosition(u.uPlanetCenter.value);
    const bodyScale = u.uBodyScale.value;

    // Moons on inclined orbits, tidally locked.
    const atmoOuter = u.uAtmoOuter.value;
    const ringClear = p.rings > 0.001 ? p.ringOuter + 0.2 : 0;
    // Each orbit clears the previous moon by both radii plus a gap, so moons never collide.
    let inner = Math.max(1.62, atmoOuter + 0.35, ringClear);
    const n = Math.min(this.moons.length, MAX_MOONS);
    let outer = 0;
    for (let i = 0; i < n; i++) {
      const size = p.moonSize * this.moons[i].info.sizeFactor;
      const radius = inner + size + (i > 0 ? 0.12 : 0) + this.moons[i].info.orbitFactor * 0.3;
      inner = radius + size;
      moonR[i] = radius;
      moonS[i] = size;
      outer = Math.max(outer, radius + size);
    }
    // Pocket Cosmos: inside a glass orb the orbits are squeezed (in order) to fit.
    if (this.containment !== null && n > 0) {
      const limit = this.containment * 0.92;
      if (outer > limit) {
        const base = Math.max(1.12, atmoOuter * 0.97);
        const k = Math.max(0, (limit - base) / Math.max(outer - base, 1e-3));
        const sk = Math.max(0.45, Math.sqrt(Math.min(1, k)));
        for (let i = 0; i < n; i++) {
          moonS[i] *= sk;
          moonR[i] = Math.min(base + (moonR[i] - base) * k, Math.max(limit - moonS[i], 0.5));
        }
      }
    }
    let count = 0;
    for (let i = 0; i < n; i++) {
      const m = this.moons[i];
      const size = moonS[i];
      const radius = moonR[i];
      m.angle += (dt * 0.3 * m.info.speedFactor) / Math.pow(radius / 2.2, 1.5);
      this.tmpVec.set(Math.cos(m.angle) * radius, 0, Math.sin(m.angle) * radius);
      this.tmpAxis.set(Math.cos(m.info.node), 0, Math.sin(m.info.node));
      this.tmpQuat.setFromAxisAngle(this.tmpAxis, m.info.inclination);
      this.tmpVec.applyQuaternion(this.tmpQuat);
      m.mesh.position.copy(this.tmpVec);
      m.mesh.rotation.set(0, -m.angle, 0);
      const g = this.moonGrowth(i);
      m.mesh.scale.setScalar(size * Math.max(g, 1e-4));
      m.mesh.visible = g > 0.001;
      m.mesh.updateMatrixWorld(true);
      if (count < 4 && g > 0.001) {
        // Planet units, like every other shadow-caster uniform.
        m.mesh.getWorldPosition(this.tmpVec).sub(u.uPlanetCenter.value).divideScalar(bodyScale).add(u.uPlanetCenter.value);
        u.uMoons.value[count].set(this.tmpVec.x, this.tmpVec.y, this.tmpVec.z, size * g);
        count++;
      }
    }
    u.uMoonCount.value = count;
  }

  dispose(): void {
    this.releaseMotes();
    this.rubble?.dispose();
    this.terrain.geometry.dispose();
    this.aurora.geometry.dispose();
    for (const m of this.moons) m.mesh.geometry.dispose();
    for (const mat of [...this.allMaterials, this.auroraMat, this.shadowMat]) mat.dispose();
    for (const m of this.propMeshes.values()) {
      disposeView(m.geometry);
      m.dispose();
    }
    for (const m of this.shadowMeshes.values()) {
      disposeView(m.geometry);
      m.dispose();
    }
    this.cumulus?.dispose();
    if (this.puffs) {
      disposeView(this.puffs.geometry);
      this.puffs.dispose();
    }
    for (const m of [this.orbitalRing, this.satellites]) {
      if (!m) continue;
      disposeView(m.geometry);
      m.dispose();
    }
    this.sunShadow?.dispose();
    this.weather?.dispose();
    this.uniforms.uHeightField.value?.dispose();
    this.biomeTex.dispose();
    this.ringTex.dispose();
  }
}

/** Extra material variants can share the same probe and disposal path. */
export interface SurfaceProbe {
  mesh: THREE.Mesh | null;
  mat: THREE.ShaderMaterial;
  variant?: Record<string, number>;
}

const tmpM = new THREE.Matrix4();
const tmpV = new THREE.Vector3();
const tmpC = new THREE.Color();
const UNIT_SCALE = new THREE.Vector3(1, 1, 1);
const MAX_MOONS = 8;
const moonR = new Float32Array(MAX_MOONS);
const moonS = new Float32Array(MAX_MOONS);
const MAX_VILLAGES = 16;

/** Fill an InstancedMesh from a prop set. */
function writeInstances(mesh: THREE.InstancedMesh, set: PropSet): void {
  for (let i = 0; i < set.count; i++) {
    mesh.setMatrixAt(i, propMatrix(set, i, tmpM));
    mesh.setColorAt(i, tmpC.setRGB(set.colors[i * 3], set.colors[i * 3 + 1], set.colors[i * 3 + 2]));
  }
  mesh.count = set.count;
  mesh.visible = set.count > 0;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
}

function setDefine(mat: THREE.ShaderMaterial, name: string, on: boolean): void {
  const has = name in mat.defines;
  if (on === has) return;
  if (on) mat.defines[name] = '';
  else delete mat.defines[name];
  mat.needsUpdate = true;
}

export function meshToGeometry(mesh: MeshData, outerRadius?: number): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
  g.setAttribute('aData', new THREE.BufferAttribute(mesh.data, 4));
  g.setAttribute('aAO', new THREE.BufferAttribute(mesh.ao, 1));
  if (mesh.indices) g.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
  if (outerRadius !== undefined && Number.isFinite(outerRadius) && outerRadius > 0) {
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), outerRadius);
  } else {
    g.computeBoundingSphere();
  }
  if (g.boundingSphere) g.boundingSphere.radius *= 1.05;
  return g;
}

function sphereGeometry(freq: number): THREE.BufferGeometry {
  const topo = buildIcosphere(freq);
  const g = new THREE.BufferGeometry();
  // The shared ocean and cloud shells never deform their CPU-side topology.
  g.setAttribute('position', new THREE.BufferAttribute(topo.directions, 3));
  g.setIndex(new THREE.BufferAttribute(topo.indices, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.6);
  return g;
}
