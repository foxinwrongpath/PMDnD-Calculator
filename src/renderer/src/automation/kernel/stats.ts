import type { Creature } from '../../model/Creature'
import { ElemType, Move, MovePower } from '../../model/DataType'
import { showHP } from '../../model/Damage'
import type { MoveMeta, MoveProgram } from '../ir'
import { ScriptError } from '../values'
import { fireHpTransition } from './damage'
import type { DiffEntry, KernelEnv } from './types'

/** 根据 meta.maxChargeByRing 与当前环位解析最大使用次数（未命中时回退至不大于当前环位的最高已定义档位或 maxCharge） */
export function resolveMaxCharge(meta: MoveMeta | undefined, ring: number): number {
  if (!meta) return 0
  const byRing = meta.maxChargeByRing
  if (byRing && typeof byRing == 'object') {
    const r = Math.max(0, Math.floor(Number(ring) || 0))
    const exact = byRing[String(r)]
    if (typeof exact == 'number' && isFinite(exact)) {
      return Math.max(0, Math.floor(exact))
    }
    let bestRing = -1
    let bestVal: number | undefined
    for (const k of Object.keys(byRing)) {
      const kr = Number(k)
      const val = byRing[k]
      if (!Number.isInteger(kr) || kr < 0 || kr > r) continue
      if (typeof val != 'number' || !isFinite(val)) continue
      if (kr > bestRing) {
        bestRing = kr
        bestVal = val
      }
    }
    if (bestVal !== undefined) return Math.max(0, Math.floor(bestVal))
  }
  return Math.max(0, Math.floor(Number(meta.maxCharge ?? 0)) || 0)
}

// ── 属性与能力变化原语 ──

type LevelField = 'hp' | 'patk' | 'pdef' | 'satk' | 'sdef' | 'spd' | 'pp'

const LEVEL_STAT_FIELDS: Record<string, LevelField> = {
  HP: 'hp',
  物攻: 'patk',
  物防: 'pdef',
  特攻: 'satk',
  特防: 'sdef',
  速度: 'spd',
  PP: 'pp'
}

export const LEVEL_STAT_NAMES = Object.keys(LEVEL_STAT_FIELDS)

/** 读取能力变化等级（attributeChange，百分比） */
export function getLevelValue(creature: Creature, stat: string): number {
  const field = LEVEL_STAT_FIELDS[stat]
  if (!field) return 0
  return Number((creature.attributeChange as unknown as Record<string, number>)[field]) || 0
}

/** 读取能力变化等级基准值（attributeChangeBase，百分比） */
export function getLevelBaseValue(creature: Creature, stat: string): number {
  const field = LEVEL_STAT_FIELDS[stat]
  if (!field) return 0
  return Number((creature.attributeChangeBase as unknown as Record<string, number>)[field]) || 0
}

/** 修改能力变化等级（物防 -20 等；每轮由 newRound 的 attributeChangeFade 回归基准） */
export function kernelLevelMod(
  env: KernelEnv,
  target: Creature,
  stat: string,
  delta: number
): { before: number; after: number } {
  const field = LEVEL_STAT_FIELDS[stat]
  if (!field) {
    throw new ScriptError(
      `未知的能力变化等级项目 “${stat}”（可用：${LEVEL_STAT_NAMES.join(' / ')}）`
    )
  }
  const d = Number(delta) || 0
  const holder = target.attributeChange as unknown as Record<string, number>
  const before = Number(holder[field]) || 0
  if (d < 0) {
    const g = target.grandStatus()
    if (
      ((stat == '物防' || stat == '特防') && g.lockDefense) ||
      (g.lockStats ?? []).includes(stat)
    ) {
      env.hooks.trace(`[守护] ${target.name()}：${stat}无法被降低（存在属性锁定状态）`)
      return { before, after: before }
    }
  }
  const after = before + d
  holder[field] = after
  if (after != before) {
    env.hooks.diff({
      kind: 'stat',
      code: target.code(),
      owner: target.name(),
      label: `${stat}等级`,
      before: String(before),
      after: String(after),
      reason: '能力变化等级'
    })
    env.hooks.trace(`[属性] ${target.name()}：${stat}变化等级 ${before} → ${after}`)
  }
  return { before, after }
}

type AttrModBinding = {
  label: string
  get: (c: Creature) => number
  set: (c: Creature, v: number) => void
}

