<p align="center">
  <img src="assets/banner.svg" alt="街景地理定位 · 图寻模式" width="100%">
</p>

<h1 align="center">dsh-tuxun-knowledge</h1>

<p align="center">
  <a href="#快速开始"><img src="https://img.shields.io/badge/DSH-plugin-0.29.5-0ea5e9?style=flat-square" alt="version"></a>
  <a href="#工具箱"><img src="https://img.shields.io/badge/tools-19-22c55e?style=flat-square" alt="tools"></a>
  <a href="#推理方法"><img src="https://img.shields.io/badge/workflows-32%2B64-8b5cf6?style=flat-square" alt="workflows"></a>
  <a href="#自检与测试"><img src="https://img.shields.io/badge/selftests-13%20passing-f59e0b?style=flat-square" alt="tests"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-gray?style=flat-square" alt="license"></a>
</p>

<p align="center">给 DeepSeek Harness 装上一套<strong>可追溯、可反证</strong>的街景地理定位工作流：本地知识库、证据账本、19 个工具、11 层免 Key 底图与高强度推理预设。</p>

---

## 为什么做这个

图寻最容易错在两处：**把软印象当硬证据**，以及**认错画面里的东西**（实测：慢门照亮下的树被认成了岩柱）。这个插件不追求「一口报出地名」，而是把「看见什么 → 量到什么 → 排除了什么 → 凭什么锁定」全部落到本地账本与可复核的图上。

| 你拿到的 | 怎么实现 |
| --- | --- |
| **可追溯的证据链** | `fact / document / inference / impression / absence` 硬度分级 + 诊断性、精度、可读性门槛 |
| **不靠猜的地理实测** | Nominatim、OSM Overpass、Open-Meteo 地形、Esri 卫星、KartaView 街景、Wikimedia，免 Key 即可用 |
| **空间与方位尺子** | 影长/视角/山脊仰角、星空定纬度、风机阵列 3D 建模、64 条地点分析启发清单 |
| **所见即所得的候选图** | 右侧栏 11 底图、高德注记叠加、WGS-84↔GCJ-02 纠偏、拖动写回、三坐标系同屏交付 |
| **防错护栏** | F1–F5 反错案、G1–G4 发散思维、W1–W32 示范思维链、结构性问题不可跳过 |

## 系统架构

![系统架构：四层解耦](assets/architecture.svg)

<details>
<summary><strong>展开：四层各自负责什么</strong></summary>

1. **交互与推理层**：`cordis.patch.yml`（「图寻模式」预设与提示词）、`client.js`（左侧栏「图寻设置」+ 右侧栏「图寻地点图」）、`/tuxun` 斜杠命令。
2. **19 个图寻工具**（`src/index.js` 注册）：知识检索、账本配额、视觉几何与计划、地理实测与反图搜。
3. **本地状态与知识资产**（`data/`）：`knowledge.json`（262 篇 / 253 可读 / 9 不可读）、`cue-atlas.json`（2.4 MB 线索图谱）、`catalog.json`、账本、配额策略、地理缓存。
4. **外部数据源**：全部可显式停用；上游限流、超时与覆盖缺口如实报告，不伪造成功。

</details>

## 推理方法

![推理闭环：从原图到可反证答案](assets/reasoning-loop.svg)

<details>
<summary><strong>展开：S0–S5 六阶段与护栏细则</strong></summary>

- **S0 看图建档**：原图、裁片、增强版本并行；不确定物体身份只记 `impression`。
- **S1 独立取证**：文字、路网、天体、植被、建筑、天际线等多把尺子交叉，用 64 条启发清单查漏。
- **S2 定量锚点**：影长、视角、山脊仰角与 DEM 拟合；无基准尺子时禁止编造数字。
- **S3 候选枚举**：地名/路网/风场/地标枚举，W1–W32 思维链给出可照做的示范路径。
- **S4 定向排他**：对首选与竞争候选写可证伪预测，至少 1 项 `survived` 才算完成反证。
- **S5 封案**：硬度/精度/可读性复核；结构性问题（如硬证据反对仍 supported）阻断 `close`，证据不足只能低置信封案并明说缺口。
- **F1–F5 反错案**：识图身份不是 `fact`；慢门、夜景、反光、压缩失真下必须回看原图多裁片，并列至少两个竞争解释再判别。
- **G1–G4 发散思维**：卡住即回看原图重开 S0/S1；星空/太阳优先用于**地点分析**（纬度带、朝向、地形），只有额外反推拍摄日期/时刻时才受「推算拍摄时间」开关约束。

</details>

## 工作台

![侧栏设置与候选地点地图](assets/workspace.svg)

<details>
<summary><strong>展开：11 个底图与三坐标系</strong></summary>

