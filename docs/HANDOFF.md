# Pocket Cosmos · 旗舰迭代接手文档

## V5 · 天体、飞行与馆藏

当前版本 5.0.0，含 34 个原型与 88 个不同特质。见 [V5](V5.md) 和 [浏览器验证](../scripts/qa/README.md)。
旧藏品优先保留可用的渲染参数，身份与估值独立校验。改生成器前请先读 `tests/body-spec.test.ts`。
本次只验证桌面环境。下面的 V4 与更早内容留作历史记录。

## V4 · 交互与空间连续性

从 `a7bc8cb` 出发。[交互矩阵与诊断](INTERACTION.md) 记录基线。阶段提交包括
`d555171`（诊断）、`9491417`（复用地形索引）、`b2e8b44`（连续镜头）、`94a2c5f`（输入、声音）。
本地证据在 `evidence.local/v4`，录屏与无录屏计时分开。复测用生产预览与
`node --import ./scripts/register-ts.mjs scripts/qa/transfers.mjs --port 5384`。
`3e18889` 重构展签、舱位、馆藏及 HUD，`08e7fcc` 调整航向和跨屏构图，`cb2fa69` 修复滚轮半格与长展签回程。
本地验收包括 28 个原型、27 次连续往返、44 个尺寸与场景检查点、离线升级与存档恢复。
本机对照页为 `evidence.local/v4/index.html`，原始取证不进 Git。
正式部署按本次 Pages 运行、线上 `revision.txt` 和隔离浏览器报告核对，不能从提交推断。

## 历史背景

上游作者已同意公开二创源代码和可玩版本。发布范围及署名见 [NOTICE.md](../NOTICE.md)。以下旧计划中的本地限制保留为当时的实施记录。

## 2026-12-03 · 冷启动复验

- 首次打开鉴定操作区时，Chromium 跟踪记录到按钮描边的首次栅格化占用 GPU 线程约 111 ms。斜角改用单色多边形描边，保留按压、焦点态和配色。关闭印章滤镜或模糊的对照样本仍出现原峰值。
- `AudioEngine.prepare()` 在加载幕中准备 48 kHz 上下文。真实手势仍负责构建混音图和恢复播放，构造受限时保留手势内创建的路径。浏览器验收同时检查播放时钟、音源和切舱复用。
- 本地冷启动证据保存在 `evidence.local/flagship-cold-2026-12-03/`。同机首轮复验中，首次开舱／鉴定最大帧间隔为 37.5 ms，首次设置手势的测量窗口最大帧间隔为 25.1 ms。

## 2026-12-02 · M0–M5 本地候选

- 当前候选在 `flagship/implementation`，由 `ba10055` 起步。`master` 和 `b7f2d74` 保留作对照。
- M0 冻结 23 个旧规格、测量值和九个地表网格指纹。浏览器入口与参数见 [QA 说明](../scripts/qa/README.md)。
- M1 已覆盖 Worker 池失败、待处置重试、收藏／取出失败恢复、馆内取消，以及存档槽写前冲突检查。双槽校验覆盖可观察到的陈旧写入。
- M2–M3 已实现五家族材质升级和混排样片。低画质 1,380 帧矩阵、高画质 69 帧抽样，以及覆盖变体和特质的 98 张补充样本均无异常。首轮独立盲测发现海洋／冰川混淆，调整后换种子由两位独立评审复测，均为 23/23。
- M4 已统一动效、减少动态、探索舱预建与预编译、馆内焦点和特质标针。桌面、触屏及故障注入走真实入口。25 次压力测试完成，后段纹理／程序计数稳定在 20／41，几何数量随新增藏品增加。
- RX 7900 XT 上对 23 个原型做了 1080p 基线比较，全部通过对应 GPU 预算，五家族混排 12 格的增量为 0.60 ms。暖机旅程最大帧间隔 6.4 ms；冷启动首开／鉴定仍观测到 106.2 ms 的峰值。
- 高、低画质各跑 12 次四档循环切舱，模型、几何和程序引用复用，两档最大帧间隔均为 6.3 ms。首次用户手势单列，创建 AudioContext 约 47 ms，所在帧间隔约 69 ms。
- M5 的本地证据保存在 `evidence.local/flagship-2026-12-02/`，包含两轮混淆矩阵、混排图、GPU 样本和离线记录。离线根路径、子路径和双标签 A→B 更新已验证。生产构建默认使用 `dist/`。
- 新地貌改变了少量新生成规格的测量值。五策略模拟的四档价值／价格比为 1.40／1.52／1.43／1.20，全卖路线仍为 7／19／41。保留原校准表以保持旧待鉴定规格的估值口径。

