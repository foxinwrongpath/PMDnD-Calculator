/**
 * 运行时公共类型与纯工具函数（从 runtime.ts 拆分）。
 */
import type { Creature } from '../model/Creature'
import type { EventName, MoveProgram } from './ir'
import type { DiffEntry, HealOptions, ManualRollRequest, ReactionContext, RollRecord, RuntimeWorld } from './kernel'
import type { CreatureRef } from './values'

export interface PowerOverride {
  power: number
  elemType?: string
  psType?: string
  aspect?: string
}

export class NeedManualRollError extends Error {
  request: ManualRollRequest
  constructor(request: ManualRollRequest) {
    super(`需要手动投骰：${request.label} ${request.formula}`)
    this.name = 'NeedManualRollError'
    this.request = request
  }
}

/** 生成菠萝骰娘格式 d20 公式（如 {1d20+5} / {2d20kh1+5} / {2d20kl1-2}） */
export function formatBoluoD20Formula(netAdv: number, bonus = 0): string {
  const n = Math.max(-20, Math.min(20, Math.round(Number(netAdv) || 0)))
  const base = n > 0 ? `${n + 1}d20kh1` : n < 0 ? `${Math.abs(n) + 1}d20kl1` : '1d20'
  const b = Math.round(Number(bonus) || 0)
  if (b === 0) return `{${base}}`
  return `{${base}${b > 0 ? '+' : ''}${b}}`
}

export interface ExecInput {
  program: MoveProgram
  world: RuntimeWorld
  casterCode: string
  targetCodes: string[]
  params: Record<string, number | boolean | string>
  moveName: string
  powerIdx: number
  /** 编辑器试算台等场景：不依赖载体招式，直接指定威力与属性 */
  powerOverride?: PowerOverride
  /** 招式级变量的归属键，通常为 `${casterCode}::${moveName}` */
  moveKey: string
  seed: number
  mapControl: boolean
  /** 入口事件：默认 cast（施放）；回合/轮事件由触发器传入，只执行对应处理器、不扣招式消耗 */
  event?: EventName
  /** live 时才调用场景操作（重绘/镜头聚焦）；默认 dry */
  mode?: 'dry' | 'live'
  /** 本次施放环位（省略 = 招式基础环位）；大于基础环位即临时升环 */
  ring?: number
  /** 基础环位覆盖（仅在没有载体招式的试算台等场景使用；默认 1） */
  baseRing?: number
  /** 反应事件上下文（由触发方传入；普通施放为空） */
  reaction?: ReactionContext
  /** 触发嵌套初始深度（父 Runner 触发反应时传入，防止无限连锁） */
  initialDepth?: number
  /** 延迟效果到期时要执行的回调源码（delay() 传入的函数 toString） */
  pendingScript?: string
  /** 延迟效果到期时要执行的本招式自定义函数名（推荐替代 pendingScript） */
  pendingFnName?: string
  /** 传给 pendingFnName 的参数 */
  pendingFnArgs?: unknown[]
  /** 延迟效果标签（写入溯源） */
  pendingLabel?: string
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
}

export interface ReactionOffer {
  ownerCode: string
  ownerName: string
  moveName: string
  reason: string
  event: string
  /** 主动施放该反应时的默认目标（如 onEnemyCast 中正在施法的角色） */
  defaultTargetCode?: string
}

export interface ExecResult {
  ok: boolean
  error?: string
  /** 手动投骰模式下等待 DM 填入的下一颗骰子 */
  pendingRoll?: ManualRollRequest
  /** 本次推演中触发的可用反应候选（可在预览区一键施放并重算） */
  reactionOffers?: ReactionOffer[]
  diffs: DiffEntry[]
  logs: string[]
  trace: string[]
  rolls: RollRecord[]
  warnings: string[]
  seed: number
}

export function makeRng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function round2(v: number): number {
  return Math.round(v * 100) / 100
}

export function creatureRef(c: Creature): CreatureRef {
  return { __kind: 'creature', code: c.code() }
}

/** 无原型对象：脚本拿到的结果对象不带 Object.prototype，避免通过原型链拿到 constructor/Function */
export function plain<T extends object>(obj: T): T {
  return Object.assign(Object.create(null), obj) as T
}

export function healOptionsFromJs(raw: unknown): HealOptions {
  if (!raw || typeof raw != 'object') return {}
  const o = raw as Record<string, unknown>
  const pick = (...keys: string[]): unknown => {
    for (const k of keys) {
      if (o[k] !== undefined) return o[k]
    }
    return undefined
  }
  const str = (...keys: string[]): string | undefined => {
    const v = pick(...keys)
    return typeof v == 'string' && v.length > 0 ? v : undefined
  }
  const num = (...keys: string[]): number | undefined => {
    const v = pick(...keys)
    if (v === undefined || v === null || v === '') return undefined
    const n = Number(v)
    return isFinite(n) ? n : undefined
  }
  const bool = (...keys: string[]): boolean | undefined => {
    const v = pick(...keys)
    if (v === undefined) return undefined
    return v === true || v === 'true' || v === 1 || v === '1'
  }
  return {
    power: bool('power', '威力公式'),
    type: str('type', '属性'),
    aspect: str('aspect', '性相'),
    attack: str('attack', '施法属性', '攻击属性'),
    mod: str('mod', '关键属性'),
    modifier: num('modifier', '修正', '伤害修正'),
    toShield: bool('toShield', 'overflowToShield', '溢出转护盾')
  }
}
