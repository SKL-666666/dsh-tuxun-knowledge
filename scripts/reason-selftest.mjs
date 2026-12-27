#!/usr/bin/env node
/** 0.20.0 离线回归：枚举计划/Top-K 地理分散、透视测距、误差区间、最终核验反证闸门。 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const state = await mkdtemp(path.join(os.tmpdir(), 'tuxun-reason-'))
process.env.DSH_TUXUN_STATE_DIR = state
const { createEnumTool } = await import('../src/reason.js')
const { createMeasureTools } = await import('../src/measure.js')
const ledger = await import('../src/ledger.js')
try {
  const enumerate = createEnumTool()
  const plan = await enumerate.execute({ action: 'plan', minLat: 45, maxLat: 47, minLon: 5, maxLon: 8, spacingKm: 10 })
  assert.match(plan, /枚举计划/)
  assert.match(plan, /≈ 552 个点位/)
  assert.match(plan, /粗网格/)
  const points = await enumerate.execute({ action: 'points', minLat: 45, maxLat: 45.1, minLon: 5, maxLon: 5.1, spacingKm: 10 })
  assert.match(points, /待评估假设/)
  assert.match(points, /45\.089831,5/)
  const clustered = await enumerate.execute({
    action: 'cluster', radiusKm: 200, topK: 5,
    candidates: [{ lat: 10, lon: 10, score: 0.9, label: 'A' }, { lat: 10.02, lon: 10.02, score: 0.8, label: 'B' }, { lat: 41.9, lon: 12.5, score: 0.7, label: 'C' }],
  })
  assert.match(clustered, /得到 2 个地理簇/)
  assert.match(clustered, /同簇合并：A、B/)
  assert.match(clustered, /不要为凑满 Top-K/)
  assert.match(await enumerate.execute({ action: 'points', minLat: 0, maxLat: 90, minLon: 0, maxLon: 180, spacingKm: 1, limit: 5000 }), /无法执行|超过|上限|limit/)

  const measure = createMeasureTools()[0]
  const horizon = await measure.execute({ mode: 'horizon', cameraHeightM: 1.5, horizonRowPx: 500, targetBaseRowPx: 700, focalPx: 1000 })
  assert.match(horizon, /水平地面距离 ≈ f·h \/ Δy = 7\.50 m/)
  assert.match(horizon, /前提：地面近似水平/)
  const uncertainty = await measure.execute({ mode: 'uncertainty', estimate: 820, plusMinusPct: 25 })
  assert.match(uncertainty, /区间 ≈ \[615\.00, 1025\.00\]/)
  assert.match(uncertainty, /不能伪装精确坐标/)
  assert.match(await measure.execute({ mode: 'horizon', cameraHeightM: 1.5, horizonRowPx: 500, targetBaseRowPx: 400, focalPx: 1000 }), /无法执行/)

  await ledger.openCase({ title: '核验反证回归' })
  await ledger.addHypothesis({ label: '候选A', level: '中观', coverage: 'normal' })
  await ledger.updateHypothesis({ label: '候选A', status: 'supported' })
  await ledger.addVerification({ hypothesis: '候选A', kind: 'roads', prediction: '道路走向应一致', observed: '路网与预测一致', result: 'supports' })
  const warned = await ledger.closeCase({ summary: '测试' })
  assert.equal(warned.closed, false)
  assert.ok(warned.warnings.some(w => /尚缺卫星最终核验/.test(w)))
  await ledger.addVerification({ hypothesis: '候选A', kind: 'satellite', prediction: '河流应在建筑北侧', observed: '卫星影像显示河流在南侧，明显矛盾', result: 'contradicts' })
  const blocked = await ledger.closeCase({ summary: '测试' })
  assert.equal(blocked.closed, false)
  assert.ok(blocked.blocking.some(w => /f2\(卫星\/航拍\).*明显矛盾/.test(w)))
  assert.ok(!blocked.warnings.some(w => /尚缺卫星最终核验/.test(w)), '有卫星反证时不应再误报缺卫星核验')
  const prompt = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  for (const token of ['G1. **不一条路走到黑**', 'G2. **没思路就回看原图', '星空与天体（地点分析优先）', '太阳高度角与阴影（地点分析优先）', '山体轮廓与天际线', '绝不关闭其空间/地点分析']) {
    assert.ok(prompt.includes(token), `提示词缺少发散思维/多方法交叉条目：${token}`)
  }
  for (const token of ['F5. **绝不轻信自己的第一次识图', '慢门照亮下的树被认成岩柱', '禁止把该轮廓写成 `fact`']) {
    assert.ok(prompt.includes(token), `提示词缺少识图防误判条目：${token}`)
  }
  const checklist = prompt.slice(prompt.indexOf('### 0.29.2 地点分析启发清单'), prompt.indexOf('### A. 结论资格'))
  const items = [...checklist.matchAll(/^\s+(\d+)\. \*\*/gm)].map(m => Number(m[1]))
  assert.ok(items.length >= 50, `地点分析启发清单不足 50 条：实际 ${items.length}`)
  assert.deepEqual(items, Array.from({ length: items.length }, (_, i) => i + 1), '清单编号必须连续')
  const workflows = prompt.slice(prompt.indexOf('### 0.29.3 示范思维链工作流'), prompt.indexOf('### A. 结论资格'))
  const ws = [...workflows.matchAll(/^\s+W(\d+)\. \*\*/gm)].map(m => Number(m[1]))
  assert.deepEqual(ws, Array.from({ length: 32 }, (_, i) => i + 1), '示范思维链工作流必须为 W1–W32 连续编号')
  for (const token of ['风机阵列 3D 建模', '7–13D', '北极星高度 h ≈ 当地纬度', '卫星锅仰角', 'World Imagery Wayback', '艺术化演绎', '标线与靠行方向', '电杆与架空线制式', '优势物种与生物地理', '影像自洽与搬运识别', '反证闭环与残差账本']) {
    assert.ok(workflows.includes(token), `示范工作流缺少关键步骤：${token}`)
  }
  console.log(JSON.stringify({ ok: true, enumActions: ['plan', 'points', 'cluster'], measureModes: ['horizon', 'uncertainty'], blockedByContradictorySatellite: true, divergentPrompt: true, locationHeuristics: items.length, workflows: ws.length }))
} finally {
  await rm(state, { recursive: true, force: true })
}