给子代理的统一任务说明见 [FLAGSHIP-BRIEF.md](FLAGSHIP-BRIEF.md)。以下保留早期 WIP 状态与原批准计划作为历史记录。

## 第一部分 · 历史接手说明（2026-11-29）

### 当前进度
- 阶段 0（基线）：已完成。
- 阶段 1（第一轮并行）：四个 Sub-agent（A 地表美术、B 巨星与恒星、C 巨构与异象、D 交互动效）因额度用尽中途中断。
- 阶段 2–4（集成审查、第二轮、终验）：未开始。E（性能）和 Q（质检）尚未启动。

### `master` 分支（已验证：类型检查通过、24/24 测试通过、23 个原型渲染无错误）
- 本地 git，有基线提交和若干检查点。
- lab 页 `__lab.bench(frames)`：返回每帧 GPU 耗时中位数；lab 支持 `zoom=`（近景）和 `sun=`（侧光）查询参数。
- 巨构（C 已完成的一步）：程序线条抗锯齿；每套配色有自己的材质（珐琅、透窗珐琅、黑曜石镜面、刻面宝石玻璃），带工作室环境反射。
- 截图脚本在 `scripts/qa/`：`shoot-lab.mjs`、`contact.mjs`。

### `wip/flagship-round1` 分支（未完成、未审查；类型检查和测试通过，23 个原型都能渲染）
- A 地表：`terrain.ts`、`ocean.ts`、`clouds.ts`、`shaders/common.ts` 的光照改了一部分。荒芜岩星边缘出现过曝眩光，需修复。
- B 巨行星：`giant/params.ts`、`shaders.ts`、`GiantView.ts` 刚开始改（瑰丽巨星独立结构、行星环方位细节、云带周期性闪动）。恒星尚未动。
- C 黑洞：`BlackHoleView.ts` 的变体改造在编辑中途被打断，画面有白色眩光，需审查。星云和碎裂星尚未动。
- D UI：动效令牌（`src/ui/motion.ts`、`Timeline.ts` 缓动）、大规模 `ui.css`/`UI.ts` 修改、`Flow.ts` 修复、馆内滑动速度与帧率解耦（`Museum.ts`）。尚未在真实游戏里验证；切舱过渡还没开始。

### 接手步骤
1. 起冻结的 dev server：`server: { hmr: false, watch: null }` 的临时 Vite 配置，端口自定。
2. 在 `master` 和 `wip/flagship-round1` 上分别用 `scripts/qa/shoot-lab.mjs` 截 23 个原型，再用 `contact.mjs` 拼图逐一对比；同时审 `git diff master..wip/flagship-round1`。
3. 保留好的部分，修掉两处眩光，D 的改动在真实游戏中走一遍全流程，然后合入 `master`。
4. 按第二部分的计划继续：
   1. A：逐像素高度立方体贴图，重塑较弱的原型。
   2. B：恒星。
   3. C：星云和碎裂星。
   4. D：P0/P1 清单（§一.2）。
   5. E：性能。
   6. Q：完整质检。
5. 每完成一步就提交（只在本地，不推送）。各 agent 进度记在各自的 `PROGRESS.md`，注意 Windows 上的换行符改动（提交前用 `git diff --numstat` 确认没有整文件改动）。

### 约束
- 本项目仅限本地私用（见 `NOTICE.md`），不得推送或部署。
- 存档兼容：原型 ID 和特质 ID 不删；新的结构性参数都是可选字段，缺省时走旧结构。

---

## 第二部分 · 实施计划


### Context

Pocket Cosmos 已完成五大家族（23 个原型）、完整流程、音频、存档与经济系统，功能完备、构建干净（24/24 测试）。本轮目标不是加功能，而是品质跃升：星球美术显著超越原项目 Tiny Planet、交互动效达到 iOS 原生级成熟度、性能不退化。三路只读调研（地表星球 vs 原项目、其余四家族、UI/动效/性能）结论如下。

