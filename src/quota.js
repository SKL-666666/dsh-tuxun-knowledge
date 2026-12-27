/**
 * 图寻配额闸门：按服务记录本地每日预算 + 单张图 10% 上限。
 *
 * 默认策略在 data/quota-policy.json：
 * - 每天最多 10 张图片任务；
 * - 每张图对每个服务的调用上限 = floor(该服务 dailyLimit × perImageFraction)；
 * - 超过单图上限必须由用户明确同意，先登记 approve 才能继续 acquire；
 * - 当日总消耗绝不超过 dailyLimit；
 * - 单图 / 每日时间预算按墙钟累计（开案到封案），达到预算只提醒尽快收敛，不禁用工具。
 *
 * 插件自己接入的外部请求必须先 await acquireQuota(...)，allowed=false 时不发请求。
 */
import { readFileSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { dayKey, nowIso, readState, withState } from './storage.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const POLICY_FILE = path.resolve(HERE, '..', 'data', 'quota-policy.json')
export function policyFilePath() {
  return String(process.env.DSH_TUXUN_POLICY_FILE || '').trim() || POLICY_FILE
}
const FILE = 'quota.json'
/** 「图寻设置」中的精确级别：只调整目标尺度与收口力度，绝不覆盖证据上限。 */
export const PRECISION_LEVELS = {
  coarse: {
    label: '粗略',
    target: '国家 / 大区',
    rule: '只需判到国家或大区尺度即可收口，优先宏观气候、语言、道路与植被边界，省去街段级几何反演；证据不支持更细时直接停在粗尺度。',
  },
  standard: {
    label: '标准',
    target: '城市 / 区县',
    rule: '目标为城市或区县，做到两条独立城市级硬证据与宏观形态吻合；不强制下探到门牌或机位。',
  },
  precise: {
    label: '精确',
    target: '路段 / 地标',
    rule: '默认档：走完 S0–S5 六阶段链，用路网、卫星、地形或几何反演把候选压到路段/地标，并报误差来源与残差；证据不足仍按证据尺度停。',
  },
  extreme: {
    label: '极精',
    target: '门牌 / 机位',
    rule: '目标为门牌或拍摄机位（≤30 m）：必须完成独立几何解算、两种以上参照交叉校验与残差/灵敏度自检，且建筑或门店身份有排他证据；未完成不得硬报米级精度。',
  },
}
const INITIAL = {
  version: 1,
  day: null,
  usage: {},
  images: [],
  activeImageId: null,
  imageUsage: {},
  toolCalls: {},
  approvals: {},
  audit: [],
}

/**
 * 引擎检索（以图搜图、内置联网搜索/抓取）不设定死额度，只自动登记用量供观察。
 * 不依赖它是提示词层面的推理纪律：仅在定向排他查证失败后作局部候选生成，失败即停；
 * 显式停用服务与上游真实限流仍然生效。
 */
export const ENGINE_SEARCH_CAPS = Object.freeze({})
export const ENGINE_SEARCH_METERED_ONLY = Object.freeze(['reverse_image', 'web_search'])
export const ENGINE_SEARCH_ADVISORY = '强烈建议不要依赖以图搜图/引擎检索，仅在定向排他检索失败后短程使用，连续两次无新增有效信息或触发验证即停'

/** 地理实测不受用户设置的服务次数与通用工具调用次数约束；显式停用、墙钟时间与真实上游限流仍生效。 */
export const UNLIMITED_GEO_SERVICES = Object.freeze([
  'geocode', 'satellite', 'satellite_key', 'road', 'terrain', 'terrain_key',
  'streetview', 'streetview_key', 'other',
])
export const UNLIMITED_GEO_TOOLS = Object.freeze([
  'tuxun_geocode', 'tuxun_satellite', 'tuxun_roads', 'tuxun_terrain', 'tuxun_streetview',
  'tuxun_landmarks', 'tuxun_measure', 'tuxun_image_view', 'tuxun_enum', 'tuxun_kb_search',
  'tuxun_kb_read', 'tuxun_kb_catalog', 'tuxun_geo_cache', 'tuxun_visual_aid',
  'tuxun_cue_atlas', 'tuxun_investigation_plan',
  'read_image', 'pwsh', 'bash', 'read', 'write', 'edit', 'apply_patch', 'glob', 'grep',
])
const UNLIMITED_SERVICE_SET = new Set(UNLIMITED_GEO_SERVICES)
const UNLIMITED_TOOL_SET = new Set(UNLIMITED_GEO_TOOLS)
/** 该工具在执行层自行登记用量，不再计入用户通用工具次数。 */
const SELF_METERED_TOOL_SET = new Set(['tuxun_reverse_image'])

export class QuotaError extends Error {}

/** 读取并解析配额策略原文（不校验）。 */
export async function readPolicyDocument() {
  const file = policyFilePath()
  try {
    const raw = JSON.parse(await readFile(file, 'utf8'))
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('顶层必须是 JSON 对象')
    return raw
  } catch (err) {
    throw new QuotaError(`无法读取配额策略 ${file}：${err?.message ?? err}`)
  }
}

/** 校验并归一化配额策略；供加载、保存和自检共用。 */
export function validatePolicyDocument(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new QuotaError('quota-policy.json：顶层必须是 JSON 对象')
  const tz = String(raw.timezone ?? 'Asia/Shanghai').trim() || 'Asia/Shanghai'
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date())
  } catch {
    throw new QuotaError(`quota-policy.json：timezone “${tz}” 不是有效的 IANA 时区`)
  }
  const dailyImageLimit = Number(raw.dailyImageLimit)
  const fraction = Number(raw.perImageFraction)
  if (!Number.isInteger(dailyImageLimit) || dailyImageLimit < 1 || dailyImageLimit > 10000) throw new QuotaError('quota-policy.json：dailyImageLimit 必须是 1–10000 的整数')
  if (!(fraction > 0 && fraction <= 1)) throw new QuotaError('quota-policy.json：perImageFraction 必须在 (0, 1]')
  const perImageTimeMinutes = raw.perImageTimeMinutes === undefined ? 15 : Number(raw.perImageTimeMinutes)
  const dailyTimeMinutes = raw.dailyTimeMinutes === undefined ? 180 : Number(raw.dailyTimeMinutes)
  const timeWarnPercent = raw.timeWarnPercent === undefined ? 80 : Number(raw.timeWarnPercent)
  const enforceTimeBudget = raw.enforceTimeBudget === undefined ? false : raw.enforceTimeBudget
