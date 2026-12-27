<p align="center">
  <img src="assets/banner.svg" alt="图寻模式 · 手绘测绘风格横幅" width="100%">
</p>

<h1 align="center">dsh-tuxun-knowledge</h1>

<p align="center">
  <a href="#安装与开发"><img src="https://img.shields.io/badge/DSH-plugin-0.29.8-a44a32?style=flat-square" alt="version"></a>
  <a href="#工具箱"><img src="https://img.shields.io/badge/tools-19-2c4a5e?style=flat-square" alt="tools"></a>
  <a href="#推理闭环"><img src="https://img.shields.io/badge/workflows-32%20%2B%2064-5c6b47?style=flat-square" alt="workflows"></a>
  <a href="#自检与测试"><img src="https://img.shields.io/badge/selftests-13%20passing-23211d?style=flat-square" alt="tests"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-6b665b?style=flat-square" alt="license"></a>
</p>

<p align="center">给 DeepSeek Harness 装上一套<strong>可追溯、可计量、可反证</strong>的街景地理定位工作流。纸面测绘风格的配图来自手绘 SVG，不是通用模板渲染。</p>

---

## 目录

[缘起与原则](#缘起与原则) · [系统架构](#系统架构) · [推理闭环](#推理闭环) · [工作台](#工作台) · [一页证据账本](#一页证据账本) · [工具箱](#工具箱) · [64 条地点分析启发](#64-条地点分析启发) · [32 条示范思维链](#32-条示范思维链) · [知识库与命令](#知识库与命令) · [配额与边界](#配额与边界) · [安装与开发](#安装与开发) · [许可](#许可)

## 缘起与原则

图寻的失败通常不是「线索不够」，而是三种系统性错误：

1. **把软印象当硬证据**：看不清的字母当成逐字可读，泛语言词当成排他指纹，常见现象用来一票否决。
2. **认错画面里的东西**：真实错案——夜景长曝光下被车灯照亮的树，被模型写成了 `fact`「岩柱」，并据此推断了地貌与国家。
3. **单线锚定**：锁定第一个看似合理的候选后，只找支持它的证据，不做可证伪预测，也不回看原图。

因此这个插件的四条设计原则贯穿提示词、工具闸门与界面：

| 原则 | 落点 |
| --- | --- |
| **先承认可能看错** | F5：物体身份不是 `fact`；退化成像下必须多裁片回看、并列至少两个竞争解释 |
| **证据分层，不许混票** | `fact / document` 为硬证据，`inference` 中证据，`snippet / impression / absence` 软证据；再叠诊断性、精度、可读性三重门槛 |
| **计量与反证优先于搜索** | 至少 1 项 `survived` 才算完成反证；无已知基准尺子不造数字；读图/提亮最多先用约 1/3 时间 |
| **本地优先，诚实降级** | 262 篇文档与线索图谱随插件落地；地理服务免 Key 即能用；上游限流、覆盖缺口与低置信一律如实说明 |

## 系统架构

![图 01 · 四层结构：从提示词到外部测绘](assets/architecture.svg)

四层之间保持薄接口，Host 端与浏览器端分离，没有构建步骤：

- **Ⅰ 预设与界面**：`cordis.patch.yml` 是「图寻模式」提示词的唯一来源；`client.js` 手写左侧栏「图寻设置」与右侧栏「图寻地点图」；`/tuxun` 提供面向用户的斜杠命令。
- **Ⅱ 十九件工具**：`src/index.js` 统一注册；知识检索、账本配额、视觉几何与计划、地理实测与反图搜各有清晰边界，地理与图像工具自动登记用量且不受普通调用上限拦截。
- **Ⅲ 本地档案**：`data/knowledge.json`（6.9 MB / 262 篇 / 253 可读 / 9 篇注明不可读原因）、`data/cue-atlas.json`（2.4 MB 句子级线索图谱）、`catalog.json`、`fuzzy-aliases.json`、`quota-policy.json`；状态文件原子写入、按文件串行。
- **Ⅳ 外部数据源**：Nominatim、OSM Overpass、Open-Meteo 地形、Esri 影像、KartaView 街景、Wikimedia、百度识图（可选）。每个服务可显式停用；本地没有服务 Key 也能跑完整主链路。

## 推理闭环

![图 02 · 从原图到可反证答案](assets/reasoning-loop.svg)

### S0–S5 六阶段

| 阶段 | 要做什么 | 禁止什么 |
| --- | --- | --- |
| **S0 看图建档** | 看原图、裁片、网格/拉正/提亮版本；把看见的先记 `impression` | 未核实就写 `fact`、据单个轮廓锁国家 |
| **S1 独立取证** | 文字、路网、天体、阴影、植被、天际线、建筑各自独立成线索，用 64 条启发查漏 | 把同一印象换三种说法计成三条证据 |
| **S2 定量锚点** | `tuxun_measure` 算影长、物高、视角、方位；`tuxun_terrain` 拟合山脊仰角 | 没有已知基准却给出伪精确经纬度或角度 |
| **S3 候选枚举** | 地名/路网/风场/地标/历史影像枚举，按 W1–W32 示范路径展开 | 只列一个候选、跳过强竞争解释 |
| **S4 定向排他** | 为每个候选写可证伪预测，实测卫星/街景/地形，至少留 1 项 `survived` | 只看支持证据；`refuted` 仍把首选挂在 `supported` |
| **S5 封案** | 证据硬度/诊断性/精度/可读性复核，输出首选、备选、置信度与三坐标系坐标 | 结构性问题未修就 `close`；把低置信说成确定结论 |

### 反错案护栏 F1–F5

| 规则 | 针对的真实失败 |
| --- | --- |
| **F1 证据硬度** | 摘要当原文、印象当事实、查无结果拿去支持候选；要求 `fact` 写 `observation`、`document` 写 `source` |
| **F2 诊断性与精度** | 常见现象一票否决、背景条件（`context`）挂票；`exclusive/diagnostic` 才可锁定且精度需到 `country/region/locality` |
| **F3 可读性与复核** | `zły pies`（波兰语）与 `zlý pes`（捷克语）读混；只有 `clear` 计锁定，`partial` 仅线索，`guess` 改 `impression` |
| **F4 时间只提醒收敛** | 墙钟到点就禁用工具、草率交卷；到点只附「尽快收敛」，所有工具仍可用 |
| **F5 不轻信第一次识图** | **慢门照亮下的树被认成岩柱**；退化成像下先回看原图与多裁片、并列至少两个竞争身份解释、用纹理/枝干连续性/树冠/根部接触与周边环境交叉，未排除前只记 `impression` |

### 发散思维 G1–G4 与用户设定

卡住时 G1/G2 要求回看原图重开 S0/S1，并定期列出 2–3 个替代假设，避免单线锚定。G3 提供 64 条独立尺子交叉；G4 明确：**星空、太阳高度角与方位、月相等本身就是地点分析工具**（纬度带、南北朝向、镜头方位、与山体轮廓联立定方位/地形），无论「推算拍摄时间」开关如何都应积极使用；只有额外用它们反推拍摄日期或具体时刻时才受开关约束。

左侧栏「图寻设置」里的开关与级别会被注入每轮工具结果的「推理目标」段：

- **推算拍摄时间**：默认开；关闭时不做日期/时刻反演，但空间分析完全照常。
- **精确级别**：国家 / 区域 / 城市 / 机位；只调整目标尺度与收口力度，**永不超过证据支持的尺度**。

## 工作台

![图 03 · 侧栏设置与候选地点图](assets/workspace.svg)

- **11 个免 Key 底图**：OSM、Carto 明/暗、Esri 影像/地形、Esri 世界 Street、OpenTopoMap、Stadia OSM、CyclOSM、高德注记（可叠加）、世界地形/影像补充图层；按当前会话隔离，滚轮缩放与各层锚点数值由 `scripts/map-ui-selftest.mjs` 锁定。
- **精确坐标纠偏**：WGS-84 ↔ GCJ-02 精确换算；候选卡与最终答案同时给出 **WGS-84 · GCJ-02 · BD-09** 三坐标系，避免「地图放对了、导航偏了 500 米」。
- **可写回与测距**：候选点可拖动写回账本，支持测距；地图只显示账本里显式带坐标的候选，不自动从自然语言地点名猜坐标。
- **设置项**：墙钟提醒阈值、通用工具调用上限（`0` = 不限）、每日图片任务数（默认 10）、各服务启用开关、推算拍摄时间开关、精确级别。时间到点只提醒收敛，**不禁用任何工具**。

## 一页证据账本

![图 04 · 一页证据账本：把「我看错了」也记下来](assets/field-notes.svg)

`ledger` 是纯本地结构化文件，把「证据来自哪里」与「可靠度」分开记：

- `add_evidence`：必填 `kind`，硬证据附 `observation` / `source`；挂 `supports/rejects` 时还须填 `diagnosticity`、`precision`、`legibility`，以及 `fact` 的二次反证复核 `rechecked`。
- `add_measurement`：`name`、`reference`（已知尺寸，不能编）、`measured`（像素/比例/角度与误差）、`conclusion`（支持/削弱/排除了什么）。
- `add_counter_check`：目标候选 `hypothesis`、可证伪 `prediction`、实际 `test`、`result`（`survived / refuted / inconclusive`）。
- **结构性问题不可跳过**：如硬证据反对仍 `supported`、多个 `supported` 并存、`guess` 挂票、常见特征一票否决，即便 `acknowledgeWeak=true` 也会拒绝 `close`。
- **低置信出口**：只剩「证据不足」类提醒时，可在 `summary` 明写首选、备选、置信度低与具体缺口后 `close(acknowledgeWeak=true)`；工具保留警告计数，最终答复必须同样说明低置信与缺口。

账本只做规则启发式与计数展示，不计算概率，也不替代人或模型的判断。

## 实机截图

以下四张取自 DSH 桌面端真实运行界面，分别对应设置、用量记账、推理输出与地图工作台：

![实机 01 · 常驻左侧栏「图寻设置」](assets/screenshots/settings-panel.png)
![实机 02 · 今日用量与账本记账](assets/screenshots/quota-ledger.png)
![实机 03 · 定位结论、三坐标系与核心独立证据链](assets/screenshots/analysis-output.png)
![实机 04 · 地图工作台、坐标系纠偏与证据账本](assets/screenshots/map-workbench.png)

## 工具箱

| 分组 | 工具 | 用途 |
| --- | --- | --- |
| 知识检索 | `tuxun_kb_search` | 5 种模式检索 262 篇图寻文档，输出检索强度与外搜建议 |
| | `tuxun_kb_read` | 按 slug/offset 读原文，支持段落定位 |
| | `tuxun_kb_catalog` | 浏览语雀目录树与不可读文档说明 |
| 账本与配额 | `tuxun_ledger` | 候选、证据、计量锚点、反证复核、封案与硬度审计 |
| | `tuxun_quota` | 图片任务、墙钟软提醒、服务开关与用量记录 |
| | `tuxun_enum` | 候选清单与定向排他计划枚举 |
| 视觉与计划 | `tuxun_image_view` | 自动裁切放大读图，定位细节 |
| | `tuxun_visual_aid` | 网格、拉正、OCR、消失点、影子几何辅助 |
| | `tuxun_cue_atlas` | 句子级线索图谱，按画面要素查关联案例 |
| | `tuxun_investigation_plan` | 按当前案件生成调查计划与缺口清单 |
| 地理实测 | `tuxun_geocode` | 地名/地址搜索与反查（Nominatim） |
| | `tuxun_roads` | 路网方向、曲率与轴匹配（OSM Overpass） |
| | `tuxun_terrain` | 高程、山脊仰角与天际线剖面（Open-Meteo） |
| | `tuxun_satellite` | 卫星影像取图与对照（Esri） |
| | `tuxun_streetview` | 街景取图对照（KartaView） |
| | `tuxun_landmarks` | 周边地标与共享图片（Wikimedia） |
| | `tuxun_measure` | 本地几何换算：distance / size / angle / shadow / bearing |
| | `tuxun_geo_cache` | 地理快照与离线缓存 |
| 反图搜 | `tuxun_reverse_image` | 百度识图反查（可选；依赖本机浏览器取令牌，受页面结构与风控影响） |

地理实测、图像工具、账本与本地脚本只记录用量，不受用户设置的每日总额、单图比例或通用工具次数拦截；引擎检索（`web_search`/`web_fetch`）与反图搜不设死额度、只自动登记用量。

## 64 条地点分析启发

内嵌在 `cordis.patch.yml` 的 G3 清单，按画面条件选取独立尺子交叉，而不是想到哪算哪：

| 类别 | 覆盖方向（部分） |
| --- | --- |
| 天文与光照 | 北极星仰角≈纬度、星轨天极、南十字与麦哲伦云、银河与地平线夹角、太阳高度角与阴影、月相与月亮方位、黎明黄昏色带、极昼极夜与日照时长 |
| 地形与天际线 | 山脊轮廓与 DEM 扇区拟合、山体走向、峡谷河谷、台地梯田、火山锥、喀斯特峰林、海岸岬角、沙丘走向、雪线与林线 |
| 植被与生态 | 优势树种、棕榈/针叶/阔叶边界、仙人掌与旱生植物、红树林、苔藓地衣、作物熟制、果园与茶园、植被枯荣与积雪 |
| 建筑与构造 | 屋顶坡度与瓦型、烟囱与采暖、窗型阳台、木构/砖混/石砌、骑楼与廊柱、围墙院落、宗教建筑、丧葬形式、建筑年代上下界 |
| 道路与市政 | 靠行方向、车道标线、路口信号、指路牌字体与编号、电杆与架空线、井盖与消防栓、路灯制式、护栏、公交与票务 |
| 车辆与交通 | 车牌格式与颜色、车型与右舵左舵、铁路轨距与接触网、桥梁结构、港口船舶、机场标识 |
| 文字与人文 | 文字系统与变音符、语言词形、店招连锁、菜单与价格、度量衡、插座与管材、广告媒体、节庆装饰、校服与运动 |
| 水文、气候与影像 | 河岸护坡、潮汐与海滩、灌溉方式、风向与风蚀、灾害防护、矿业与夜光、空气能见度、EXIF 与反射/阴影自洽、搬运与二次压缩 |

## 32 条示范思维链

提示词内置 W1–W32 共 32 条可照做的路径，均来自公开数据源与真实案例复盘（B 站图寻视频、Esri/Copernicus/OSM/Global Wind Atlas/环评坐标表等）：

- **W1–W8 基础示范**：风机阵列 3D 建模＋风场枚举（W1）、星空定纬度（W2）、卫星锅仰角定纬度（W3）、山脊天际线 DEM 扇区复原（W4）、裁主体反搜→路书弯道（W5）、历史影像回看（W6）、多弱线索排他交集（W7）、艺术化演绎与 meta 不作证据（W8）。
- **W9–W17 道路与市政**：靠行标线、路口设施、指路牌编号、电杆制式、曲率坡度反演、铁路制式、桥梁涵洞、井盖消防栓、公交票务。
- **W18–W23 建筑与聚落**：屋顶气候构造、窗型阳台、宗教丧葬、商业连锁、街区形态、时代下界上界。
- **W24–W30 自然与资源**：优势物种（GBIF/iNaturalist＋WorldClim/CHELSA）、农田灌溉、水系河岸、海岸潮汐港口、山地灾害防护、矿业工业能源、夜光与天空可见度。
- **W31–W32 取证与收口**：EXIF/反射/阴影自洽与搬运识别、反证闭环与残差账本。

## 知识库与命令

- 262 篇《图寻文档》原文与元数据，9 篇不可读文档在 `data/doc-availability.json` 注明原因。
- 检索模式：`smart`（加权混合）、`all`（全词）、`phrase`（连续子串）、`regex`（本地正则，上限 160 字符）、`title`；配 `fuzzy-aliases.json` 模糊描述别名组。
- 句子级线索图谱 `data/cue-atlas.json`：按画面要素直接查关联案例与判别语。
- `/tuxun <线索词>` 速查 · `/tuxun read <slug> [offset]` 读原文 · `/tuxun catalog [词]` 看目录 · `/tuxun status` 看配额与账本 · `/tuxun help` 帮助。

## 配额与边界

| 项目 | 默认 | 说明 |
| --- | --- | --- |
| 每日图片任务 | 10 张 | 时区 Asia/Shanghai，每日 0 点重置；直接搜索/抓取也会自动开案 |
| 单图 / 每日墙钟 | 15 / 180 分钟 | 到 80% 提醒；**到点只提醒收敛，不禁用工具、不拒绝 `acquire`、不要求草率交卷** |
| 普通工具调用上限 | 0（不限） | 面板可填 `1–500`；知识库、账本/配额、图像、地理实测与本地脚本豁免 |
| 引擎检索与地理实测 | 不设死额度 | 只自动登记用量；显式停用与真实上游限流/人机验证/超时仍然生效 |

其他边界：`total` 是候选篇数而非精确相关度；检索强度是启发式标签而非模型置信度；`regex`/`phrase` 有明确字符与标点限制。账本与面板的离线自检只能证明路由、校验、投影公式与模板结构，不证明真实浏览器渲染帧率或按钮对比度，也不能替代重启后的真实 UI 验收。地图与面板服务只应在可信网络内访问；不要把 DSH 端口暴露给不可信网络，也不要把本地配额记录当作供应商账单。卫星/街景/瓦片保存到系统临时目录（默认 `os.tmpdir()/dsh-tuxun-artifacts`，可用 `DSH_TUXUN_ARTIFACT_DIR` 覆盖），长期保留与再分发请核对各数据源条款。

## 安装与开发

```bash
# 本地 link 安装；改完 src/ / data/ / cordis.patch.yml 重启 DSH 桌面端即可
dsh plugin --profile desktop add "link:C:/Users/yifen/Desktop/project/应用项目/geo-projects/streetview-geolocation-dsh-plugin"
```

或在 DSH 插件管理里选择本地目录 `streetview-geolocation-dsh-plugin`。提示词内嵌于 `cordis.patch.yml`，不要另找 `prompts/tuxun.md`。

### 自检与测试

```bash
node scripts/selftest.mjs            # 核心知识库/配额/账本/工具注册
node scripts/reason-selftest.mjs     # 提示词护栏、64 启发、32 工作流断言
node scripts/map-selftest.mjs        # 坐标换算、投影与只读地图路由
node scripts/map-ui-selftest.mjs     # 设置面板与地图槽位
node scripts/settings-selftest.mjs   # 设置持久化与生效
node scripts/insight-selftest.mjs    # 几何测量与地标检索 mock
node scripts/cue-atlas-selftest.mjs  # 线索图谱
node scripts/planner-selftest.mjs    # 调查计划器
node scripts/geo-cache-selftest.mjs  # 地理缓存
node scripts/key-routing-selftest.mjs
node scripts/knowledge-selftest.mjs
node scripts/search-boundaries-selftest.mjs
node scripts/visual-selftest.mjs
```

13 组离线自检都使用临时状态目录并在结束时删除，不污染真实账本。联网冒烟（临时状态、不占用户额度）：`node scripts/geodata-smoke.mjs`、`node scripts/reverse-image-smoke.mjs "C:/path/to/small-test.jpg"`。上游服务可能变动，失败按输出如实说明。

### 目录结构

```text
cordis.patch.yml           「图寻模式」预设与全部提示词（F/G/S/W/64 启发）
client.js                  左侧栏「图寻设置」+ 右侧栏「图寻地点图」（无构建）
package.json               插件清单与版本
assets/                    5 张手绘测绘风格 SVG 配图 + screenshots/ 4 张实机截图
src/index.js               19 个工具定义与注册、结果排版
src/commands.js            /tuxun 斜杠命令
src/knowledge.js           5 种检索模式、质量评估、别名与文章读取
src/ledger.js              证据账本、硬度/精度/可读性/反证审计
src/quota.js               配额与墙钟提醒策略
src/geodata.js             免 Key 地理实测取数
src/reverse-image.js       百度识图反图搜
src/map-route.js           GET /plugins/dsh-tuxun-knowledge/map 只读快照
src/{measure,landmarks,planner,cue-atlas,geo-cache,config-route,storage,search-boundaries,visual}.js
data/                      knowledge.json / cue-atlas.json / catalog.json 等本地资产
scripts/                   同步器、13 组离线自检、2 个联网冒烟
docs/REFERENCE.md          完整技术参考（配额闸门、状态文件、目录与开发沿革原文）
docs/                      前期研究方案与设计文档
CHANGELOG.md / CONTRIBUTING.md / LICENSE
```

## 许可

[MIT](LICENSE) · 《图寻文档》内容版权归原作者所有；卫星影像、街景与地图瓦片请遵守各自数据源条款。欢迎按 [CONTRIBUTING.md](CONTRIBUTING.md) 提交带证据的错案复盘与启发条目，版本沿革见 [CHANGELOG.md](CHANGELOG.md)。