### 一、现状差距（调研结论）

### 1. 星球美术
- **地表 9 原型共用一个高度场生成器**（`src/planet/generator.ts`），`crystalTerrain / volcanoes / dunes / city` 从不进入生成器，只进 shader 或道具 → 结构差异弱。
- **细节受限于顶点分辨率**：high 档 f=123（~151k 顶点），细节噪声波长粗于顶点间距；海岸线、海深跟随三角形边（`ocean.ts:45`）；近景缺乏逐像素细节。
- **光照模型偏简**：Lambert + Blinn-Phong 固定指数，无逐材质粗糙度；日夜遮罩用径向而非法线（`terrain.ts:427`）；无轮廓光、无无大气天体的 Hapke 漫反射。
- **平庸/重复原型**：
  - 地表：xeno（≈换色 verdant）、glacier（雪为单一平色，大面积白球）、barren（灰色生物群系带毫无物理含义、无月海/射纹坑）、ocean（pelagic≈蓝球）、desert（沙丘纹为全局大圆条纹）、ecumenopolis（立方体投影网格，面接缝/角落畸变）、lava（陆地暗沉泥糊，熔岩光不照亮周边）。
  - 其他：exoticgiant≈换色 jovian；黑洞 classic/hot/ember 仅温度差；红/黄矮星在馆内几乎只差颜色；碎裂星 terran/desert/ice 与星云 5 变体均为纯换色；冰巨星接近无特征渐变球；热木星日面泥褐；白矮星星云 5 套配色同一色系；行星环无方位结构（无辐条/团块）；卫星为光滑球；巨行星永不触发辉光。
- **瑕疵**：巨构程序线条无抗锯齿（`structure/glsl.ts:261,842,888,892`，馆内距离会闪烁摩尔纹）；`uDustC` 死参数（`NebulaView.ts:37,274`）；巨行星 18 s 流场交叉淡化存在 9 s 细节脉动。

### 2. 前端交互动效
- **P0**：馆内筛选不重建铭牌（`Flow.ts:150-154`）；隐藏 UI 仅 opacity:0，仍可 Tab/读屏，诞生中可键盘切舱位导致重建（`ui.css:999`、`Flow.ts:98`）。
- **P1**：鉴赏中改筛选放错槽并等 2.5 s 超时；减少动态仅 CSS（相机飞行/震屏/闪光/计数全不受控）；设置弹层无焦点管理、瞬间关闭、Esc 监听泄漏；演出中可改画质导致同步重编译卡顿；切舱位重编译且瞬切；铭针每帧强制回流（`UI.ts:528`）。
- **动效语言缺失**：仅 2 个缓动变量、无时长令牌；18 种零散时长；`outSpring/outExpo/outQuint` 已定义但从未使用，全用 cubic；多处 `display` 瞬切与布局跳动（舱位选择器高度、顶栏 wordmark/返回互换）；悬停无 `(hover:hover)` 守卫、icon 按钮无 `:active/:focus-visible`；铭牌 CSS transition 与 JS 每帧写 opacity 冲突；新序列 `finish()` 前一序列导致跳变；鉴定扫描不可加速；无效返回按钮。
- **视觉系统漂移**：与 DESIGN §9 不符（冷白而非象牙、16% 黄铜细线、字距 0.08–0.5em、UI 有渐变）；字号 14 档无比例；颜色在 JS 重复定义。

### 3. 性能
- 自适应只调分辨率，演出期不冻结，着色器编译卡顿会拉低分辨率；每次调整重分配所有 RT。
- 大气 pass 无大气时仍全分辨率运行；多处 `backdrop-filter` 叠在每帧重绘的画布上；隐藏但已加载的馆内天体仍每帧 update；馆内加载无队列/取消；画质切换会把馆内 low 天体升级；若干每帧分配。

### 二、设计方向（统一艺术语言）

**北极星：「微缩宇宙标本」**：保留原项目的玩具立体模型魅力（块状地形、低多边形道具、蓬松云），叠加博物馆标本的材质真实感与光的考究。每个家族一种材质语言，在统一的光照/色调/调色体系下成立：

