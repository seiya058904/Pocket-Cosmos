import { acquireCellular } from '../../render/cellular';
import { acquireTerrainMicroTexture } from '../../render/materials/microTexture';
import type { ArchetypeDef, FamilyModule } from '../../cosmos/archetypes';
import type { BodySpec } from '../../cosmos/spec';
import { measureTerrestrial, planetParamsOf, warmMeasureWorker } from './measure';
import { isSkyChart } from './skyChart';
import { terrainService } from './TerrainService';
import { TerrestrialView } from './TerrestrialView';
import { TERRESTRIAL_TRAITS } from './traits';
import { buildBarren, buildCrystal, buildDesert, buildEcumenopolis, buildEyeball, buildGlacier, buildLava, buildOcean, buildSkyIsles, buildVerdant, buildXeno } from './worlds';

/*
 * Terrestrial family: rocky worlds with sub-variants (see worlds.ts). `render` is
 * { planet: PlanetParams (fully resolved), variant: string }.
 */

const archetypes: ArchetypeDef[] = [
  {
    id: 'verdant',
    family: 'terrestrial',
    name: '生态行星',
    nameEn: 'Verdant World',
    blurb: '森林、草原与海岸交织的宜居世界',
    gradeWeights: [5, 5, 4, 3, 2],
    build: buildVerdant,
  },
  {
    id: 'ocean',
    family: 'terrestrial',
    name: '海洋世界',
    nameEn: 'Ocean World',
    blurb: '碧海无垠，群岛与环礁星罗棋布',
    gradeWeights: [4, 4, 3, 3, 2],
    build: buildOcean,
  },
  {
    id: 'glacier',
    family: 'terrestrial',
    name: '冰川世界',
    nameEn: 'Glacial World',
    blurb: '冰封的海与雪原，极光常驻夜空',
    gradeWeights: [4, 3, 3, 2, 1],
    build: buildGlacier,
  },
  {
    id: 'lava',
    family: 'terrestrial',
    name: '熔岩世界',
    nameEn: 'Lava World',
    blurb: '熔岩之海与火山，大地仍在燃烧',
    gradeWeights: [3, 3, 3, 2, 1],
    build: buildLava,
  },
  {
    id: 'desert',
    family: 'terrestrial',
    name: '荒漠世界',
    nameEn: 'Desert World',
    blurb: '沙丘、峡谷与绿洲，烈日下的古老大地',
    gradeWeights: [6, 4, 3, 2, 1],
    build: buildDesert,
  },
  {
    id: 'crystal',
    family: 'terrestrial',
    name: '晶体世界',
    nameEn: 'Crystal World',
    blurb: '整片大地结晶，晶脉在暗处发光',
    gradeWeights: [0, 1, 2, 3, 2],
    build: buildCrystal,
  },
  {
    id: 'barren',
    family: 'terrestrial',
    name: '荒芜岩星',
    nameEn: 'Barren Rock',
    blurb: '布满陨坑的寂静岩石世界',
    gradeWeights: [8, 4, 2, 1, 0.5],
    build: buildBarren,
  },
  {
    id: 'xeno',
    family: 'terrestrial',
    name: '异星丛林',
    nameEn: 'Xeno Jungle',
    blurb: '蘑菇树、珊瑚树与发光植物的异色丛林',
    gradeWeights: [0.5, 1, 2, 3, 3],
    build: buildXeno,
  },
  {
    id: 'ecumenopolis',
    family: 'terrestrial',
    name: '都市星球',
    nameEn: 'Ecumenopolis',
    blurb: '城市覆盖整颗星球，夜面灯火如织',
    gradeWeights: [0, 0, 1, 2, 3],
    build: buildEcumenopolis,
  },
  {
    id: 'skyisles',
    family: 'terrestrial',
    name: '浮岛世界',
    nameEn: 'Sky Islands',
    blurb: '群山悬在云海之巅。穿过浪花和雾气，沿瀑布上溯至空中的森林。',
    gradeWeights: [0, .93, 1.8, 2.66, 3],
    build: buildSkyIsles,
  },
  {
    id: 'eyeball',
    family: 'terrestrial',
    name: '潮汐锁星',
    nameEn: 'Eyeball World',
    blurb: '一面永昼灼热、一面永夜冰封，晨昏环带绽放生机',
    gradeWeights: [1, 2, 3, 3, 2],
    build: buildEyeball,
  },
];

const family: FamilyModule = {
  family: 'terrestrial',
  archetypes,
  traits: TERRESTRIAL_TRAITS,
  createView(spec: BodySpec, opts) {
    const { params: planet } = planetParamsOf(spec);
    const hero = opts.role === 'hero';
    // Museum orbs are small on screen: coarse mesh, low quality, no shadow maps, few props.
    return new TerrestrialView(planet, {
      quality: hero ? opts.quality : 'low',
      shadows: hero,
      flight: hero,
      priority: hero ? 10 : 0,
      frequency: hero ? undefined : 36,
      maxProps: hero ? undefined : 900,
      traits: spec.traits,
      sky: spec.archetype==='skyisles' && isSkyChart(spec.render.sky) ? spec.render.sky : undefined,
      heightFieldSize: hero ? (opts.quality === 'low' ? 256 : 512) : 128,
    });
  },
  prepare() {
    acquireTerrainMicroTexture();
    acquireCellular();
    if (typeof window !== 'undefined' && typeof Worker !== 'undefined') {
      terrainService();
      warmMeasureWorker();
    }
  },
  measure: measureTerrestrial,
};

export default family;
