import { sighting } from './sighting';
import * as THREE from 'three';
import { skyCeiling, skyRadius, type SkyChart } from '../bodies/terrestrial/skyChart';
import type { ArchetypeId } from '../cosmos/spec';
import type { Landmark, LandmarkKind, Landmarks } from '../planet/landmarks';
import type { PlanetParams } from '../planet/params';
import { sampleSurface, type PropKind, type PropSet, type SurfaceHit, type SurfaceMesh } from '../planet/props';

const GRID_N = 24;
const PROP_HEIGHT_FACTOR: Partial<Record<PropKind, number>> = {
  conifer: 1.55,
  broadleaf: 1.45,
  jungle: 1.7,
  palm: 1.5,
  cactus: 1.15,
  bush: 0.65,
  rock: 0.85,
  house: 1.35,
  tower: 2.35,
  building: 2.55,
  volcano: 0.96, // ash and sparks above the caldera have no solid ceiling
  crystal: 1.85,
  ice: 1.75,
  alien: 1.7,
  ruin: 1.65,
};

const LANDMARK_LABELS: Record<LandmarkKind, string> = {
  sky: '云上飞瀑',
  village: '星野聚落',
  city: '都会核心',
  ruin: '远古遗迹',
  forest: '繁茂林海',
  flora: '异星菌林',
  crystal: '晶簇矿脉',
  volcano: '活火山口',
  ice: '极境冰塔',
  reef: '浅海珊瑚礁',
  lava: '熔岩海盆',
  peak: '群峰之巅',
  crater: '巨型陨坑',
};

const SPAWN_PRIORITY: readonly LandmarkKind[] = [
  'sky',
  'village',
  'city',
  'ruin',
  'forest',
  'flora',
  'crystal',
  'volcano',
  'reef',
  'ice',
  'peak',
  'crater',
  'lava',
];

const SIGNATURE: Partial<Record<ArchetypeId, LandmarkKind[]>> = {
  skyisles: ['sky'], verdant: ['village','forest'], ocean: ['reef','village'],
  ecumenopolis: ['city','village'], xeno: ['flora','forest'], glacier: ['ice','peak'],
  lava: ['volcano','lava'], barren: ['crater','ruin'], desert: ['ruin','crater'],
  crystal: ['crystal'], eyeball: ['forest','ice'],
};

function cubeCell(x: number, y: number, z: number, n: number): number {
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const az = Math.abs(z);
  let f: number;
  let u: number;
  let v: number;
  if (ax >= ay && ax >= az) {
    f = x >= 0 ? 0 : 1;
    u = y / (ax || 1);
    v = z / (ax || 1);
  } else if (ay >= az) {
    f = y >= 0 ? 2 : 3;
    u = x / (ay || 1);
    v = z / (ay || 1);
  } else {
    f = z >= 0 ? 4 : 5;
    u = x / (az || 1);
    v = y / (az || 1);
  }
  const iu = Math.min(n - 1, Math.max(0, Math.floor((u + 1) * 0.5 * n)));
  const iv = Math.min(n - 1, Math.max(0, Math.floor((v + 1) * 0.5 * n)));
  return (f * n + iv) * n + iu;
}

export interface GroundSample {
  /** Radius of terrain or liquid surface in planet-local units. */
  radius: number;
  /** Terrain-only radius ignoring liquid. */
  terrainRadius: number;
  /** Maximum obstacle ceiling (terrain, sea, or tallest prop top) in this cell. */
  ceilingRadius: number;
  /** Unit surface normal in planet-local space. */
  nx: number;
  ny: number;
  nz: number;
  overWater: boolean;
  overLava: boolean;
}

export interface SpawnPose {
  dir: THREE.Vector3;
  fwd: THREE.Vector3;
}

/**
 * Planet-local terrain, liquid, prop-ceiling and landmark sampler for spherical flight.
 * Pure data logic (DOM-free) so it can be unit tested directly in Node.
 */
export class SurfaceSampler {
  readonly hasOcean: boolean;
  readonly isLava: boolean;
  readonly oceanRadius: number;
  readonly maxSurfaceRadius: number;
  private readonly mesh: SurfaceMesh | null;
  private readonly propCeilingGrid = new Float32Array(6 * GRID_N * GRID_N);
  private readonly landmarks: Array<{ kind: LandmarkKind; label: string; dir: THREE.Vector3; radius: number }>;
  private readonly hit: SurfaceHit = { radius: 1, height: 0, nx: 0, ny: 1, nz: 0 };
  private lastTerrain = 1;