| 家族 | 材质语言 | 关键升级 |
|---|---|---|
| 地表 | 手工微缩模型 + 逐像素细节 | 烘焙高度立方体贴图→逐像素法线/海岸线；三平面细节纹理；按生物群系粗糙度 GGX；法线日夜线 + 柔和包裹 + 天空轮廓光；海洋次表面散射/大气反射/白浪；云自阴影 |
| 巨行星 | 流体大理石纹 | exotic 独立结构（V 形喷流、收束带、云顶高度明暗）；环辐条/密度波/团块；陨坑卫星；热木星日面硅酸盐云与可辉光热斑；冰巨星保底伴云/极冠 |
| 恒星 | 等离子 | 红矮星大黑子群+耀斑带 vs 黄矮星细米粒；弯曲盔状冕流+冕环；蓝巨星星风壳；白矮星多形态星云（环/猫眼/双极，非同色系）；馆内廉价细胞纹 |
| 巨构 | 精密工艺品（珠宝/钟表） | fwidth 抗锯齿；面板星光反射；按调色区分拉丝金属/陶瓷/玻璃；高级可环绕白矮星/脉冲星 |
| 异象 | 光学奇观 | 黑洞变体结构化（厚尘环/磁控丝状螺旋/锐利薄盘）+ 近景高频盘噪声；星云变体结构化（泡/柱/丝/双极）并接通 `uDustC`；碎裂星陨坑与变体断面材质（冰壁透光、砂岩层理） |

**原型重塑（不删除 ID，保证存档兼容）**：
- xeno → 独立生态：地层条带、地表生物荧光图案、菌伞/气泡地形风格，不再是换色地球。
- glacier → 蓝冰透光、冰裂隙与压力脊、雪面明暗变化与风蚀纹。
- barren → 月海填盆、射纹坑、风化层亮度由高度与陨坑驱动、Hapke 漫反射。
- ocean → 大陆架/海沟逐像素深度、群岛礁盘、开阔海白浪；pelagic 加洋流/浮游生物色带。
- desert → 局部扭曲的沙丘方向、真实台地几何。
- lava → 火山锥与破火山口真实隆起；熔岩照亮周边；矿物色彩提升陆地层次。
- crystal → 高度量化到 Voronoi 平面，晶面改变轮廓并投影。
- ecumenopolis → 二十面体/混合三平面城市网格，消除接缝。
- 每个原型内变体至少有一项结构或材质差异（不只是调色板）。

**动效语言（iOS 原则：响应即时、物理连续、可中断、克制）**：
- 时长令牌 `--dur-instant 120ms / --dur-quick 200ms / --dur-base 320ms / --dur-slow 480ms / --dur-scene 720ms`；缓动令牌 standard（expo-out，抵达）、emphasized（quint-out，标题/卡片）、exit（快入慢出，退场更短 ~0.7×）、inout（sine，相机）、spring（仅小反馈：按压回弹、印章、计数 bump）。CSS 与 JS（`Timeline.ts` ease）共享同一套数值。
- 规则：进入用位移+透明度+轻微缩放，退出更快；按压 `:active` 缩放 0.97 即时反馈；所有显隐走 transition + `inert`；不使用 `display` 瞬切；可中断动画从当前值继续（不 snap）；相机飞行与 UI 进出同步编排；减少动态模式统一由 JS `matchMedia` 驱动 Flow/CameraDirector/PostFX。
- 视觉系统回归 DESIGN §9：象牙文字、8–12% 象牙细线、+0.04em 字距、模块化字号（12/13/15/17/21/28/40/56）、8pt 间距尺度、颜色单一来源（CSS 令牌 → JS 读取）。

### 三、团队分工（Sub-agents，按目录所有权避免冲突）

主 Agent（我）：定方向、写各 agent 任务书、合并集成、`Flow.ts`/`Stage.ts` 契约层仲裁、最终验收与文档。