const ATTR_MOD_BINDINGS: Record<string, AttrModBinding> = {
  HP: {
    label: 'HP',
    get: (c) => c.attributeDChange.hp,
    set: (c, v) => {
      c.attributeDChange.hp = v
    }
  },
  物攻: {
    label: '物攻',
    get: (c) => c.attributeDChange.patk,
    set: (c, v) => {
      c.attributeDChange.patk = v
    }
  },
  物防: {
    label: '物防',
    get: (c) => c.attributeDChange.pdef,
    set: (c, v) => {
      c.attributeDChange.pdef = v
    }
  },
  特攻: {
    label: '特攻',
    get: (c) => c.attributeDChange.satk,
    set: (c, v) => {
      c.attributeDChange.satk = v
    }
  },
  特防: {
    label: '特防',
    get: (c) => c.attributeDChange.sdef,
    set: (c, v) => {
      c.attributeDChange.sdef = v
    }
  },
  速度: {
    label: '速度',
    get: (c) => c.attributeDChange.spd,
    set: (c, v) => {
      c.attributeDChange.spd = v
    }
  },
  PP: {
    label: 'PP',
    get: (c) => c.attributeDChange.pp,
    set: (c, v) => {
      c.attributeDChange.pp = v
    }
  },
  命中: {
    label: '命中',
    get: (c) => c.battleAbilityDChange.acc,
    set: (c, v) => {
      c.battleAbilityDChange.acc = v
    }
  },
  闪避: {
    label: '闪避',
    get: (c) => c.battleAbilityDChange.eva,
    set: (c, v) => {
      c.battleAbilityDChange.eva = v
    }
  },
  先攻: {
    label: '先攻',
    get: (c) => c.battleAbilityDChange.initiative,
    set: (c, v) => {
      c.battleAbilityDChange.initiative = v
    }
  },
  效应强度: {
    label: '效应强度',
    get: (c) => c.battleAbilityDChange.pwr,
    set: (c, v) => {
      c.battleAbilityDChange.pwr = v
    }
  },
  力量: {
    label: '力量',
    get: (c) => c.abilityBaseD.str,
    set: (c, v) => {
      c.abilityBaseD.str = v
    }
  },
  敏捷: {
    label: '敏捷',
    get: (c) => c.abilityBaseD.dex,
    set: (c, v) => {
      c.abilityBaseD.dex = v
    }
  },
  体质: {
    label: '体质',
    get: (c) => c.abilityBaseD.con,
    set: (c, v) => {
      c.abilityBaseD.con = v
    }
  },
  智力: {
    label: '智力',
    get: (c) => c.abilityBaseD.int,
    set: (c, v) => {
      c.abilityBaseD.int = v
    }
  },
  感知: {
    label: '感知',
    get: (c) => c.abilityBaseD.wis,
    set: (c, v) => {
      c.abilityBaseD.wis = v
    }
  },
  魅力: {
    label: '魅力',
    get: (c) => c.abilityBaseD.cha,
    set: (c, v) => {
      c.abilityBaseD.cha = v
    }
  }
}

export const ATTR_MOD_NAMES = Object.keys(ATTR_MOD_BINDINGS)

/** 修改固定属性修正（命中/闪避/先攻/效应强度/六属性） */
export function kernelAttrMod(
  env: KernelEnv,
  target: Creature,
  stat: string,
  delta: number
): { before: number; after: number } {
  const binding = ATTR_MOD_BINDINGS[stat]
  if (!binding) {
    throw new ScriptError(
      `未知的属性修正项目 “${stat}”（可用：${ATTR_MOD_NAMES.join(' / ')}；物攻/物防等百分比修正请用 levelMod）`
    )
  }
  const d = Number(delta) || 0
  const before = Number(binding.get(target)) || 0
  const after = before + d
  binding.set(target, after)
  if (after != before) {
    env.hooks.diff({
      kind: 'stat',
      code: target.code(),
      owner: target.name(),
      label: binding.label,
      before: String(before),
      after: String(after),
      reason: '属性修正'
    })
    env.hooks.trace(`[属性] ${target.name()}：${binding.label} ${before} → ${after}`)
  }
  return { before, after }
}

/** 设置或增减指定招式的冷却回合数 */
export function kernelSetCooldown(
  env: KernelEnv,
  target: Creature,
  moveName: string,
  turns: number
): { before: number; after: number } {
  const move = target.getMove(moveName)
  if (!move) throw new ScriptError(`生物「${target.name()}」没有名为「${moveName}」的招式`)
  const before = Math.max(0, Math.floor(Number(move.cooldownLeft) || 0))
  const after = Math.max(0, Math.floor(Number(turns) || 0))
  move.cooldownLeft = after
  if (after != before) {
    env.hooks.diff({
      kind: 'charge',
      code: target.code(),
      owner: target.name(),
      label: `${move.name} 冷却`,
      before: String(before),
      after: String(after),
      reason: '冷却调整'
    })
    env.hooks.trace(`[冷却] ${target.name()} 的「${move.name}」冷却 ${before} → ${after}`)
  }
  return { before, after }
}

export function kernelAddCooldown(
  env: KernelEnv,
  target: Creature,
  moveName: string,
  delta: number
): { before: number; after: number } {
  const move = target.getMove(moveName)
  if (!move) throw new ScriptError(`生物「${target.name()}」没有名为「${moveName}」的招式`)
  const before = Math.max(0, Math.floor(Number(move.cooldownLeft) || 0))
  return kernelSetCooldown(env, target, moveName, before + (Number(delta) || 0))
}

