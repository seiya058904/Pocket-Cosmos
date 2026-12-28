import type { ArchetypeDef, FamilyModule, TraitDef } from '../../cosmos/archetypes';
import type { BodySpec, Grade } from '../../cosmos/spec';
import { CylinderView } from './CylinderView';
import { AldersonView } from './AldersonView';
import { DysonView } from './DysonView';
import { RingworldView } from './RingworldView';
import { buildCylinder, buildAlderson, buildDyson, buildRingworld, measureStructure, type StructureRender } from './params';

/*
 * Megastructures (civilisation stage 6): Dyson structures and ringworlds around a composed star.
 * `render` is { structure: StructureRender } (fully resolved, including the star's own render).
 */

const archetypes: ArchetypeDef[] = [
  {
    id: 'dyson',
    family: 'structure',
    name: '戴森球',
    nameEn: 'Dyson Sphere',
    blurb: '恒星文明以集光阵列层层包裹恒星，汲取它的全部光芒。',
    gradeWeights: [0, 0, 1, 3, 4],
    build(seed: number, grade: Grade) {
      const { render, traits } = buildDyson(seed, grade);
      return { render: { structure: render } as Record<string, unknown>, traits: [...traits], civ: 6 };
    },
  },
  {
    id: 'ringworld',
    family: 'structure',
    name: '环世界',
    nameEn: 'Ringworld',
    blurb: '环绕恒星的巨环，内侧铺展着海洋、大陆与云，遮光板为它分出昼夜。',
    gradeWeights: [0, 0, 0.8, 3, 4],
    build(seed: number, grade: Grade) {
      const { render, traits } = buildRingworld(seed, grade);
      return { render: { structure: render } as Record<string, unknown>, traits: [...traits], civ: 6 };
    },
  },
  {
    id: 'alderson',
    family: 'structure',
    name: '恒星巨盘',
    nameEn: 'Alderson Disc',
    blurb: '以恒星为轴心的巨型星盘，内炽漠、中绿洲、外霜原，中央恒星随盘轴缓缓起伏。',
    gradeWeights: [0, 0, 0.8, 2.8, 4],
    build(seed: number, grade: Grade) {
      const { render, traits } = buildAlderson(seed, grade);
      return { render: { structure: render } as Record<string, unknown>, traits: [...traits], civ: 6 };
    },
  },
  {
    id: 'cylinder',
    family: 'structure',
    name: '星海方舟',
    nameEn: 'Orbital Habitat',
    blurb: '旋转的巨筒里，河流、街市和田野铺向头顶，轴心列车驶过人造昼夜。',
    gradeWeights: [0, 0, 1.75, 3.4, 3],
    build(seed: number, grade: Grade) {
      const { render, traits } = buildCylinder(seed, grade);
      return { render: { structure: render }, traits, civ: 5 };
    },
  },
];

const traits: TraitDef[] = [
  { id: 'axial_rail', name: '轴心列车', desc: '客运列车沿光轴穿梭，连接两端的太空港', valueMul: 1.1, topic: 'civilization' },
  { id: 'counterspin', name: '双生方舟', desc: '一对居住舱向相反方向自转，由转运桥相连', valueMul: 1.21, topic: 'trait' },
  { id: 'sun_wings', name: '折光翼', desc: '两组折叠镜翼将阳光送入居住带', valueMul: 1.14, topic: 'energy' },
  { id: 'construction', name: '建造中', desc: '工程无人机仍在前沿焊接框架，蓝图已铺满未完工的部分', valueMul: 1.08, topic: 'civilization' },
  { id: 'docks', name: '轨道港', desc: '旋转的港口空间站，货船川流不息', valueMul: 1.15, topic: 'civilization' },
  { id: 'engine', name: '恒星引擎', desc: '巨型反射镜把星光推向一侧，喷出推动整个星系的等离子尾焰', valueMul: 1.32, topic: 'energy' },
  { id: 'beam', name: '能量喷流', desc: '极点的聚焦环把收集的能量凝成光束，射向远方', valueMul: 1.22, topic: 'energy' },
  { id: 'sails', name: '光帆阵列', desc: '悬浮的光帆借光压停驻，薄膜泛着虹彩', valueMul: 1.12, topic: 'trait' },
  { id: 'starlift', name: '星流采集', desc: '从恒星两极抽取的等离子流螺旋上升，汇入采集冠', valueMul: 1.2, topic: 'energy' },
  { id: 'shadowsq', name: '遮光板', desc: '内圈的遮光板环绕恒星，为环面投下流转的昼夜', valueMul: 1.12, topic: 'trait' },
  { id: 'biosphere', name: '生态带', desc: '环面生机盎然，森林、海洋与云带连成一体', valueMul: 1.2, topic: 'ecology' },
  { id: 'cities', name: '城市带', desc: '夜带中灯火连绵，城市沿着环面延展', valueMul: 1.16, topic: 'civilization' },
];

function renderOf(spec: BodySpec): StructureRender {
  return (spec.render as { structure: StructureRender }).structure;
}

const family: FamilyModule = {
  family: 'structure',
  archetypes,
  traits,
  createView(spec, opts) {
    const r = renderOf(spec);
    if (r.kind === 'cylinder') return new CylinderView(r, spec.traits, opts);
    if (r.kind === 'dyson') return new DysonView(r, spec.traits, opts);
    if (r.kind === 'alderson') return new AldersonView(r, spec.traits, opts);
    return new RingworldView(r, spec.traits, opts);
  },
  async measure(spec) {
    return measureStructure(renderOf(spec));
  },
};

export default family;
