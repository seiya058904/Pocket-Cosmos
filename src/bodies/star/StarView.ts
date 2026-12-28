import * as THREE from 'three';
import { acquireNoise3D } from '../../render/noise3d';
import { MagneticField, CRUST_FRAG } from './MagneticField';
import { Chromosphere } from './Chromosphere';
import { acquireCellular } from '../../render/cellular';
import { Rng, mixSeed } from '../../core/rng';
import type { ViewOptions } from '../../cosmos/archetypes';
import type { QualityLevel } from '../../render/quality';
import type { AnchorTopic, AtmosphereSource, BodyAnchor, BodyEmission, BodyView } from '../BodyView';
import { nebulaMaxRadius, nebulaShells, starExtent, type StarRender } from './params';
import {
  ARC_FRAG,
  ARC_VERT,
  BEAM_FRAG,
  BEAM_VERT,
  BILLBOARD_VERT,
  CORONA_FRAG,
  WIND_VERT,
  WIND_FRAG,
  DISC_VERT,
  BINARY_RING_FRAG,
  FLARE_ARC,
  FAN_COUNT,
  GLOW_FRAG,
  LINE_FRAG,
  LINE_VERT,
  MAX_ARCS,
  MAX_SPOTS,
  PHOTO_FRAG,
  PHOTO_VERT,
  SHELL_FRAG,
  SHELL_VERT,
  STREAM_FRAG,
  STREAM_VERT,
  TORUS_FRAG,
} from './shaders';

