import type { BodyFamily } from '../bodies/BodyView';
import { Rng, mixSeed } from '../core/rng';

/**
 * Chinese body names (2–3 characters) built from imagery that suits each archetype — 海洋 → 澜/汐/渊,
 * 熔岩 → 烬/焰/赤, 冰川 → 霜/凛/玥, 恒星 → 曜/辉/昙 … — plus catalogue codes (`PC-0042`) and a romanised
 * designation for flavour. Names are deterministic per seed and never repeat within a save: a
 * collision re-rolls deterministically, so the same save always produces the same names.
 *
 * Forms: head+core (碧澜) · head+core+tail (碧澜洲) · head+mid+core (碧云澜).
 * Every character carries its pinyin (written `字pinyin`, toneless), used by `romanize`.
 */

interface ThemeSource {
  head: string;
  core: string;
  tail: string;
}

/** Shared middle characters for the head+mid+core form. */
const MID = '云yun 月yue 星xing 风feng 霞xia 烟yan 雨yu 雪xue 光guang 影ying 露lu 晨chen';

const THEME_SOURCES: Record<string, ThemeSource> = {
  // terrestrial
  verdant: {
    head: '翠cui 青qing 苍cang 碧bi 葱cong 郁yu 芳fang 春chun 晴qing 和he 嘉jia 熙xi 蔚wei 清qing 灵ling 云yun 岚lan 暖nuan 稚zhi 若ruo',
    core: '林lin 森sen 苑yuan 茵yin 芊qian 野ye 萝luo 菁jing 蘅heng 芷zhi 棠tang 桐tong 樾yue 荫yin 禾he 蓁zhen 苒ran 薇wei 萱xuan 芃peng',
    tail: '洲zhou 原yuan 境jing 乡xiang 谷gu 园yuan 泽ze',
  },
  ocean: {
    head: '碧bi 沧cang 蔚wei 澄cheng 清qing 素su 云yun 月yue 星xing 夜ye 晓xiao 霁ji 静jing 幽you 远yuan 银yin 玉yu 琉liu 深shen',
    core: '澜lan 汐xi 渊yuan 溟ming 澈che 潮chao 漪yi 泓hong 涟lian 浔xun 漾yang 汀ting 湄mei 渚zhu 瀛ying 泷long 浦pu 湾wan 波bo 沄yun',
    tail: '海hai 洲zhou 岛dao 屿yu 境jing 乡xiang',
  },
  glacier: {
    head: '素su 皓hao 银yin 寒han 清qing 凝ning 玉yu 霁ji 雪xue 月yue 晞xi 白bai 冷leng 苍cang 静jing 莹ying 皑ai 瑶yao 琼qiong',
    core: '霜shuang 凛lin 玥yue 凇song 冽lie 霰xian 澌si 璃li 凌ling 冰bing 雪xue 晶jing 寒han 素su',
    tail: '原yuan 境jing 峰feng 川chuan 岭ling 野ye',
  },
  lava: {
    head: '赤chi 绛jiang 朱zhu 丹dan 玄xuan 炽chi 赫he 熠yi 煌huang 烈lie 灼zhuo 绯fei 彤tong 曜yao 炎yan 金jin',
    core: '烬jin 焰yan 炎yan 焱yan 灼zhuo 燎liao 炽chi 煌huang 烁shuo 焚fen 熔rong 炬ju 烽feng 煜yu 燧sui',
    tail: '原yuan 渊yuan 峰feng 境jing 谷gu 墟xu',
  },
  desert: {
    head: '金jin 赭zhe 黄huang 苍cang 远yuan 旷kuang 长chang 孤gu 落luo 烟yan 曦xi 暮mu 赤chi 丹dan 茫mang 浩hao 朔shuo 西xi',
    core: '沙sha 砂sha 丘qiu 漠mo 垣yuan 驿yi 碛qi 埃ai 尘chen 烟yan 兰lan 煌huang 戈ge 野ye',
    tail: '原yuan 境jing 洲zhou 垣yuan 野ye',
  },
  crystal: {
    head: '琉liu 璇xuan 琼qiong 玲ling 瑾jin 璨can 琅lang 莹ying 翡fei 曜yao 琳lin 瑶yao 珂ke 晶jing 霓ni 虹hong 皎jiao 明ming 澈che',
    core: '晶jing 璃li 瑛ying 珑long 瑾jin 璨can 琅lang 玖jiu 珀po 翡fei 曜yao 莹ying 琳lin 瑶yao 珂ke 璇xuan 琼qiong 玥yue 瑜yu 琮cong',
    tail: '境jing 宫gong 原yuan 域yu 洲zhou',
  },
  barren: {
    head: '寂ji 孤gu 冥ming 玄xuan 苍cang 默mo 古gu 旧jiu 灰hui 残can 荒huang 凛lin 幽you 远yuan 冷leng 空kong 暗an',
    core: '岩yan 磐pan 岑cen 嶂zhang 墟xu 陨yun 岫xiu 峦luan 崖ya 碣jie 石shi 砾li 尘chen 丘qiu',
    tail: '星xing 原yuan 野ye 境jing',
  },
  xeno: {
    head: '幻huan 绮qi 魅mei 奇qi 荧ying 紫zi 绯fei 靛dian 迷mi 霓ni 异yi 秘mi 灵ling 萤ying 黛dai 胭yan 绛jiang',
    core: '藤teng 蔓man 萝luo 蕈xun 苔tai 蕨jue 芜wu 翳yi 蘅heng 茑niao 葵kui 苓ling 芝zhi 蔻kou 荼tu 蘼mi',
    tail: '林lin 境jing 野ye 原yuan',
  },
  ecumenopolis: {
    head: '永yong 长chang 未wei 天tian 星xing 玉yu 金jin 华hua 明ming 宸chen 昭zhao 煌huang 霓ni 曜yao 万wan 千qian 九jiu 极ji',
    core: '都du 城cheng 阙que 京jing 廷ting 衢qu 楼lou 阁ge 宸chen 坊fang 晖hui 垣yuan 枢shu 塔ta 庭ting 寰huan 央yang',
    tail: '城cheng 都du 宫gong 境jing 港gang',
  },
  eyeball: {
    head: '晨chen 暮mu 瞳tong 曦xi 霜shuang 曜yao 昼zhou 冥ming 映ying 衡heng 半ban 极ji 晓xiao 昏hun 寒han 炽chi',
    core: '瞳tong 环huan 暮mu 晓xiao 境jing 洲zhou 渊yuan 曜yao 霜shuang 衡heng 界jie 眸mou 泽ze 汐xi',
    tail: '星xing 境jing 洲zhou 环huan',
  },
  // giants
  jovian: {
    head: '苍cang 浩hao 鸿hong 弥mi 巨ju 太tai 玄xuan 雄xiong 坤kun 洪hong 宏hong 沧cang 瀚han 擎qing',
    core: '霆ting 雷lei 涡wo 旋xuan 穹qiong 瀚han 岚lan 坤kun 衡heng 岳yue 钧jun 宇yu 霄xiao',
    tail: '星xing 宫gong 域yu',
  },
  icegiant: {
    head: '靛dian 沧cang 渺miao 冥ming 澈che 凝ning 霁ji 苍cang 碧bi 青qing 幽you 寒han 远yuan 蔚wei',
    core: '澈che 渊yuan 溟ming 漪yi 凛lin 霁ji 澜lan 寒han 渺miao 黛dai 涵han 澄cheng 霜shuang',
    tail: '星xing 境jing 域yu',
  },
  exoticgiant: {
    head: '瑰gui 绮qi 霓ni 绚xuan 锦jin 霞xia 彩cai 黛dai 韶shao 绯fei 紫zi 琼qiong 云yun',
    core: '霓ni 虹hong 斓lan 锦jin 霞xia 彩cai 缎duan 绫ling 罗luo 纱sha 绡xiao 绮qi',
    tail: '星xing 宫gong 域yu',
  },
  hotjupiter: {
    head: '炽chi 焚fen 灼zhuo 赫he 曦xi 煊xuan 焕huan 烈lie 赤chi 绛jiang 煌huang 金jin 熔rong',
    core: '炽chi 焚fen 灼zhuo 曦xi 煊xuan 焕huan 炎yan 曜yao 晖hui 燎liao 煌huang 熙xi 燧sui',
    tail: '星xing 宫gong 域yu',
  },
  roguegiant: {
    head: '孤gu 游you 冥ming 玄xuan 幽you 暗an 寂ji 远yuan 寒han 夜ye 漂piao 漫man 邃sui 墨mo',
    core: '行xing 客ke 影ying 烬jin 澜lan 涡wo 魄po 烛zhu 渊yuan 霄xiao 岚lan 辉hui',
    tail: '星xing 域yu 客ke',
  },
  // stars
  reddwarf: {
    head: '绛jiang 丹dan 朱zhu 彤tong 赭zhe 暮mu 微wei 萤ying 烛zhu 赤chi 茜qian 绯fei',
    core: '烛zhu 萤ying 彤tong 丹dan 晖hui 曛xun 霞xia 焰yan 灯deng 绛jiang 茜qian',
    tail: '星xing 宿xiu 辰chen',
  },
  yellowdwarf: {
    head: '曜yao 辉hui 旭xu 晞xi 昕xin 晔ye 暄xuan 煦xu 晖hui 曦xi 昭zhao 金jin 和he 明ming 景jing',
    core: '曜yao 辉hui 昙tan 旭xu 晞xi 昕xin 晔ye 暄xuan 煦xu 晖hui 曦xi 昭zhao 阳yang 晟sheng 昀yun',
    tail: '星xing 宿xiu 辰chen',
  },
  bluegiant: {
    head: '苍cang 皓hao 璇xuan 太tai 天tian 青qing 碧bi 玄xuan 浩hao 曜yao 极ji',
    core: '曜yao 辉hui 皓hao 璇xuan 穹qiong 辰chen 昊hao 旻min 晶jing 昙tan',
    tail: '星xing 宿xiu 垣yuan',
  },
  whitedwarf: {
    head: '皎jiao 皓hao 素su 晞xi 霜shuang 玉yu 银yin 白bai 清qing 冷leng 寂ji 微wei',
    core: '皎jiao 皓hao 素su 晞xi 霜shuang 玉yu 银yin 昙tan 魄po 婵chan 镜jing',
    tail: '星xing 宿xiu 辰chen',
  },
  pulsar: {
    head: '律lü 磬qing 弦xian 钟zhong 鸣ming 琴qin 疾ji 迅xun 恒heng 永yong 清qing 玄xuan',
    core: '律lü 磬qing 弦xian 钟zhong 鸣ming 琴qin 籁lai 韵yun 铎duo 笙sheng 筝zheng',
    tail: '星xing 宿xiu 辰chen',
  },
  binary: {
    head: '双shuang 联lian 交jiao 共gong 映ying 旋xuan 伴ban 织zhi 连lian 并bing 曜yao 曦xi',
    core: '璧bi 曜yao 辉hui 弦xian 舞wu 辰chen 镜jing 宿xiu 枢shu 衡heng 焰yan 桥qiao',
    tail: '星xing 宿xiu 仪yi',
  },
  // megastructures
  dyson: {
    head: '穹qiong 天tian 太tai 玄xuan 永yong 恒heng 大da 极ji 星xing 日ri',
    core: '穹qiong 阙que 璇xuan 玑ji 衡heng 枢shu 鼎ding 冕mian 幕mu 宇yu',
    tail: '宫gong 城cheng 环huan',
  },
  ringworld: {
    head: '环huan 天tian 玉yu 金jin 长chang 永yong 星xing 太tai',
    core: '环huan 轮lun 冕mian 镯zhuo 璧bi 珏jue 弧hu 舆yu',
    tail: '城cheng 宫gong 境jing',
  },
  alderson: {
    head: '星xing 天tian 玉yu 金jin 璇xuan 浑hun 太tai 寰huan 永yong 辰chen',
    core: '盘pan 仪yi 晷gui 舆yu 衡heng 玑ji 轮lun 庭ting 洲zhou 镜jing',
    tail: '盘pan 仪yi 境jing 庭ting',
  },
  // anomalies
  blackhole: {
    head: '渊yuan 冥ming 玄xuan 幽you 虚xu 夜ye 墨mo 寂ji 永yong 深shen 暗an 默mo 太tai',
    core: '渊yuan 冥ming 墟xu 寂ji 玄xuan 幽you 虚xu 夜ye 默mo 瞳tong',
    tail: '眼yan 域yu 墟xu 渊yuan',
  },
  shattered: {
    head: '碎sui 裂lie 残can 断duan 离li 散san 坠zhui 落luo 孤gu 星xing',
    core: '玉yu 镜jing 璃li 晶jing 烬jin 屑xie 珏jue 岩yan 弦xian',
    tail: '墟xu 域yu 带dai',
  },
  nebula: {
    head: '云yun 雾wu 霭ai 岚lan 梦meng 初chu 萌meng 绮qi 霓ni 星xing 青qing 紫zi',
    core: '云yun 雾wu 霭ai 岚lan 梦meng 萌meng 蕴yun 霓ni 纱sha 絮xu',
    tail: '境jing 域yu 海hai',
  },
  skyisles: {
    head: '浮fu 云yun 天tian 雾wu 空kong 凌ling 轻qing 远yuan 碧bi 沧cang',
    core: '岫xiu 洲zhou 岛dao 霄xiao 屿yu 峰feng 阙que 崖ya 瀑pu 岚lan',
    tail: '境jing 洲zhou 屿yu',
  },
  tempest: {
    head: '雷lei 霆ting 玄xuan 暗an 紫zi 震zhen 沉chen 赤chi 霄xiao 黑hei',
    core: '电dian 霆ting 海hai 渊yuan 潮chao 风feng 暴bao 鸣ming 涡wo',
    tail: '星xing 海hai 极ji',
  },
  magnetar: {
    head: '磁ci 缚fu 鸣ming 烈lie 绛jiang 沧cang 极ji 青qing 星xing 织zhi',
    core: '弦xian 脉mai 缚fu 潮chao 弧hu 索suo 冕mian 核he 轰hong 震zhen',
    tail: '星xing 辰chen 宿xiu',
  },
  cylinder: {
    head: '恒heng 银yin 旋xuan 永yong 千qian 绿lü 星xing 翔xiang 归gui 安an',
    core: '舟zhou 廊lang 航hang 轮lun 轴zhou 园yuan 穹qiong 港gang 辰chen 环huan',
    tail: '城cheng 港gang 坞wu 舟zhou',
  },
  comet: {
    head: '流liu 飞fei 银yin 雪xue 霜shuang 青qing 长chang 玉yu 远yuan 巡xun',
    core: '彗hui 羽yu 芒mang 翎ling 尾wei 信xin 渡du 迹ji 纱sha 翼yi',
    tail: '星xing 辰chen 彗hui',
  },
  galaxy: {
    head: '天tian 云yun 绮qi 繁fan 浩hao 星xing 光guang 沉chen 旋xuan 银yin',
    core: '川chuan 环huan 织zhi 河he 潮chao 瀚han 海hai 涡wo 带dai 璇xuan',
    tail: '河he 界jie 系xi 海hai',
  },
  protodisc: {
    head: '初chu 创chuang 启qi 萌meng 晨chen 尘chen 曦xi 育yu 溯su 源yuan 鸿hong 胎tai',
    core: '盘pan 涡wo 尘chen 环huan 澜lan 烬jin 胚pei 弦xian 轮lun 汐xi',
    tail: '盘pan 域yu 涡wo',
  },
};