/** 设置或增减指定招式的剩余使用次数（若该招式属于共享次数池 chargeGroup，则同步同池全部招式） */
export function kernelSetCharge(
  env: KernelEnv,
  target: Creature,
  moveName: string,
  value: number
): { before: number; after: number } {
  const move = target.getMove(moveName)
  if (!move) throw new ScriptError(`生物「${target.name()}」没有名为「${moveName}」的招式`)
  const before = Math.max(0, Math.floor(Number(move.charge) || 0))
  const cap = move.maxCharge > 0 ? move.maxCharge : Infinity
  const after = Math.max(0, Math.min(cap, Math.floor(Number(value) || 0)))
  const group = (move.chargeGroup || move.auto?.meta?.chargeGroup || '').trim()
  if (group) {
    for (const m of target.moves ?? []) {
      const mGroup = (m.chargeGroup || m.auto?.meta?.chargeGroup || '').trim()
      if (mGroup != group) continue
      const mBefore = Math.max(0, Math.floor(Number(m.charge) || 0))
      const mCap = m.maxCharge > 0 ? m.maxCharge : Infinity
      const mAfter = Math.max(0, Math.min(mCap, after))
      m.charge = mAfter
      if (mAfter != mBefore) {
        env.hooks.diff({
          kind: 'charge',
          code: target.code(),
          owner: target.name(),
          label: `${m.name} 次数`,
          before: String(mBefore),
          after: String(mAfter),
          reason: `共享次数池（${group}）`
        })
      }
    }
    if (after != before) {
      env.hooks.trace(`[次数] ${target.name()} 的共享次数池「${group}」次数 ${before} → ${after}`)
    }
    return { before, after }
  }
  move.charge = after
  if (after != before) {
    env.hooks.diff({
      kind: 'charge',
      code: target.code(),
      owner: target.name(),
      label: `${move.name} 次数`,
      before: String(before),
      after: String(after),
      reason: '次数调整'
    })
    env.hooks.trace(`[次数] ${target.name()} 的「${move.name}」次数 ${before} → ${after}`)
  }
  return { before, after }
}

export function kernelAddCharge(
  env: KernelEnv,
  target: Creature,
  moveName: string,
  delta: number
): { before: number; after: number } {
  const move = target.getMove(moveName)
  if (!move) throw new ScriptError(`生物「${target.name()}」没有名为「${moveName}」的招式`)
  const before = Math.max(0, Math.floor(Number(move.charge) || 0))
  return kernelSetCharge(env, target, moveName, before + (Number(delta) || 0))
}

/** 临时覆盖目标属性（写入 typeChange） */
export function kernelSetType(env: KernelEnv, target: Creature, types: string[]): void {
  const next = new Set(types.map((t) => t.trim()).filter(Boolean))
  const before = ElemType.nameList.filter((t) => target.typeStab(t) > 0)
  for (let i = 0; i < ElemType.nameList.length; i++) {
    const name = ElemType.nameList[i]
    const base =
      target.typeRace.get(name) +
      target.typeClasses.get(name) +
      target.typeAbility.get(name) +
      target.typeEquip.get(name) +
      target.typeState.get(name)
    target.typeChange.value[i] = next.has(name) ? Math.max(0, 1 - base) : -base
  }
  const after = ElemType.nameList.filter((t) => target.typeStab(t) > 0)
  if (before.join(',') != after.join(',')) {
    env.hooks.diff({
      kind: 'stat',
      code: target.code(),
      owner: target.name(),
      label: '属性',
      before: before.join('/') || '无',
      after: after.join('/') || '无',
      reason: '属性变更'
    })
    env.hooks.trace(`[属性] ${target.name()} 属性：${before.join('/') || '无'} → ${after.join('/') || '无'}`)
  }
}

/** 临时追加目标属性（写入 typeChange） */
export function kernelAddType(env: KernelEnv, target: Creature, elem: string): void {
  const idx = ElemType.nameList.findIndex((v) => v == elem)
  if (idx < 0) {
    throw new ScriptError(`未知属性 “${elem}”`)
  }
  const before = ElemType.nameList.filter((t) => target.typeStab(t) > 0)
  if (target.typeStab(elem) <= 0) {
    target.typeChange.value[idx] += 1
    const after = ElemType.nameList.filter((t) => target.typeStab(t) > 0)
    env.hooks.diff({
      kind: 'stat',
      code: target.code(),
      owner: target.name(),
      label: '属性',
      before: before.join('/') || '无',
      after: after.join('/') || '无',
      reason: '追加属性'
    })
    env.hooks.trace(`[属性] ${target.name()} 追加属性「${elem}」`)
  }
}

