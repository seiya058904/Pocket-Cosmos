import type { ArchetypeDef, FamilyModule } from '../../cosmos/archetypes';
import type { BodySpec } from '../../cosmos/spec';
import type { BodyView } from '../BodyView';
import { BlackHoleView } from './BlackHoleView';
import { measureAnomaly } from './measure';
import { acquireNoise3D } from './noise3d';
import { NebulaView } from './NebulaView';
import { buildBlackHole, buildNebula, buildProtoDisc, buildShattered, type AnomalyParams } from './params';
import { ProtoDiscView } from './ProtoDiscView';
import { ShatteredView } from './ShatteredView';
import { ANOMALY_TRAITS } from './traits';

/*
 * Anomalies: the rarest finds. Builders and measurements are plain data (params.ts, measure.ts,
 * no Three.js); the views ray-march (black hole, nebula) or shatter a planet mesh (shattered).
 */

const archetypes: ArchetypeDef[] = [
  {
    id: 'blackhole',
    family: 'anomaly',
    name: '黑洞',
    nameEn: 'Black Hole',
    blurb: '连光也逃不出的深渊，炽热的吸积盘在视界边缘弯折成环。',
    gradeWeights: [0, 0, 0.6, 3, 5],
    build: buildBlackHole,
  },
  {
    id: 'shattered',
    family: 'anomaly',
    name: '碎裂星',
    nameEn: 'Shattered World',
    blurb: '一颗被撞碎的行星，碎块凝固在爆裂的瞬间，熔融的星核裸露在外。',
    gradeWeights: [0, 0, 2, 3, 3],
    build: buildShattered,
  },
  {
    id: 'nebula',
    family: 'anomaly',
    name: '星云胚胎',
    nameEn: 'Stellar Nursery',
    blurb: '孕育恒星的发光气云，尘埃之柱间，年轻的恒星正一颗颗点亮。',
    gradeWeights: [0, 0, 1, 3, 4],
    build: buildNebula,
  },
  {
    id: 'protodisc',
    family: 'anomaly',
    name: '原行星盘',
    nameEn: 'Protoplanetary Disc',
    blurb: '新生恒星周遭旋舞的尘埃巨盘，熔融原行星正沿清扫出的暗缝诞生。',
    gradeWeights: [0, 0, 1.4, 3, 3.8],
    build: buildProtoDisc,
  },
];

const family: FamilyModule = {
  family: 'anomaly',
  archetypes,
  traits: ANOMALY_TRAITS,
  createView(spec: BodySpec, opts): BodyView {
    const p = spec.render as unknown as AnomalyParams;
    const o = { quality: opts.quality, role: opts.role, traits: spec.traits };
    if (p.kind === 'blackhole') return new BlackHoleView(p, o);
    if (p.kind === 'shattered') return new ShatteredView(p, o);
    if (p.kind === 'nebula') return new NebulaView(p, o);
    if (p.kind === 'protodisc') return new ProtoDiscView(p, o);
    throw new Error(`unknown anomaly render kind in ${spec.archetype}`);
  },
  async measure(spec) {
    return measureAnomaly(spec);
  },
  prepare() {
    // The shared noise volume takes ~50 ms to build: do it behind the loader.
    acquireNoise3D();
  },
};

export default family;
