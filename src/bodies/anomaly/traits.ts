import type { TraitDef } from '../../cosmos/archetypes';

/**
 * Anomaly traits. Every trait a build returns changes the render parameters so it is clearly
 * visible on the body (see params.ts).
 */
export const ANOMALY_TRAITS: readonly TraitDef[] = [
  // black hole
  { id: 'jets', name: '光速喷流', desc: '两极射出接近光速的等离子束', valueMul: 1.3, topic: 'energy' },
  { id: 'einstein_ring', name: '引力透镜', desc: '背后的星系被弯折成一道爱因斯坦环', valueMul: 1.25, topic: 'trait' },
  { id: 'blazing_disc', name: '炽盘', desc: '吸积盘白热炽亮，内缘几近蓝白', valueMul: 1.18, topic: 'energy' },
  { id: 'companion', name: '伴星', desc: '一颗恒星绕行其侧，光线被引力弯折', valueMul: 1.22, topic: 'trait' },
  { id: 'quasar', name: '类星体', desc: '亮过整个星系的活动核心', valueMul: 1.6, topic: 'energy' },
  { id: 'wormhole', name: '虫洞', desc: '视界彼端映出另一片星空', valueMul: 1.75, topic: 'trait' },
  // shattered planet
  { id: 'molten_core', name: '熔融之核', desc: '裸露的星核仍在翻涌燃烧', valueMul: 1.2, topic: 'energy' },
  { id: 'debris_ring', name: '碎屑环', desc: '碎石与尘埃聚成一道环带', valueMul: 1.15, topic: 'trait' },
  { id: 'crystal_heart', name: '晶化', desc: '断面结晶，星核化作一颗巨晶', valueMul: 1.4, topic: 'minerals' },
  { id: 'embers', name: '余烬', desc: '炽热的碎屑拖着火光四散', valueMul: 1.12, topic: 'energy' },
  { id: 'fossil_sea', name: '干涸古海', desc: '龟裂的古海床留在碎块表面', valueMul: 1.1, topic: 'minerals' },
  // nebula
  { id: 'young_stars', name: '新生恒星', desc: '一簇炽热的年轻恒星刚刚点亮', valueMul: 1.25, topic: 'energy' },
  { id: 'pillars', name: '尘埃之柱', desc: '高耸的暗尘柱迎着星光生长', valueMul: 1.3, topic: 'trait' },
  { id: 'hh_jets', name: '原星喷流', desc: '新生恒星两极射出细长的喷流', valueMul: 1.18, topic: 'trait' },
  { id: 'wind_cavity', name: '星风空腔', desc: '星风在云心吹出一个发光的空腔', valueMul: 1.15, topic: 'trait' },
  { id: 'reflection', name: '反射星云', desc: '尘埃反射星光，泛着幽蓝', valueMul: 1.12, topic: 'trait' },
  // Active comet
  { id: 'ion_tail', name: '离子长尾', desc: '离子顺着恒星风飘散，与弯曲的尘尾分离', valueMul: 1.09, topic: 'energy' },
  { id: 'double_lobe', name: '双瓣彗核', desc: '两块冰岩在狭窄的颈部相连', valueMul: 1.14, topic: 'minerals' },
  { id: 'ice_geysers', name: '冰尘喷泉', desc: '阳光照进深坑，升华的冰携尘喷出', valueMul: 1.18, topic: 'energy' },
  { id: 'comet_train', name: '彗核列车', desc: '解体的冰核碎片排成长列，拖出细长尾迹', valueMul: 1.27, topic: 'trait' },
  // Galaxies
  { id: 'grand_design', name: '旋臂长廊', desc: '年轻的蓝星沿着尘埃暗带汇成旋臂', valueMul: 1.15, topic: 'trait' },
  { id: 'stellar_bar', name: '恒星棒', desc: '金色的星棒横贯银心，两端各牵出一条旋臂', valueMul: 1.18, topic: 'trait' },
  { id: 'ringburst', name: '车轮星环', desc: '撞击波扫过盘面，在外圈点燃一环新星', valueMul: 1.26, topic: 'trait' },
  { id: 'tidal_bridge', name: '潮汐星桥', desc: '引力把旋臂拉长，搭向一旁的小星系', valueMul: 1.31, topic: 'trait' },
  { id: 'starburst', name: '恒星暴增', desc: '密集的恒星在红色发光云团中诞生', valueMul: 1.2, topic: 'energy' },
  // protoplanetary disc
  { id: 'protoplanets', name: '原行星胚胎', desc: '炽热的幼年行星正在清扫出的环缝中吸积成长', valueMul: 1.24, topic: 'trait' },
  { id: 'alma_gaps', name: '尘埃环缝', desc: '引力共振在尘埃盘上刻出锐利的同心暗缝', valueMul: 1.16, topic: 'trait' },
  { id: 'spiral_wake', name: '旋臂尾迹', desc: '引力扰动在盘面卷出优美的螺旋密度波', valueMul: 1.2, topic: 'energy' },
];
