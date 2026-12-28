import * as THREE from 'three';
import { Discharges } from './Discharges';
import { reducedMotion } from '../../ui/motion';
import { RingSwarm } from '../../render/RingSwarm';
import { createRingGeometry, RING_BLEND } from '../../render/materials/rings';
import { acquireNoise3D } from '../../render/noise3d';
import { createAuroraGeometry, createAuroraMaterial } from '../../render/materials/aurora';
import { acquireCellular } from '../../render/cellular';
import { MIE_HEIGHT, RAYLEIGH_HEIGHT } from '../../render/opticalDepth';
import type { ViewOptions } from '../../cosmos/archetypes';
import type { QualityLevel } from '../../render/quality';
import type { AtmosphereSource, BodyAnchor, BodyEmission, BodyView, AnchorTopic } from '../BodyView';
import { BAND_TEX, RING_TEX, buildBandProfile, buildRingProfile, giantExtent, type GiantRender } from './params';
import {
  GLOW_FRAG,
  GLOW_VERT,
  MAX_MOONS,
  MAX_STORMS,
  MOON_FRAG,
  MOON_VERT,
  PLANET_FRAG,
  PLANET_VERT,
  RING_FRAG,
  RING_VERT,
  TAIL_FRAG,
  TAIL_VERT,
} from './shaders';

const DEG = Math.PI / 180;
const OCTAVES: Record<QualityLevel, number> = { low: 3, medium: 4, high: 5 };
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

function lin(hex: string): THREE.Color {
  return new THREE.Color(hex);
}

interface AnchorDef {
  anchor: BodyAnchor;
  frame: 'spin' | 'tilt' | 'body' | 'storm' | 'arc' | 'moon' | 'night' | 'tail' | 'hot';
  local: THREE.Vector3;
}

/**
 * A banded gas or ice giant: flowing cloud bands with vortices, optional rings, moons, aurora,
 * lightning, a thermal night side and an escaping-atmosphere tail.
 */
export class GiantView implements BodyView {
  readonly family = 'giant' as const;
  readonly root = new THREE.Group();
  readonly ready: Promise<void> = Promise.resolve();
  readonly extent: number;
  readonly render: GiantRender;
  private readonly traits: readonly string[];

  /** Scaled by setScale; everything else hangs below it. */
  private readonly body = new THREE.Group();
  private readonly tilt = new THREE.Group();
  private readonly spin = new THREE.Group();
  private readonly hero: boolean;

  private readonly sunDir = new THREE.Vector3(0.62, 0.3, 0.72).normalize();
  private readonly sunColor = new THREE.Color(1.0, 0.96, 0.9).multiplyScalar(1.8);
  private readonly center = new THREE.Vector3();
  private readonly uTime = { value: 0 };
  private readonly uScale = { value: 1 };

  private readonly arcs?: Discharges;
  private readonly planet: THREE.Mesh;
  private readonly planetMat: THREE.ShaderMaterial;
  private readonly bandTex: THREE.DataTexture;
  private readonly windTex: THREE.DataTexture;
  private readonly windProfile: Uint8Array;
  private readonly ringTex: THREE.DataTexture | null = null;
  private readonly ring: THREE.Mesh | null = null;
  private readonly ringMat: THREE.ShaderMaterial | null = null;
  private readonly rubble: RingSwarm | null = null;
  private readonly moons: THREE.InstancedMesh | null = null;
  private readonly moonMat: THREE.ShaderMaterial | null = null;
  private readonly moonInfo: THREE.InstancedBufferAttribute | null = null;
  private readonly aurora: THREE.Mesh | null = null;
  private readonly auroraMat: THREE.ShaderMaterial | null = null;
  private readonly tail: THREE.Mesh | null = null;
  private readonly tailMat: THREE.ShaderMaterial | null = null;
  private readonly glow: THREE.Mesh;
  private readonly glowMat: THREE.ShaderMaterial;

  private reveal = 1;
  private containment: number | null = null;
  // Reveal-derived state (pure functions of reveal).
  private spinUp = 0;
  /** Spin phase chosen so the main storm faces the viewer a few seconds after the first frame. */
  private spinPhase = 0;
  private t0 = -1;
  private moonGrow: number[] = [];
  private atmoK = 1;
  private atmoThick = 0;

  private readonly stormBase: { lat: number; lon: number; drift: number; size: number }[] = [];
  private readonly festoonWind: number;
  private readonly atmo: AtmosphereSource;
  private readonly betaR0 = new THREE.Vector3();
  private readonly betaM0 = new THREE.Vector3();
  private readonly atmoHeight: number;
  /** Moon orbit radii and sizes for the current containment (see layoutMoons). */
  private readonly moonR: number[] = [];
  private readonly moonS: number[] = [];
  private readonly emissionOut: BodyEmission = { color: new THREE.Color(), intensity: 0 };
  private readonly anchorDefs: AnchorDef[] = [];
  private readonly anchorList: BodyAnchor[] = [];