  constructor(
    mesh: SurfaceMesh | null,
    params: PlanetParams,
    oceanRadius: number,
    heightScale: number,
    maxTerrainHeight: number,
    propSets: readonly PropSet[],
    landmarks: Landmarks,
    private readonly sky?: SkyChart,
  ) {
    this.mesh = mesh;
    this.hasOcean = params.liquid !== 'none';
    this.isLava = params.liquid === 'lava';
    this.oceanRadius = oceanRadius;
    this.maxSurfaceRadius = Math.max(sky ? skyRadius(sky) : 0, oceanRadius, 1 + maxTerrainHeight * heightScale);

    // Index tallest prop tops per cube-map cell so low-altitude flight smoothly clears towers, trees and peaks.
    this.propCeilingGrid.fill(0);
    for (const set of propSets) {
      const hFactor = PROP_HEIGHT_FACTOR[set.kind] ?? 1.25;
      const pos = set.positions;
      const scales = set.scales;
      for (let i = 0; i < set.count; i++) {
        const x = pos[i * 3];
        const y = pos[i * 3 + 1];
        const z = pos[i * 3 + 2];
        const r = Math.hypot(x, y, z);
        if (r < 1e-4) continue;
        const top = r + scales[i] * hFactor;
        const cell = cubeCell(x, y, z, GRID_N);
        if (top > this.propCeilingGrid[cell]) this.propCeilingGrid[cell] = top;
      }
    }

    // Spread ceiling softly by 1 neighboring cell in the same face to prevent sharp jumps on tall towers.
    const smoothed = new Float32Array(this.propCeilingGrid);
    for (let f = 0; f < 6; f++) {
      const base = f * GRID_N * GRID_N;
      for (let iy = 0; iy < GRID_N; iy++) {
        for (let ix = 0; ix < GRID_N; ix++) {
          let best = this.propCeilingGrid[base + iy * GRID_N + ix];
          for (let dy = -1; dy <= 1; dy++) {
            const ny = iy + dy;
            if (ny < 0 || ny >= GRID_N) continue;
            for (let dx = -1; dx <= 1; dx++) {
              const nx = ix + dx;
              if (nx < 0 || nx >= GRID_N) continue;
              const v = this.propCeilingGrid[base + ny * GRID_N + nx];
              if (v > best) best = v;
            }
          }
          smoothed[base + iy * GRID_N + ix] = best;
        }
      }
    }
    this.propCeilingGrid.set(smoothed);

    this.landmarks = [];
    for (const kind of SPAWN_PRIORITY) {
      const lm: Landmark | undefined = landmarks[kind];
      if (!lm) continue;
      this.landmarks.push({
        kind,
        label: LANDMARK_LABELS[kind],
        dir: new THREE.Vector3(lm.dir[0], lm.dir[1], lm.dir[2]).normalize(),
        radius: lm.radius,
      });
    }
  }

  destinations() {
    const sites = this.landmarks.map(({ dir,label }) => ({ dir,label }));
    if (this.sky) for (const island of this.sky.islands.slice(1,4)) {
      sites.push({ dir: new THREE.Vector3(...island.dir).normalize(), label: island.streams>1 ? '双瀑浮岛' : '云间浮岛' });
    }
    return sites;
  }

  get ready(): boolean {
    return this.mesh !== null;
  }

  /** Sample surface & prop clearance under planet-local direction (x, y, z) into `out` (zero alloc). */
  sample(x: number, y: number, z: number, out: GroundSample): GroundSample {
    let terrainR = this.lastTerrain;
    let nx = x;
    let ny = y;
    let nz = z;
    if (this.mesh && sampleSurface(this.mesh, x, y, z, this.hit)) {
      terrainR = this.hit.radius;
      this.lastTerrain = terrainR;
      nx = this.hit.nx;
      ny = this.hit.ny;
      nz = this.hit.nz;
    } else {
      const l = Math.hypot(x, y, z) || 1;
      nx = x / l;
      ny = y / l;
      nz = z / l;
    }
    const inLiquid = this.hasOcean && terrainR < this.oceanRadius;
    const surfaceR = inLiquid ? this.oceanRadius : terrainR;
    const propR = this.propCeilingGrid[cubeCell(x, y, z, GRID_N)];
    out.terrainRadius = terrainR;
    out.radius = surfaceR;
    out.ceilingRadius = Math.max(surfaceR, propR);
    if (this.sky) {
      // Conservative cone around the entire mounted forest, then a
      // smooth shoulder to climb out of the surrounding river valley.
      for (const island of this.sky.islands) {
        const [a,b,c] = island.dir;
        const d = 2*(1-x*a-y*b-z*c);
        const edge = island.radius*1.14+.018;
        if (d >= (edge+.196)**2) continue;
        const k = Math.max(0,Math.min(1,(edge+.196-Math.sqrt(Math.max(0,d)))/.196));
        const top = skyCeiling(island);
        out.ceilingRadius = Math.max(out.ceilingRadius,surfaceR+(top-surfaceR)*k*k*(3-2*k));
      }
    }
    if (inLiquid) {
      const l = Math.hypot(x, y, z) || 1;
      out.nx = x / l;
      out.ny = y / l;
      out.nz = z / l;
    } else {
      out.nx = nx;
      out.ny = ny;
      out.nz = nz;
    }
    out.overWater = inLiquid && !this.isLava;
    out.overLava = inLiquid && this.isLava;
    return out;
  }

