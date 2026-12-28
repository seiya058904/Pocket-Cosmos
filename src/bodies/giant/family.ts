import type { ArchetypeDef, FamilyModule, TraitDef } from '../../cosmos/archetypes';
import type { ArchetypeId, BodySpec, Grade } from '../../cosmos/spec';
import { GiantView } from './GiantView';
import { buildGiant, measureGiant, type GiantKind, type GiantRender } from './params';

function giantArchetype(id: ArchetypeId & GiantKind, name: string, nameEn: string, blurb: string, gradeWeights: ArchetypeDef['gradeWeights']): ArchetypeDef {
  return {
    id,
    family: 'giant',
    name,
    nameEn,
    blurb,
    gradeWeights,
    build(seed: number, grade: Grade) {
      const { render, traits } = buildGiant(id, seed, grade);
      return { render: { giant: render } as Record<string, unknown>, traits: [...traits], civ: 0 };
    },
  };
}

const archetypes: ArchetypeDef[] = [
  giantArchetype('jovian', '类木巨星', 'Jovian Giant', '奶油与赭红的云带层层流转，风暴在其间生灭。', [6, 5, 4, 3, 2]),
  giantArchetype('icegiant', '冰巨星', 'Ice Giant', '青蓝色的甲烷高空雾霭，深处藏着幽暗的风暴。', [4, 4, 3, 2, 1]),
  giantArchetype('exoticgiant', '瑰丽巨星', 'Exotic Giant', '宝石般的云带，极光与雷暴在夜面闪烁。', [0, 1, 2, 3, 3]),
  giantArchetype('hotjupiter', '热木星', 'Hot Jupiter', '紧贴恒星的灼热巨星，夜面透出熔炉般的红光。', [2, 3, 3, 2, 1]),
  giantArchetype('tempest', '雷暴巨星', 'Tempest Giant', '带电云海围绕深邃的风眼升腾，枝状闪电穿过云墙。', [0, .62, 1.82, 3.1, 3]),
  giantArchetype('roguegiant', '流浪巨星', 'Rogue Giant', '独行于星际深暗的流浪气态巨行星，靠内部余热与极光点亮自身。', [0, 1, 2, 3, 3]),
];

const traits: TraitDef[] = [
  { id: 'cloud_arc', name: '云间电弧', desc: '分叉的闪电在风眼四周爬过云顶', valueMul: 1.12, topic: 'energy' },
  { id: 'redsprites', name: '红色精灵', desc: '雷暴上方升起成簇的红色放电细丝', valueMul: 1.23, topic: 'energy' },
  { id: 'cyclone_pair', name: '双生气旋', desc: '两座反向旋转的云墙隔着赤道相望', valueMul: 1.19, topic: 'trait' },
  { id: 'storm_train', name: '风暴列岛', desc: '七座巨型气旋在赤道上交错排列', valueMul: 1.16, topic: 'trait' },
  { id: 'rings', name: '星环', desc: '冰尘与碎石组成的环系，有明暗相间的环缝', valueMul: 1.15, topic: 'trait' },
  { id: 'grandrings', name: '巨环', desc: '宽阔明亮的多重环系，远超行星本体', valueMul: 1.3, topic: 'trait' },
  { id: 'greatspot', name: '大红斑', desc: '持续数百年的巨型反气旋风暴', valueMul: 1.18, topic: 'trait' },
  { id: 'stormeye', name: '风暴眼', desc: '色彩迥异的巨型涡旋，螺旋云臂清晰可见', valueMul: 1.2, topic: 'trait' },
  { id: 'darkspot', name: '大暗斑', desc: '深蓝云层中的幽暗涡旋，伴有亮白的伴云', valueMul: 1.16, topic: 'trait' },
  { id: 'ovals', name: '白斑链', desc: '一串整齐排列的白色卵形风暴', valueMul: 1.08, topic: 'trait' },
  { id: 'moons', name: '卫星群', desc: '多颗卫星沿各自轨道环绕', valueMul: 1.14, topic: 'trait' },
  { id: 'hexagon', name: '六角涡旋', desc: '极地喷流盘绕成罕见的正六边形', valueMul: 1.32, topic: 'trait' },
  { id: 'aurora', name: '极光', desc: '两极上空舞动的发光极光环', valueMul: 1.12, topic: 'energy' },
  { id: 'lightning', name: '雷暴', desc: '夜面云层下此起彼伏的闪电', valueMul: 1.1, topic: 'energy' },
  { id: 'cirrus', name: '冰晶云', desc: '高空甲烷冰晶凝成的亮白云带', valueMul: 1.06, topic: 'trait' },
  { id: 'tilted', name: '侧卧自转', desc: '自转轴几乎倒向公转面，环与云带随之竖立', valueMul: 1.1, topic: 'scale' },
  { id: 'escape', name: '逃逸大气', desc: '恒星风剥离的大气拖出彗尾般的光羽', valueMul: 1.16, topic: 'energy' },
  { id: 'hotspot', name: '热斑偏移', desc: '最炽热的区域被急流推向星下点以东', valueMul: 1.08, topic: 'energy' },
];

function renderOf(spec: BodySpec): GiantRender {
  return (spec.render as { giant: GiantRender }).giant;
}

const family: FamilyModule = {
  family: 'giant',
  archetypes,
  traits,
  createView(spec, opts) {
    return new GiantView(renderOf(spec), spec.traits, opts);
  },
  async measure(spec) {
    return measureGiant(renderOf(spec));
  },
};

export default family;