/** 临时调整目标对某属性/性相的抗性/易伤修正（写入 typeMdfChange） */
export function kernelTypeMdfMod(
  env: KernelEnv,
  target: Creature,
  elem: string,
  delta: number
): { before: number; after: number } {
  const idx = ElemType.nameList.findIndex((v) => v == elem)
  if (idx < 0) {
    throw new ScriptError(`未知属性/性相 “${elem}”`)
  }
  const d = Number(delta) || 0
  const before = target.typeMdf(elem)
  target.typeMdfChange.value[idx] += d
  const after = target.typeMdf(elem)
  if (after != before) {
    env.hooks.diff({
      kind: 'stat',
      code: target.code(),
      owner: target.name(),
      label: `${elem}抗性修正`,
      before: String(before),
      after: String(after),
      reason: '抗性变更'
    })
    env.hooks.trace(`[抗性] ${target.name()} 的「${elem}」修正 ${before} → ${after}`)
  }
  return { before, after }
}

const RESOURCE_LABELS: Record<string, string> = {
  pp: 'PP',
  hp: 'HP',
  action: '动作',
  bonus: '附赠动作',
  bonusaction: '附赠动作',
  reaction: '反应',
  attack: '攻击动作',
  attackaction: '攻击动作',
  mov: '移动力'
}

export function kernelResource(
  env: KernelEnv,
  target: Creature,
  res: string,
  delta: number
): void {
  const d = Math.floor(Number(delta) || 0)
  const key = res.toLowerCase()
  if (key == 'pp') {
    const before = target.currentPP
    target.takePP(d)
    if (target.currentPP != before) {
      env.hooks.diff({
        kind: 'pp',
        code: target.code(),
        owner: target.name(),
        label: 'PP',
        before: String(before),
        after: String(target.currentPP),
        reason: '资源调整'
      })
    }
    return
  }
  if (key == 'hp') {
    const hpBefore = [target.currentHP, target.tempHP]
    const beforeHP = target.currentHP
    target.takeHP([d, 0])
    const hpAfter = [target.currentHP, target.tempHP]
    if (showHP(hpBefore) != showHP(hpAfter)) {
      env.hooks.diff({
        kind: 'hp',
        code: target.code(),
        owner: target.name(),
        label: 'HP',
        before: showHP(hpBefore),
        after: showHP(hpAfter),
        reason: '资源调整'
      })
    }
    fireHpTransition(env, target, beforeHP, env.caster)
    return
  }
  const fieldMap: Record<
    string,
    'currentAction' | 'currentBonusAction' | 'currentReaction' | 'currentAttackAction' | 'currentMov'
  > = {
    action: 'currentAction',
    bonus: 'currentBonusAction',
    bonusaction: 'currentBonusAction',
    reaction: 'currentReaction',
    attack: 'currentAttackAction',
    attackaction: 'currentAttackAction',
    mov: 'currentMov'
  }
  const field = fieldMap[key]
  if (!field) {
    throw new ScriptError(
      `未知资源 “${res}”（可用：pp / hp / action / bonus / bonusAction / reaction / attack / attackAction / mov）`
    )
  }
  const before = Number(target[field]) || 0
  const after = Math.max(0, before + d)
  if (d < 0 && target === env.caster) {
    ;(env.state.touchedCasterResources ??= new Set()).add(field)
  }
  if (after != before) {
    target[field] = after
    env.hooks.diff({
      kind: 'resource',
      code: target.code(),
      owner: target.name(),
      label: RESOURCE_LABELS[key],
      before: String(before),
      after: String(after),
      reason: '资源调整'
    })
  }
}

/** 招式本身的消耗：PP 与使用次数（与手动模式的 applyCasterCost / moveUseCharge 对齐）
 *  临时升环时 PP 按环位比例计算：costPP × ring / baseRing（基础环位 ≥ 1 时） */
/** 施放前检查招式是否可用（冷却中 / 使用次数用尽 / 共享次数池用尽 / 使用限制）：不满足时抛错，避免先结算效果再报错 */
export function kernelCheckMoveCost(env: KernelEnv, opts: { skipRestriction?: boolean } = {}): void {
  const move = env.move
  const name = move.name || env.program.name
  if (!opts.skipRestriction) {
    const restriction = env.caster.moveRestrictions
    if (restriction) {
      const allow = Array.isArray(restriction.allow) ? restriction.allow : []
      const blocked =
        restriction.deny == 'all'
          ? !allow.includes(name)
          : Array.isArray(restriction.deny) && restriction.deny.includes(name)
      if (blocked) {
        throw new ScriptError(
          `招式「${name}」当前被限制使用${restriction.reason ? `（${restriction.reason}）` : ''}`
        )
      }
    }
  }
  if (move.cooldownLeft > 0) {
    throw new ScriptError(`招式「${name}」冷却中（剩余 ${move.cooldownLeft} 回合）`)
  }
  const group = (move.chargeGroup || env.program.meta?.chargeGroup || '').trim()
  if (group) {
    const pooled = (env.caster.moves ?? []).filter((m) => {
      const mGroup = (m.chargeGroup || m.auto?.meta?.chargeGroup || '').trim()
      return mGroup == group && m.maxCharge > 0
    })
    const exhausted = pooled.find((m) => m.charge <= 0)
    if (exhausted) {
      throw new ScriptError(
        `招式「${name}」共享次数池「${group}」已用尽（0 / ${exhausted.maxCharge}）`
      )
    }
    return
  }
  if (move.maxCharge > 0 && move.charge <= 0) {
    throw new ScriptError(`招式「${name}」使用次数已用尽（0 / ${move.maxCharge}）`)
  }
}