| Agent | 职责 | 拥有的文件 |
|---|---|---|
| **R 对标研究** | 用现有 `shoot-upstream.mjs` 渲染原项目 vs 当前，逐原型并排对比；输出「保留/重塑/淘汰」判定与参考图（只读，不改代码） | scratchpad 报告 |
| **A 地表美术** | 逐像素高度贴图、光照/海洋/云升级、9 原型重塑 | `src/render/materials/`、`src/render/shaders/`、`src/render/PlanetView.ts`、`src/planet/`、`src/bodies/terrestrial/`、`src/render/propGeometry.ts` |
| **B 巨星与恒星** | 巨行星、恒星两家族升级 | `src/bodies/giant/`、`src/bodies/star/` |
| **C 巨构与异象** | 巨构、异象两家族升级 + 抗锯齿 | `src/bodies/structure/`、`src/bodies/anomaly/` |
| **D 交互动效** | 动效令牌、P0/P1 交互缺陷、视觉系统、舱位切换过渡、无障碍 | `src/ui/`、`src/stage/Flow.ts`（UI/输入部分）、`src/stage/Timeline.ts`、`src/fx/Pod.ts`（切舱过渡）、`index.html` |
| **E 性能** | 自适应画质（演出冻结 + 帧时回退到质量档）、大气 pass 跳过、馆内加载队列/取消、隐藏天体停更、画质切换门控、每帧分配与回流、backdrop-filter 降本 | `src/stage/Stage.ts`、`src/render/PostFX.ts`、`src/render/quality.ts`、`src/stage/Museum.ts`、`src/stage/CameraDirector.ts`、`src/main.ts` |
| **Q 独立质检** | 每轮后跑截图扫描、NaN 扫描、真实流程、压力与性能对比、代码审查；只报告不修改 | `tests/` 新增守卫测试、scratchpad 工具 |

跨界改动：只做最小增量并在报告中说明；`Flow.ts` 由 D 主改，E 需要的 Flow 钩子由主 Agent 合并。

### 四、执行节奏

**阶段 0 · 基线（主 Agent）**
1. `git init` + 基线提交（本地检查点，便于每轮回滚与审查 diff；不推送）。
2. 冻结 dev server（`hmr:false, watch:null` 的 scratch vite config）。
3. 复用旧 scratchpad 工具（`shoot-lab.mjs`、`sweep-all.mjs`、`seq-frames.mjs`、`stress.mjs`、`perf-lab.mjs`、`hitch.mjs`、`panels.mjs`）复制到本会话 scratchpad，产出基线：23 原型 × 4 种子 × 代表等级接触图（hero 近景/中景/馆内尺寸）、真实流程帧序列、各 hero GPU ms、馆内 12 宫格 ms、rAF 卡顿分布、UI 面板截图（1440 桌面 / 390 手机）。
4. 写《美术评审标准》与各 agent 任务书（含基线图、预算、所有权、验收项）。

**阶段 1 · 第一轮并行**：R 先行（约半轮），A/B/C/D/E 并行开工（A 拿到 R 的判定后调整重塑优先级）。每个 agent 自行用 lab 截图多种子迭代，交付时附前后对比图与 GPU ms。

**阶段 2 · 集成 + 审查**：主 Agent 合并、提交检查点；Q 全量回归 + 逐场景视觉审查；主 Agent 做艺术评审（盲测：馆内尺寸宫格能否一眼认出原型；近景是否有顶点感；是否存在仅换色的变体）。

**阶段 3 · 第二轮**：按评审清单定向重塑最弱项（预计地表 xeno/glacier/barren、exoticgiant、黑洞/星云/碎裂星变体），D 完成全流程动效编排精修，E 处理新增视觉带来的预算。

**阶段 4 · 终验**：Q 最终回归；主 Agent 逐场景体验验收；更新 `docs/DESIGN.md`（§9 动效语言、各家族材质语言）、`docs/STATUS.md`、`docs/ARCHITECTURE.md`、`docs/research/` 对标报告。每个审查环最多 2 轮，未收敛项向你汇报决策。

### 五、技术要点

