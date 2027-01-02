/**
 * 推演与提交：
 * - previewPlan：在克隆世界上执行招式程序，不改动真实状态，产出差异/日志/溯源/掷骰记录；
 * - commitPlan：用同一 seed 在真实世界上重跑，落地修改（由 GameScene 的历史监听自动形成一步撤销）。
 */
import Creatures from '../model/Creature'
import { EnvMemory, autoMemory, envMemory, mapMemory } from '../model/GlobalMemory'
import { cloneCreatures } from './clone'
import { registerProgramStatuses } from './customStatus'
import { setNextHistoryLabel } from './historyLabel'
import {
  defaultParams,
  runProgram,
  type DiffEntry,
  type MapShape,
  type PowerOverride,
  type ReactionOffer,
  type RollRecord,
  type RuntimeWorld
} from './runtime'
export type { ReactionOffer }
import type { ManualRollRequest } from './kernel'
import type { MoveProgram } from './ir'

export interface PlanRequest {
  program: MoveProgram
  casterCode: string
  targetCodes: string[]
  params?: Record<string, number | boolean | string>
  moveName: string
  powerIdx: number
  powerOverride?: PowerOverride
  mapControl: boolean
  /** 本次施放环位（省略 = 招式基础环位）；大于基础环位即临时升环 */
  ring?: number
  /** 基础环位覆盖（试算台等无载体招式场景） */
  baseRing?: number
  /** 地图鼠标瞄准传入的方向角（度，0 = 向右，顺时针为正） */
  aimDir?: number
  /** 地图鼠标瞄准传入的落点/圆心网格坐标（米） */
  aimPoint?: { x: number; y: number }
  /** 地图鼠标瞄准传入的长度/距离（米） */
  aimLength?: number
  /** 手动投骰模式：开启后遇到未填的骰子会中断推演并返回 pendingRoll */
  manualDice?: boolean
  /** 按序记录的手动投骰自然值（或普通骰结果） */
  manualRolls?: number[]
  /** 动作资源消耗方式：auto / action / attackAction / bonusAction / reaction */
  actionCostMode?: 'auto' | 'action' | 'attackAction' | 'bonusAction' | 'reaction'
  /** 待定反应队列：先在推演世界模拟，点击「执行」时才按序提交到真实世界 */
  stagedReactions?: ReactionOffer[]
  /** 触发首个待定反应之前的掷骰记录（用于在日志中展示反应前→反应后的对比） */
  preReactionRolls?: RollRecord[]
}

export interface Plan {
  ok: boolean
  error?: string
  /** 手动投骰模式下等待 DM 填入的下一颗骰子 */
  pendingRoll?: ManualRollRequest
  seed: number
  diffs: DiffEntry[]
  logs: string[]
  trace: string[]
  rolls: RollRecord[]
  /** 反应前的掷骰记录（仅当存在待定反应时填充） */
  preReactionRolls?: RollRecord[]
  /** 待定反应按执行顺序分组的日志头与变更（用于战斗日志按时序输出） */
  preReactionEntries?: Array<{ header: string; diffs: DiffEntry[] }>
  warnings: string[]
  reactionOffers?: ReactionOffer[]
}

export function makeMoveKey(casterCode: string, moveName: string): string {
  return `${casterCode}::${moveName}`
}

/** 克隆环境层数快照（推演用，不污染真实 envMemory） */
function cloneEnv(): EnvMemory {
  const env = new EnvMemory()
  env.climateBase = { ...envMemory.value.climateBase }
  env.weatherLayers = { ...envMemory.value.weatherLayers }
  env.fieldLayers = { ...envMemory.value.fieldLayers }
  env.surfaceLayers = { ...envMemory.value.surfaceLayers }
  return env
}

export function buildDryWorld(): RuntimeWorld {
  return {
    creatures: cloneCreatures(Creatures.value),
    battleVars: { ...autoMemory.value.battleVars },
    moveVars: JSON.parse(JSON.stringify(autoMemory.value.moveVars ?? {})),
    tokens: mapMemory.value.tokens.map((t) => ({
      code: t.code,
      x: t.x,
      y: t.y,
      elevation: t.elevation ?? 0
    })),
    drawings: JSON.parse(JSON.stringify(mapMemory.value.drawings ?? [])) as MapShape[],
    env: cloneEnv(),
    pendingEffects: JSON.parse(JSON.stringify(autoMemory.value.pendingEffects ?? [])),
    zones: JSON.parse(JSON.stringify(autoMemory.value.zones ?? []))
  }
}

