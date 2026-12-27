# 贡献指南

欢迎提交错案复盘、新线索启发、地理数据源适配与界面改进。

## 最有效的贡献：带证据的错案

本项目的护栏几乎都来自真实失败（波兰/捷克词形误读、巴西朗多尼亚覆盖误判、慢门下树被认成岩柱）。提交错案时请附：

1. 原图或可复现的裁片（不要只给结论）；
2. 模型当时写下的 `fact` / `inference` 与最终答案；
3. 真正起判别作用的反证或实测（哪张卫星图、哪个角度、哪条原文）；
4. 希望加进 `cordis.patch.yml` 的一句话规则，以及对应的 `scripts/reason-selftest.mjs` 断言。

## 本地开发

```bash
# 安装为本地 link 后改源码，重启 DSH 桌面端生效
dsh plugin --profile desktop add "link:C:/Users/yifen/Desktop/project/应用项目/geo-projects/streetview-geolocation-dsh-plugin"

# 提交前跑全部离线自检（使用临时状态，不污染 data/）
foreach ($f in (Get-ChildItem scripts/*selftest.mjs)) { node $f.FullName; if ($LASTEXITCODE -ne 0) { throw $f.Name } }
python -c "import yaml; yaml.safe_load(open('cordis.patch.yml', encoding='utf-8'))"
```

## 约定

- `cordis.patch.yml` 是提示词唯一来源，不另建 `prompts/*.md`；提示词改动必须有自检断言覆盖。
- 工具改动需同步 `src/index.js` 注册、`docs/REFERENCE.md` 与对应 selftest。
- 不把本地服务 Key、`data/provider-keys.json`、临时截图或 `.work/` 缓存提交进仓库。
- 上游限流/风控失败要如实报告，不写重试绕过脚本；不把本地配额记录当成供应商账单。
- 每次版本变更同步 `package.json`、`README.md` 徽章与 `CHANGELOG.md`。