export function kernelApplyMoveCost(env: KernelEnv, opts: { waive?: boolean } = {}): void {
  const caster = env.caster
  const move = env.move
  kernelCheckMoveCost(env, { skipRestriction: true })
  if (opts.waive) {
    env.hooks.trace(
      `[消耗] 本次攻击被取消（掷骰前），不消耗招式资源（PP / 使用次数 / 冷却）：${move.name || env.program.name}`
    )
    return
  }
  let costPP = Math.max(0, Math.floor(Number(move.costPP) || 0))
  if (env.baseRing >= 1 && env.ring > env.baseRing) {
    costPP = Math.round((costPP * env.ring) / env.baseRing)
  }
  if (costPP > 0) {
    const before = caster.currentPP
    caster.takePP(-costPP)
    if (caster.currentPP != before) {
      env.hooks.diff({
        kind: 'pp',
        code: caster.code(),
        owner: caster.name(),
        label: 'PP',
        before: String(before),
        after: String(caster.currentPP),
        reason: `使用招式 ${move.name}`
      })
    }
  }
  const group = (move.chargeGroup || env.program.meta?.chargeGroup || '').trim()
  if (group) {
    for (const m of caster.moves ?? []) {
      const mGroup = (m.chargeGroup || m.auto?.meta?.chargeGroup || '').trim()
      if (mGroup != group || m.maxCharge <= 0) continue
      const before = m.charge
      const after = Math.max(0, before - 1)
      if (after != before) {
        m.charge = after
        env.hooks.diff({
          kind: 'charge',
          code: caster.code(),
          owner: caster.name(),
          label: `${m.name} 使用次数`,
          before: String(before),
          after: String(after),
          reason: `共享次数池（${group}）`
        })
      }
    }
  } else if (move.maxCharge > 0) {
    const before = move.charge
    const after = Math.max(0, before - 1)
    if (after != before) {
      move.charge = after
      env.hooks.diff({
        kind: 'charge',
        code: caster.code(),
        owner: caster.name(),
        label: '使用次数',
        before: String(before),
        after: String(after),
        reason: `使用招式 ${move.name}`
      })
    }
  }
  if (move.cooldownTurns > 0) {
    const before = move.cooldownLeft
    const after = move.cooldownTurns
    if (after != before) {
      move.cooldownLeft = after
      env.hooks.diff({
        kind: 'resource',
        code: caster.code(),
        owner: caster.name(),
        label: '冷却',
        before: String(before),
        after: String(after),
        reason: `使用招式 ${move.name}`
      })
      env.hooks.trace(`[冷却] ${caster.name()} 的「${move.name}」进入冷却：${after} 回合`)
    }
  }
  applyMoveActionCosts(env)
  const usedName = move.name || env.program.name
  if (usedName) {
    const list = (caster.recentMovesList ??= [])
    list.push({ name: usedName, ring: env.ring, moveKey: env.moveKey })
    if (list.length > 20) list.splice(0, list.length - 20)
  }
}

type ActionResField =
  | 'currentAction'
  | 'currentBonusAction'
  | 'currentReaction'
  | 'currentAttackAction'
  | 'currentMov'

interface MoveActionCostItem {
  field: ActionResField
  label: string
  amount: number
  isAttackAction: boolean
  isOptional: boolean
}

function parseMoveCostAmount(raw: string | undefined): number {
  const s = String(raw ?? '').trim()
  if (!s) return 0
  const m = s.match(/^(\d+(?:\.\d+)?)/)
  if (!m) return 0
  const n = Number(m[1])
  return Number.isFinite(n) && n > 0 ? n : 0
}

function canAffordActionCost(caster: Creature, item: MoveActionCostItem): boolean {
  if (item.isAttackAction) {
    return (caster.currentAttackAction ?? 0) >= item.amount || (caster.currentAction ?? 0) > 0
  }
  return (Number(caster[item.field]) || 0) >= item.amount
}

export interface MoveActionCostOption {
  mode: 'action' | 'attackAction' | 'bonusAction' | 'reaction'
  label: string
}

/** 获取招式可选的动作资源消耗选项（支持 1* 动作/攻击动作，以及多资源如 动作/附赠动作/反应，不强依赖 ?） */
const ACTION_COST_LABELS: Record<'action' | 'attackAction' | 'bonusAction' | 'reaction', string> = {
  action: '动作',
  attackAction: '攻击动作',
  bonusAction: '附赠动作',
  reaction: '反应'
}
const ACTION_COST_ORDER: Array<'action' | 'attackAction' | 'bonusAction' | 'reaction'> = [
  'action',
  'attackAction',
  'bonusAction',
  'reaction'
]

