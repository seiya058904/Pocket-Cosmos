import type { TraitDef } from '../../cosmos/archetypes';

/**
 * Terrestrial traits. Every trait a build returns is applied to the render parameters so it is
 * clearly visible (see worlds.ts → TRAIT_APPLY).
 */
export const TERRESTRIAL_TRAITS: readonly TraitDef[] = [
  { id: 'skyfalls', name: '悬天瀑布', desc: '清泉从浮岛边缘跌入云海，在水面溅起薄雾', valueMul: 1.17, topic: 'trait' },
  { id: 'cloud_pines', name: '凌云松', desc: '高处的松林扎根在狭窄的岩台上', valueMul: 1.08, topic: 'ecology' },
  { id: 'blossom_rain', name: '花雨', desc: '开花的树冠随风撒落花瓣', valueMul: 1.11, topic: 'ecology' },
  { id: 'prism_roots', name: '晶根', desc: '发光晶柱从悬崖底部向下生长', valueMul: 1.18, topic: 'minerals' },
  { id: 'sky_temples', name: '云上楼阁', desc: '层叠的檐角悬在云海上，夜里点起暖灯', valueMul: 1.21, topic: 'civilization' },
  { id: 'rings', name: '星环', desc: '宽阔的星环环绕行星', valueMul: 1.22, topic: 'trait' },
  { id: 'twin_moons', name: '双月', desc: '两颗卫星相伴运行', valueMul: 1.1, topic: 'trait' },
  { id: 'moon_swarm', name: '多卫星', desc: '三四颗卫星环绕', valueMul: 1.18, topic: 'trait' },
  { id: 'aurora', name: '极光', desc: '两极夜空垂下极光帷幕', valueMul: 1.12, topic: 'energy' },
  { id: 'biolume', name: '生物荧光', desc: '夜里海岸与浅海泛起荧光', valueMul: 1.25, topic: 'ecology' },
  { id: 'volcanoes', name: '火山活跃', desc: '火山口熔岩翻涌，烟柱升腾', valueMul: 1.15, topic: 'energy' },
  { id: 'crystals', name: '晶簇', desc: '地表长出发光的巨型晶簇', valueMul: 1.2, topic: 'minerals' },
  { id: 'ruins', name: '古代遗迹', desc: '失落文明留下的金字塔与石阵', valueMul: 1.3, topic: 'civilization' },
  { id: 'cyclone', name: '风暴之眼', desc: '一场巨型气旋长年盘踞', valueMul: 1.15, topic: 'energy' },
  { id: 'iris_clouds', name: '虹光云', desc: '云缘闪着彩虹般的光泽', valueMul: 1.16, topic: 'trait' },
  { id: 'reefs', name: '珊瑚礁', desc: '浅海环绕着斑斓的珊瑚礁', valueMul: 1.12, topic: 'ecology' },
  { id: 'glow_flora', name: '荧光森林', desc: '奇异植物在夜里发光', valueMul: 1.2, topic: 'ecology' },
  { id: 'ice_spires', name: '冰塔林', desc: '冰原与冻海上耸立成片冰塔', valueMul: 1.1, topic: 'minerals' },
];