/** Themes used when an archetype has none of its own (new archetypes land before their names). */
const FAMILY_THEMES: Record<BodyFamily, readonly string[]> = {
  terrestrial: ['verdant', 'ocean', 'glacier', 'lava', 'desert', 'crystal', 'barren', 'xeno', 'ecumenopolis', 'eyeball', 'skyisles'],
  giant: ['jovian', 'icegiant', 'exoticgiant', 'hotjupiter', 'roguegiant', 'tempest'],
  star: ['reddwarf', 'yellowdwarf', 'bluegiant', 'whitedwarf', 'pulsar', 'binary', 'magnetar'],
  structure: ['dyson', 'ringworld', 'alderson', 'cylinder'],
  anomaly: ['blackhole', 'shattered', 'nebula', 'protodisc', 'comet', 'galaxy'],
};

interface Theme {
  head: string[];
  core: string[];
  tail: string[];
}

const PINYIN = new Map<string, string>();

function parsePool(src: string): string[] {
  const out: string[] = [];
  for (const token of src.split(/\s+/)) {
    if (!token) continue;
    const ch = String.fromCodePoint(token.codePointAt(0)!);
    const py = token.slice(ch.length);
    if (!PINYIN.has(ch)) PINYIN.set(ch, py);
    if (!out.includes(ch)) out.push(ch);
  }
  return out;
}