/** 根据 meta.actionCostByRing 与当前环位解析已解锁的可选动作资源列表（向上继承） */
export function resolveActionCostModes(
  meta: MoveMeta | undefined,
  ring: number | undefined
): Array<'action' | 'attackAction' | 'bonusAction' | 'reaction'> {
  const byRing = meta?.actionCostByRing
  if (!byRing || typeof byRing != 'object' || ring === undefined || !isFinite(Number(ring))) return []
  const r = Math.max(0, Math.floor(Number(ring)))
  let bestRing = -1
  let bestVal: Array<'action' | 'attackAction' | 'bonusAction' | 'reaction'> | undefined
  for (const k of Object.keys(byRing)) {
    const kr = Number(k)
    const val = byRing[k]
    if (!Number.isInteger(kr) || kr < 0 || kr > r || !Array.isArray(val)) continue
    if (kr > bestRing) {
      bestRing = kr
      bestVal = val
    }
  }
  return bestVal ?? []
}

export function getMoveActionCostOptions(
  move: Move | null | undefined,
  ring?: number,
  program?: MoveProgram | null
): MoveActionCostOption[] {
  if (!move && !program?.meta?.actionCostByRing) return []
  const rawAction = String(move?.costAction ?? '')
  const rawBonus = String(move?.costBonusAction ?? '')
  const rawReaction = String(move?.costReaction ?? '')
  const rawIsAttack = rawAction.includes('*') || rawAction.includes('＊')
  const actionAmt = parseMoveCostAmount(rawAction)
  const bonusAmt = parseMoveCostAmount(rawBonus)
  const reactionAmt = parseMoveCostAmount(rawReaction)

  const seen = new Set<'action' | 'attackAction' | 'bonusAction' | 'reaction'>()
  if (actionAmt > 0 && rawIsAttack) {
    seen.add('action')
    seen.add('attackAction')
  } else if (actionAmt > 0) {
    seen.add('action')
  }
  if (bonusAmt > 0) seen.add('bonusAction')
  if (reactionAmt > 0) seen.add('reaction')

  for (const m of resolveActionCostModes(program?.meta, ring)) {
    if (m in ACTION_COST_LABELS) seen.add(m)
  }

  const opts: MoveActionCostOption[] = ACTION_COST_ORDER.filter((m) => seen.has(m)).map((m) => ({
    mode: m,
    label: ACTION_COST_LABELS[m]
  }))
  return opts.length > 1 ? opts : []
}