const toolCallLimit = raw.toolCallLimit === undefined ? 0 : Number(raw.toolCallLimit)
  const customPrompt = raw.customPrompt === undefined ? '' : raw.customPrompt
  if (!Number.isInteger(perImageTimeMinutes) || perImageTimeMinutes < 1 || perImageTimeMinutes > 240) throw new QuotaError('quota-policy.json：perImageTimeMinutes 必须是 1–240 的整数（分钟）')
  if (!Number.isInteger(dailyTimeMinutes) || dailyTimeMinutes < 1 || dailyTimeMinutes > 1440) throw new QuotaError('quota-policy.json：dailyTimeMinutes 必须是 1–1440 的整数（分钟）')
  if (!Number.isInteger(timeWarnPercent) || timeWarnPercent < 50 || timeWarnPercent > 100) throw new QuotaError('quota-policy.json：timeWarnPercent 必须是 50–100 的整数（百分比）')
  if (typeof enforceTimeBudget !== 'boolean') throw new QuotaError('quota-policy.json：enforceTimeBudget 必须是 true 或 false（兼容旧字段；时间预算现在只提醒、不禁用工具）')
if (!Number.isInteger(toolCallLimit) || toolCallLimit < 0 || toolCallLimit > 500) throw new QuotaError('quota-policy.json：toolCallLimit 必须是 0–500 的整数（0=不按次数拦截，鼓励高强度推理）')
  if (typeof customPrompt !== 'string') throw new QuotaError('quota-policy.json：customPrompt 必须是字符串')
  if (customPrompt.length > 4000) throw new QuotaError('quota-policy.json：customPrompt 不能超过 4000 字')
  const estimateCaptureTime = raw.estimateCaptureTime === undefined ? true : raw.estimateCaptureTime
  if (typeof estimateCaptureTime !== 'boolean') throw new QuotaError('quota-policy.json：estimateCaptureTime 必须是 true 或 false')
  const precisionLevel = raw.precisionLevel === undefined ? 'precise' : String(raw.precisionLevel)
  if (!Object.hasOwn(PRECISION_LEVELS, precisionLevel)) throw new QuotaError(`quota-policy.json：precisionLevel 必须是 ${Object.keys(PRECISION_LEVELS).join(' / ')} 之一`)
  if (!raw.services || typeof raw.services !== 'object' || Array.isArray(raw.services)) throw new QuotaError('quota-policy.json：services 必须为对象')
  const services = {}
  for (const [rawKey, value] of Object.entries(raw.services)) {
    const key = String(rawKey).trim().toLowerCase()
    if (!/^[a-z][a-z0-9_]{0,31}$/.test(key)) throw new QuotaError(`quota-policy.json：服务名 “${rawKey}” 只能用 a-z、数字、下划线，且以字母开头`)
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new QuotaError(`quota-policy.json：服务 ${key} 必须是对象`)
    const dailyLimit = Number(value.dailyLimit)
    if (!Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 100000000) throw new QuotaError(`quota-policy.json：服务 ${key} 的 dailyLimit 必须是 1–100000000 的整数`)
    const label = String(value.label ?? key).trim() || key
    const unit = String(value.unit ?? '次').trim() || '次'
    if (label.length > 60 || unit.length > 20) throw new QuotaError(`quota-policy.json：服务 ${key} 的 label/unit 过长`)
    const enabled = value.enabled === undefined ? true : value.enabled
    if (typeof enabled !== 'boolean') throw new QuotaError(`quota-policy.json：服务 ${key} 的 enabled 必须是 true 或 false`)
    services[key] = { ...value, label, unit, dailyLimit, enabled }
  }
  if (!Object.keys(services).length) throw new QuotaError('quota-policy.json：没有配置任何服务')
  const note = String(raw.note ?? '')
  if (note.length > 2000) throw new QuotaError('quota-policy.json：note 不能超过 2000 字')
  return {
    timezone: tz, dailyImageLimit, fraction, services, note,
    perImageTimeMinutes, dailyTimeMinutes, timeWarnPercent, enforceTimeBudget,
    toolCallLimit, customPrompt: customPrompt.trim(), estimateCaptureTime, precisionLevel,
  }
}