export function buildLiveWorld(): RuntimeWorld {
  return {
    creatures: Creatures.value,
    battleVars: autoMemory.value.battleVars,
    moveVars: autoMemory.value.moveVars,
    tokens: mapMemory.value.tokens,
    drawings: mapMemory.value.drawings as MapShape[],
    env: envMemory.value,
    pendingEffects: (autoMemory.value.pendingEffects ??= []),
    zones: (autoMemory.value.zones ??= [])
  }
}

function executeOn(world: RuntimeWorld, req: PlanRequest, seed: number, mode: 'dry' | 'live'): Plan {
  registerProgramStatuses(req.program)
  const result = runProgram({
    program: req.program,
    world,
    casterCode: req.casterCode,
    targetCodes: req.targetCodes,
    params: { ...defaultParams(req.program), ...(req.params ?? {}) },
    moveName: req.moveName,
    powerIdx: req.powerIdx,
    powerOverride: req.powerOverride,
    moveKey: makeMoveKey(req.casterCode, req.moveName),
    seed,
    mapControl: req.mapControl,
    ring: req.ring,
    baseRing: req.baseRing,
    aimDir: req.aimDir,
    aimPoint: req.aimPoint,
    aimLength: req.aimLength,
    manualDice: req.manualDice,
    manualRolls: req.manualRolls,
    actionCostMode: req.actionCostMode,
    mode
  })
  return result
}

export function newSeed(): number {
  return Math.floor(Math.random() * 0xffffffff) >>> 0
}

function reactionTargetCodes(ownerCode: string, program: MoveProgram, offer: ReactionOffer): string[] {
  if (program.target?.mode == 'self') return [ownerCode]
  if (offer.defaultTargetCode) return [offer.defaultTargetCode]
  return [ownerCode]
}

function buildReactionRequest(world: RuntimeWorld, offer: ReactionOffer): PlanRequest | null {
  const owner = world.creatures.find((c) => c.code() == offer.ownerCode)
  if (!owner) return null
  const move = owner.moves.find((m) => m.name == offer.moveName)
  if (!move?.auto) return null
  const baseRing = Math.max(0, Math.min(12, Math.round(Number(move.ring) || 0)))
  return {
    program: move.auto,
    casterCode: owner.code(),
    targetCodes: reactionTargetCodes(owner.code(), move.auto, offer),
    moveName: move.name,
    powerIdx: 0,
    mapControl: true,
    ring: baseRing,
    baseRing
  }
}

function executeWithStagedReactions(
  world: RuntimeWorld,
  req: PlanRequest,
  seed: number,
  mode: 'dry' | 'live'
): Plan {
  const offers = req.stagedReactions ?? []
  const preDiffs: DiffEntry[] = []
  const preLogs: string[] = []
  const preTrace: string[] = []
  const preWarnings: string[] = []
  const preReactionEntries: Array<{ header: string; diffs: DiffEntry[] }> = []
  for (let i = 0; i < offers.length; i++) {
    const offer = offers[i]
    const rReq = buildReactionRequest(world, offer)
    if (!rReq) {
      return {
        ok: false,
        error: `待定反应执行失败：${offer.ownerName} 的「${offer.moveName}」不可用`,
        seed,
        diffs: [],
        logs: [],
        trace: [],
        rolls: [],
        warnings: []
      }
    }
    const rRes = executeOn(world, rReq, (seed + i + 1) >>> 0, mode)
    if (!rRes.ok) {
      return {
        ok: false,
        error: `待定反应「${offer.moveName}」失败：${rRes.error ?? '未知错误'}`,
        seed,
        diffs: [],
        logs: [],
        trace: [],
        rolls: [],
        warnings: []
      }
    }
    const header = `${offer.ownerName}使用了${offer.moveName}。`
    preDiffs.push(...rRes.diffs)
    preLogs.push(header)
    preLogs.push(...rRes.logs)
    preReactionEntries.push({ header, diffs: rRes.diffs })
    preTrace.push(...rRes.trace)
    preWarnings.push(...rRes.warnings)
  }
  const main = executeOn(world, req, seed, mode)
  if (offers.length === 0) return main
  return {
    ...main,
    diffs: [...preDiffs, ...main.diffs],
    logs: [...preLogs, ...main.logs],
    trace: [...preTrace, ...main.trace],
    warnings: [...preWarnings, ...main.warnings],
    preReactionEntries,
    preReactionRolls:
      req.preReactionRolls && req.preReactionRolls.length > 0
        ? req.preReactionRolls.slice()
        : undefined
  }
}