export function applyMoveActionCostsForMove(
  caster: Creature,
  move: Move,
  opts: {
    actionCostMode?: 'auto' | 'action' | 'attackAction' | 'bonusAction' | 'reaction'
    touched?: Set<string>
    onDiff?: (entry: DiffEntry) => void
    onTrace?: (text: string) => void
  } = {}
): void {
  const touched = opts.touched
  const actionCostMode = opts.actionCostMode ?? 'auto'
  const rawAction = String(move.costAction ?? '')
  const rawBonus = String(move.costBonusAction ?? '')
  const rawReaction = String(move.costReaction ?? '')
  const rawMov = String(move.costMove ?? '')
  const rawIsAttack = rawAction.includes('*') || rawAction.includes('＊')
  const usePlainAction = rawIsAttack && actionCostMode == 'action'

  const emitDiff = (label: string, before: number, after: number): void => {
    opts.onDiff?.({
      kind: 'resource',
      code: caster.code(),
      owner: caster.name(),
      label,
      before: String(before),
      after: String(after),
      reason: `使用招式 ${move.name}`
    })
  }
  const emitTrace = (text: string): void => {
    opts.onTrace?.(text)
  }

  const spendItem = (item: MoveActionCostItem): void => {
    if (item.isAttackAction) {
      const need = Math.max(1, Math.round(item.amount))
      if ((caster.currentAttackAction ?? 0) < need && (caster.currentAction ?? 0) > 0) {
        const actionBefore = caster.currentAction
        if (caster.splitActionToAttack()) {
          emitDiff('动作', actionBefore, caster.currentAction)
        }
      }
      const atkBefore = caster.currentAttackAction ?? 0
      const atkAfter = Math.max(0, atkBefore - need)
      if (atkAfter != atkBefore) {
        caster.currentAttackAction = atkAfter
        emitDiff('攻击动作', atkBefore, atkAfter)
      } else {
        emitTrace(`[动作] ${caster.name()} 当前攻击动作/动作不足，未扣减「${move.name}」`)
      }
      return
    }
    const before = Number(caster[item.field]) || 0
    const delta = item.field == 'currentMov' ? item.amount : Math.round(item.amount)
    const after = Math.max(
      0,
      item.field == 'currentMov' ? Number((before - delta).toFixed(2)) : before - delta
    )
    if (after != before) {
      caster[item.field] = after
      emitDiff(item.label, before, after)
    } else {
      emitTrace(`[动作] ${caster.name()} 当前${item.label}不足，未扣减「${move.name}」`)
    }
  }

  const actionItem: MoveActionCostItem = {
    field: rawIsAttack && !usePlainAction ? 'currentAttackAction' : 'currentAction',
    label: rawIsAttack && !usePlainAction ? '攻击动作' : '动作',
    amount: parseMoveCostAmount(rawAction),
    isAttackAction: rawIsAttack && !usePlainAction,
    isOptional: rawAction.includes('?')
  }
  const bonusItem: MoveActionCostItem = {
    field: 'currentBonusAction',
    label: '附赠动作',
    amount: parseMoveCostAmount(rawBonus),
    isAttackAction: false,
    isOptional: rawBonus.includes('?')
  }
  const reactionItem: MoveActionCostItem = {
    field: 'currentReaction',
    label: '反应',
    amount: parseMoveCostAmount(rawReaction),
    isAttackAction: false,
    isOptional: false
  }
  const movItem: MoveActionCostItem = {
    field: 'currentMov',
    label: '移动力',
    amount: parseMoveCostAmount(rawMov),
    isAttackAction: false,
    isOptional: false
  }

  const isTouched = (item: MoveActionCostItem): boolean => {
    if (!touched) return false
    if (touched.has(item.field)) return true
    if (item.isAttackAction && touched.has('currentAction')) return true
    return false
  }

  const modeMatches = (item: MoveActionCostItem): boolean => {
    if (actionCostMode == 'action') return item.field == 'currentAction'
    if (actionCostMode == 'attackAction') return item.isAttackAction
    if (actionCostMode == 'bonusAction') return item.field == 'currentBonusAction'
    if (actionCostMode == 'reaction') return item.field == 'currentReaction'
    return false
  }

  const coreAll = [actionItem, bonusItem, reactionItem].filter((it) => it.amount > 0)
  let explicitChoice = actionCostMode != 'auto' ? coreAll.find(modeMatches) : undefined
  if (!explicitChoice && actionCostMode != 'auto') {
    if (actionCostMode == 'action') {
      explicitChoice = { field: 'currentAction', label: '动作', amount: 1, isAttackAction: false, isOptional: false }
    } else if (actionCostMode == 'attackAction') {
      explicitChoice = { field: 'currentAttackAction', label: '攻击动作', amount: 1, isAttackAction: true, isOptional: false }
    } else if (actionCostMode == 'bonusAction') {
      explicitChoice = { field: 'currentBonusAction', label: '附赠动作', amount: 1, isAttackAction: false, isOptional: false }
    } else if (actionCostMode == 'reaction') {
      explicitChoice = { field: 'currentReaction', label: '反应', amount: 1, isAttackAction: false, isOptional: false }
    }
  }
  if (explicitChoice) {
    if (!isTouched(explicitChoice)) spendItem(explicitChoice)
  } else {
    const groups: MoveActionCostItem[][] = []
    const core = [actionItem, bonusItem, reactionItem]
    for (let i = 0; i < core.length; i++) {
      const cur = core[i]
      if (cur.amount <= 0) continue
      const group: MoveActionCostItem[] = [cur]
      while (group[group.length - 1].isOptional && i + 1 < core.length) {
        i++
        if (core[i].amount > 0) group.push(core[i])
      }
      groups.push(group)
    }

    for (const group of groups) {
      if (group.some(isTouched)) continue
      if (group.length == 1) {
        spendItem(group[0])
      } else {
        const chosen = group.find((it) => canAffordActionCost(caster, it))
        if (chosen) spendItem(chosen)
        else {
          emitTrace(
            `[动作] ${caster.name()} 当前可用动作资源不足（可选：${group.map((g) => g.label).join(' / ')}），未扣减「${move.name}」`
          )
        }
      }
    }
  }

  if (movItem.amount > 0 && !isTouched(movItem)) {
    spendItem(movItem)
  }
}

function applyMoveActionCosts(env: KernelEnv): void {
  applyMoveActionCostsForMove(env.caster, env.move, {
    actionCostMode: env.actionCostMode,
    touched: env.state.touchedCasterResources,
    onDiff: (entry) => env.hooks.diff(entry),
    onTrace: (text) => env.hooks.trace(text)
  })
}

export interface GrantMoveOptions {
  name: string
  ring?: number
  power?: number
  elemType?: string
  psType?: string
  costPP?: number
  cooldown?: number
  maxCharge?: number
  chargeAt?: string
  program?: MoveProgram
  replace?: boolean
}