- **存档兼容**：`BodySpec.render` 已完全解析。shader 级升级让已收藏天体同步变美（规格不变）；结构性新参数作为可选字段，缺省走旧结构，仅新生成天体获得；`measure()` 对旧规格结果不变。原型 ID 全部保留。若 measure 分布变化，重跑 `scripts/sim` 校准经济并更新 `src/cosmos/calibration.ts`。
- **逐像素地形**：worker 内（`terrainWorker.ts`/`TerrainService.ts`）用同一噪声烘焙 6×512²（low 256²）高度/岩石立方体贴图，`PlanetView.setTerrain` 上传；`terrain.ts` 法线/坡度、`ocean.ts` 深度改为采样；网格仅负责轮廓。馆内 f=36 同样受益。
- **细节纹理**：启动时程序化生成可平铺的岩/沙/草/雪/风化层 `DataArrayTexture`，三平面采样替换大部分 `snoise`（省 ALU 换取更锐细节）。
- **复用现有机制**：`stage.precompile`、`FamilyModule.prepare`、`Timeline` ease、`GlobeControls`、`ScanRing`、`widgets.ts` 计数/表盘；不引入新依赖。
- **确定性与契约**：`Rng/mixSeed`、`setReveal` 纯函数、`setContainment`、`dispose` 全部遵守 `docs/ARCHITECTURE.md`。
- **机械守卫（防回归）**：新增测试 ① 每个原型多种子 build→JSON 往返→measure 全有限；② 旧规格夹具（当前版本导出的样本）仍可 build/measure 且值不变；③ CSS 动效令牌检查（`ui.css` 中不得出现裸时长/裸 cubic-bezier）；④ 原型变体结构性差异声明检查（每个变体须声明非调色板的结构/材质键）。

### 六、验收标准

**美术**
- 23 原型 × 4 种子接触图：馆内尺寸盲测可一眼辨认原型；无仅换色的变体；对标原项目同场景并排，主观评审明显优于原项目（细节、质感、层次、光影）。
- 近景（scale 3）海岸线/坡度/雪线无三角形痕迹；馆内距离无闪烁摩尔纹（连续帧对比）。
- 每个 trait 仍清晰可见；`setReveal` 0→1 各阶段截图都成立。

**交互**
- 调研列出的 P0/P1 全部修复并有复现脚本验证；UI 显隐无 `display` 瞬切，隐藏元素 `inert`；playthrough 中 CLS≈0；减少动态模式下相机/震屏/闪光/计数均降级。
- 动效令牌全覆盖（守卫测试通过）；按压/悬停/焦点三态齐备；1440 桌面 + 390 手机全部面板截图评审通过。

**性能**（基于阶段 0 基线，同机同浏览器）
- 各 hero GPU 时间 ≤ 现有预算（巨星/恒星 <1.5 ms，巨构 ≤~0.9 ms，异象 ≤3 ms，近景 ≤4.5 ms）；地表 hero 相对基线增量 ≤15%（逐像素细节由纹理替换噪声抵消）。
- 馆内 12 宫格 ≤3 ms；热身后完整流程无 >50 ms rAF 间隔；演出中分辨率不变。
- 23×4×5×3 扫描 0 黑帧/NaN、0 报错；25 次开舱压力测试纹理/程序数/堆内存平稳。

**工程**
- `npm run build` 干净；全部测试（现有 24 + 新守卫）通过；最终 diff 与 git status 审查；文档同步更新。

### 七、验证方式

- dev server（冻结）+ 无头 Chromium 真实 GPU（`--use-angle=d3d11 --enable-gpu --ignore-gpu-blocklist`，playwright-core 路径见 ARCHITECTURE）；lab：`/lab.html?arch=&seed=&grade=&reveal=&scale=`、`?grid=`；`window.__lab / __pc / __fx`；`stage.manualFrames + renderOnce` 做确定性逐帧。
- 视觉：前后对比接触图、流程帧序列、近景/馆内尺寸三档。
- 性能：`__lab.frameMs()`、GPU 计时、rAF 间隔记录、压力脚本。
- 交互：playwright 脚本覆盖键盘/触摸/快速切换/中途打断/筛选/设置/图鉴/开箱—封装—出售—取出全路径，录制关键帧序列审查节奏。

### 风险与成本

- 规模大：预计 5–6 个 sub-agent、3 轮，token/时长消耗高；每轮结束我给出检查点摘要。
- 逐像素高度贴图是最大技术改动（worker、内存：6×512² 单通道 half ≈ 3 MB/hero），失败可回退到仅着色升级。
- 本项目仅限本地私用（NOTICE.md），不涉及推送/部署。

