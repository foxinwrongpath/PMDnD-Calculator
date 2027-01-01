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
  type RollRecord,
  type RuntimeWorld
} from './runtime'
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
  warnings: string[]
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
    mode
  })
  return result
}

export function newSeed(): number {
  return Math.floor(Math.random() * 0xffffffff) >>> 0
}

/** 推演：不改动真实状态 */
export function previewPlan(req: PlanRequest, seed: number = newSeed()): Plan {
  try {
    return executeOn(buildDryWorld(), req, seed, 'dry')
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

/** 提交：在真实世界上以同一 seed 重跑 */
export function commitPlan(req: PlanRequest, seed: number): Plan {
  try {
    const result = executeOn(buildLiveWorld(), req, seed, 'live')
    if (result.ok) setNextHistoryLabel(`自动招式：${req.program.name}`)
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

export interface PlanReportMeta {
  casterName: string
  targetNames: string[]
  moveName: string
  upcast?: number
  /** 是否包含警告 / [提醒] / [提示]（默认 true；战术地图发给 PL 的日志传 false） */
  includeWarnings?: boolean
}

/** 将推演/执行结果格式化为适合 DM 发给 PL 的可读战斗日志 */
export function formatPlanReport(plan: Plan, meta: PlanReportMeta): string {
  if (!plan.ok) return `招式「${meta.moveName}」执行失败：${plan.error ?? '未知错误'}`
  const lines: string[] = []
  const upcastTag = meta.upcast && meta.upcast > 0 ? `（升环 +${meta.upcast}）` : ''
  if (meta.targetNames.length > 0) {
    lines.push(`${meta.casterName}对${meta.targetNames.join('、')}使用了${meta.moveName}${upcastTag}。`)
  } else {
    lines.push(`${meta.casterName}使用了${meta.moveName}${upcastTag}。`)
  }
  for (const r of plan.rolls) {
    lines.push(`【骰子】${r.label}：${r.detail}`)
  }
  for (const d of plan.diffs) {
    const suffix = d.reason ? `（${d.reason}）` : ''
    lines.push(`${d.owner} ${d.label}：${d.before} -> ${d.after}${suffix}`)
  }
  const includeWarnings = meta.includeWarnings !== false
  for (const log of plan.logs) {
    if (!log) continue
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