const MID_POOL = parsePool(MID);
const THEMES = new Map<string, Theme>();
for (const [id, src] of Object.entries(THEME_SOURCES)) {
  THEMES.set(id, { head: parsePool(src.head), core: parsePool(src.core), tail: parsePool(src.tail) });
}

function mergeThemes(ids: readonly string[]): Theme {
  const t: Theme = { head: [], core: [], tail: [] };
  for (const id of ids) {
    const s = THEMES.get(id);
    if (!s) continue;
    for (const k of ['head', 'core', 'tail'] as const) for (const ch of s[k]) if (!t[k].includes(ch)) t[k].push(ch);
  }
  return t;
}

const FAMILY_MERGED = new Map<BodyFamily, Theme>();
for (const f of Object.keys(FAMILY_THEMES) as BodyFamily[]) FAMILY_MERGED.set(f, mergeThemes(FAMILY_THEMES[f]));
const ALL_MERGED = mergeThemes([...THEMES.keys()]);

/** Theme pools for an archetype (falls back to its family's merged pools, then everything). */
export function nameTheme(archetype: string, family?: BodyFamily): Theme {
  return THEMES.get(archetype) ?? (family ? FAMILY_MERGED.get(family) : undefined) ?? ALL_MERGED;
}

/** Every character any name can contain (for tests and font subsetting). */
export function nameCharacters(): string[] {
  return [...PINYIN.keys()];
}