## V2 · main · 111965d 起点（2026-12-12）
仅主模型，保护旧档、经济与生成，不改依赖。恢复先 git status -sb、git log -8 --oneline、git ls-remote origin HEAD。各阶段 HEAD 见该节对应提交，证据在 evidence.local/。
S0 npm ci 通过。base 为 4049 起的盲排 28 类（low museum，t=24），old 为 high 近照对照（close 参数无效，近景用 zoom），before 为 perf-lab 1280×720 jovian,icegiant,ocean 默认 7。保留 23 旧样本及地形指纹，新增 280 规格摘要。问题为风暴核平涂、冰巨星纬向重复、海岸泡沫在远处欠采样、飞行最小步长及锚点每帧重建且仅显示泛称。优先比较风暴局部流线与原版，再做水深驱动的岸带。下一步 node scripts/qa/shoot-lab.mjs --blind。

S1 接 03dc343。near0/near1 同视角核对 4074、4058，导数起伏造成条纹，按像素变化衰减。放宽首版过细的凝结线，storm 复验。沿用原风暴位置、旋向和漂移，未改生成。下一步 npm run typecheck 后复查海岸与快速返回。

S2 接 0f16f4c。near2 复验高画质水深浅滩、浪峰，typecheck 通过。baseline 复现馆内起飞第一段 Esc 失效。下一步 node scripts/qa/flight.mjs。

S3 接 d7f6a56。flight1 主种子 28/25 完成鉴定起飞、俯冲加速、失焦、舱外纯净、返回收藏、馆内起飞立即 Esc，compare.png 见风暴入镜。首次脚本误以为收藏后回观星台，已修正。下一步 node scripts/qa/flight.mjs --profile phone。

S4 接 ae34047。分家族运镜、缓行取景、引擎与风声、返回焦点。families 使用 40 次探索隔离档及第四舱 61/28/29；首份零探索档无法点击锁定舱，未改经济。phone 为模拟触屏。audio 68 项与长会话、rig 重启测试通过，未真人试听。pre 为合批前生产对照。下一步 npm run build 并运行 flight 对照。

S5 接 5425afc。pre/post 生产包（5184/5185）同轨迹海洋/类木：总调用 110→87、43→30，三角形 811445/33747 不变。post 类木 P99 12.4ms 比 pre 6.4 高，未确认帧率提升。before/effects/opt 三组 GPU 计时见 report.json，冰巨星远景波动，待复验。已跑测试 TS、探索测试和构建。下一步 node scripts/qa/flight.mjs --port 5185，终审轨道、移动和离线。

S6a 接 074a859。两条首帧测试先失败再通过：方向插值覆盖镜头四元数，改共用球面平移和局部转向。盘面法向来自各视图，加入航向提示。65 项测试通过，测试 TS、生产构建、flyFinal 海洋与风暴闭环、matrix 504 帧、extras 160 帧、regress、tabs、journey、pods、update 通过。下一步检查早期已拥有探索舱及最终 Pages。

S6b 接 0966fb4。依据 Game.openBlocker 纠正已有高阶舱按钮，零探索 gift 6 开出双星并验证拥有量用尽且购买仍锁定。tier1/2、mobileFinal、subpath、dualFinal、stress 10 次通过。release 为 5190/Pocket-Cosmos/ 生产候选。单次荒星 37.5ms P99 有长尾，不能宣称提速。下一步 git ls-remote origin refs/heads/main，再核对 Pages 工作流。

## V3 · The Art of Worlds · 当前交接（2026-12-12）

仅本节跟踪 V3。main 起点 e1f7f09 与远端相同。NOTICE 许可范围不变。证据根目录 `evidence.local/v3/`，不进生产包。开发 lab 5271，原版生产预览 5270（base）。shoot.mjs 固定时间 6s、太阳 52°、37/良及保留复审组 82391/绝，V2-*.png 全 28 类，old/ 有近景、背面和 156px 馆藏角色。v2flight/ 用第四舱 23、3、25、8。
- 诊断：三色主序光球近看像籽粒平铺，远看退化为斑点，星云像失焦，部分戴森群骨架太弱。保留海岸、巨行星和白矮星壳。下一步比较光球的对流网络与磁通束，核实缩小和飞行效果。