/** 推演：不改动真实状态 */
export function previewPlan(req: PlanRequest, seed: number = newSeed()): Plan {
  try {
    return executeWithStagedReactions(buildDryWorld(), req, seed, 'dry')
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : String(e),
      seed,
      diffs: [],
      logs: [],
      trace: [],
      rolls: [],
      warnings: []
    }
  }
}

/** 提交：在真实世界上以同一 seed 重跑（如有待定反应则先按序落地） */
export function commitPlan(req: PlanRequest, seed: number): Plan {
  try {
    const result = executeWithStagedReactions(buildLiveWorld(), req, seed, 'live')
    if (result.ok) {
      const rx = req.stagedReactions?.length
        ? `（含反应：${req.stagedReactions.map((o) => o.moveName).join('、')}）`
        : ''
      setNextHistoryLabel(`自动招式：${req.program.name}${rx}`)
    }
    return result
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : String(e),
      seed,
      diffs: [],
      logs: [],
      trace: [],
      rolls: [],
      warnings: []
    }
  }
}

/** 一键在真实世界上执行某个反应候选（如守住），供预览区点击后立即重新推演当前攻击 */
export function executeReactionOffer(offer: ReactionOffer): { ok: boolean; error?: string } {
  const owner = Creatures.value.find((c) => c.code() == offer.ownerCode)
  if (!owner) return { ok: false, error: `找不到角色：${offer.ownerName}` }
  const move = owner.moves.find((m) => m.name == offer.moveName)
  if (!move?.auto) return { ok: false, error: `${offer.ownerName} 的招式「${offer.moveName}」未绑定自动程序` }
  const baseRing = Math.max(0, Math.min(12, Math.round(Number(move.ring) || 0)))
  const res = commitPlan(
    {
      program: move.auto,
      casterCode: owner.code(),
      targetCodes: reactionTargetCodes(owner.code(), move.auto, offer),
      moveName: move.name,
      powerIdx: 0,
      mapControl: true,
      ring: baseRing,
      baseRing
    },
    newSeed()
  )
  if (!res.ok) return { ok: false, error: res.error ?? '反应执行失败' }
  setNextHistoryLabel(`反应：${owner.name()} 使用「${move.name}」`)
  return { ok: true }
}

export interface PlanReportMeta {
  casterName: string
  targetNames: string[]
  moveName: string
  upcast?: number
  /** 是否包含警告 / [提醒] / [提示]（默认 true；战术地图发给 PL 的日志传 false） */
  includeWarnings?: boolean
}

function formatRollDetail(detail: string): string {
  // 简化无修正时的冗余 "D20=12→12" → "D20=12"
  let text = detail.replace(/D20=(\d+)→\1\b/g, 'D20=$1')
  // 倍率 0% 且未标明未命中时，补充可读结论
  if (/倍率\s*0%/.test(text) && !/未命中|闪避|免疫|取消/.test(text)) {
    text = text.replace(/倍率\s*0%/, '未命中（倍率 0%）')
  }
  return text
}

function formatEqDiff(before: string, after: string): string {
  const b = Number(String(before).trim())
  const a = Number(String(after).trim())
  if (isFinite(b) && isFinite(a)) {
    const delta = Math.round((a - b) * 100) / 100
    if (delta !== 0) {
      return `${before}${delta > 0 ? '+' : ''}${delta}=${after}`
    }
  }
  return `${before} → ${after}`
}