/** 动态授予临时/派生招式（标记 granted=true、grantedBy=当前招式） */
export function kernelGrantMove(
  env: KernelEnv,
  target: Creature,
  opts: GrantMoveOptions
): boolean {
  const name = String(opts.name ?? '').trim()
  if (!name) throw new ScriptError('grantMove 需要提供招式名称 name')
  const existing = target.getMove(name)
  if (existing && opts.replace === false) return false
  const ringRaw = opts.ring !== undefined ? Number(opts.ring) : env.ring
  const ring = isFinite(ringRaw) ? Math.max(0, Math.min(12, Math.floor(ringRaw))) : 1
  const elemType = opts.elemType || env.powerMeta?.elemType || '无属性'
  const psType = opts.psType == '特殊' ? '特殊' : '物理'
  const power = Math.max(0, Math.floor(Number(opts.power ?? 0)) || 0)
  const costPP = Math.max(0, Math.floor(Number(opts.costPP ?? 0)) || 0)
  const maxCharge = Math.max(0, Math.floor(Number(opts.maxCharge ?? 0)) || 0)
  const chargeAt = opts.chargeAt || ''
  const grantedBy = env.move.name || env.program.name
  const mv = new Move(
    '是',
    ring,
    name,
    elemType,
    '无加成',
    [new MovePower(0, power, elemType, psType, '无性相', false, '')],
    '',
    '',
    '',
    '',
    costPP,
    '',
    '',
    '',
    '',
    maxCharge,
    maxCharge,
    chargeAt
  )
  mv.cooldownTurns = Math.max(0, Math.floor(Number(opts.cooldown ?? 0)) || 0)
  mv.granted = true
  mv.grantedBy = grantedBy
  if (opts.program) mv.auto = JSON.parse(JSON.stringify(opts.program))
  if (existing) {
    const idx = target.moves.indexOf(existing)
    if (idx >= 0) target.moves[idx] = mv
  } else {
    target.moves.push(mv)
  }
  env.hooks.diff({
    kind: 'stat',
    code: target.code(),
    owner: target.name(),
    label: `招式 ${name}`,
    before: existing ? '已存在' : '无',
    after: `已授予（${ring}环）`,
    reason: `由「${grantedBy}」授予`
  })
  env.hooks.trace(`[招式] ${target.name()} 获得派生招式「${name}」（${ring}环，来源：${grantedBy}）`)
  return true
}

/** 移除动态授予或指定名称的招式 */
export function kernelRevokeMove(
  env: KernelEnv,
  target: Creature,
  nameOrFilter: string | { name?: string; grantedBy?: string }
): number {
  const filter = typeof nameOrFilter == 'string' ? { name: nameOrFilter } : nameOrFilter
  const beforeLen = target.moves.length
  const kept: Move[] = []
  const removedNames: string[] = []
  for (const m of target.moves) {
    const matchName = !filter.name || m.name == filter.name
    const matchBy = !filter.grantedBy || m.grantedBy == filter.grantedBy
    if (matchName && matchBy) {
      removedNames.push(m.name)
    } else {
      kept.push(m)
    }
  }
  target.moves = kept
  const removed = beforeLen - kept.length
  for (const name of removedNames) {
    env.hooks.diff({
      kind: 'stat',
      code: target.code(),
      owner: target.name(),
      label: `招式 ${name}`,
      before: '已存在',
      after: '已移除',
      reason: '移除派生招式'
    })
    env.hooks.trace(`[招式] ${target.name()} 移除招式「${name}」`)
  }
  return removed
}

/** 设置招式使用限制 */
export function kernelRestrictMoves(
  env: KernelEnv,
  target: Creature,
  opts: { allow?: string[]; deny?: 'all' | string[]; reason?: string; turns?: number }
): void {
  target.moveRestrictions = {
    allow: Array.isArray(opts.allow) ? opts.allow.map((x) => String(x)) : undefined,
    deny:
      opts.deny == 'all'
        ? 'all'
        : Array.isArray(opts.deny)
          ? opts.deny.map((x) => String(x))
          : 'all',
    reason: opts.reason ? String(opts.reason) : undefined,
    turns: opts.turns !== undefined ? Math.max(0, Math.floor(Number(opts.turns) || 0)) : undefined
  }
  env.hooks.trace(
    `[限制] ${target.name()}：已设置招式使用限制${opts.reason ? `（${opts.reason}）` : ''}`
  )
}

/** D11: 临时调整目标对某属性的属性一致加成（STAB） */
export function kernelStabMod(
  env: KernelEnv,
  target: Creature,
  elem: string,
  delta: number
): { before: number; after: number } {
  const key = elem.trim()
  if (!key) throw new ScriptError('stabMod 需要提供属性名')
  if (!target.stabMods) target.stabMods = {}
  const d = Number(delta) || 0
  const before = target.typeStab(key) + (Number(target.stabMods[key]) || 0)
  target.stabMods[key] = (Number(target.stabMods[key]) || 0) + d
  const after = target.typeStab(key) + (Number(target.stabMods[key]) || 0)
  if (after != before) {
    env.hooks.trace(`[STAB] ${target.name()} 的「${key}」STAB ${before} → ${after}`)
  }
  return { before, after }
}

/** 清除招式使用限制 */
export function kernelClearMoveRestriction(env: KernelEnv, target: Creature): void {
  if (!target.moveRestrictions) return
  target.moveRestrictions = undefined
  env.hooks.trace(`[限制] ${target.name()}：已解除招式使用限制`)
}