- **底图**：OSM、Carto 明/暗、Esri 影像/地形、Esri 世界 Street、OpenTopoMap、Stadia OSM、CyclOSM、高德注记可叠加；免 Key，按当前会话隔离。
- **坐标**：WGS-84 ↔ GCJ-02 精确纠偏，候选卡与最终答案同时给出 **WGS-84 · GCJ-02 · BD-09**。
- **交互**：候选坐标可拖动写回账本、测距；地图只显示账本中显式带坐标的候选，不自动从地名猜坐标。

</details>

## 快速开始

```bash
# 本机安装（本地 link，改完 src/ / data/ / cordis.patch.yml 重启 DSH 即可）
dsh plugin --profile desktop add "link:C:/Users/yifen/Desktop/project/应用项目/geo-projects/streetview-geolocation-dsh-plugin"
```

在 DSH 里输入 `/tuxun help` 查看命令；打开预设「图寻模式」开始定位。提示词内嵌在 `cordis.patch.yml`，不要另找 `prompts/tuxun.md`。

<details>
<summary><strong>展开：/tuxun 命令与图寻设置</strong></summary>

- `/tuxun <线索词>` 检索；`/tuxun read <slug> [offset]` 读原文；`/tuxun catalog [词]` 浏览目录；`/tuxun status` 看配额与账本；`/tuxun help` 帮助。
- 左侧栏「图寻设置」可调：墙钟提醒阈值、通用工具调用上限（0=不限）、每日图片任务数（默认 10）、服务开关、**推算拍摄时间开关**、精确级别（国家/区域/城市/机位）。
- 墙钟到点**只提醒尽快收敛，不禁用任何工具、不要求草率交卷**；精确级别只改变目标尺度，永不超过证据支持的精度。

</details>

## 工具箱

<details>
<summary><strong>展开：19 个工具一览</strong></summary>

| 分组 | 工具 |
| --- | --- |
| 知识检索 | `tuxun_kb_search`、`tuxun_kb_read`、`tuxun_kb_catalog` |
| 账本与配额 | `tuxun_ledger`、`tuxun_quota`、`tuxun_enum` |
| 视觉与计划 | `tuxun_image_view`、`tuxun_visual_aid`、`tuxun_cue_atlas`、`tuxun_investigation_plan` |
| 地理实测 | `tuxun_geocode`、`tuxun_roads`、`tuxun_terrain`、`tuxun_satellite`、`tuxun_streetview`、`tuxun_measure`、`tuxun_landmarks`、`tuxun_geo_cache` |
| 反图搜 | `tuxun_reverse_image`（可选，百度识图，受页面结构/风控影响） |

检索支持 `smart / all / phrase / regex / title` 五种模式与模糊别名；知识库除全文检索外还有句子级线索图谱 `tuxun_cue_atlas`。

</details>

## 自检与测试

```bash
node scripts/selftest.mjs
node scripts/reason-selftest.mjs
node scripts/map-selftest.mjs
```

<details>
<summary><strong>展开：全部自检与联网冒烟</strong></summary>

13 组离线自检：`selftest`、`insight-selftest`、`cue-atlas-selftest`、`geo-cache-selftest`、`key-routing-selftest`、`knowledge-selftest`、`map-selftest`、`map-ui-selftest`、`planner-selftest`、`reason-selftest`、`search-boundaries-selftest`、`settings-selftest`、`visual-selftest`，全部使用临时状态目录、不污染真实账本。

联网冒烟（临时状态、不占用户额度）：`node scripts/geodata-smoke.mjs`、`node scripts/reverse-image-smoke.mjs "C:/path/to/small-test.jpg"`。上游服务可能变动，失败按输出如实说明，不刷接口。

</details>

## 文档与边界

<details>
<summary><strong>展开：完整参考、配额与已知边界</strong></summary>

- 完整技术说明（证据硬度审计、配额闸门、状态文件、目录结构、开发沿革）见 [docs/REFERENCE.md](docs/REFERENCE.md)。
- **配额**：每日图片任务 10 张（Asia/Shanghai）、单图默认 15 分钟、每日 180 分钟、80% 提醒；普通工具调用上限默认 0（不限）。地理实测与引擎检索只自动登记用量、无死额度；显式停用与真实上游限流仍生效。
- **边界**：账本只做结构化记录与计数，不自动计算概率、不替代判断；地图/面板离线自检不证明浏览器真实渲染与手感；百度识图依赖本机浏览器取令牌，非官方 API；不要把 DSH 端口暴露给不可信网络。
- 贡献方式见 [CONTRIBUTING.md](CONTRIBUTING.md)，版本变化见 [CHANGELOG.md](CHANGELOG.md)。

</details>

## 许可

[MIT](LICENSE) · 本地知识库内容版权归原作者所有；卫星/街景/地图瓦片请遵守各自数据源条款。