  /** Choose a dramatic starting point approaching the world's most iconic landmark. */
  pickSpawn(preferredDir?: THREE.Vector3, kind?: ArchetypeId): SpawnPose {
    const sequence = kind && SIGNATURE[kind];
    const landmark = sequence?.map(id => this.landmarks.find(p => p.kind === id)).find(Boolean) ?? this.landmarks[0];
    let targetDir: THREE.Vector3;
    if (landmark) {
      targetDir = landmark.dir.clone();
    } else if (preferredDir && preferredDir.lengthSq() > 1e-4) {
      targetDir = preferredDir.clone().normalize();
    } else {
      targetDir = new THREE.Vector3(0.35, 0.42, 0.84).normalize();
    }

    // Compare approach corridors, favouring clear sightlines over low
    // terrain. On a tidally locked world start near daylight and cross the
    // terminator. The waterfall has a fixed orientation in island space.
    const ref = Math.abs(targetDir.y) < .85 ? new THREE.Vector3(0,1,0) : new THREE.Vector3(1,0,0);
    const tangent = new THREE.Vector3().crossVectors(ref,targetDir).normalize();
    const sky = landmark?.kind === 'sky';
    const backAngle = sky ? .478 : .345;
    if (landmark && !sky && this.mesh) {
      const probe = new THREE.Vector3(), direction = tangent.clone();
      const g: GroundSample = { terrainRadius:1, radius:1, ceilingRadius:1, nx:0, ny:0, nz:0, overWater:false, overLava:false };
      let best = Infinity;
      for (let i=0; i<12; i++) {
        const photo = (angle: number) => {
          probe.copy(targetDir).multiplyScalar(Math.cos(angle)).addScaledVector(direction,-Math.sin(angle));
          this.sample(probe.x,probe.y,probe.z,g);
          return g.ceilingRadius + .41*(g.ceilingRadius-g.radius);
        };
        const near = photo(.125), mid = photo(.223), far = photo(.34);
        const obstruction = Math.max(near,mid,far);
        const ridge = Math.max(0,near-(mid+landmark.radius)*.5);
        const daylight = kind === 'eyeball' && preferredDir ? probe.dot(preferredDir)*.56 : 0;
        const score = obstruction + .38*mid + .22*near + ridge - daylight;
        if (score<best) { best=score; tangent.copy(direction); }
        direction.applyAxisAngle(targetDir,Math.PI/6);
      }
    }
    const dir = targetDir
      .clone()
      .multiplyScalar(Math.cos(backAngle))
      .addScaledVector(tangent, -Math.sin(backAngle))
      .normalize();
    const fwd = tangent
      .clone()
      .multiplyScalar(Math.cos(backAngle))
      .addScaledVector(targetDir, Math.sin(backAngle));
    fwd.addScaledVector(dir, -fwd.dot(dir)).normalize();
    return { dir, fwd };
  }

  /** Nearest notable landmark label within `maxAngleRad` (~14° default), or null. */
  nearestLandmark(dir: THREE.Vector3, maxAngleRad = 0.26, forward?: THREE.Vector3): string | null {
    const minCos = Math.cos(maxAngleRad);
    let bestCos = minCos;
    let bestLabel: string | null = null;
    for (let i = 0; i < this.landmarks.length; i++) {
      const lm = this.landmarks[i];
      const c = dir.dot(lm.dir);
      if (c > bestCos) {
        bestCos = c;
        bestLabel = forward ? sighting(lm.label, dir, forward, lm.dir) : lm.label;
      }
    }
    return bestLabel;
  }
}