function formatDiffValue(label: string, before: string, after: string, reason?: string): string {
  if (reason == '属性修正' || reason == '能力变化等级') {
    const b = Number(String(before).trim())
    const a = Number(String(after).trim())
    if (isFinite(b) && isFinite(a)) {
      const delta = Math.round((a - b) * 100) / 100
      const unit = reason == '能力变化等级' ? '%' : ''
      return `${delta >= 0 ? '+' : ''}${delta}${unit}`
    }
  }
  const isVital = label == 'HP' || label == '护盾' || label == '临时HP' || label == '临时 HP'
  if (isVital) {
    const parseHpShield = (s: string): [number, number] | null => {
      const text = String(s).trim()
      if (!text || text.includes('(')) return null
      const m = text.match(/^(-?\d+(?:\.\d+)?)(?:\+(\d+(?:\.\d+)?))?$/)
      if (!m) return null
      return [Number(m[1]), m[2] ? Number(m[2]) : 0]
    }
    const b = parseHpShield(before)
    const a = parseHpShield(after)
    if (b && a) {
      const [bHp, bSh] = b
      const [aHp, aSh] = a
      const dHp = Math.round((aHp - bHp) * 100) / 100
      const dSh = Math.round((aSh - bSh) * 100) / 100
      // 无护盾时：纯等式，如 120-42=78 / 78+25=103
      if (bSh === 0 && aSh === 0 && dHp !== 0) {
        const sign = dHp > 0 ? '+' : ''
        return `${bHp}${sign}${dHp}=${aHp}`
      }
      // 有护盾时：保持 HP+护盾 不相加
      if (dSh !== 0 || dHp !== 0) {
        const fmt = (hp: number, sh: number): string => (sh > 0 ? `${hp}+${sh}` : `${hp}`)
        if (label == '护盾' && dHp === 0) {
          return `${fmt(bHp, bSh)} → ${fmt(aHp, aSh)}`
        }
        const parts: string[] = []
        if (dSh !== 0) parts.push(`${dSh > 0 ? '+' : ''}${dSh}盾`)
        if (dHp !== 0) parts.push(`${dHp > 0 ? '+' : ''}${dHp}`)
        return `${fmt(bHp, bSh)}${parts.join('')}=${fmt(aHp, aSh)}`
      }
    }
  }
  return `${before} → ${after}`
}

const REDUNDANT_REASONS = new Set([
  '开始专注',
  '结束专注',
  '获得护盾',
  '属性修正',
  '能力变化等级',
  '变量变化',
  '施加状态'
])

function formatDiffLine(d: DiffEntry): string {
  const val = formatDiffValue(d.label, d.before, d.after, d.reason)
  const isMod = d.reason == '属性修正' || d.reason == '能力变化等级'
  const label = d.reason == '能力变化等级' ? d.label.replace(/等级$/, '') : d.label
  const sep = isMod ? ' ' : '：'
  const showReason =
    Boolean(d.reason) &&
    !REDUNDANT_REASONS.has(d.reason!) &&
    !d.reason!.startsWith('使用招式') &&
    d.reason != d.label
  const suffix = showReason ? `（${d.reason}）` : ''
  return `${d.owner} ${label}${sep}${val}${suffix}`
}