/**
 * 校验后原子写回配额策略。其它未知保留字段原样保存；失败不覆盖原文件。
 * 每次调用都重新读文件，因此保存后下一次工具调用立即使用新参数。
 */
export async function savePolicyDocument(raw) {
  const policy = validatePolicyDocument(raw)
  const normalized = {
    ...raw,
    timezone: policy.timezone,
    dailyImageLimit: policy.dailyImageLimit,
    perImageFraction: policy.fraction,
    perImageTimeMinutes: policy.perImageTimeMinutes,
    dailyTimeMinutes: policy.dailyTimeMinutes,
    timeWarnPercent: policy.timeWarnPercent,
    enforceTimeBudget: policy.enforceTimeBudget,
    toolCallLimit: policy.toolCallLimit,
    customPrompt: policy.customPrompt,
    estimateCaptureTime: policy.estimateCaptureTime,
    precisionLevel: policy.precisionLevel,
    note: policy.note,
    services: policy.services,
  }
  const full = policyFilePath()
  const temp = `${full}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`
  await mkdir(path.dirname(full), { recursive: true })
  await writeFile(temp, JSON.stringify(normalized, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
  await rename(temp, full)
  return normalized
}

async function loadPolicy() {
  return validatePolicyDocument(await readPolicyDocument())
}

function ensureDay(state, day) {
  if (state.day === day) return false
  state.day = day
  state.usage = {}
  state.images = []
  state.activeImageId = null
  state.imageUsage = {}
  state.toolCalls = {}
  state.approvals = {}
  state.audit = []
  return true
}

function pushAudit(state, event) {
  state.audit ??= []
  state.audit.push({ at: nowIso(), ...event })
  if (state.audit.length > 300) state.audit = state.audit.slice(-300)
}

function perImageLimitFor(serviceName, service, policy) {
  return Math.max(1, Math.floor(service.dailyLimit * policy.fraction))
}

function serviceInfo(policy, name) {
  const service = String(name ?? '').trim().toLowerCase()
  const cfg = policy.services[service]
  if (!cfg) throw new QuotaError(`未知服务“${name}”。可用服务：${Object.keys(policy.services).join(' / ')}`)
  return { service, cfg }
}

function normalizeUnits(value, label = 'units') {
  const units = Math.trunc(Number(value))
  if (!Number.isFinite(units) || units < 1) throw new QuotaError(`${label} 必须是 ≥1 的整数`)
  return units
}

function createImage(state, policy, title) {
  if (state.images.length >= policy.dailyImageLimit) return null
  const previous = state.images.find(i => i.id === state.activeImageId)
  if (previous && !previous.endedAt) previous.endedAt = nowIso()
  const seq = state.images.length + 1
  const id = `img-${String(state.day).replace(/-/g, '')}-${seq}`
  const image = { id, title: String(title ?? '').trim() || `图片任务 ${seq}`, startedAt: nowIso() }
  state.images.push(image)
  state.activeImageId = id
  state.imageUsage[id] ??= {}
  state.toolCalls ??= {}
  state.toolCalls[id] ??= 0
  state.approvals[id] ??= {}
  pushAudit(state, { type: 'start_image', imageId: id, title: image.title })
  return image
}

function currentImage(state, requestedId) {
  if (requestedId) {
    const id = String(requestedId).trim()
    const found = state.images.find(i => i.id === id)
    if (!found) throw new QuotaError(`当前日期 ${state.day} 没有图片任务 ${id}`)
    return found
  }
  return state.images.find(i => i.id === state.activeImageId) ?? null
}

function elapsedMs(startedAt, endedAt, nowMs) {
  const start = Date.parse(startedAt)
  if (!Number.isFinite(start)) return 0
  const rawEnd = endedAt ? Date.parse(endedAt) : nowMs
  const end = Math.min(Number.isFinite(rawEnd) ? rawEnd : nowMs, nowMs)
  return Math.max(0, end - start)
}

/** 纯函数：计算当前图片 / 今日的墙钟时间预算快照，供状态面板与 acquire 闸门共用。 */
export function timeBudgetSnapshot(state, policy, nowMs = Date.now()) {
  const active = currentImage(state, state.activeImageId)
  const perImageMinutes = policy.perImageTimeMinutes
  const dailyMinutes = policy.dailyTimeMinutes
  const warnPercent = policy.timeWarnPercent
  const perImageLimitSeconds = perImageMinutes * 60
  const dailyLimitSeconds = dailyMinutes * 60
  const perImageUsedMs = active ? elapsedMs(active.startedAt, null, nowMs) : 0
  const perImageUsedSeconds = Math.floor(perImageUsedMs / 1000)
  let dailyUsedMs = 0
  for (const image of state.images) {
    if (image.id === state.activeImageId) continue
    dailyUsedMs += elapsedMs(image.startedAt, image.endedAt ?? image.startedAt, nowMs)
  }
  dailyUsedMs += perImageUsedMs
  const dailyUsedSeconds = Math.floor(dailyUsedMs / 1000)
  const perImageRemainingSeconds = active ? Math.max(0, perImageLimitSeconds - perImageUsedSeconds) : perImageLimitSeconds
  const dailyRemainingSeconds = Math.max(0, dailyLimitSeconds - dailyUsedSeconds)
  const toolCallLimit = policy.toolCallLimit
  const toolCallsUsed = active ? (state.toolCalls?.[active.id] ?? 0) : 0
  const toolUnlimited = toolCallLimit === 0
  const toolCallsRemaining = toolUnlimited ? null : (active ? Math.max(0, toolCallLimit - toolCallsUsed) : toolCallLimit)
  const level = (usedSeconds, limitSeconds) => {
    if (usedSeconds >= limitSeconds) return 'reached'
    if (usedSeconds >= limitSeconds * warnPercent / 100) return 'warning'
    return 'ok'
  }
  return {
    active: Boolean(active),
    activeImageId: active?.id ?? null,
    perImageMinutes,
    dailyMinutes,
    warnPercent,
    enforce: false, // 0.26.0 起时间预算只提醒收敛，不禁用任何工具；保留字段供旧状态兼容
    perImageLimitSeconds,
    dailyLimitSeconds,
    perImageUsedSeconds,
    perImageRemainingSeconds,
    dailyUsedSeconds,
    dailyRemainingSeconds,
    toolCallLimit,
    toolCallsUsed,
    toolCallsRemaining,
    perImageLevel: active ? level(perImageUsedSeconds, perImageLimitSeconds) : 'idle',
    dailyLevel: level(dailyUsedSeconds, dailyLimitSeconds),
    toolCallLevel: toolUnlimited || !active ? 'unlimited' : (toolCallsUsed >= toolCallLimit ? 'reached' : toolCallsUsed >= Math.ceil(toolCallLimit * warnPercent / 100) ? 'warning' : 'ok'),
    toolUnlimited,
    estimateCaptureTime: policy.estimateCaptureTime,
    precisionLevel: policy.precisionLevel,
  }
}

function minutesText(seconds) {
  return (Math.max(0, seconds) / 60).toFixed(1)
}

/** 给模型看的单段预算提醒；所有图寻工具输出（ledger export 除外）都会附带当前值。 */
export function formatTimeNotice(tb) {
  if (!tb?.active) return ''
  const baseHead = `时间预算（软提醒，到点不禁用工具）：本图已用 ${minutesText(tb.perImageUsedSeconds)}/${tb.perImageMinutes} 分钟（余 ${minutesText(tb.perImageRemainingSeconds)}）；今日累计 ${minutesText(tb.dailyUsedSeconds)}/${tb.dailyMinutes} 分钟；提醒阈值 ${tb.warnPercent}%。工具调用：本图已用 ${tb.toolCallsUsed} 次（${tb.toolUnlimited ? '不设次数上限，持续推理直到证据收口' : `上限 ${tb.toolCallLimit} 次，余 ${tb.toolCallsRemaining} 次`}）。`
  const level = PRECISION_LEVELS[tb.precisionLevel] ?? PRECISION_LEVELS.precise
  const goal = `推理目标（用户在「图寻设置」中设定）：拍摄时间推算=${tb.estimateCaptureTime === false ? '关闭，不主动做时间反演，只记录画面或文字中直接可见的时间线索' : '开启，按光影/天气/季节/广告/车型等线索做时间反演并与地点联合约束，不编造精确日期'}；精确级别=${level.label}（目标 ${level.target}，${level.rule}）`
  const head = baseHead + goal
  let action = ''
  if (tb.perImageLevel === 'reached') {
    action = '【本图时间预算到点·仅提醒】所有工具仍可用，但请尽快收敛：优先核对最关键的判别性缺口，整理证据、反证与结论；不要因为到点就草率交卷，也不用停下来等加时。'
  } else if (tb.dailyLevel === 'reached') {
    action = '【今日时间预算到点·仅提醒】所有工具仍可用，但请尽快收敛到关键缺口与结论；不因为到点停用工具或低质量交卷。'
  } else if (tb.perImageLevel === 'warning' || tb.dailyLevel === 'warning') {
    action = '【时间预算接近上限】优先核对最关键的判别性缺口，避免无边界的新查询；到点后只提醒尽快收敛，不禁用工具。'
  }
  if (tb.toolCallLevel === 'reached') {
      action = '【用户自行设置了普通工具调用上限并已到达】这只是可选预算，不是“证据已够”的信号。先用账本整理已有证据、反证与未解缺口，给出候选排序与置信度；卫星、路网、地形、3D/几何测量、读图裁切与本地脚本不受该上限约束，可继续用于解决关键缺口。确需使用其他工具时，请用户到左侧栏「图寻设置」把上限改为 0（不限）或提高次数。'
  } else if (tb.toolCallLevel === 'warning') {
    action = action || '【本图工具调用次数接近上限】只保留最关键的查询，优先整理证据并准备收束。'
  }
  return action ? `${head}\n${action}` : head
}

/** 只读快照：供每次工具输出附加预算提醒，不创建、不改写状态。 */
export async function currentTimeNotice() {
  try {
    const policy = await loadPolicy()
    const state = await readState(FILE, INITIAL)
    if (state.day !== dayKey(new Date(), policy.timezone)) return ''
    return formatTimeNotice(timeBudgetSnapshot(state, policy, Date.now()))
  } catch {
    return ''
  }
}

/** 只读同步解析：系统提示词组装时读取用户自定义补充；策略损坏时安静退回空文本。 */
export function readSupplementPrompt() {
  try {
    const raw = JSON.parse(readFileSync(policyFilePath(), 'utf8'))
    return validatePolicyDocument(raw).customPrompt
  } catch {
    return ''
  }
}

/**
 * 每题工具调用预算闸门（由 DSH tools/pre-execute 钩子调用）。
 * 只统计当前图片题里受用户通用上限约束的工具；账本/配额书签、地理实测与本地脚本豁免。
 * 内置 web_search/web_fetch 仍会在这里自动登记引擎检索用量；尚未开案时若调用它们会建立当前图片任务。
 */
export async function checkToolCallBudget({ toolName } = {}) {
  const name = String(toolName ?? '').trim()
  if (!name || name === 'tuxun_ledger' || name === 'tuxun_quota') return { allowed: true, counted: false, reason: 'bookkeeping_exempt' }
  const policy = await loadPolicy()
  const now = new Date()
  const day = dayKey(now, policy.timezone)
  const autoService = name === 'web_search' || name === 'web_fetch' ? 'web_search' : null
  return withState(FILE, INITIAL, state => {
    ensureDay(state, day)
    let image = currentImage(state, state.activeImageId)
    const tb = timeBudgetSnapshot(state, policy, now.getTime())
    if (!image && !autoService) return { allowed: true, counted: false, reason: 'no_active_image', timeBudget: tb }
    const geoExempt = UNLIMITED_TOOL_SET.has(name)
    const selfMetered = SELF_METERED_TOOL_SET.has(name)
    const used = image ? (state.toolCalls?.[image.id] ?? 0) : 0
    if (!geoExempt && !selfMetered && !autoService && image && policy.toolCallLimit > 0 && used >= policy.toolCallLimit) {
      return {
        allowed: false, counted: false, reason: 'tool_call_limit_exhausted', toolName: name, imageId: image.id,
        used, limit: policy.toolCallLimit,
      }
    }
    // 内置 web_search / web_fetch 在 pre-execute 自动登记 web_search 用量，不设定死额度，
    // 模型不需要手动 acquire；普通工具预算不足时先拒绝，不预扣服务额度。
    if (autoService) {
      const grant = reserveQuotaInState(state, policy, {
        serviceName: autoService, units: 1, purpose: `内置 ${name} 自动计量`, imageId: image?.id, nowMs: now.getTime(),
      })
      if (!grant.allowed) {
        return {
          allowed: false, counted: false, reason: grant.reason, toolName: name, imageId: grant.imageId ?? null,
          autoMetered: true, quota: grant, timeBudget: timeBudgetSnapshot(state, policy, now.getTime()),
        }
      }
      return {
        allowed: true, counted: false, reason: 'engine_search_metered', toolName: name, imageId: grant.imageId,
        usedByImage: grant.usedByImage, perImageLimit: grant.perImageLimit,
        timeBudget: timeBudgetSnapshot(state, policy, now.getTime()),
      }
    }
    if (!image) return { allowed: true, counted: false, reason: 'no_active_image', timeBudget: timeBudgetSnapshot(state, policy, now.getTime()) }
    if (selfMetered) {
      return {
        allowed: true, counted: false, reason: 'engine_search_metered', toolName: name, imageId: image.id,
        timeBudget: timeBudgetSnapshot(state, policy, now.getTime()),
      }
    }
    if (geoExempt) {
      return {
        allowed: true, counted: false, reason: 'geo_verification_exempt', toolName: name, imageId: image.id,
        unlimited: true, timeBudget: timeBudgetSnapshot(state, policy, now.getTime()),
      }
    }
    state.toolCalls ??= {}
    state.toolCalls[image.id] = used + 1
    const after = state.toolCalls[image.id]
    if (policy.toolCallLimit > 0 && after === policy.toolCallLimit) {
      pushAudit(state, { type: 'tool_call_limit_reached', imageId: image.id, tool: name, limit: policy.toolCallLimit })
    }
    return {
      allowed: true, counted: true, toolName: name, imageId: image.id,
      used: after, remaining: policy.toolCallLimit > 0 ? Math.max(0, policy.toolCallLimit - after) : null,
      limit: policy.toolCallLimit > 0 ? policy.toolCallLimit : null, unlimited: policy.toolCallLimit === 0,
      timeBudget: timeBudgetSnapshot(state, policy, now.getTime()),
    }
  })
}

export function formatToolBudgetDenial(result) {
  if (result?.autoMetered && result?.quota) {
    const q = result.quota
    if (q.reason === 'service_disabled') return `图寻引擎检索已停用：web_search 服务未启用，本次 ${result.toolName} 未执行。改用知识库与地理实测，或由用户在左侧栏「图寻设置」启用。`
    if (q.reason === 'daily_image_limit') return `图寻配额拒绝：今日图片任务已达上限 ${q.imagesUsed}/${q.dailyImageLimit}，本次 ${result.toolName} 未执行。不要再发起联网检索，整理现有证据并等次日重置。`
    return `图寻引擎检索闸门拒绝（${q.reason ?? 'unknown'}），本次 ${result.toolName} 未执行。`
  }
  if (result?.reason === 'tool_call_limit_exhausted') {
    return `图寻预算闸门：用户设置了本图部分工具调用上限 ${result.limit} 次，现已用 ${result.used} 次，本次 ${result.toolName} 未执行。预算限制不等于推理完成：先用 tuxun_ledger 整理证据与缺口并给出最佳候选、证据等级、误差或候选范围（可未收口）；卫星、路网、地形、3D/几何测量与本地脚本不在该上限内，可继续用于解决关键缺口；其他工具需要继续时请用户到左侧栏「图寻设置」把上限改为 0（不限）或提高次数。`
  }
  return `图寻预算闸门拒绝：${result?.reason ?? 'unknown'}`
}

export async function getQuotaStatus() {
  const policy = await loadPolicy()
  const now = new Date()
  const day = dayKey(now, policy.timezone)
  return withState(FILE, INITIAL, state => {
    ensureDay(state, day)
    const active = currentImage(state, state.activeImageId)
    const services = {}
    for (const [name, cfg] of Object.entries(policy.services)) {
      const perImageLimit = perImageLimitFor(name, cfg, policy)
      const imageId = active?.id
      services[name] = {
        label: cfg.label ?? name,
        unit: cfg.unit ?? '次',
        enabled: cfg.enabled !== false,
        dailyLimit: cfg.dailyLimit,
        usedToday: state.usage[name] ?? 0,
        perImageLimit,
        usedByActiveImage: imageId ? (state.imageUsage[imageId]?.[name] ?? 0) : 0,
        approvedExtraForActiveImage: imageId ? (state.approvals[imageId]?.[name] ?? 0) : 0,
        unlimited: UNLIMITED_SERVICE_SET.has(name) || ENGINE_SEARCH_METERED_ONLY.includes(name),
        hardCapped: false,
        advisory: ENGINE_SEARCH_METERED_ONLY.includes(name),
      }
    }
    return {
      day,
      timezone: policy.timezone,
      dailyImageLimit: policy.dailyImageLimit,
      imagesUsed: state.images.length,
      activeImage: active,
      fraction: policy.fraction,
      toolCallLimit: policy.toolCallLimit,
      customPrompt: policy.customPrompt,
      estimateCaptureTime: policy.estimateCaptureTime,
      precisionLevel: policy.precisionLevel,
      timeBudget: timeBudgetSnapshot(state, policy),
      note: policy.note,
      services,
      auditsToday: state.audit.length,
    }
  })
}

/** 封案时结束当前图片的墙钟计时；重复调用是幂等的。 */
export async function finishImage({ imageId } = {}) {
  const policy = await loadPolicy()
  const day = dayKey(new Date(), policy.timezone)
  return withState(FILE, INITIAL, state => {
    ensureDay(state, day)
    const image = currentImage(state, imageId)
    if (!image) return null
    if (!image.endedAt) image.endedAt = nowIso()
    if (state.activeImageId === image.id) state.activeImageId = null
    return { allowed: true, day, imageId: image.id, endedAt: image.endedAt }
  })
}

export async function startImage({ title } = {}) {
  const policy = await loadPolicy()
  const day = dayKey(new Date(), policy.timezone)
  return withState(FILE, INITIAL, state => {
    ensureDay(state, day)
    const image = createImage(state, policy, title)
    if (!image) {
      return { allowed: false, reason: 'daily_image_limit', day, used: state.images.length, limit: policy.dailyImageLimit }
    }
    return { allowed: true, day, image, used: state.images.length, limit: policy.dailyImageLimit }
  })
}

/** 在已打开的配额状态事务内预留额度；checkToolCallBudget 与 acquireQuota 共用同一套规则。 */
function reserveQuotaInState(state, policy, { serviceName, units = 1, purpose = '', imageId, nowMs = Date.now() } = {}) {
  const { service, cfg } = serviceInfo(policy, serviceName)
  const amount = normalizeUnits(units, 'units')
  const now = new Date(nowMs)
  const day = dayKey(now, policy.timezone)
  ensureDay(state, day)
  if (!cfg.enabled) {
    return { allowed: false, reason: 'service_disabled', service, requested: amount, day }
  }
  let image = currentImage(state, imageId)
  const tb = timeBudgetSnapshot(state, policy, nowMs)
  if (!image) {
    image = createImage(state, policy, purpose)
    if (!image) {
      return {
        allowed: false,
        reason: 'daily_image_limit',
        service,
        requested: amount,
        day,
        imagesUsed: state.images.length,
        dailyImageLimit: policy.dailyImageLimit,
      }
    }
  }
  const dailyLimit = cfg.dailyLimit
  const perImageLimit = perImageLimitFor(service, cfg, policy)
  const usedToday = state.usage[service] ?? 0
  const usedByImage = state.imageUsage[image.id]?.[service] ?? 0
  const extraApproved = state.approvals[image.id]?.[service] ?? 0
  const advisory = ENGINE_SEARCH_METERED_ONLY.includes(service)
  const unlimited = UNLIMITED_SERVICE_SET.has(service) || advisory
  const base = { service, requested: amount, imageId: image.id, day, dailyLimit, perImageLimit, usedToday, usedByImage, extraApproved, unlimited, hardCapped: false, advisory }
  if (!unlimited) {
    if (usedToday + amount > dailyLimit) {
      return {
        ...base,
        allowed: false,
        reason: 'daily_limit_exhausted',
        remainingToday: Math.max(0, dailyLimit - usedToday),
      }
    }
    if (usedByImage + amount > perImageLimit + extraApproved) {
      return {
        ...base,
        allowed: false,
        reason: 'approval_required',
        baseRemainingForImage: Math.max(0, perImageLimit - usedByImage),
        excess: usedByImage + amount - (perImageLimit + extraApproved),
      }
    }
  }
  state.usage[service] = usedToday + amount
  state.imageUsage[image.id] ??= {}
  state.imageUsage[image.id][service] = usedByImage + amount
  pushAudit(state, { type: 'acquire', service, units: amount, imageId: image.id, purpose: String(purpose ?? '').trim(), unlimited })
  return {
    ...base,
    allowed: true,
    usedToday: usedToday + amount,
    usedByImage: usedByImage + amount,
  }
}

/**
 * 预占额度。allowed=true 才可执行外部请求；调用失败不退额度（防止循环重试烧免费额度）。
 * 普通服务过量返回 approval_required / daily_limit_exhausted；
 * 地理实测与引擎检索（以图搜图/联网搜索抓取）只登记用量，不设固定额度。
 */
export async function acquireQuota({ service: serviceName, units = 1, purpose = '', imageId } = {}) {
  const policy = await loadPolicy()
  return withState(FILE, INITIAL, state => reserveQuotaInState(state, policy, {
    serviceName, units, purpose, imageId, nowMs: Date.now(),
  }))
}

/**
 * 只在用户于对话中明确同意后调用：为当前图片的某个服务登记额外额度。
 * 批准不会消耗额度，也不会绕过当日总额度。
 */
export async function approveQuota({ service: serviceName, units = 1, note, imageId } = {}) {
  const policy = await loadPolicy()
  const { service, cfg } = serviceInfo(policy, serviceName)
  if (UNLIMITED_SERVICE_SET.has(service)) {
    throw new QuotaError(`${service} 是地理实测服务：不限次数，只记录用量，无需追加额度。显式停用、墙钟时间闸门与上游真实限流仍然生效。`)
  }
  if (ENGINE_SEARCH_METERED_ONLY.includes(service)) {
    throw new QuotaError(`${service} 不设定死额度，只登记用量，无需追加额度。${ENGINE_SEARCH_ADVISORY}。`)
  }
  const amount = normalizeUnits(units, 'units')
  const consent = String(note ?? '').trim()
  if (!consent) throw new QuotaError('approve 必须填写 note（记录用户在哪句话里明确同意）')
  const day = dayKey(new Date(), policy.timezone)
  return withState(FILE, INITIAL, state => {
    ensureDay(state, day)
    const image = currentImage(state, imageId)
    if (!image) throw new QuotaError('还没有当前图片任务；先开案 / 使用配额，再登记用户批准')
    state.approvals[image.id] ??= {}
    state.approvals[image.id][service] = (state.approvals[image.id][service] ?? 0) + amount
    pushAudit(state, { type: 'approve', service, units: amount, imageId: image.id, note: consent })
    return {
      allowed: true,
      service,
      units: amount,
      imageId: image.id,
      day,
      approvedExtra: state.approvals[image.id][service],
      dailyLimit: cfg.dailyLimit,
      usedToday: state.usage[service] ?? 0,
      perImageLimit: perImageLimitFor(service, cfg, policy),
      usedByImage: state.imageUsage[image.id]?.[service] ?? 0,
    }
  })
}

export function formatQuotaStatus(status) {
  const lines = [
    `图寻配额闸门｜${status.day}（${status.timezone}）`,
    `今日图片任务：${status.imagesUsed}/${status.dailyImageLimit}${status.activeImage ? `；当前 ${status.activeImage.id}《${status.activeImage.title}》` : '；暂无当前图片'}`,
    formatTimeNotice(status.timeBudget) || `时间预算：单图 ${status.timeBudget?.perImageMinutes ?? '—'} 分钟；今日 ${minutesText(status.timeBudget?.dailyUsedSeconds ?? 0)}/${status.timeBudget?.dailyMinutes ?? '—'} 分钟（暂无当前图片计时）。`,
    `${status.toolCallLimit > 0 ? `本图部分工具调用上限 ${status.toolCallLimit} 次（卫星、路网、地形、3D/几何测量与本地脚本不计次）` : '本图工具调用不设硬次数上限（0=持续推理；卫星、路网、地形、3D/几何实测与账本始终豁免）'}；自定义补充提示词${status.customPrompt ? `已设置 ${status.customPrompt.length} 字` : '未设置'}。`,
    `推理目标：拍摄时间推算 ${status.estimateCaptureTime === false ? '关闭（不主动做时间反演）' : '开启（光影/季节/天气时间反演）'}；精确级别 ${PRECISION_LEVELS[status.precisionLevel]?.label ?? '精确'}（${PRECISION_LEVELS[status.precisionLevel]?.target ?? '路段 / 地标'}，证据不足时仍按证据尺度停）。`,
    '服务用量与限制（地理实测自动登记，只记录用量）：',
  ]
  for (const [name, s] of Object.entries(status.services)) {
    if (s.unlimited) {
      const desc = s.advisory ? `不设定死额度，只登记用量；${ENGINE_SEARCH_ADVISORY}` : '不限次数，只记录用量'
      lines.push(`- ${name}${s.enabled === false ? '【已停用】' : ''}（${s.label}，${s.unit}）：${desc}；今日已用 ${s.usedToday}；本图已用 ${status.activeImage ? s.usedByActiveImage : '—'}`)
      continue
    }
    const imagePart = status.activeImage
      ? `本图 ${s.usedByActiveImage}/${s.perImageLimit}${s.approvedExtraForActiveImage ? ` + 已批 ${s.approvedExtraForActiveImage}` : ''}`
      : '本图 —'
    lines.push(`- ${name}${s.enabled === false ? '【已停用】' : ''}（${s.label}，${s.unit}）：今日 ${s.usedToday}/${s.dailyLimit}；${imagePart}`)
  }
  lines.push(`规则：每天最多 ${status.dailyImageLimit} 张图。卫星、路网、地形等地理实测不限次数，只记录用量；以图搜图、联网搜索/抓取不设定死额度，只登记用量，${ENGINE_SEARCH_ADVISORY}。显式停用服务与上游真实限流仍生效。其他计次服务默认每图 ≤ 当日额度的 ${Math.round(status.fraction * 100)}%，超限须经用户明确同意后 approve。`)
  return lines.join('\n')
}

export function formatStartResult(result) {
  if (!result.allowed) {
    return `配额拒绝：今日图片任务已达上限 ${result.used}/${result.limit}。今天不能再自动开始新图片；等到次日重置，或由你在配置中明确提高 dailyImageLimit。`
  }
  return `今日图片任务已登记：${result.image.id}《${result.image.title}》（${result.used}/${result.limit}）。地理实测工具与内置 web_search/web_fetch、tuxun_reverse_image 都会自动登记用量，直接调用即可，不要手动 acquire；${ENGINE_SEARCH_ADVISORY}。`
}

export function formatAcquireResult(result) {
  if (result.allowed) {
    if (result.unlimited) {
      const hint = result.advisory ? `；${ENGINE_SEARCH_ADVISORY}` : ''
      const label = result.advisory ? '不设定死额度' : '不限次数'
      return `配额允许（${label}）：${result.service} ${result.requested} 次已登记（${result.imageId}；今日累计 ${result.usedToday}，本图累计 ${result.usedByImage}；仅统计，不受设置次数门槛限制）。服务显式停用和上游真实限流仍生效；时间预算只提醒收敛${hint}。`
    }
    const extra = result.extraApproved ? `+已批 ${result.extraApproved}` : ''
    return `配额允许：${result.service} ${result.requested} 次（${result.imageId}；今日 ${result.usedToday}/${result.dailyLimit}；本图 ${result.usedByImage}/${result.perImageLimit}${extra}）。已扣预留，现在才可发这一次实际请求；同一结果应缓存，失败/重试不要重复 acquire。`
  }
  if (result.reason === 'approval_required') {
    return `配额闸门暂停：${result.service} 请求 ${result.requested} 次会超过本图上限（本图已用 ${result.usedByImage}/${result.perImageLimit}${result.extraApproved ? ` + 已批 ${result.extraApproved}` : ''}；今日 ${result.usedToday}/${result.dailyLimit}）。尚未扣额度、也未发请求。\n必须：向用户说明用途、次数和预计收益，等用户明确同意后，才能调用 tuxun_quota action="approve"（units=超出所需、note=用户同意的原话）；不要自行 approve，也不要绕过闸门。`
  }
  if (result.reason === 'daily_limit_exhausted') {
    return `今日总额度不足：${result.service} 今日已用 ${result.usedToday}/${result.dailyLimit}，再要 ${result.requested} 次会超额；剩余 ${result.remainingToday}。未扣额度、未发请求。不能再 acquire，等次日重置或改配置。`
  }
  if (result.reason === 'service_disabled') {
    return `配额闸门未放行：外部服务 ${result.service} 已停用；未扣额度、未发请求。停止调用该服务，可改用其他已启用的线索；确需启用请用户到左侧栏「图寻设置」勾选“启用此服务”。`
  }
  if (result.reason === 'daily_image_limit') {
    return `配额拒绝：今日图片任务已达 ${result.imagesUsed}/${result.dailyImageLimit}，无法为新图片扣额度；未发请求。`
  }
  return `配额闸门拒绝：${result.reason ?? 'unknown'}`
}

export function formatApproveResult(result) {
  return `已登记用户批准：${result.imageId} 的 ${result.service} 额外 +${result.units}（该图累计批准 ${result.approvedExtra}）。这只放宽单图上限；实际发请求前仍要 acquire，并受今日总额度 ${result.usedToday}/${result.dailyLimit} 约束。`
}

export function formatFinishResult(result) {
  if (!result) return '没有正在计时的图片任务。'
  return `本图计时已结束：${result.imageId}（${result.endedAt}）。之后若要分析新图片，请重新开案并登记新任务。`
}