- 恒星接 4533b91。淘汰 A 蜂窝、B 全盘高亮。StarView 与 shaders 中的流向、磁弧、球壳日冕只用原规格。stars/ 三条真实飞行闭环（开发中间版），starReview.png、magnetic.mp4 为终稿抽查。typecheck、规格与变体 5 项通过。第四舱 40 次发现档以 baseflight/ 的 1、2、73、28 对照黄矮星、戴森、星云、黑洞。before.json 为 5272 的 e1f7f09 独立 lab 基准。下一步做星云与盘面。

- 异常接 fbb2450。cloud1 随机采样有颗粒，cloud2 过软，采用等距切片和遮光尘褶。veils.mp4 是提亮外缘前的运动抽样。原行星盘沿已有间隙添加沉降层与尾迹，黑洞保留原光路、调整辐射与透镜像。anomaly-review.png、jitter-see.png；typecheck 通过。下一步戴森群、同条件复拍和生产回归。

- 巨构接 56fb286。戴森群镜翼、壳层内嵌表盘、奥尔德森盘刻度。复拍发现环世界外壳和负端盖绕序错误，改正并加入双角色顶点测试。rack3-test.png、caseReview.png、ringreview.png。测试 TS、变体和几何检查通过。下一步看 new/ 与 after.json，跑生产包和上线验收。

- 二审接 df0a945。碎裂星首稿像拼图，淘汰无分区发光裂纹，最终沿断口局部显露岩脉，增加岩层浮雕与流动核心，网格不变。fracture-review.png、strata3-review.png。测试 TS、66 项、candidate/ 生产构建通过。首批 504 帧、finalflight、phone、regress、offline（双包）、tabs 通过。下一步看 jobs.log 和分场景报告，确认收藏实测、碎裂补测、Pages。

- 2026-12-13 接 ebb8fbe。V2 和首版 V3 均在收藏馆低画质丢失上下文、恢复后升画质触发 25 个旧句柄释放警告。PostFX 在丢失时一并解除目标监听，新增 context 回归，contextRed/ 的 1282 → contextGreen/ 的 0，实际 12 件馆藏 cleanedTargetsLoss.json 也无警告。正常退出重进另发现铭牌重叠（reentry.log），下一步修正后复核生产流程。

- 接 6eb930b。12 件馆藏从第 5 件正常返回观星台再进馆，原先有 3 张旧铭牌压住新标本。跳出展示范围时最后投影一次以撤走旧牌，reentryTest.png、reentryAfter.log 和 fixedLabelsLoss.json 验证按键、重进、低画质丢失恢复再升高均正常。下一步总测后按 main 流程发布。

- 接 1586e5f。边界种子 4294967295 暴露双星共用脉冲星雾环，另有流束过曝。保留原有环的存在性、半径、双星轨道与热点，用两星轨道及色温驱动潮弧和明暗，改成有收束的物质流。均匀编织稿过于规整，淘汰。braid2/、tideMovie.mp4、tideSweep/ 的 13 种子 × 5 等级 × 3 揭示点通过，typecheck 通过。下一步终包测试、补拍玻璃球与双星飞行、同步 main。

- 终审接 5eae862（V3 最终程序）。本节所在文档提交为交付 HEAD，可用 `git log -1 --format=%H -- docs/HANDOFF.md` 定位。`evidence.local/v3/index.html` 为同条件对照和 7 段录像，V2/V3-{37,82391}.png 为两组接触表，measures.html 为性能与边界，acceptance.log 汇总末轮。RX 7900 XT、DPR 1，3840×2160 近景黄矮星 / 星云 / 双星 GPU 中位分别 2.48 / 5.26 / 2.03 ms。单次实验室 12 件阵列首绘 2872 → 3284 ms，真实玻璃球 1280×720 暖机 450 帧同步中位均为 1.2 ms。真机及 Safari 未测。终包测试 TS、66 项（含原 280 规格指纹、23 旧规格）、构建、finalMuseum.json、finalPair/、finalPWA/ 双版本通过。阶段性飞行、恢复、离线、两标签、手机模拟分别见 finalflight/、V3regress/、V3offline/、tabs/、phone/。发布走 main 自动 Pages，核对同 SHA 的 Actions 两个作业、revision.txt 和真实收藏重载；本地结果置于 delivery.json / live.json。