  private readonly tmpV = new THREE.Vector3();
  private readonly tmpV2 = new THREE.Vector3();
  private readonly tmpQ = new THREE.Quaternion();
  private readonly tmpQ2 = new THREE.Quaternion();
  private readonly tmpM = new THREE.Matrix4();
  private readonly tmpS = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor(render: GiantRender, traits: readonly string[], opts: ViewOptions) {
    this.render = render;
    this.traits = traits;
    this.hero = opts.role === 'hero';
    this.extent = giantExtent(render);
    this.root.name = `Giant:${render.kind}`;
    this.root.add(this.body);
    this.body.add(this.tilt);
    this.tilt.add(this.spin);
    this.tilt.quaternion.setFromEuler(new THREE.Euler(render.tilt * DEG, render.tiltAz * DEG, 0, 'YXZ'));
    const octaves = this.hero ? OCTAVES[opts.quality] : OCTAVES.low;

    // Latitude profiles.
    const prof = buildBandProfile(render);
    this.windProfile = prof.wind;
    this.bandTex = new THREE.DataTexture(prof.color, BAND_TEX, 1);
    this.bandTex.colorSpace = THREE.SRGBColorSpace;
    this.bandTex.magFilter = THREE.LinearFilter;
    this.bandTex.minFilter = THREE.LinearMipmapLinearFilter;
    this.bandTex.generateMipmaps = true;
    this.bandTex.wrapS = this.bandTex.wrapT = THREE.ClampToEdgeWrapping;
    this.bandTex.needsUpdate = true;
    this.windTex = new THREE.DataTexture(prof.wind, BAND_TEX, 1);
    this.windTex.magFilter = this.windTex.minFilter = THREE.LinearFilter;
    this.windTex.wrapS = this.windTex.wrapT = THREE.ClampToEdgeWrapping;
    this.windTex.needsUpdate = true;
    this.festoonWind = this.windAt(prof.festoonLat) * render.wind;

    const shared = {
      uWeatherNoise: { value: acquireNoise3D() },
      uTime: this.uTime,
      uSunDir: { value: this.sunDir },
      uSunColor: { value: this.sunColor },
      uCenter: { value: this.center },
      uScale: this.uScale,
    };

    // Storms.
    const storms = [...render.storms, ...(render.companionClouds ?? [])].slice(0, MAX_STORMS);
    const stormPos = Array.from({ length: MAX_STORMS }, () => new THREE.Vector4(0, 1, 0, 0.1));
    const stormB = Array.from({ length: MAX_STORMS }, () => new THREE.Vector4(1, 0, 0, 0));
    const stormCol = Array.from({ length: MAX_STORMS }, () => new THREE.Color());
    storms.forEach((s, i) => {
      this.stormBase.push({ lat: s.lat * DEG, lon: s.lon * DEG, drift: s.drift, size: s.size });
      stormB[i].set(s.aspect, s.twist, s.kind, 1);
      stormCol[i].copy(lin(s.color));
    });
    if (render.hexagon > 0) {
      // A polar vortex sits inside the hexagon.
      const i = storms.length;
      if (i < MAX_STORMS) {
        this.stormBase.push({ lat: 89.5 * DEG, lon: 0, drift: 0, size: 0.07 });
        stormB[i].set(1, 3.2, 0, 0.55);
        stormCol[i].copy(lin(render.polar)).multiplyScalar(0.75);
      }
    }

    // Moons and the planet's shadows.
    const moonVecs = Array.from({ length: MAX_MOONS }, () => new THREE.Vector4());

    const rings = render.rings;
    const ringOn = rings ? 1 : 0;
    if (rings) {
      this.ringTex = new THREE.DataTexture(buildRingProfile(rings), RING_TEX, 1);
      this.ringTex.colorSpace = THREE.SRGBColorSpace;
      this.ringTex.magFilter = THREE.LinearFilter;
      this.ringTex.minFilter = THREE.LinearMipmapLinearFilter;
      this.ringTex.generateMipmaps = true;
      this.ringTex.wrapS = this.ringTex.wrapT = THREE.ClampToEdgeWrapping;
      this.ringTex.needsUpdate = true;
    }

    this.planetMat = new THREE.ShaderMaterial({
      name: 'GiantPlanet',
      defines: { OCTAVES: octaves },
      uniforms: {
        ...shared,
        uRadius: { value: 1 },
        uCells: { value: acquireCellular() },
        uToLocal: { value: new THREE.Matrix3() },
        uBandTex: { value: this.bandTex },
        uWindTex: { value: this.windTex },
        uWind: { value: render.wind },
        uPeriod: { value: 18 },
        uTurb: { value: render.turbulence },
        uWarp: { value: render.warp },
        uStretch: { value: render.stretch },
        uNoiseScale: { value: render.scale },
        uDetail: { value: render.detail },
        uDetailBoost: { value: 0 },
        uSeedOff: { value: new THREE.Vector3(((render.seed % 997) / 997) * 40 - 20, ((render.seed % 389) / 389) * 40 - 20, ((render.seed % 151) / 151) * 40 - 20) },
        uBandAmt: { value: 1 },
        uFlowOffset: { value: 0 },
        uStormAmt: { value: 1 },
        uStormSpin: { value: 0 },
        uGlow: { value: 0 },
        uGlowColor: { value: lin(render.glow).multiplyScalar(1.6) },
        uStorms: { value: stormPos },
        uStormB: { value: stormB },
        uStormCol: { value: stormCol },
        uStormCount: { value: Math.min(MAX_STORMS, this.stormBase.length) },
        uFestoon: { value: render.festoons },
        uFestoonLat: { value: prof.festoonLat * DEG },
        uFestoonShift: { value: 0 },
        uFestoonCol: { value: lin(render.festoonColor) },
        uCirrus: { value: render.cirrus },
        uCirrusCol: { value: lin(render.kind === 'icegiant' ? '#f4fbff' : render.festoonColor) },
        uHex: { value: render.hexagon },
        uHexRot: { value: 0 },
        uHexCol: { value: lin(render.hexColor) },
        uOvals: { value: 0 },
        uAuroraTint: { value: lin(render.auroraA) },
        uLightning: { value: render.lightning },
        uLightningCol: { value: lin(render.lightningColor).multiplyScalar(2.2) },
        uThermal: { value: render.thermal },
        uNightGlow: { value: lin(render.nightGlow).multiplyScalar(0.9) },
        uHotDir: { value: new THREE.Vector3(1, 0, 0) },
        uHazeCol: { value: lin(render.haze) },
        uHazeAmt: { value: render.hazeAmt },
        uLimbDark: { value: render.limbDark },
        uTermCol: { value: lin(render.terminator) },
        uRingOn: { value: ringOn },
        uRingNormal: { value: new THREE.Vector3(0, 1, 0) },
        uRingInner: { value: rings ? rings.inner : 1.5 },
        uRingOuter: { value: rings ? rings.outer : 2.4 },
        uRingOpacity: { value: rings ? rings.opacity : 0 },
        uRingTex: { value: this.ringTex },
        uMoons: { value: moonVecs },
        uMoonCount: { value: 0 },
        uRelief: { value: this.hero ? render.cloudRelief ?? 0 : 0 },
        uSheen: { value: render.sheen ?? 0 },
        uSheenCol: { value: lin(render.sheenColor ?? '#ffffff') },
        uWaveAmp: { value: render.waveAmp ?? 0 },
        uWaveShape: { value: render.waveShape ?? 0 },
        uWaveK: { value: new THREE.Vector2(...(render.waveK ?? [6, 4])) },
        uSilicate: { value: render.silicate ?? 0 },
        uSilicateCol: { value: lin(render.silicateColor ?? '#efe0c6') },
        uPolarCap: { value: render.polarCap ?? 0 },
        uPolarCapCol: { value: lin(render.polarCapColor ?? '#f2fbff') },
        uRogue: { value: render.rogue ?? 0 },
      },
      vertexShader: PLANET_VERT,
      fragmentShader: PLANET_FRAG,
    });
    const seg = this.hero ? [160, 96] : [64, 40];
    this.planet = new THREE.Mesh(new THREE.SphereGeometry(1, seg[0], seg[1]), this.planetMat);
    this.planet.name = 'GiantClouds';
    this.spin.add(this.planet);
    if (render.kind === 'tempest') {
      if (this.hero) {
        this.arcs = new Discharges(render,this.uScale);
        this.spin.add(this.arcs.mesh);
      }
      this.planetMat.defines.TEMPEST = 1;
      this.planetMat.uniforms.uOrganised = { value: render.cells ?? 1 };
      this.planetMat.uniforms.uBursts = { value: this.arcs?.bursts ?? Array.from({ length:8 },()=>new THREE.Vector4(0,1,0,0)) };
    }

    if (rings && this.ringTex) {
      this.ringMat = new THREE.ShaderMaterial({
        name: 'GiantRings',
        ...RING_BLEND,
        uniforms: {
          ...shared,
          uNormal: this.planetMat.uniforms.uRingNormal,
          uInner: { value: rings.inner },
          uOuter: { value: rings.outer },
          uOpacity: { value: rings.opacity },
          uReveal: { value: 1 },
          uTexSize: { value: RING_TEX },
          uAzimuthDetail: { value: rings.azimuthDetail ?? 0 },
          uRingSeed: { value: (rings.seed % 1024) * 0.037 },
          uTex: { value: this.ringTex },
        },
        vertexShader: RING_VERT,
        fragmentShader: RING_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      this.ring = new THREE.Mesh(createRingGeometry(this.hero ? 256 : 96), this.ringMat);
      this.ring.name = 'GiantRings';
      this.ring.renderOrder = 2;
      this.ring.frustumCulled = false;
      this.tilt.add(this.ring);
      if (this.hero) {
        this.rubble = new RingSwarm(rings.seed, rings.inner, rings.outer, this.ringTex.image.data as Uint8Array,
          shared, this.ringMat.uniforms.uReveal);
        this.tilt.add(this.rubble.root);
      }
    }

    const nMoons = Math.min(render.moons.length, MAX_MOONS);
    if (nMoons > 0) {
      const geo = new THREE.SphereGeometry(1, this.hero ? 28 : 14, this.hero ? 18 : 10);
      const colors = new Float32Array(nMoons * 3);
      const info = new Float32Array(nMoons * 4);
      render.moons.slice(0, nMoons).forEach((m, i) => {
        const c = lin(m.color);
        colors.set([c.r, c.g, c.b], i * 3);
        info.set([(i * 17.3) % 31, m.icy, 0, m.craterRelief ?? 0], i * 4);
      });
      geo.setAttribute('aColor', new THREE.InstancedBufferAttribute(colors, 3));
      this.moonInfo = new THREE.InstancedBufferAttribute(info, 4);
      geo.setAttribute('aInfo', this.moonInfo);
      this.moonMat = new THREE.ShaderMaterial({
        name: 'GiantMoons',
        uniforms: { ...shared },
        vertexShader: MOON_VERT,
        fragmentShader: MOON_FRAG,
      });
      this.moons = new THREE.InstancedMesh(geo, this.moonMat, nMoons);
      this.moons.name = 'GiantMoons';
      this.moons.frustumCulled = false;
      this.tilt.add(this.moons);
    }

    if (render.aurora > 0) {
      this.auroraMat = createAuroraMaterial({ ...shared, uPlanetCenter: shared.uCenter }, 0.25 + (render.rogue ?? 0) * 0.58);
      this.auroraMat.uniforms.uColorA.value.set(render.auroraA).multiplyScalar(1.4);
      this.auroraMat.uniforms.uColorB.value.set(render.auroraB).multiplyScalar(1.4);
      this.aurora = new THREE.Mesh(createAuroraGeometry(render.seed, this.hero ? 256 : 96, true), this.auroraMat);
      this.aurora.name = 'GiantAurora';
      this.aurora.renderOrder = 4;
      this.aurora.frustumCulled = false;
      this.tilt.add(this.aurora);
    }

    if (render.escape > 0) {
      const len = render.escapeLen;
      const width = 1.0 + 0.15 * len;
      // Tight bounds around the bent plume (its gaussian core is ~0 beyond 1.6 widths).
      const bend = 0.35;
      const half = width * 1.6;
      const geo = new THREE.BoxGeometry(half * 2 + bend * len, len, half * 2);
      geo.translate((bend * len) / 2, len / 2, 0);
      this.tailMat = new THREE.ShaderMaterial({
        name: 'GiantEscapeTail',
        defines: { STEPS: this.hero ? 14 : 9 },
        uniforms: {
          uTime: this.uTime,
          uWeatherNoise: shared.uWeatherNoise,
          uLen: { value: len },
          uWidth: { value: width },
          uBoxMin: { value: new THREE.Vector3(-half, 0, -half) },
          uBoxMax: { value: new THREE.Vector3(half + bend * len, len, half) },
          uBend: { value: bend },
          uAmt: { value: render.escape * 0.8 },
          uMaxR: { value: 1e3 },
          uColA: { value: lin('#ffe2b0').multiplyScalar(1.3) },
          uColB: { value: lin(render.escapeColor) },
        },
        vertexShader: TAIL_VERT,
        fragmentShader: TAIL_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      this.tail = new THREE.Mesh(geo, this.tailMat);
      this.tail.name = 'GiantEscapeTail';
      this.tail.renderOrder = 5;
      this.tail.frustumCulled = false;
      this.body.add(this.tail);
    }

    this.glowMat = new THREE.ShaderMaterial({
      name: 'GiantBirthGlow',
      uniforms: { uSize: { value: 1.9 }, uColor: { value: lin(render.glow) }, uIntensity: { value: 0 } },
      vertexShader: GLOW_VERT,
      fragmentShader: GLOW_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.glow = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.glowMat);
    this.glow.name = 'GiantBirthGlow';
    this.glow.frustumCulled = false;
    this.glow.renderOrder = 6;
    this.body.add(this.glow);

    // Thin haze for the post-process scattering pass, tinted like the upper atmosphere.
    const sky = lin(render.haze);
    const mx = Math.max(sky.r, sky.g, sky.b, 1e-4);
    this.atmoHeight = 0.03 + 0.03 * render.hazeAmt;
    const density = 0.08 + 0.2 * render.hazeAmt;
    const scaleR = this.atmoHeight * RAYLEIGH_HEIGHT;
    const scaleM = this.atmoHeight * MIE_HEIGHT;
    const kR = (0.2 * density) / scaleR;
    this.betaR0.set(Math.pow(sky.r / mx, 0.6) * kR, Math.pow(sky.g / mx, 0.6) * kR, Math.pow(sky.b / mx, 0.6) * kR);
    const kM = (0.035 * density) / scaleM;
    this.betaM0.set(sky.r * kM, sky.g * kM, sky.b * kM);
    this.atmo = { center: new THREE.Vector3(), inner: 1, outer: 1 + this.atmoHeight, betaR: new THREE.Vector3(), betaM: new THREE.Vector3(), scaleR, scaleM, intensity: 1 };

    const main = storms.find((s) => s.kind !== 0) ?? storms[0];
    if (main) {
      // The reveal ends on +X. Match that direction in the tilted
      // globe's own coordinates, also when the axis almost lies flat.
      const d = new THREE.Vector3(.442,render.kind === 'tempest' ? .076 : .262,.896);
      d.applyQuaternion(this.tilt.quaternion.clone().invert());
      const focus = main.lon*DEG + (render.variant === 'couplet' ? 14*DEG : 0);
      this.spinPhase = focus-Math.atan2(d.z,d.x)-7*(render.spin-main.drift)-2.4;
    } else this.spinPhase = (render.seed % 628) / 100;

    this.emissionOut.color.set(render.kind === 'tempest' ? render.lightningColor : render.nightGlow);
    this.layoutMoons();
    this.buildAnchors();
    this.setReveal(1);
  }

  /** Decoded zonal wind (-1..1) at a latitude in degrees. */
  private windAt(latDeg: number): number {
    const i = Math.max(0, Math.min(BAND_TEX - 1, Math.floor(((latDeg + 90) / 180) * BAND_TEX)));
    return (this.windProfile[i * 4] / 255) * 2 - 1;
  }

  setScale(scale: number): void {
    this.body.scale.setScalar(scale);
  }

  setReveal(t: number): void {
    const r = clamp01(t);
    this.reveal = r;
    // The flow owns root.visible; the reveal only toggles the inner group.
    this.body.visible = r > 0.001;
    const u = this.planetMat.uniforms;
    const appear = smooth(0.0, 0.1, r);
    // A featureless glowing haze ball → bands separate and slide → storms spin up → rings → moons.
    u.uRadius.value = 0.62 + 0.38 * easeOutCubic(smooth(0.0, 0.45, r));
    u.uGlow.value = (1 - smooth(0.12, 0.55, r)) * appear;
    u.uBandAmt.value = smooth(0.2, 0.62, r);
    u.uFlowOffset.value = 26 * Math.pow(1 - smooth(0.2, 0.8, r), 2);
    u.uStormAmt.value = smooth(0.45, 0.8, r);
    u.uStormSpin.value = 5 * (1 - smooth(0.45, 0.85, r));
    const late = smooth(0.75, 1.0, r);
    u.uLightning.value = this.render.lightning * late;
    u.uThermal.value = this.render.thermal * smooth(0.35, 0.8, r);
    this.spinUp = 2.4 * smooth(0.05, 0.9, r);
    const ringRv = smooth(0.52, 0.92, r);
    if (this.ringMat && this.render.rings) {
      this.ringMat.uniforms.uReveal.value = ringRv;
      this.ring!.visible = ringRv > 0.001;
      u.uRingOpacity.value = this.render.rings.opacity * smooth(0.3, 1, ringRv);
    }
    if (this.auroraMat) {
      u.uOvals.value = this.render.aurora * late;
      this.auroraMat.uniforms.uAurora.value = u.uOvals.value;
      this.aurora!.visible = late > 0.001;
    }
    if (this.tailMat) {
      this.tailMat.uniforms.uAmt.value = this.render.escape * 0.8 * smooth(0.6, 1.0, r);
      this.tail!.visible = r > 0.6;
    }
    const n = this.render.moons.length;
    this.moonGrow.length = Math.min(n, MAX_MOONS);
    for (let i = 0; i < this.moonGrow.length; i++) {
      // Budget time for the last moon's full radius and fading heat.
      const a = 0.7 + i * Math.min(.05, .15 / Math.max(1,this.moonGrow.length-1));
      this.moonGrow[i] = smooth(a, a + 0.14, r);
      if (this.moonInfo) this.moonInfo.setZ(i, (1 - smooth(a + 0.08, Math.min(1,a + 0.26), r)) * smooth(a, a + 0.05, r));
    }
    if (this.moonInfo) this.moonInfo.needsUpdate = true;
    const glow = 1.6 * appear * (1 - smooth(0.2, 0.62, r));
    this.glowMat.uniforms.uIntensity.value = glow;
    // Heroes keep the (then zero-area) glow quad drawable so a prewarm at reveal 1 compiles it.
    this.glow.visible = this.hero || glow > 0;
    this.atmoK = appear * (1 + 1.2 * u.uGlow.value);
    this.atmoThick = u.uGlow.value;
  }

  setContainment(radius: number | null): void {
    this.containment = radius !== null && radius > 0 ? radius : null;
    this.layoutMoons();
  }

  /**
   * Moon orbits and sizes as a pure function of the containment radius. Inside a glass orb the
   * empty gaps between orbits close first, then the moons shrink (to 30 %), then the orbits
   * overlap; every step is continuous, so the moons drift inwards smoothly as the glass forms.
   */
  private layoutMoons(): void {
    const moons = this.render.moons;
    const n = Math.min(moons.length, MAX_MOONS);
    this.moonR.length = n;
    this.moonS.length = n;
    for (let i = 0; i < n; i++) {
      this.moonR[i] = moons[i].orbit;
      this.moonS[i] = moons[i].size;
    }
    const C = this.containment;
    if (C === null || n === 0) return;
    const rings = this.render.rings;
    const inner = rings ? rings.outer + 0.05 : 1.04;
    const limit = Math.max(C * 0.93, inner + 0.02);
    let outerFree = 0;
    for (let i = 0; i < n; i++) outerFree = Math.max(outerFree, moons[i].orbit + moons[i].size);
    if (outerFree <= limit) return;
    const avail = limit - inner;
    let diam = 0;
    let gaps = 0;
    let prev = inner;
    for (let i = 0; i < n; i++) {
      diam += 2 * moons[i].size;
      gaps += Math.max(0, moons[i].orbit - moons[i].size - prev);
      prev = moons[i].orbit + moons[i].size;
    }
    const kg = clamp01((avail - diam) / Math.max(gaps, 1e-6));
    const ks = Math.max(0.3, Math.min(1, avail / diam));
    let pos = inner;
    prev = inner;
    for (let i = 0; i < n; i++) {
      const m = moons[i];
      pos += Math.max(0, m.orbit - m.size - prev) * kg;
      prev = m.orbit + m.size;
      const s = m.size * ks;
      this.moonS[i] = s;
      this.moonR[i] = pos + s;
      pos += 2 * s;
    }
    if (pos > limit) {
      // Even shrunken they don't fit side by side: spread the centres over the shell.
      const lo = inner + this.moonS[0];
      const hi = limit - this.moonS[n - 1];
      const top = this.moonR[n - 1];
      const k = top > lo ? Math.max(0, (hi - lo) / (top - lo)) : 0;
      for (let i = 0; i < n; i++) this.moonR[i] = lo + (this.moonR[i] - lo) * k;
    }
  }

  setSunDirection(dir: THREE.Vector3): void {
    this.sunDir.copy(dir).normalize();
  }

  setQuality(level: QualityLevel): void {
    if (!this.hero) return;
    const oct = OCTAVES[level];
    if (this.planetMat.defines.OCTAVES === oct) return;
    this.planetMat.defines.OCTAVES = oct;
    this.planetMat.needsUpdate = true;
  }

  qualityProbeObjects(level: QualityLevel): { objects: THREE.Object3D[]; dispose(): void } | null {
    if (!this.hero) return null;
    const oct = OCTAVES[level];
    if (this.planetMat.defines.OCTAVES === oct) return null;
    const mat = new THREE.ShaderMaterial({
      name: this.planetMat.name, uniforms: this.planetMat.uniforms,
      vertexShader: PLANET_VERT, fragmentShader: PLANET_FRAG,
    });
    mat.defines = { ...this.planetMat.defines, OCTAVES: oct };
    mat.needsUpdate = true;
    return {
      objects: [new THREE.Mesh(this.planet.geometry, mat)],
      dispose: () => mat.dispose(),
    };
  }

  update(time: number, _dt: number, camera: THREE.PerspectiveCamera): void {
    const r = this.render;
    this.uTime.value = time;
    if (this.t0 < 0) this.t0 = time;
    this.spin.rotation.y = this.spinPhase + (time - this.t0) * r.spin + this.spinUp;
    const u = this.planetMat.uniforms;
    const stormPos = u.uStorms.value as THREE.Vector4[];
    for (let i = 0; i < this.stormBase.length; i++) {
      const s = this.stormBase[i];
      const lon = s.lon + s.drift * (time-this.t0);
      const c = Math.cos(s.lat);
      stormPos[i].set(c * Math.cos(lon), Math.sin(s.lat), c * Math.sin(lon), s.size);
    }
    const calm = reducedMotion();
    const discharge = smooth(.73,.975,this.reveal);
    this.arcs?.update(stormPos,time,discharge,calm);
    u.uLightning.value = calm ? 0 : this.render.lightning * discharge;
    u.uHexRot.value = time * 0.015;
    u.uFestoonShift.value = -13 * this.festoonWind * time;

    this.root.updateMatrixWorld(true);
    const e = this.body.matrixWorld.elements;
    this.uScale.value = Math.hypot(e[0], e[1], e[2]);
    this.center.setFromMatrixPosition(this.body.matrixWorld);
    const camDist = camera.position.distanceTo(this.center) / Math.max(this.uScale.value, 1e-4);
    u.uToLocal.value.setFromMatrix4(this.spin.matrixWorld).transpose().multiplyScalar(1 / Math.max(this.uScale.value, 1e-6));
    u.uDetailBoost.value = THREE.MathUtils.clamp((2.9 - camDist) / 1.4, 0, 1);
    (u.uRingNormal.value as THREE.Vector3).set(0, 1, 0).transformDirection(this.tilt.matrixWorld);

    // Hot spot: east of the substellar point, about the spin axis.
    if (r.thermal > 0) {
      this.tmpV.set(0, 1, 0).transformDirection(this.tilt.matrixWorld);
      (u.uHotDir.value as THREE.Vector3).copy(this.sunDir).applyAxisAngle(this.tmpV, r.hotspot * DEG).normalize();
    }

    // Escape tail streams away from the star.
    if (this.tail && this.tailMat) {
      this.root.getWorldQuaternion(this.tmpQ).invert();
      this.tmpV.copy(this.sunDir).negate().applyQuaternion(this.tmpQ).normalize();
      this.tail.quaternion.setFromUnitVectors(this.up, this.tmpV);
      this.tailMat.uniforms.uMaxR.value = this.containment ?? 1e3;
    }

    if (this.rubble && this.ringMat && r.rings) {
      this.rubble.update(camDist, r.rings.outer, this.ringMat.uniforms.uReveal.value, Number(this.planetMat.defines.OCTAVES));
    }
    this.updateMoons(time);
  }

  private updateMoons(time: number): void {
    const mesh = this.moons;
    const u = this.planetMat.uniforms;
    if (!mesh) {
      u.uMoonCount.value = 0;
      return;
    }
    const moons = this.render.moons;
    const n = mesh.count;
    const moonVecs = u.uMoons.value as THREE.Vector4[];
    for (let i = 0; i < n; i++) {
      const m = moons[i];
      const a = m.phase + time * m.speed;
      const R = this.moonR[i];
      this.tmpV.set(Math.cos(a) * R, 0, Math.sin(a) * R);
      this.tmpV2.set(Math.cos(m.node), 0, Math.sin(m.node));
      this.tmpQ2.setFromAxisAngle(this.tmpV2, m.incl);
      this.tmpV.applyQuaternion(this.tmpQ2);
      const s = Math.max(1e-4, this.moonS[i] * (this.moonGrow[i] ?? 1));
      this.tmpS.setScalar(s);
      this.tmpQ.identity();
      this.tmpM.compose(this.tmpV, this.tmpQ, this.tmpS);
      mesh.setMatrixAt(i, this.tmpM);
      this.tmpV.applyMatrix4(this.tilt.matrixWorld);
      moonVecs[i].set(this.tmpV.x, this.tmpV.y, this.tmpV.z, s * this.uScale.value);
    }
    mesh.instanceMatrix.needsUpdate = true;
    u.uMoonCount.value = n;
  }

  atmosphere(): AtmosphereSource | null {
    if (!this.root.visible || !this.body.visible || this.atmoK < 0.001) return null;
    const s = Math.max(this.uScale.value, 1e-6);
    const a = this.atmo;
    a.sunDir = this.sunDir;
    const rad = this.planetMat.uniforms.uRadius.value as number;
    const h = this.atmoHeight * (1 + 2.5 * this.atmoThick);
    a.center.copy(this.center);
    a.inner = rad * s;
    a.outer = (rad + h) * s;
    a.scaleR = h * RAYLEIGH_HEIGHT * s;
    a.scaleM = h * MIE_HEIGHT * s;
    a.betaR.copy(this.betaR0).multiplyScalar(this.atmoHeight / h).divideScalar(s);
    a.betaM.copy(this.betaM0).multiplyScalar(this.atmoHeight / h).divideScalar(s);
    a.intensity = this.atmoK;
    return a;
  }

  emission(): BodyEmission | null {
    if (this.render.kind === 'tempest') {
      this.emissionOut.intensity = .21*this.reveal;
      return this.emissionOut;
    }
    if (this.render.thermal <= 0) return null;
    this.emissionOut.intensity = 0.45 * this.render.thermal * this.reveal;
    return this.emissionOut;
  }

  private buildAnchors(): void {
    const r = this.render;
    const add = (topic: AnchorTopic, frame: AnchorDef['frame'], local: THREE.Vector3, trait?: string) =>
      this.anchorDefs.push({ anchor: { topic, position: [0, 0, 0], trait }, frame, local });
    const has = (t: string) => this.traits.includes(t);
    const greatIdx = r.storms.findIndex((s) => s.kind !== 0);
    add('scale', 'tilt', new THREE.Vector3(0.0, 0.05, 1.0));
    add('energy', 'spin', new THREE.Vector3(0.45, 0.32, 0.83).normalize());
    if (r.kind === 'tempest') {
      add('trait', this.arcs ? 'arc' : 'storm', new THREE.Vector3(), 'cloud_arc');
      if (has('stormeye')) add('trait','storm',new THREE.Vector3(),'stormeye');
      if (has('cyclone_pair')) add('trait','storm',new THREE.Vector3(1,0,0),'cyclone_pair');
      if (has('storm_train')) add('trait','storm',new THREE.Vector3(2,0,0),'storm_train');
      if (has('redsprites')) add('trait','storm',new THREE.Vector3(0,0,0),'redsprites');
    } else if (greatIdx >= 0) add('trait', 'storm', new THREE.Vector3(greatIdx, 0, 0), r.storms[greatIdx].kind === 2 ? 'darkspot' : has('stormeye') ? 'stormeye' : 'greatspot');
    if (r.rings) add('trait', 'tilt', new THREE.Vector3(0, 0, (r.rings.inner + r.rings.outer) / 2), r.rings.opacity > 0.84 && r.rings.outer > 2.2 ? 'grandrings' : 'rings');
    if (r.moons.length >= 3) add('trait', 'moon', new THREE.Vector3(0, 0, 0), 'moons');
    if (r.hexagon > 0) add('trait', 'tilt', new THREE.Vector3(0, 1.04, 0), 'hexagon');
    if (r.aurora > 0) add('trait', 'tilt', new THREE.Vector3(.26, r.hexagon > 0 ? -.98 : .98, .22), 'aurora');
    if (r.escape > 0) add('trait', 'tail', new THREE.Vector3(0, 1.9, 0), 'escape');
    if (r.thermal > 0) add('trait', 'hot', new THREE.Vector3(), 'hotspot');
    if (r.lightning > 0 && r.kind !== 'tempest') add('trait', 'night', new THREE.Vector3(), 'lightning');
    if (r.cirrus > 0) add('trait', 'spin', new THREE.Vector3(-0.35, 0.42, 0.84).normalize(), 'cirrus');
    for (const d of this.anchorDefs) this.anchorList.push(d.anchor);
  }

  orbitalPlane(normal: THREE.Vector3): number {
    this.tilt.updateWorldMatrix(true, false);
    normal.set(0, 1, 0).transformDirection(this.tilt.matrixWorld);
    return this.render.rings?.outer ?? this.extent;
  }

  inheritMotion(from: BodyView): void {
    // Cloud rotation and storm drift share the epoch of the first draw.
    if (from instanceof GiantView) this.t0 = from.t0;
  }

  tourFocus(secondsAhead: number): THREE.Vector3 | undefined {
    const best = new THREE.Vector3();
    let score = -Infinity;
    for (const [index, storm] of this.stormBase.entries()) {
      const lon = storm.lon + storm.drift*(this.uTime.value-Math.max(this.t0,0))
        + (storm.drift-this.render.spin) * secondsAhead;
      const c = Math.cos(storm.lat);
      const v = this.tmpV.set(c*Math.cos(lon), Math.sin(storm.lat), c*Math.sin(lon)).transformDirection(this.spin.matrixWorld);
      const light = v.dot(this.sunDir);
      if (light < .12) continue;
      const weight = .46*light + storm.size + (this.render.storms[index]?.kind ? .46 : 0);
      if (weight > score) {
        score = weight;
        best.copy(v);
      }
    }
    return score > 0 ? best : undefined;
  }

  anchors(): BodyAnchor[] {
    this.root.updateMatrixWorld(true);
    for (const d of this.anchorDefs) {
      const v = this.tmpV;
      switch (d.frame) {
        case 'arc': {
          const { x,y,z } = this.arcs!.bursts[0];
          v.set(x,y,z).multiplyScalar(1.015).applyMatrix4(this.spin.matrixWorld);
          break;
        }
        case 'storm': {
          const i = d.local.x;
          const s = this.stormBase[i];
          const lon = s.lon + s.drift * (this.uTime.value-Math.max(0,this.t0));
          v.set(Math.cos(s.lat) * Math.cos(lon), Math.sin(s.lat), Math.cos(s.lat) * Math.sin(lon)).multiplyScalar(1.01).applyMatrix4(this.spin.matrixWorld);
          break;
        }
        case 'moon':
          if (this.moons) {
            this.moons.getMatrixAt(0, this.tmpM);
            v.setFromMatrixPosition(this.tmpM).applyMatrix4(this.tilt.matrixWorld);
          } else v.set(0, 0, 0).applyMatrix4(this.body.matrixWorld);
          break;
        case 'tail':
          if (this.tail) v.copy(d.local).applyMatrix4(this.tail.matrixWorld);
          break;
        case 'hot':
          v.copy(this.planetMat.uniforms.uHotDir.value as THREE.Vector3).multiplyScalar(1.01 * this.uScale.value).add(this.center);
          break;
        case 'night':
          v.copy(this.sunDir).multiplyScalar(-0.75).add(this.tmpV2.set(0.0, 0.25, 0.75)).normalize().multiplyScalar(this.uScale.value).add(this.center);
          break;
        default:
          v.copy(d.local).applyMatrix4(d.frame === 'spin' ? this.spin.matrixWorld : d.frame === 'tilt' ? this.tilt.matrixWorld : this.body.matrixWorld);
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
    this.arcs?.dispose();
    this.planet.geometry.dispose();
    this.planetMat.dispose();
    this.bandTex.dispose();
    this.windTex.dispose();
    this.rubble?.dispose();
    this.ringTex?.dispose();
    this.ring?.geometry.dispose();
    this.ringMat?.dispose();
    this.moons?.geometry.dispose();
    this.moons?.dispose();
    this.moonMat?.dispose();
    this.aurora?.geometry.dispose();
    this.auroraMat?.dispose();
    this.tail?.geometry.dispose();
    this.tailMat?.dispose();
    this.glow.geometry.dispose();
    this.glowMat.dispose();
  }
}