function compose(theme: Theme, rng: Rng): string {
  const u = rng.next();
  const head = rng.pick(theme.head);
  if (u < 0.55 || theme.tail.length === 0) return head + rng.pick(theme.core);
  if (u < 0.8) return head + rng.pick(theme.core) + rng.pick(theme.tail);
  return head + rng.pick(MID_POOL) + rng.pick(theme.core);
}

function hasRepeat(name: string): boolean {
  const chars = [...name];
  return new Set(chars).size !== chars.length;
}

/** Heavenly stems for the last-resort suffix (碧澜乙). */
const STEMS = parsePool('乙yi 丙bing 丁ding 戊wu 己ji 庚geng 辛xin 壬ren 癸gui');
const SALT_NAME = 0x4e41e5;

/**
 * A name for a body, unique against `isTaken`. Deterministic: the same seed and the same taken
 * set always give the same name. Tries the archetype's own imagery first, then its family's, then
 * all themes; in the (practically unreachable) case that every attempt collides, appends a
 * heavenly stem (碧澜乙) or a number.
 */
export function bodyName(archetype: string, family: BodyFamily | undefined, seed: number, isTaken: (name: string) => boolean = () => false): string {
  const own = nameTheme(archetype, family);
  const wider = family ? (FAMILY_MERGED.get(family) ?? ALL_MERGED) : ALL_MERGED;
  let first = '';
  for (let attempt = 0; attempt < 64; attempt++) {
    const theme = attempt < 24 ? own : attempt < 44 ? wider : ALL_MERGED;
    const rng = new Rng(mixSeed(seed >>> 0, SALT_NAME + attempt));
    const name = compose(theme, rng);
    if (hasRepeat(name)) continue;
    if (!first) first = name;
    if (!isTaken(name)) return name;
  }
  const base = first || own.head[0] + own.core[0];
  for (const stem of STEMS) if (!isTaken(base + stem)) return base + stem;
  for (let k = 2; ; k++) if (!isTaken(`${base}${k}`)) return `${base}${k}`;
}

/** Catalogue code for the n-th discovery of a save (0-based index → PC-0001). */
export function catalogueCode(index: number): string {
  return `PC-${String(Math.max(0, Math.floor(index)) + 1).padStart(4, '0')}`;
}

/** Toneless pinyin of a generated name, e.g. 碧澜 → Bilan ('' if a character is unknown). */
export function romanize(name: string): string {
  let out = '';
  for (const ch of name) {
    const py = PINYIN.get(ch);
    if (py === undefined) return /^[\x20-\x7e]*$/.test(ch) ? out + ch : '';
    out += py;
  }
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/** Catalogue line for placards, e.g. `PC-0042 · OCEAN WORLD`. */
export function designation(code: string, nameEn?: string): string {
  return nameEn ? `${code} · ${nameEn.toUpperCase()}` : code;
}