const DEG = Math.PI / 180;
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
/** Smooth ceiling (C1): x is unchanged below m·(1 − knee), then eases asymptotically into m. */
const softCap = (x: number, m: number, knee = 0.15) => {
  const k = Math.max(knee * m, 1e-6);
  const a = m - k;
  return x <= a ? x : m - k * Math.exp(-(x - a) / k);
};
const TORUS_STEPS = { low: 7, medium: 14, high: 23 };
const WIND_BOUNDS = new THREE.Vector3(1.25, 0.32, 1.25);
const DUST_COLOR = new THREE.Color('#ffb27a');
const EMISSION: Record<StarRender['kind'], number> = { reddwarf: 6, yellowdwarf: 8, bluegiant: 10, whitedwarf: 7, pulsar: 9, binary: 9.5, magnetar: 8.4 };
const easeOutBack = (t: number) => {
  const c1 = 1.4;
  return 1 + (c1 + 1) * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

/** Blackbody colour (same fit as the shader), linear RGB with max channel 1. */
export function blackbody(T: number, out: THREE.Color): THREE.Color {
  const t = T / 100;
  let r: number;
  let g: number;
  let b: number;
  if (t <= 66) {
    r = 1;
    g = clamp01(0.39008157876 * Math.log(t) - 0.63184144378);
    b = t <= 19 ? 0 : clamp01(0.54320678911 * Math.log(t - 10) - 1.19625408914);
  } else {
    r = clamp01(1.29293618606 * Math.pow(t - 60, -0.1332047592));
    g = clamp01(1.12989086089 * Math.pow(t - 60, -0.0755148492));
    b = 1;
  }
  out.setRGB(r ** 2.2, g ** 2.2, b ** 2.2);
  const m = Math.max(out.r, out.g, out.b, 1e-3);
  return out.multiplyScalar(1 / m);
}

/** Deterministic hash of (seed, k) in [0, 1). */
function hash01(seed: number, k: number): number {
  return mixSeed(seed, k) / 4294967296;
}

const WHITE = new THREE.Color(1, 1, 1);

/** Blackbody colour pushed away from (s > 1) or towards (s < 1) grey, max channel 1. */
function tinted(T: number, s: number, out: THREE.Color): THREE.Color {
  blackbody(T, out);
  const l = 0.2126 * out.r + 0.7152 * out.g + 0.0722 * out.b;
  out.setRGB(Math.max(0, l + (out.r - l) * s), Math.max(0, l + (out.g - l) * s), Math.max(0, l + (out.b - l) * s));
  return out.multiplyScalar(1 / Math.max(out.r, out.g, out.b, 1e-3));
}

/**
 * The photosphere's heat ramp: cool (limb, lanes, penumbrae) → mid → hot (granule centres).
 * Blue giants get an art-directed electric blue (a plain blackbody ramp reads pale lilac after ACES).
 */
function photoRamp(kind: StarRender['kind'] | 'companion', colorTemp: number, sat: number) {
  const hot = new THREE.Color();
  const mid = new THREE.Color();
  const cool = new THREE.Color();
  if (kind === 'bluegiant' || (kind === 'binary' && colorTemp >= 10000) || (kind === 'companion' && colorTemp > 5450)) {
    const k = clamp01((colorTemp - 15000) / 17000);
    cool.setRGB(0.023, 0.034, 0.38);
    mid.setRGB(0.072 + 0.06 * k, 0.38 + 0.08 * k, 1.0);
    hot.setRGB(0.68, 0.86, 1.0);
  } else if (kind === 'reddwarf' || (kind === 'binary' && colorTemp <= 3600)) {
    // Deep brooding crimson-ember palette calibrated for ACES so red dwarfs stay ruby-red, not orange.
    const k = clamp01((colorTemp - 2000) / 1200);
    cool.setRGB(0.118, 0.0026, 0.021);
    mid.setRGB(0.96, 0.045 + 0.068 * k, 0.021);
    hot.setRGB(1.0, 0.41 + 0.16 * k, 0.116 + 0.06 * k);
  } else if (kind === 'yellowdwarf' || kind === 'binary') {
    const k = clamp01((colorTemp - 3300) / 900);
    cool.setRGB(0.41, 0.024, 0.004);
    mid.setRGB(1, 0.25 + 0.16 * k, 0.026 + 0.04 * k);
    hot.setRGB(1, 0.88, 0.57 + 0.19 * k);
  } else {
    tinted(colorTemp * 0.72, sat * 1.15, cool);
    tinted(colorTemp, sat, mid);
    tinted(colorTemp * 1.12, sat * 0.85, hot).lerp(WHITE, 0.14);
  }
  return {
    uWeatherNoise: { value: acquireNoise3D() },
    uCells: { value: acquireCellular() },
    uTide: { value: new THREE.Vector4(0, 0, 0, 0) },
    uImpact: { value: new THREE.Vector4(0, 0, 0, 0) },
    uReflection: { value: new THREE.Color() },
    uFlow: { value: new THREE.Vector2(kind === 'reddwarf' ? 1 : 0, kind === 'bluegiant' || (kind === 'binary' && colorTemp >= 10000) ? 1 : 0) },
    uRoots: { value: Array.from({ length: FAN_COUNT }, () => new THREE.Vector4()) },
    uFanCount: { value: 0 },
    uColHot: { value: hot }, uColMid: { value: mid }, uColCool: { value: cool },
  };
}

/** Photosphere exposure per kind (blue giants & red dwarfs sit lower so hue survives ACES tone mapping). */
const PHOTO_EXPOSURE: Record<StarRender['kind'], number> = { reddwarf: 0.74, yellowdwarf: 0.88, bluegiant: 0.66, whitedwarf: 1, pulsar: 1, magnetar: 1, binary: 0.76 };
/** Convection contrast per kind (on top of the stored granulation amount). */
const GRAN_CONTRAST: Record<StarRender['kind'], number> = { reddwarf: 1.24, yellowdwarf: 1.24, bluegiant: 1.5, whitedwarf: 1, pulsar: 1, magnetar: 1, binary: 1.35 };
/** Granule size per kind (red dwarfs' stored scales read as cobblestones at hero size). */
const GRAN_SCALE: Record<StarRender['kind'], number> = { reddwarf: 1.55, yellowdwarf: 1.1, bluegiant: 1, whitedwarf: 1, pulsar: 1, magnetar: 1, binary: 1.05 };

/** Lift desaturated ochre/rust nebula shell colours into luminous ionized OIII / H-alpha luminescence. */
function vividNebulaColor(hex: string, scale: number): THREE.Color {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  // Shift muddy tan/brown outer ring hues toward glowing H-alpha crimson-coral / rose (M57 / NGC 7293 look).
  if (hsl.h > 0.005 && hsl.h < 0.15 && hsl.s < 0.72) {
    hsl.h = hsl.h > 0.07 ? 0.028 : 0.965;
    hsl.s = Math.min(0.92, hsl.s + 0.34);
    hsl.l = Math.min(0.58, Math.max(0.46, hsl.l * 1.05));
  } else {
    hsl.s = Math.min(0.96, hsl.s * 1.16 + 0.05);
  }
  c.setHSL(hsl.h, hsl.s, hsl.l);
  return c.multiplyScalar(scale);
}

function dirOf(latDeg: number, lonDeg: number, out: THREE.Vector3): THREE.Vector3 {
  const la = latDeg * DEG;
  const lo = lonDeg * DEG;
  return out.set(Math.cos(la) * Math.cos(lo), Math.sin(la), Math.cos(la) * Math.sin(lo));
}

interface Shell {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  delay: number;
}

interface AnchorDef {
  anchor: BodyAnchor;
  frame: 'spin' | 'body' | 'tilt' | 'companion' | 'nebula' | 'flare' | 'binary';
  local: THREE.Vector3;
}

/**
 * A star: photosphere with granulation, spots and faculae, corona and streamers, prominences and
 * flares; white dwarfs sit in a planetary nebula, pulsars sweep lighthouse beams.
 */
export class StarView implements BodyView {
  readonly family = 'star' as const;
  readonly root = new THREE.Group();
  readonly ready: Promise<void> = Promise.resolve();
  readonly extent: number;
  readonly render: StarRender;
  private readonly traits: readonly string[];
  private readonly hero: boolean;

  private readonly body = new THREE.Group();
  private readonly tilt = new THREE.Group();
  private readonly spin = new THREE.Group();
  private readonly uTime = { value: 0 };
  private readonly R: number;

  private readonly photo: THREE.Mesh;
  private readonly photoMat: THREE.ShaderMaterial;
  private readonly corona: THREE.Mesh;
  private readonly coronaMat: THREE.ShaderMaterial;
  private readonly birth: THREE.Mesh;
  private readonly birthMat: THREE.ShaderMaterial;
  private readonly quad = new THREE.PlaneGeometry(2, 2);
  private readonly arcs: THREE.Mesh | null = null;
  private readonly field: MagneticField | null = null;
  private readonly chromosphere: Chromosphere | null = null;
  private readonly arcMat: THREE.ShaderMaterial | null = null;
  private readonly compGroup = new THREE.Group();
  private readonly comp: THREE.Mesh | null = null;
  private readonly compMat: THREE.ShaderMaterial | null = null;
  private readonly compGlow: THREE.Mesh | null = null;
  private readonly compGlowMat: THREE.ShaderMaterial | null = null;
  private readonly nebula = new THREE.Group();
  private readonly shells: Shell[] = [];
  private readonly shellGeo: THREE.BufferGeometry | null = null;
  private readonly nebGlow: THREE.Mesh | null = null;
  private readonly nebGlowMat: THREE.ShaderMaterial | null = null;
  private readonly mag = new THREE.Group();
  private readonly magAxis = new THREE.Group();
  private readonly beamGeo: THREE.BufferGeometry | null = null;
  private readonly beamMat: THREE.ShaderMaterial | null = null;
  private readonly beams: THREE.Mesh[] = [];
  private readonly lines: THREE.Mesh | null = null;
  private readonly lineMat: THREE.ShaderMaterial | null = null;
  private readonly torus: THREE.Mesh | null = null;
  private readonly torusMat: THREE.ShaderMaterial | null = null;
  private readonly jetGeo: THREE.BufferGeometry | null = null;
  private readonly jetMat: THREE.ShaderMaterial | null = null;
  private readonly jets: THREE.Mesh[] = [];
  // Binary pair system nodes (only constructed when render.binary is present).
  private readonly binOrbit = new THREE.Group();
  private readonly binPrimary = new THREE.Group();
  private readonly binSecondary = new THREE.Group();
  private readonly binPhoto: THREE.Mesh | null = null;
  private readonly binPhotoMat: THREE.ShaderMaterial | null = null;
  private readonly binCorona: THREE.Mesh | null = null;
  private readonly binCoronaMat: THREE.ShaderMaterial | null = null;
  private readonly binStream: THREE.Mesh | null = null;
  private readonly binStreamMat: THREE.ShaderMaterial | null = null;
  private readonly binHotspot: THREE.Mesh | null = null;
  private readonly binHotspotMat: THREE.ShaderMaterial | null = null;
  private readonly binHalo: THREE.Mesh | null = null;
  private readonly binHaloMat: THREE.ShaderMaterial | null = null;
  private binScale = 1;
  private binReach = 1;

  private reveal = 1;
  private containment: number | null = null;
  private coronaBase = 1;
  private flareK = 1;
  private compGrow = 1;
  private beamK = 1;
  private flareCycle = -1;
  /** Containment-derived layout (pure functions of the containment radius). */
  private nebScale = 1;
  private nebMaxR = 1;
  private compOrbit = 0;
  private compSize = 0;
  private readonly emissionOut: BodyEmission = { color: new THREE.Color(), intensity: 0 };
  private readonly flareDir = new THREE.Vector3(1, 0, 0);
  private readonly camLocal = new THREE.Vector3(0, 0, 1);
  private readonly color = new THREE.Color();
  private readonly anchorDefs: AnchorDef[] = [];
  private readonly anchorList: BodyAnchor[] = [];
  private readonly center = new THREE.Vector3();
  private readonly tmpV = new THREE.Vector3();
  private readonly tmpV2 = new THREE.Vector3();
  private readonly tmpQ = new THREE.Quaternion();

  constructor(render: StarRender, traits: readonly string[], opts: ViewOptions) {
    this.render = render;
    this.traits = traits;
    this.hero = opts.role === 'hero';
    this.extent = starExtent(render);
    this.R = render.radius;
    this.root.name = `Star:${render.kind}`;
    this.root.add(this.body);
    this.body.add(this.tilt);
    this.tilt.add(this.spin);
    const tiltDeg = render.pulsar ? 75 - render.pulsar.magTilt : render.tilt;
    this.tilt.rotation.set(tiltDeg * DEG, 0, 0);
    const seedOff = new THREE.Vector3(((render.seed % 997) / 997) * 50, ((render.seed % 389) / 389) * 50, ((render.seed % 151) / 151) * 50);
    const ordinary = render.granAmt > 0;
    const weather = { value: acquireNoise3D() };

    // Photosphere.
    const spots = Array.from({ length: MAX_SPOTS }, () => new THREE.Vector4(0, 1, 0, 0.1));
    render.spots.slice(0, MAX_SPOTS).forEach((s, i) => {
      dirOf(s.lat, s.lon, this.tmpV);
      spots[i].set(this.tmpV.x, this.tmpV.y, this.tmpV.z, s.size);
    });
    this.photoMat = new THREE.ShaderMaterial({
      name: 'StarPhotosphere',
      defines: { COMPACT: ordinary ? 0 : 1, GRAN: this.hero && ordinary ? 1 : 0 },
      uniforms: {
        uTime: this.uTime,
        uRadius: { value: this.R },
        ...photoRamp(render.kind, render.colorTemp, render.saturation),
        uBright: { value: render.brightness * PHOTO_EXPOSURE[render.kind] },
        uGranScale: { value: render.granScale * GRAN_SCALE[render.kind] },
        uGranAmt: { value: render.granAmt * GRAN_CONTRAST[render.kind] },
        uLimbDark: { value: render.limbDark },
        uFaculae: { value: render.faculae },
        uActivityBelt: { value: render.activityBelt ?? 0 },
        uSpots: { value: spots },
        uSpotCount: { value: Math.min(render.spots.length, MAX_SPOTS) },
        uFlare: { value: new THREE.Vector4(1, 0, 0, 0) },
        uSeedOff: { value: seedOff },
        uCompact: { value: new THREE.Vector4(0,0,0,0) },
        uHot: { value: 0 },
      },
      vertexShader: PHOTO_VERT,
      fragmentShader: render.magnetar ? CRUST_FRAG : PHOTO_FRAG,
    });
    const seg = this.hero ? (ordinary || render.magnetar ? [176, 112] : [80, 52]) : [48, 32];
    this.photo = new THREE.Mesh(new THREE.SphereGeometry(1, seg[0], seg[1]), this.photoMat);
    this.photo.name = 'StarPhotosphere';
    this.spin.add(this.photo);
    if (render.magnetar) {
      this.field = new MagneticField(render.magnetar,render.seed,this.photoMat,this.hero);
      this.spin.add(this.field.lines);
      if (this.field.wave) this.spin.add(this.field.wave);
      this.field.setQuality(opts.quality);
    }

    // Corona / glow.
    const coronaCol = new THREE.Color(render.coronaColor);
    this.coronaBase = render.corona * (ordinary ? 1 : 0.78);
    this.coronaMat = new THREE.ShaderMaterial({
      name: 'StarCorona',
      uniforms: {
        uTime: this.uTime,
        uWeatherNoise: weather,
        uSize: { value: render.coronaSize * this.R * 1.05 },
        uStarR: { value: this.R },
        uColor: { value: coronaCol },
        uIntensity: { value: this.coronaBase },
        uStreamers: { value: render.streamers },
        uSeed: { value: (render.seed % 1000) * 0.137 },
        uMaxR: { value: render.coronaSize },
        uSpread: { value: ordinary ? 1 : render.magnetar ? 1.63 : 3.5 },
        uStreamerBend: { value: render.streamerBend ?? 0 },
        uWindShells: { value: render.windShells ?? 0 },
      },
      vertexShader: ordinary ? WIND_VERT : BILLBOARD_VERT,
      fragmentShader: ordinary ? WIND_FRAG : CORONA_FRAG,
      side: ordinary ? THREE.BackSide : THREE.FrontSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.corona = new THREE.Mesh(ordinary ? this.photo.geometry : this.quad, this.coronaMat);
    this.corona.name = 'StarCorona';
    this.corona.frustumCulled = false;
    this.corona.renderOrder = 3;
    (ordinary ? this.spin : this.body).add(this.corona);

    // Birth: collapsing dust glow and the ignition flash.
    this.birthMat = new THREE.ShaderMaterial({
      name: 'StarBirthGlow',
      uniforms: {
        uSize: { value: 2.5 },
        uStarR: { value: 1 },
        uColor: { value: new THREE.Color() },
        uIntensity: { value: 0 },
        uProfile: { value: new THREE.Vector4(2.2, 0.9, 3.5, 0.4) },
        uMaxR: { value: 1 },
      },
      vertexShader: BILLBOARD_VERT,
      fragmentShader: GLOW_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
    });
    this.birth = new THREE.Mesh(this.quad, this.birthMat);
    this.birth.name = 'StarBirth';
    this.birth.frustumCulled = false;
    this.birth.renderOrder = 8;
    this.body.add(this.birth);

    // Prominences, loop arcades and the flare loop.
    if (ordinary) {
      const arcA = Array.from({ length: MAX_ARCS }, () => new THREE.Vector4(1, 0, 0, 0));
      const arcB = Array.from({ length: MAX_ARCS }, () => new THREE.Vector4(0, 0, 1, 0.01));
      const arcC = Array.from({ length: MAX_ARCS }, () => new THREE.Vector4(0, 0, 0, 0));
      const c = new THREE.Vector3();
      const e = new THREE.Vector3();
      const n = new THREE.Vector3();
      render.arcs.slice(0, FLARE_ARC).forEach((a, i) => {
        dirOf(a.lat, a.lon, c);
        e.set(-c.z, 0, c.x).normalize();
        n.crossVectors(c, e);
        const t = e.multiplyScalar(Math.cos(a.angle)).addScaledVector(n, Math.sin(a.angle));
        const A = c.clone().addScaledVector(t, -a.span / 2).normalize();
        const B = c.clone().addScaledVector(t, a.span / 2).normalize();
        arcA[i].set(A.x, A.y, A.z, a.height);
        arcB[i].set(B.x, B.y, B.z, a.width);
        arcC[i].set(a.kind === 1 ? 0.55 : 0.8, a.kind, 0, 0);
      });
      const strands = render.arcs.slice(0, FLARE_ARC).map(a => this.hero ? a.strands * 3 : a.strands);
      strands[FLARE_ARC] = this.hero ? 8 : 3;
      // Small quiet-Sun fans are distinct from the taller, catalogued prominences.
      // Place one per longitude sector with its footprint in the rotating photosphere.
      const rng = new Rng(mixSeed(render.seed, 0xc083));
      const count = render.binary ? 0 : FAN_COUNT;
      this.photoMat.uniforms.uFanCount.value = count;
      for (let j = 0; j < count; ++j) {
        const i = FLARE_ARC + 1 + j;
        dirOf(rng.range(-54, 54), (j + rng.range(-0.3, 0.3)) * 360 / count, c);
        e.set(-c.z, 0, c.x).normalize().applyAxisAngle(c, rng.range(0, Math.PI));
        const radius = rng.range(0.064, 0.155);
        this.photoMat.uniforms.uRoots.value[j].set(c.x, c.y, c.z, radius);
        n.copy(c).addScaledVector(e, -radius).normalize();
        arcA[i].set(n.x, n.y, n.z, radius * rng.range(0.55, 0.92));
        n.copy(c).addScaledVector(e, radius).normalize();
        arcB[i].set(n.x, n.y, n.z, this.hero ? 0.009 : 0.018);
        arcC[i].set(this.hero ? 0.76 : 0.62, 3, 0, 0);
        strands[i] = this.hero ? 13 : 4;
      }
      this.arcMat = new THREE.ShaderMaterial({
        name: 'StarArcs',
        uniforms: {
          uTime: this.uTime,
          uWeatherNoise: weather,
          uArcA: { value: arcA },
          uArcB: { value: arcB },
          uArcC: { value: arcC },
          uRadius: { value: this.R },
          uGrow: { value: 1 },
          uMaxH: { value: 1e3 },
          uColor: { value: new THREE.Color(render.arcColor).multiplyScalar(1.15) },
        },
        vertexShader: ARC_VERT,
        fragmentShader: ARC_FRAG,
        transparent: true,
        forceSinglePass: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      this.arcs = new THREE.Mesh(arcGeometry(strands, render.seed, this.hero ? 52 : 16), this.arcMat);
      this.arcs.name = 'StarArcs';
      this.arcs.frustumCulled = false;
      this.arcs.renderOrder = 4;
      this.spin.add(this.arcs);
      if (this.hero) {
        this.chromosphere = new Chromosphere(render.seed, opts.quality, render.flares > 0, this.photoMat, this.arcMat);
        this.spin.add(this.chromosphere.mesh);
      }
    }

    // Companion star.
    if (render.companion) {
      const cm = render.companion;
      this.body.add(this.compGroup);
      this.compGroup.rotation.set(cm.incl, 0, 0);
      this.compMat = new THREE.ShaderMaterial({
        name: 'StarCompanion',
        defines: { COMPACT: 0, GRAN: 0 },
        uniforms: {
          uTime: this.uTime,
          uRadius: { value: 1 },
          ...photoRamp(cm.tempK < 4200 ? 'reddwarf' : 'companion', cm.tempK * 0.85, 1.5),
          uBright: { value: 1.45 },
          uGranScale: { value: 14 },
          uGranAmt: { value: 0.18 },
          uLimbDark: { value: 0.78 },
          uFaculae: { value: 0.2 },
          uActivityBelt: { value: 0 },
          uSpots: { value: Array.from({ length: MAX_SPOTS }, () => new THREE.Vector4(0, 1, 0, 0.1)) },
          uSpotCount: { value: 0 },
          uFlare: { value: new THREE.Vector4(1, 0, 0, 0) },
          uSeedOff: { value: seedOff.clone().multiplyScalar(1.7) },
          uHot: { value: 0 },
        },
        vertexShader: PHOTO_VERT,
        fragmentShader: PHOTO_FRAG,
      });
      this.comp = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), this.compMat);
      this.comp.name = 'StarCompanion';
      this.compGroup.add(this.comp);
      this.compGlowMat = new THREE.ShaderMaterial({
        name: 'StarCompanionGlow',
        uniforms: {
          uSize: { value: cm.size * 3.6 },
          uStarR: { value: cm.size },
          uColor: { value: blackbody(cm.tempK, new THREE.Color()) },
          uIntensity: { value: 0.52 },
          uProfile: { value: new THREE.Vector4(1.1, 0.48, 2.4, 0.32) },
          uMaxR: { value: 3.6 },
        },
        vertexShader: BILLBOARD_VERT,
        fragmentShader: GLOW_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      this.compGlow = new THREE.Mesh(this.quad, this.compGlowMat);
      this.compGlow.frustumCulled = false;
      this.compGlow.renderOrder = 3;
      this.compGroup.add(this.compGlow);
    }

    // Planetary nebula.
    const neb = render.nebula;
    if (neb) {
      this.body.add(this.nebula);
      this.nebula.quaternion.setFromEuler(new THREE.Euler(neb.axisTilt * DEG, neb.axisAz * DEG, 0, 'YXZ'));
      this.shellGeo = new THREE.IcosahedronGeometry(1, this.hero ? 28 : 14);
      this.nebMaxR = nebulaMaxRadius(neb);
      const col = (c: [string, number]) => vividNebulaColor(c[0], c[1]);
      const defs = nebulaShells(neb).filter((s) => this.hero || !s.heroOnly);
      defs.forEach((s, i) => {
        const mat = new THREE.ShaderMaterial({
          name: `NebulaShell${i}`,
          uniforms: {
            uTime: this.uTime,
            uR: { value: s.R * neb.radius },
            uWeatherNoise: weather,
            uRadialSeed: { value: neb.seed * 0.021 },
            uCells: { value: acquireCellular() },
            uLobe: { value: s.lobe },
            uWaist: { value: s.waist },
            uAxis: { value: new THREE.Vector3(0, 1, 0) },
            uNoiseAmp: { value: s.noise },
            uFlatten: { value: s.flatten ?? 1 },
            uPetals: { value: s.petals ?? 0 },
            uSeed: { value: neb.seed * 0.01 + i * 3.7 },
            uGrow: { value: 1 },
            uColA: { value: col(s.a) },
            uColB: { value: col(s.b) },
            uDensity: { value: s.density },
            uFil: { value: s.fil },
            uKnots: { value: s.knots },
            uFade: { value: 1 },
            uOctaves: { value: this.hero && opts.quality !== 'low' ? 3 : 2 },
            uRimBase: { value: s.rim },
          },
          vertexShader: SHELL_VERT,
          fragmentShader: SHELL_FRAG,
          forceSinglePass: true,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
        });
        const mesh = new THREE.Mesh(this.shellGeo!, mat);
        mesh.name = `NebulaShell${i}`;
        mesh.frustumCulled = false;
        mesh.renderOrder = 2;
        this.nebula.add(mesh);
        this.shells.push({ mesh, mat, delay: s.delay });
      });
      this.nebGlowMat = new THREE.ShaderMaterial({
        name: 'NebulaGlow',
        uniforms: {
          uSize: { value: neb.radius * 0.9 },
          uStarR: { value: 1 },
          uColor: { value: new THREE.Color(neb.inner).multiplyScalar(0.5) },
          uIntensity: { value: 0.5 },
          uProfile: { value: new THREE.Vector4(5, 0.7, 6, 0.35) },
          uMaxR: { value: neb.radius * 0.9 },
        },
        vertexShader: BILLBOARD_VERT,
        fragmentShader: GLOW_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      this.nebGlow = new THREE.Mesh(this.quad, this.nebGlowMat);
      this.nebGlow.frustumCulled = false;
      this.nebGlow.renderOrder = 1;
      this.nebula.add(this.nebGlow);
    }

    // Pulsar: rotating magnetosphere with beams and field lines, wind torus.
    const ps = render.pulsar;
    if (ps) {
      this.tilt.add(this.mag);
      this.mag.add(this.magAxis);
      this.magAxis.rotation.set(ps.magTilt * DEG, 0, 0);
      const len = ps.beamLen;
      const w0 = this.R * 0.9;
      const spread = ps.beamWidth;
      this.beamGeo = new THREE.CylinderGeometry((w0 + len * spread) * 2.6, w0 * 2.6, len, 20, 1, false);
      this.beamGeo.translate(0, len / 2, 0);
      this.beamMat = beamMaterial(this.uTime, len, spread, w0, new THREE.Color(ps.beamColor).multiplyScalar(1.4), 3.5, ps.packetPeriod ?? 0);
      this.fieldAmt = ps.fieldLines * 0.94;
      for (const sgn of [1, -1]) {
        const m = new THREE.Mesh(this.beamGeo, this.beamMat);
        m.name = 'PulsarBeam';
        m.frustumCulled = false;
        m.renderOrder = 5;
        if (sgn < 0) m.rotation.set(Math.PI, 0, 0);
        this.magAxis.add(m);
        this.beams.push(m);
      }
      this.lineMat = new THREE.ShaderMaterial({
        name: 'PulsarFieldLines',
        uniforms: { uTime: this.uTime, uWidth: { value: 0.031 }, uColor: { value: new THREE.Color(ps.fieldColor).multiplyScalar(1.3) }, uAmt: { value: this.fieldAmt } },
        vertexShader: LINE_VERT,
        fragmentShader: LINE_FRAG,
        forceSinglePass: true,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      this.lines = new THREE.Mesh(fieldLineGeometry(render.seed, ps.fieldLines > 0.5 ? 32 : 17, this.R, this.hero ? 88 : 32), this.lineMat);
      this.lines.name = 'PulsarFieldLines';
      this.lines.frustumCulled = false;
      this.lines.renderOrder = 4;
      this.magAxis.add(this.lines);
      if (ps.torus > 0) {
        this.torusMat = new THREE.ShaderMaterial({
          name: 'PulsarWindTorus',
          uniforms: {
            uTime: this.uTime,
            uWeatherNoise: weather,
            uSteps: { value: this.hero ? TORUS_STEPS[opts.quality] : 6 },
            uSeed: { value: (render.seed % 1000) * 0.157 },
            uBounds: { value: WIND_BOUNDS },
            uColor: { value: new THREE.Color(ps.torusColor).multiplyScalar(0.9) },
            uAmt: { value: ps.torus },
            uMaxR: { value: 1e3 },
          },
          vertexShader: BEAM_VERT,
          fragmentShader: TORUS_FRAG,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.BackSide,
        });
        const b = WIND_BOUNDS;
        this.torus = new THREE.Mesh(new THREE.BoxGeometry(2 * b.x, 2 * b.y, 2 * b.z), this.torusMat);
        this.torus.name = 'PulsarWindTorus';
        this.torus.frustumCulled = false;
        this.torus.renderOrder = 1;
        this.tilt.add(this.torus);
      }
    }

    // Bipolar jets along the spin (pulsar) or nebula (white dwarf) axis.
    if (render.jets > 0) {
      const len = render.pulsar ? 1.5 : (render.nebula?.radius ?? 1) * 1.45;
      this.jetGeo = new THREE.CylinderGeometry(0.12, 0.04, len, 16, 1, false);
      this.jetGeo.translate(0, len / 2, 0);
      this.jetMat = beamMaterial(this.uTime, len, 0.022, 0.008, new THREE.Color(render.jetColor).multiplyScalar(0.9), 1.6);
      const parent = render.nebula ? this.nebula : this.tilt;
      for (const sgn of [1, -1]) {
        const m = new THREE.Mesh(this.jetGeo, this.jetMat);
        m.name = 'StarJet';
        m.frustumCulled = false;
        m.renderOrder = 5;
        if (sgn < 0) m.rotation.set(Math.PI, 0, 0);
        parent.add(m);
        this.jets.push(m);
      }
    }

    // Binary star pair: barycentric dual photospheres + curved Roche-lobe plasma stream + circumbinary halo.
    const bin = render.binary;
    if (bin) {
      this.tilt.add(this.binOrbit);
      // Apply orbital phase in the inclined plane, keeping its normal fixed.
      this.binOrbit.rotation.set(0, bin.phase, bin.incl * DEG, 'XZY');
      const m1 = Math.pow(this.R, 2.5);
      const m2 = Math.pow(bin.r2, 2.5);
      const d1 = bin.sep * (m2 / (m1 + m2));
      const d2 = bin.sep - d1;
      this.binPrimary.position.set(d1, 0, 0);
      this.binSecondary.position.set(-d2, 0, 0);
      this.binOrbit.add(this.binPrimary, this.binSecondary);
      // Reparent primary photosphere, arcs and corona onto the primary barycentric node.
      this.binPrimary.add(this.spin, ...this.jets);
      this.binReach = Math.max(d1 + this.R * 1.25, d2 + bin.r2 * 1.25, bin.haloRing > 0 ? bin.sep * 1.18 : 0);

      // Secondary star photosphere & corona.
      const secExp = bin.kind2 === 'reddwarf' ? 0.74 : 0.88;
      this.binPhotoMat = new THREE.ShaderMaterial({
        name: 'BinarySecondaryPhoto',
        defines: { COMPACT: 0, GRAN: this.hero ? 1 : 0 },
        uniforms: {
          uTime: this.uTime,
          uRadius: { value: bin.r2 },
          ...photoRamp(bin.kind2, bin.colorTemp2, 1.65),
          uBright: { value: bin.brightness2 * secExp },
          uGranScale: { value: bin.kind2 === 'reddwarf' ? 28 : 34 },
          uGranAmt: { value: 0.28 },
          uLimbDark: { value: bin.kind2 === 'reddwarf' ? 0.74 : 0.65 },
          uFaculae: { value: 0.35 },
          uActivityBelt: { value: bin.kind2 === 'reddwarf' ? 0.65 : 0 },
          uSpots: { value: Array.from({ length: MAX_SPOTS }, () => new THREE.Vector4(0, 1, 0, 0.1)) },
          uSpotCount: { value: 0 },
          uFlare: { value: new THREE.Vector4(1, 0, 0, 0) },
          uSeedOff: { value: seedOff.clone().multiplyScalar(1.37).addScalar(9.4) },
          uHot: { value: 0 },
        },
        vertexShader: PHOTO_VERT,
        fragmentShader: PHOTO_FRAG,
      });
      const seg2 = this.hero ? [96, 60] : [40, 26];
      this.binPhoto = new THREE.Mesh(new THREE.SphereGeometry(1, seg2[0], seg2[1]), this.binPhotoMat);
      this.binPhoto.name = 'BinarySecondaryPhoto';
      this.binSecondary.add(this.binPhoto);
      const contact = bin.variant === 'contact_twins';
      this.photoMat.uniforms.uReflection.value.set(bin.coronaColor2);
      this.binPhotoMat.uniforms.uReflection.value.set(render.coronaColor);
      this.photoMat.uniforms.uTide.value.w = contact ? 0.135 : 0.012 + 0.033 * bin.stream;
      this.binPhotoMat.uniforms.uTide.value.w = contact ? 0.146 : 0.023 + 0.127 * bin.stream;

      this.binCoronaMat = new THREE.ShaderMaterial({
        name: 'BinarySecondaryCorona',
        uniforms: {
          uTime: this.uTime,
          uWeatherNoise: weather,
          uSize: { value: bin.r2 * 2.15 },
          uStarR: { value: bin.r2 },
          uColor: { value: new THREE.Color(bin.coronaColor2) },
          uIntensity: { value: 0.48 },
          uStreamers: { value: 0.35 },
          uSeed: { value: ((render.seed + 71) % 1000) * 0.137 },
          uMaxR: { value: 2.1 },
          uSpread: { value: 1 },
          uStreamerBend: { value: 0.45 },
          uWindShells: { value: 0 },
        },
        vertexShader: WIND_VERT,
        fragmentShader: WIND_FRAG,
        side: THREE.BackSide,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      this.binCorona = new THREE.Mesh(this.binPhoto.geometry, this.binCoronaMat);
      this.binCorona.name = 'BinarySecondaryCorona';
      this.binCorona.frustumCulled = false;
      this.binCorona.renderOrder = 3;
      this.binSecondary.add(this.binCorona);

      // Curved Roche-lobe mass-transfer plasma stream + impact hotspot.
      if (bin.stream > 0) {
        const p0 = new THREE.Vector3(-d2 + bin.r2 * 0.84, 0, 0);
        const p2 = new THREE.Vector3(d1 - this.R * 0.72, 0, this.R * 0.56);
        const p1 = new THREE.Vector3((p0.x + p2.x) * 0.5, 0.04, bin.sep * (bin.variant === 'contact_twins' ? 0.16 : 0.34));
        this.binStreamMat = new THREE.ShaderMaterial({
          name: 'BinaryRocheStream',
          uniforms: {
            uTime: this.uTime,
            uP0: { value: p0 },
            uWeatherNoise: weather,
            uP1: { value: p1 },
            uP2: { value: p2 },
            uWidth: { value: bin.variant === 'contact_twins' ? 0.15 : 0.095 },
            uGrow: { value: 1 },
            uColA: { value: new THREE.Color(bin.streamColor).multiplyScalar(1.23) },
            uColB: { value: new THREE.Color(render.coronaColor).lerp(WHITE, 0.15).multiplyScalar(1.52) },
            uAmt: { value: bin.stream * 1.15 },
          },
          vertexShader: STREAM_VERT,
          fragmentShader: STREAM_FRAG,
          forceSinglePass: true,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
        });
        this.binStream = new THREE.Mesh(streamGeometry(this.hero ? 11 : 5, this.hero ? 44 : 24), this.binStreamMat);
        this.binStream.name = 'BinaryRocheStream';
        this.binStream.frustumCulled = false;
        this.binStream.renderOrder = 4;
        this.binOrbit.add(this.binStream);

        this.binHotspotMat = new THREE.ShaderMaterial({
          name: 'BinaryHotspot',
          uniforms: {
            uSize: { value: this.R * 0.36 },
            uStarR: { value: this.R * 0.35 },
            uColor: { value: new THREE.Color('#fff0d8') },
            uIntensity: { value: bin.stream * 0.72 },
            uProfile: { value: new THREE.Vector4(4.8, 0.72, 6.4, 0.4) },
            uMaxR: { value: 2.5 },
          },
          vertexShader: BILLBOARD_VERT,
          fragmentShader: GLOW_FRAG,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        this.binHotspot = new THREE.Mesh(this.quad, this.binHotspotMat);
        // p2 is deliberately submerged to avoid a gap in the stream. The
        // luminous shock sits at the final intersection with the photosphere.
        this.binHotspot.name = 'BinaryShock';
        const hit = this.binHotspot.position;
        let lo = 0.5, hi = 1;
        for (let i = 0; i < 12; i++) {
          const t = (lo + hi) * 0.5;
          hit.copy(p0).multiplyScalar((1 - t) ** 2).addScaledVector(p1, 2 * t * (1 - t)).addScaledVector(p2, t * t);
          const length = hit.distanceTo(this.binPrimary.position);
          const facing = Math.max(0, (d1 - hit.x) / Math.max(0.001, length));
          const radius = this.R * (1 + this.photoMat.uniforms.uTide.value.w * facing ** 3);
          if (length > radius) lo = t;
          else hi = t;
        }
        hit.sub(this.binPrimary.position).multiplyScalar(1.016).add(this.binPrimary.position);
        this.binHotspot.frustumCulled = false;
        this.binHotspot.renderOrder = 5;
        this.binOrbit.add(this.binHotspot);
      }

      if (bin.haloRing > 0) {
        this.binHaloMat = new THREE.ShaderMaterial({
          name: 'BinaryHaloRing',
          uniforms: {
            uTime: this.uTime,
            uInner: { value: bin.sep * 0.62 },
            uOuter: { value: bin.sep * 1.24 },
            uWeatherNoise: weather,
            uOrbit: { value: new THREE.Vector3(d1 / bin.sep, bin.speed, bin.phase) },
            uCompanion: { value: new THREE.Color(bin.coronaColor2) },
            uColor: { value: new THREE.Color(bin.haloColor).multiplyScalar(0.82) },
            uAmt: { value: bin.haloRing * 0.85 },
            uMaxR: { value: 1e3 },
          },
          vertexShader: DISC_VERT,
          fragmentShader: BINARY_RING_FRAG,
          forceSinglePass: true,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
        });
        this.binHalo = new THREE.Mesh(discGeometry(this.hero ? 112 : 56), this.binHaloMat);
        this.binHalo.name = 'BinaryHaloRing';
        this.binHalo.frustumCulled = false;
        this.binHalo.renderOrder = 2;
        this.binOrbit.add(this.binHalo);
      }
    }

    blackbody(render.tempK, this.emissionOut.color);
    this.setContainment(null);
    this.buildAnchors();
    this.setReveal(1);
  }

  setScale(scale: number): void {
    this.body.scale.setScalar(scale);
  }

  setReveal(t: number): void {
    const r = clamp01(t);
    this.reveal = r;
    // The flow owns root.visible; the reveal only toggles the inner group.
    this.body.visible = r > 0.001;
    const R = this.R;
    const pu = this.photoMat.uniforms;
    // Dust collapse → ignition flash → the photosphere settles → the corona expands.
    const collapse = smooth(0.0, 0.32, r);
    const flash = Math.exp(-Math.pow((r - 0.34) / 0.045, 2));
    const grow = easeOutBack(smooth(0.3, 0.62, r));
    pu.uRadius.value = R * Math.max(0.03, 0.12 + 0.88 * grow);
    this.photo.visible = r > 0.3;
    pu.uHot.value = 1 - smooth(0.36, 0.72, r);
    pu.uGranAmt.value = this.render.granAmt * GRAN_CONTRAST[this.render.kind] * smooth(0.5, 0.85, r);
    const cu = this.coronaMat.uniforms;
    const corona = smooth(0.48, 0.95, r);
    this.coronaK = corona;
    cu.uSize.value = this.render.coronaSize * R * 1.05 * (0.35 + 0.65 * corona);
    this.corona.visible = r > 0.3;
    const bu = this.birthMat.uniforms;
    const dust = (0.25 + 0.95 * collapse) * (1 - smooth(0.33, 0.42, r));
    // The flash blooms brightly but stays compact (a full-screen white-out reads as a glitch).
    bu.uIntensity.value = dust * smooth(0.0, 0.06, r) + 1.9 * flash;
    bu.uSize.value = (1 - collapse) * 2.4 + 0.45 + 0.5 * flash;
    (bu.uColor.value as THREE.Color).copy(DUST_COLOR).lerp(this.color.setRGB(1, 0.96, 0.92), Math.min(1, collapse * 0.6 + flash));
    bu.uMaxR.value = 1e3;
    // Heroes keep the (then zero-area) birth quad drawable so a prewarm at reveal 1 compiles it.
    this.birth.visible = this.hero || bu.uIntensity.value > 0;
    if (this.arcMat) {
      this.arcMat.uniforms.uGrow.value = smooth(0.7, 1.0, r);
      this.arcs!.visible = r > 0.7;
      if (this.chromosphere) this.chromosphere.mesh.visible = r > 0.7;
    }
    this.field?.setReveal(smooth(.48,.94,r));
    this.flareK = smooth(0.9, 1.0, r);
    this.compGrow = smooth(0.7, 0.92, r);
    if (this.comp) this.compGroup.visible = this.compGrow > 0.001;
    for (let i = 0; i < this.shells.length; i++) {
      const s = this.shells[i];
      const a = 0.3 + s.delay;
      s.mat.uniforms.uGrow.value = 0.12 + 0.88 * easeOutCubic(smooth(a, 0.95, r));
      s.mat.uniforms.uFade.value = smooth(a + 0.02, a + 0.3, r) * (i === 0 ? 1 + 2 * flash : 1);
    }
    if (this.nebGlowMat) this.nebGlowMat.uniforms.uIntensity.value = 0.5 * smooth(0.35, 0.7, r);
    this.beamK = smooth(0.55, 0.85, r);
    if (this.lineMat) this.lineMat.uniforms.uAmt.value = this.fieldAmt * smooth(0.45, 0.8, r);
    if (this.torusMat) this.torusMat.uniforms.uAmt.value = this.render.pulsar!.torus * smooth(0.7, 1.0, r);
    if (this.jetMat) this.jetMat.uniforms.uAmt.value = 1.0 * smooth(0.75, 1.0, r);
    this.mag.visible = r > 0.45;
    const bin = this.render.binary;
    if (bin && this.binPhotoMat && this.binCoronaMat) {
      const g2 = easeOutBack(smooth(0.32, 0.66, r));
      this.binPhotoMat.uniforms.uRadius.value = bin.r2 * Math.max(0.03, 0.12 + 0.88 * g2);
      this.binPhotoMat.uniforms.uHot.value = 1 - smooth(0.38, 0.74, r);
      this.binPhoto!.visible = r > 0.32;
      this.binCoronaMat.uniforms.uIntensity.value = 0.48 * corona;
      this.binCorona!.visible = r > 0.32;
      if (this.binStreamMat) {
        const sg = smooth(0.56, 0.90, r);
        this.binStreamMat.uniforms.uGrow.value = sg;
        this.binStreamMat.uniforms.uAmt.value = bin.stream * 1.15 * smooth(0.56, 0.78, r);
        this.binStream!.visible = sg > 0.001;
      }
      if (this.binHotspotMat) {
        this.binHotspotMat.uniforms.uIntensity.value = bin.stream * 0.72 * smooth(0.76, 0.96, r);
        this.binHotspot!.visible = r > 0.74;
      }
      if (this.binHaloMat) {
        this.binHaloMat.uniforms.uAmt.value = bin.haloRing * 0.85 * smooth(0.62, 0.96, r);
      }
    }
  }

  private coronaK = 1;
  private fieldAmt = 1;

  /**
   * Keep the corona, plasma arcs and flares, the nebula, beams, jets and the companion inside a
   * glass orb of `radius` body units. A smooth, pure function of the radius (null = free).
   */
  setContainment(radius: number | null): void {
    this.containment = radius !== null && radius > 0 ? radius : null;
    const lim = this.containment ?? 1e3;
    const R = this.R;
    const r = this.render;
    this.coronaMat.uniforms.uMaxR.value = softCap(r.coronaSize, lim / R, 0.2);
    // Arcs and flare loops: apex heights (in star radii above the photosphere) ease under the glass.
    this.field?.setLimit(lim*.925);
    if (this.arcMat) this.arcMat.uniforms.uMaxH.value = Math.max((lim * 0.9) / R - 1, 0.02);
    if (r.nebula) {
      this.nebScale = softCap(this.nebMaxR, lim * 0.95, 0.1) / this.nebMaxR;
      this.nebula.scale.setScalar(this.nebScale);
    }
    if (this.beamMat) this.beamMat.uniforms.uMaxR.value = lim * 0.96;
    if (this.jetMat) this.jetMat.uniforms.uMaxR.value = (lim * 0.96) / (r.nebula ? this.nebScale : 1);
    if (this.torusMat) this.torusMat.uniforms.uMaxR.value = lim * 0.96;
    if (r.binary) {
      this.binScale = softCap(this.binReach, lim * 0.93, 0.12) / Math.max(this.binReach, 1e-4);
      this.binOrbit.scale.setScalar(this.binScale);
      if (this.binCoronaMat) this.binCoronaMat.uniforms.uMaxR.value = softCap(2.1, (lim / Math.max(this.binScale, 0.1)) / r.binary.r2, 0.2);
      if (this.binHaloMat) this.binHaloMat.uniforms.uMaxR.value = (lim * 0.95) / Math.max(this.binScale, 0.1);
    }
    // Companion: the gap between it and the star closes first, then it shrinks (to 30 %).
    const cm = r.companion;
    if (cm) {
      this.compOrbit = cm.orbit;
      this.compSize = cm.size;
      const inner = R * 1.1;
      const limit = Math.max(lim * 0.93, inner + 0.02);
      if (cm.orbit + cm.size > limit) {
        const avail = limit - inner;
        const gap = Math.max(0, cm.orbit - cm.size - inner);
        const kg = clamp01((avail - 2 * cm.size) / Math.max(gap, 1e-6));
        this.compSize = cm.size * Math.max(0.3, Math.min(1, avail / (2 * cm.size)));
        this.compOrbit = Math.min(inner + gap * kg + this.compSize, limit - this.compSize);
      }
    }
  }

  setSunDirection(_dir: THREE.Vector3): void {
    // Stars are their own light.
  }

  setQuality(level: QualityLevel): void {
    this.chromosphere?.setQuality(level);
    this.field?.setQuality(level);
    for (const { mat } of this.shells) mat.uniforms.uOctaves.value = this.hero && level !== 'low' ? 3 : 2;
    if (this.torusMat && this.hero) this.torusMat.uniforms.uSteps.value = TORUS_STEPS[level];
  }

  update(time: number, _dt: number, camera: THREE.PerspectiveCamera): void {
    const r = this.render;
    this.uTime.value = time;
    this.field?.update(time);
    this.spin.rotation.y = (r.seed % 628) / 100 + time * r.spin;
    if (r.binary) {
      this.binOrbit.rotation.y = r.binary.phase + time * r.binary.speed;
      if (this.binPhoto && this.binCorona) {
        this.binPhoto.rotation.y = this.binCorona.rotation.y = -time * r.binary.speed * 1.4;
        const spin = this.spin.rotation.y;
        const a = this.photoMat.uniforms.uTide.value as THREE.Vector4;
        const b = this.binPhotoMat!.uniforms.uTide.value as THREE.Vector4;
        a.set(-Math.cos(spin), 0, -Math.sin(spin), a.w);
        b.set(Math.cos(this.binPhoto.rotation.y), 0, Math.sin(this.binPhoto.rotation.y), b.w);
        if (this.binHotspot) {
          const v = this.tmpV.copy(this.binHotspot.position).sub(this.binPrimary.position).normalize();
          v.applyQuaternion(this.tmpQ.copy(this.spin.quaternion).invert());
          this.photoMat.uniforms.uImpact.value.set(v.x, v.y, v.z, r.binary.stream * this.flareK);
        }
      }
    }
    this.root.updateMatrixWorld(true);
    this.center.setFromMatrixPosition(this.body.matrixWorld);

    let flare = 0;
    if (r.flares > 0 && this.arcMat) flare = this.updateFlare(time, camera);
    this.coronaMat.uniforms.uIntensity.value = this.coronaBase * this.coronaK * (1 + 0.5 * flare);

    if (r.companion && this.comp && this.compGlow && this.compMat && this.compGlowMat) {
      const cm = r.companion;
      const orbit = this.compOrbit;
      const a = cm.phase + time * cm.speed;
      const s = this.compSize * Math.max(0.02, this.compGrow);
      this.comp.position.set(Math.cos(a) * orbit, 0, Math.sin(a) * orbit);
      this.comp.scale.setScalar(s);
      this.compGlow.position.copy(this.comp.position);
      this.compMat.uniforms.uHot.value = 1 - this.compGrow;
      this.compGlowMat.uniforms.uIntensity.value = 0.55 * this.compGrow + 2.5 * this.compGrow * (1 - this.compGrow);
    }

    if (r.pulsar || r.kind === 'whitedwarf') {
      const compact = this.photoMat.uniforms.uCompact.value as THREE.Vector4;
      const angular = this.R * this.tmpV.setFromMatrixScale(this.body.matrixWorld).x /
        Math.max(1e-4, camera.position.distanceTo(this.center));
      // Resolve compact stars by their diameter on screen. Keep a little
      // of the bright core and lighthouse pulse in a medium telephoto shot.
      const diameter = angular * camera.projectionMatrix.elements[5];
      compact.w = smooth(.045, .155, diameter) * (.91 + .09 * smooth(.16, .49, diameter));
      this.coronaMat.uniforms.uIntensity.value *= 1-.76*compact.w;
    }

    if (r.pulsar && this.beamMat) {
      const ps = r.pulsar;
      this.mag.rotation.y = (time / ps.period) * Math.PI * 2;
      this.mag.updateMatrixWorld(true);
      // Lighthouse: a flash whenever a beam sweeps across the camera.
      this.tmpV.set(0, 1, 0).transformDirection(this.magAxis.matrixWorld);
      this.tmpV2.copy(camera.position).sub(this.center).normalize();
      const compact = this.photoMat.uniforms.uCompact.value as THREE.Vector4;
      compact.set(this.tmpV.x,this.tmpV.y,this.tmpV.z,compact.w);
      const c = this.tmpV.dot(this.tmpV2);
      const pulse = Math.pow(Math.abs(c), 60);
      this.beamMat.uniforms.uAmt.value = 1.1 * this.beamK;
      this.coronaMat.uniforms.uIntensity.value *= 1 + 2.5 * pulse * this.beamK;
      this.photoMat.uniforms.uBright.value = r.brightness * PHOTO_EXPOSURE[r.kind] * (1 + 0.8 * pulse * this.beamK);
    }
  }

  /** Periodic flares, deterministic in time and seed; each one erupts near the visible limb. */
  private updateFlare(time: number, camera: THREE.PerspectiveCamera): number {
    const r = this.render;
    const period = 16 - 8 * r.flares;
    const t = time + (r.seed % 97) * 0.31;
    const cycle = Math.floor(t / period);
    const age = t - cycle * period;
    const dur = 4.5;
    let env = 0;
    if (age < dur) env = smooth(0, 0.25, age) * Math.exp(-Math.max(age - 0.25, 0) / 1.3);
    env *= this.flareK;
    this.chromosphere?.setEruption(this.flareK > 0.05 ? age / dur : -1);
    if (cycle !== this.flareCycle) {
      this.flareCycle = cycle;
      const base = mixSeed(r.seed, cycle + 0x71a);
      // Camera direction in the rotating surface frame, swung towards the limb.
      this.spin.getWorldQuaternion(this.tmpQ).invert();
      this.tmpV.copy(camera.position).sub(this.tmpV2.setFromMatrixPosition(this.spin.matrixWorld)).applyQuaternion(this.tmpQ).normalize();
      this.camLocal.copy(this.tmpV);
      const lon = Math.atan2(this.tmpV.z, this.tmpV.x) + (hash01(base, 1) < 0.5 ? 1 : -1) * (1.0 + 0.25 * hash01(base, 2));
      const lat = (-35 + 70 * hash01(base, 3)) * DEG;
      this.flareDir.set(Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon));
      const u = this.arcMat!.uniforms;
      const A = (u.uArcA.value as THREE.Vector4[])[FLARE_ARC];
      const B = (u.uArcB.value as THREE.Vector4[])[FLARE_ARC];
      // Footpoints across the line of sight, so the loop shows its arch (edge-on it read as a comb).
      const ang = (hash01(base, 4) - 0.5) * 0.7;
      this.tmpV.crossVectors(this.flareDir, this.camLocal);
      if (this.tmpV.lengthSq() < 1e-8) this.tmpV.set(-this.flareDir.z, 0, this.flareDir.x);
      this.tmpV.normalize();
      this.tmpV2.crossVectors(this.flareDir, this.tmpV);
      this.tmpV.multiplyScalar(Math.cos(ang)).addScaledVector(this.tmpV2, Math.sin(ang));
      const span = 0.1 + 0.06 * hash01(base, 5);
      const a = this.tmpV2.copy(this.flareDir).addScaledVector(this.tmpV, -span / 2).normalize();
      A.set(a.x, a.y, a.z, 0.05);
      const b = this.tmpV2.copy(this.flareDir).addScaledVector(this.tmpV, span / 2).normalize();
      B.set(b.x, b.y, b.z, 0.022);
    }
    const u = this.arcMat!.uniforms;
    (u.uArcA.value as THREE.Vector4[])[FLARE_ARC].w = 0.05 + 0.5 * smooth(0, dur, age);
    (u.uArcC.value as THREE.Vector4[])[FLARE_ARC].set(0.98 * env, 2, 0, 0);
    const fl = this.photoMat.uniforms.uFlare.value as THREE.Vector4;
    fl.set(this.flareDir.x, this.flareDir.y, this.flareDir.z, env);
    return env;
  }

  atmosphere(): AtmosphereSource | null {
    return null;
  }

  emission(): BodyEmission | null {
    this.emissionOut.intensity = EMISSION[this.render.kind] * smooth(0.3, 0.7, this.reveal);
    return this.emissionOut;
  }

  private buildAnchors(): void {
    const r = this.render;
    const R = this.R;
    const add = (topic: AnchorTopic, frame: AnchorDef['frame'], local: THREE.Vector3, trait?: string) =>
      this.anchorDefs.push({ anchor: { topic, position: [0, 0, 0], trait }, frame, local });
    const has = (t: string) => this.traits.includes(t);
    add('scale', 'body', new THREE.Vector3(0, 0.3, 0.95).multiplyScalar(R));
    add('energy', 'body', new THREE.Vector3(0.35, -0.2, 0.91).multiplyScalar(R * 1.01));
    if (has('starspots') && r.spots.length) add('trait', 'spin', dirOf(r.spots[0].lat, r.spots[0].lon, new THREE.Vector3()).multiplyScalar(R * 1.01), 'starspots');
    if (has('prominence') && r.arcs.length) {
      const a = r.arcs.find((x) => x.kind === 0) ?? r.arcs[0];
      add('trait', 'spin', dirOf(a.lat, a.lon, new THREE.Vector3()).multiplyScalar(R * (1 + a.height)), 'prominence');
    }
    if (this.field && r.magnetar) {
      const axis = this.field.axis, line = new THREE.Vector3(axis.y,-axis.x,0);
      const phi = r.magnetar.phase, h = r.magnetar.height;
      const apex = line.multiplyScalar(Math.cos(phi)*h);
      apex.z = Math.sin(phi)*h;
      add('trait','spin',apex,'flux_rope');
      if (has('multipole')) add('trait','spin',this.field.cross.clone().multiplyScalar(R),'multipole');
      if (has('starquake')) add('trait','spin',axis.clone().multiplyScalar(R),'starquake');
      if (has('twisted_field')) add('trait','spin',apex.clone().multiplyScalar(-.83),'twisted_field');
      if (has('magstorm')) add('trait','spin',axis.clone().multiplyScalar(-R),'magstorm');
    } else if (has('magstorm')) add('trait', r.pulsar ? 'tilt' : 'spin', r.pulsar ? new THREE.Vector3(0.35, 0.3, 0.2) : dirOf(r.arcs[r.arcs.length - 1]?.lat ?? 20, r.arcs[r.arcs.length - 1]?.lon ?? 0, new THREE.Vector3()).multiplyScalar(R * 1.08), 'magstorm');
    if (has('flare')) add('trait', 'flare', new THREE.Vector3(), 'flare');
    if (has('streamers')) add('trait', 'body', new THREE.Vector3(0.9, 0.95, 0.2).multiplyScalar(R), 'streamers');
    if (has('companion')) add('trait', 'companion', new THREE.Vector3(), 'companion');
    if (r.nebula) {
      add('trait', 'nebula', new THREE.Vector3(0, r.nebula.radius * (1 + 0.5 * r.nebula.lobes), 0), has('bipolar') ? 'bipolar' : 'nebula');
      if (has('knots')) add('trait', 'nebula', new THREE.Vector3(r.nebula.radius * 0.6, 0, 0.2), 'knots');
    }
    if (has('jets')) add('trait', r.nebula ? 'nebula' : 'tilt', new THREE.Vector3(0, r.pulsar ? 1.0 : 1.2, 0), 'jets');
    if (has('windtorus')) add('trait', 'tilt', new THREE.Vector3(0.6, 0, 0.6), 'windtorus');
    if (has('roche_stream') && r.binary) add('trait', 'binary', new THREE.Vector3(0, 0.10, 0.22), 'roche_stream');
    for (const d of this.anchorDefs) this.anchorList.push(d.anchor);
  }

  anchors(): BodyAnchor[] {
    this.root.updateMatrixWorld(true);
    for (const d of this.anchorDefs) {
      const v = this.tmpV;
      switch (d.frame) {
        case 'companion':
          if (this.comp) this.comp.getWorldPosition(v);
          break;
        case 'flare':
          v.copy(this.flareDir).multiplyScalar(this.R * 1.02).applyMatrix4(this.spin.matrixWorld);
          break;
        default: {
          const node = d.frame === 'spin' ? this.spin : d.frame === 'tilt' ? this.tilt : d.frame === 'nebula' ? this.nebula : d.frame === 'binary' ? this.binOrbit : this.body;
          v.copy(d.local).applyMatrix4(node.matrixWorld);
        }
      }
      this.root.worldToLocal(v);
      d.anchor.position[0] = v.x;
      d.anchor.position[1] = v.y;
      d.anchor.position[2] = v.z;
    }
    return this.anchorList;
  }

  dispose(): void {
    this.root.removeFromParent();
    this.photo.geometry.dispose();
    this.photoMat.dispose();
    this.quad.dispose();
    this.coronaMat.dispose();
    this.birthMat.dispose();
    this.arcs?.geometry.dispose();
    this.arcMat?.dispose();
    this.chromosphere?.dispose();
    this.field?.dispose();
    this.comp?.geometry.dispose();
    this.compMat?.dispose();
    this.compGlowMat?.dispose();
    this.shellGeo?.dispose();
    for (const s of this.shells) s.mat.dispose();
    this.nebGlowMat?.dispose();
    this.beamGeo?.dispose();
    this.beamMat?.dispose();
    this.lines?.geometry.dispose();
    this.lineMat?.dispose();
    this.torus?.geometry.dispose();
    this.torusMat?.dispose();
    this.jetGeo?.dispose();
    this.jetMat?.dispose();
    this.binPhoto?.geometry.dispose();
    this.binPhotoMat?.dispose();
    this.binCoronaMat?.dispose();
    this.binStream?.geometry.dispose();
    this.binStreamMat?.dispose();
    this.binHotspotMat?.dispose();
    this.binHalo?.geometry.dispose();
    this.binHaloMat?.dispose();
  }
}

/** Multi-strand ribbon geometry for the binary Roche-lobe mass-transfer plasma stream. */
function streamGeometry(strands: number, segments: number): THREE.BufferGeometry {
  const s: number[] = [];
  const side: number[] = [];
  const strand: number[] = [];
  const index: number[] = [];
  let base = 0;
  for (let k = 0; k < strands; k++) {
    const st = strands > 1 ? -1 + (2 * k) / (strands - 1) : 0;
    for (let j = 0; j <= segments; j++) {
      for (const sg of [-1, 1]) {
        s.push(j / segments);
        side.push(sg);
        strand.push(st);
      }
    }
    for (let j = 0; j < segments; j++) {
      const a = base + j * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    base += (segments + 1) * 2;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(s.length * 3), 3));
  g.setAttribute('aS', new THREE.Float32BufferAttribute(s, 1));
  g.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 1));
  g.setAttribute('aStrand', new THREE.Float32BufferAttribute(strand, 1));
  g.setIndex(index);
  return g;
}

function beamMaterial(time: { value: number }, len: number, spread: number, w0: number, color: THREE.Color, flow: number, packetPeriod = 0): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'StarBeam',
    uniforms: {
      uTime: time,
      uWeatherNoise: { value: acquireNoise3D() },
      uLen: { value: len },
      uSpread: { value: spread },
      uW0: { value: w0 },
      uColor: { value: color },
      uAmt: { value: 1 },
      uFlow: { value: flow },
      uPacketPeriod: { value: packetPeriod },
      uMaxR: { value: 1e3 },
    },
    vertexShader: BEAM_VERT,
    fragmentShader: BEAM_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

/** Ribbons for every arc strand: (s along, side) with the arc index, strand offset and a seed. */
function arcGeometry(strands: number[], seed: number, segments: number): THREE.BufferGeometry {
  const s: number[] = [];
  const side: number[] = [];
  const arc: number[] = [];
  const index: number[] = [];
  const rng = new Rng(mixSeed(seed, 0xa4c));
  let base = 0;
  strands.forEach((count, i) => {
    for (let k = 0; k < count; k++) {
      const off = count > 1 ? -1 + (2 * k) / (count - 1) + rng.range(-0.15, 0.15) : 0;
      const sd = rng.next();
      for (let j = 0; j <= segments; j++) {
        for (const sg of [-1, 1]) {
          s.push(j / segments);
          side.push(sg);
          arc.push(i, off, sd);
        }
      }
      for (let j = 0; j < segments; j++) {
        const a = base + j * 2;
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
      base += (segments + 1) * 2;
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(s.length * 3), 3));
  g.setAttribute('aS', new THREE.Float32BufferAttribute(s, 1));
  g.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 1));
  g.setAttribute('aArc', new THREE.Float32BufferAttribute(arc, 3));
  g.setIndex(index);
  return g;
}

/** Closed dipole field lines r = L·sin²θ around the magnetic (+y) axis. */
function fieldLineGeometry(seed: number, count: number, rStar: number, segments: number): THREE.BufferGeometry {
  const rng = new Rng(mixSeed(seed, 0xf1e1d));
  const pos: number[] = [];
  const tan: number[] = [];
  const side: number[] = [];
  const sArr: number[] = [];
  const seedArr: number[] = [];
  const index: number[] = [];
  let base = 0;
  for (let k = 0; k < count; k++) {
    const L = 0.28 + 0.8 * Math.pow((k + 0.5) / count, 0.8) + rng.range(-0.04, 0.04);
    const phi = k * 2.39996 + rng.range(-0.2, 0.2);
    const th0 = Math.asin(Math.sqrt(Math.min(1, (rStar * 1.02) / L)));
    const sd = rng.next();
    for (let j = 0; j <= segments; j++) {
      const th = th0 + ((Math.PI - 2 * th0) * j) / segments;
      const st = Math.sin(th);
      const ct = Math.cos(th);
      const r = L * st * st;
      const dr = 2 * L * st * ct;
      const px = r * st;
      const py = r * ct;
      const tx = dr * st + r * ct;
      const ty = dr * ct - r * st;
      for (const sg of [-1, 1]) {
        pos.push(px * Math.cos(phi), py, px * Math.sin(phi));
        tan.push(tx * Math.cos(phi), ty, tx * Math.sin(phi));
        side.push(sg);
        sArr.push(j / segments);
        seedArr.push(sd);
      }
    }
    for (let j = 0; j < segments; j++) {
      const a = base + j * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    base += (segments + 1) * 2;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aTangent', new THREE.Float32BufferAttribute(tan, 3));
  g.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 1));
  g.setAttribute('aS', new THREE.Float32BufferAttribute(sArr, 1));
  g.setAttribute('aSeed', new THREE.Float32BufferAttribute(seedArr, 1));
  g.setIndex(index);
  return g;
}

/** Annulus with per-vertex (t, angle); radii are applied in the vertex shader. */
function discGeometry(segments: number): THREE.BufferGeometry {
  const count = (segments + 1) * 2;
  const t = new Float32Array(count);
  const angle = new Float32Array(count);
  for (let i = 0; i <= segments; i++) {
    for (let k = 0; k < 2; k++) {
      t[i * 2 + k] = k;
      angle[i * 2 + k] = (i / segments) * Math.PI * 2;
    }
  }
  const index: number[] = [];
  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  g.setAttribute('aT', new THREE.BufferAttribute(t, 1));
  g.setAttribute('aAngle', new THREE.BufferAttribute(angle, 1));
  g.setIndex(index);
  return g;
}
