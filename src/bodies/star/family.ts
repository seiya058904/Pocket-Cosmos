import type { ArchetypeDef, FamilyModule, TraitDef } from '../../cosmos/archetypes';
import type { ArchetypeId, BodySpec, Grade } from '../../cosmos/spec';
import { StarView } from './StarView';
import { buildStar, measureStar, type StarKind, type StarRender } from './params';

function starArchetype(id: ArchetypeId & StarKind, name: string, nameEn: string, blurb: string, gradeWeights: ArchetypeDef['gradeWeights']): ArchetypeDef {
  return {
    id,
    family: 'star',
    name,
    nameEn,
    blurb,
    gradeWeights,
    build(seed: number, grade: Grade) {
      const { render, traits } = buildStar(id, seed, grade);
      return { render: { star: render } as Record<string, unknown>, traits: [...traits], civ: 0 };
    },
  };
}

const archetypes: ArchetypeDef[] = [
  starArchetype('reddwarf', '红矮星', 'Red Dwarf', '暗红而长寿的小恒星，星斑巨大，耀斑频发。', [6, 5, 3, 2, 1]),
  starArchetype('yellowdwarf', '黄矮星', 'Yellow Dwarf', '温暖稳定的金色恒星，米粒组织在表面翻涌。', [5, 5, 4, 3, 2]),
  starArchetype('bluegiant', '蓝巨星', 'Blue Giant', '炽烈的蓝白巨星，冕流如光刃般向外伸展。', [1, 2, 3, 3, 2]),
  starArchetype('whitedwarf', '白矮星', 'White Dwarf', '恒星燃尽后的炽白余烬，裹在自己抛出的星云里。', [0, 1, 2, 3, 3]),
  starArchetype('pulsar', '脉冲星', 'Pulsar', '高速自转的中子星，两道光束如灯塔般扫过星空。', [0, 0, 1, 2, 3]),
  starArchetype('binary', '双星系统', 'Binary Stars', '两颗异色恒星绕质心共舞，炽热的等离子流在彼此间奔涌。', [0, 1, 2, 3, 3]),
  starArchetype('magnetar', '磁星', 'Magnetar', '强磁场扭曲了星壳，炽热的粒子沿磁力线往返两极。', [0, 0, 1.4, 2.7, 3.5]),
];

const traits: TraitDef[] = [
  { id: 'flux_rope', name: '磁通绳', desc: '带电粒子沿拱起的磁场成束流动', valueMul: 1.14, topic: 'energy' },
  { id: 'starquake', name: '星震', desc: '破裂的星壳周期性释放能量，激起向外扩张的光弧', valueMul: 1.26, topic: 'energy' },
  { id: 'multipole', name: '复合磁极', desc: '两组磁场交错，在星壳上留下四片热斑', valueMul: 1.22, topic: 'trait' },
  { id: 'twisted_field', name: '扭结磁场', desc: '磁力线在南北磁极之间发生大幅偏转', valueMul: 1.17, topic: 'trait' },
  { id: 'flare', name: '耀斑', desc: '磁能骤然释放，表面周期性地爆发强光', valueMul: 1.14, topic: 'energy' },
  { id: 'prominence', name: '日珥', desc: '炽热的等离子拱从边缘升起', valueMul: 1.12, topic: 'trait' },
  { id: 'starspots', name: '星斑', desc: '巨大的磁暗斑群，本影与半影层次分明', valueMul: 1.08, topic: 'trait' },
  { id: 'streamers', name: '冕流', desc: '日冕被磁场梳成长长的光芒', valueMul: 1.1, topic: 'trait' },
  { id: 'magstorm', name: '磁暴', desc: '密集的磁力线发出辉光，磁场极其活跃', valueMul: 1.16, topic: 'energy' },
  { id: 'companion', name: '伴星', desc: '一颗较小的恒星与它相互绕转', valueMul: 1.2, topic: 'trait' },
  { id: 'nebula', name: '星云壳', desc: '抛出的气壳被照亮：内层蓝绿，外层绯红', valueMul: 1.25, topic: 'trait' },
  { id: 'bipolar', name: '双极星云', desc: '星云收束成沙漏般的两瓣', valueMul: 1.3, topic: 'trait' },
  { id: 'knots', name: '彗形结', desc: '星云中密布发亮的致密气结', valueMul: 1.1, topic: 'trait' },
  { id: 'jets', name: '双极喷流', desc: '沿两极射出的细长高速喷流', valueMul: 1.18, topic: 'energy' },
  { id: 'windtorus', name: '星风环', desc: '高能星风吹出的发光环带与涟漪', valueMul: 1.15, topic: 'energy' },
  { id: 'roche_stream', name: '洛希吸积流', desc: '伴星物质穿过拉格朗日点，拉出炽热的等离子流桥', valueMul: 1.24, topic: 'energy' },
];

function renderOf(spec: BodySpec): StarRender {
  return (spec.render as { star: StarRender }).star;
}

const family: FamilyModule = {
  family: 'star',
  archetypes,
  traits,
  createView(spec, opts) {
    return new StarView(renderOf(spec), spec.traits, opts);
  },
  async measure(spec) {
    return measureStar(renderOf(spec));
  },
};

export default family;