/** 将推演/执行结果格式化为适合 DM 发给 PL 的可读战斗日志 */
export function formatPlanReport(plan: Plan, meta: PlanReportMeta): string {
  if (!plan.ok) return `招式「${meta.moveName}」执行失败：${plan.error ?? '未知错误'}`
  const headerTags: string[] = []
  if (meta.upcast && meta.upcast > 0) headerTags.push(`升环 +${meta.upcast}`)

  // 将施法者本身的 PP / 使用次数消耗合并进首行，避免重复「使用招式 XX」
  const consumedDiffs = new Set<DiffEntry>()
  for (const d of plan.diffs) {
    if (d.owner != meta.casterName) continue
    const isCostReason =
      !d.reason || d.reason == '消耗' || d.reason.startsWith('使用招式')
    if (isCostReason && d.label == 'PP') {
      headerTags.push(`PP ${formatEqDiff(d.before, d.after)}`)
      consumedDiffs.add(d)
    } else if (isCostReason && d.label == '使用次数') {
      headerTags.push(`次数 ${formatEqDiff(d.before, d.after)}`)
      consumedDiffs.add(d)
    }
  }

  const lines: string[] = []
  const tagText = headerTags.length > 0 ? `（${headerTags.join('，')}）` : ''
  if (meta.targetNames.length > 0) {
    lines.push(`${meta.casterName}对${meta.targetNames.join('、')}使用了${meta.moveName}${tagText}。`)
  } else {
    lines.push(`${meta.casterName}使用了${meta.moveName}${tagText}。`)
  }

  // 解析每条骰子属于哪个目标
  const rollTarget = (r: RollRecord): string | null => {
    const m = r.label.match(/→\s*(.+)$/)
    return m && m[1] ? m[1].trim() : null
  }
  const visibleDiffs = plan.diffs.filter(
    (d) => !consumedDiffs.has(d) && d.kind != 'var' && d.reason != '变量变化'
  )

  const orderedOwners: string[] = []
  const pushOwner = (name: string | null) => {
    if (name && !orderedOwners.includes(name)) orderedOwners.push(name)
  }
  for (const r of plan.rolls) pushOwner(rollTarget(r))
  for (const d of visibleDiffs) pushOwner(d.owner)

  const preRolls = plan.preReactionRolls ?? []
  const reactionEntries = plan.preReactionEntries ?? []
  const hasReaction = preRolls.length > 0 || reactionEntries.length > 0
  const emittedRollLines = new Set<string>()
  const handledRolls = new Set<RollRecord>()
  const handledDiffs = new Set<DiffEntry>()
  const emittedLogs = new Set<string>()
  if (hasReaction) {
    for (const r of preRolls) {
      const line = `【骰子】${r.label}：${formatRollDetail(r.detail)}`
      lines.push(line)
      emittedRollLines.add(line)
    }
    for (const entry of reactionEntries) {
      lines.push(entry.header)
      emittedLogs.add(entry.header)
      for (const d of entry.diffs) {
        if (consumedDiffs.has(d) || d.kind == 'var' || d.reason == '变量变化') continue
        lines.push(formatDiffLine(d))
        handledDiffs.add(d)
      }
    }
  }
  const reactionLines = plan.logs.filter(
    (l) => Boolean(l) && /使用了.+。$/.test(l)
  )
  for (const owner of orderedOwners) {
    let missed = false
    let hpChanged = false
    if (!hasReaction) {
      for (const r of plan.rolls) {
        if (rollTarget(r) != owner) continue
        const formatted = formatRollDetail(r.detail)
        const line = `【骰子】${r.label}：${formatted}`
        if (!emittedRollLines.has(line)) {
          lines.push(line)
          emittedRollLines.add(line)
        }
        handledRolls.add(r)
        if (/未命中/.test(formatted)) missed = true
      }
    }
    // 将该目标触发的反应声明紧跟在投掷之后、状态/扣血变化之前输出
    for (const rl of reactionLines) {
      if (rl.startsWith(`${owner}使用了`) && !emittedLogs.has(rl)) {
        lines.push(rl)
        emittedLogs.add(rl)
      }
    }
    if (hasReaction) {
      // 反应后先展示主招式的非 HP 变化，再输出与反应前不同的骰子与 HP 结算
      const hpDiffs: DiffEntry[] = []
      for (const d of visibleDiffs) {
        if (d.owner != owner || handledDiffs.has(d)) continue
        if (d.label == 'HP' || d.label == '护盾') {
          hpDiffs.push(d)
          continue
        }
        lines.push(formatDiffLine(d))
        handledDiffs.add(d)
      }
      for (const r of plan.rolls) {
        if (rollTarget(r) != owner) continue
        const formatted = formatRollDetail(r.detail)
        const line = `【骰子】${r.label}：${formatted}`
        if (!emittedRollLines.has(line)) {
          lines.push(line)
          emittedRollLines.add(line)
        }
        handledRolls.add(r)
        if (/未命中/.test(formatted)) missed = true
      }
      for (const d of hpDiffs) {
        lines.push(formatDiffLine(d))
        handledDiffs.add(d)
        if (d.label == 'HP') hpChanged = true
      }
    } else {
      for (const d of visibleDiffs) {
        if (d.owner != owner || handledDiffs.has(d)) continue
        lines.push(formatDiffLine(d))
        handledDiffs.add(d)
        if (d.label == 'HP') hpChanged = true
      }
    }
    if (missed && !hpChanged) {
      lines.push(`${owner}没有受到伤害（未命中）。`)
    }
  }
  for (const r of plan.rolls) {
    if (handledRolls.has(r)) continue
    const line = `【骰子】${r.label}：${formatRollDetail(r.detail)}`
    if (!emittedRollLines.has(line)) {
      lines.push(line)
      emittedRollLines.add(line)
    }
  }
  for (const d of visibleDiffs) {
    if (handledDiffs.has(d)) continue
    lines.push(formatDiffLine(d))
  }
  const includeWarnings = meta.includeWarnings !== false
  for (const log of plan.logs) {
    if (!log || emittedLogs.has(log)) continue
    if (!includeWarnings && log.startsWith('[提醒]')) continue
    if (!lines.includes(log)) lines.push(log)
  }
  if (includeWarnings) {
    for (const w of plan.warnings) {
      if (w) lines.push(w)
    }
  }
  return lines.join('\n')
}
