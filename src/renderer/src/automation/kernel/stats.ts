import type { Creature } from '../../model/Creature'
import { ElemType } from '../../model/DataType'
import { showHP } from '../../model/Damage'
import { ScriptError } from '../values'
import { fireHpTransition } from './damage'
import type { KernelEnv } from './types'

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
  if (
    d < 0 &&
    (stat == '物防' || stat == '特防') &&
    target.grandStatus().lockDefense
  ) {
    env.hooks.trace(`[守护] ${target.name()}：${stat}无法被降低（存在防御锁定状态）`)
    return { before, after: before }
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

/** 设置或增减指定招式的剩余使用次数 */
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
  const fieldMap: Record<string, 'currentAction' | 'currentBonusAction' | 'currentReaction' | 'currentMov'> = {
    action: 'currentAction',
    bonus: 'currentBonusAction',
    bonusaction: 'currentBonusAction',
    reaction: 'currentReaction',
    mov: 'currentMov'
  }
  const field = fieldMap[key]
  if (!field) {
    throw new ScriptError(`未知资源 “${res}”（可用：pp / hp / action / bonus / bonusAction / reaction / mov）`)
  }
  const before = Number(target[field]) || 0
  const after = Math.max(0, before + d)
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
/** 施放前检查招式是否可用（冷却中 / 使用次数用尽）：不满足时抛错，避免先结算效果再报错 */
export function kernelCheckMoveCost(env: KernelEnv): void {
  const move = env.move
  const name = move.name || env.program.name
  if (move.cooldownLeft > 0) {
    throw new ScriptError(`招式「${name}」冷却中（剩余 ${move.cooldownLeft} 回合）`)
  }
  if (move.maxCharge > 0 && move.charge <= 0) {
    throw new ScriptError(`招式「${name}」使用次数已用尽（0 / ${move.maxCharge}）`)
  }
}

export function kernelApplyMoveCost(env: KernelEnv, opts: { waive?: boolean } = {}): void {
  const caster = env.caster
  const move = env.move
  kernelCheckMoveCost(env)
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
  if (move.maxCharge > 0) {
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
}

