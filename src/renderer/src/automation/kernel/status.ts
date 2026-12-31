import type { Creature } from '../../model/Creature'
import type { StatusSource } from '../../model/DataType'
import { getStatus } from '../../model/Status'
import { ScriptError } from '../values'
import { kernelStatusDamage } from './damage'
import type { KernelEnv } from './types'

function reduceStatusStacks(target: Creature, name: string, amount: number): void {
  let left = amount
  for (const s of target.status.status) {
    if (left <= 0) break
    if (s.name != name || s.stack <= 0) continue
    const take = Math.min(s.stack, left)
    s.stack -= take
    left -= take
  }
  target.status.refreshList()
}

export interface StatusApplyOptions {
  source?: StatusSource
}

function getEffectiveStatusMdf(target: Creature, name: string, parentName?: string, childName?: string): number {
  const map = target.statusMdfMap
  if (!map) return 0
  let total = Number(map[name]) || 0
  if (!total && parentName) total = Number(map[parentName]) || 0
  if (!total && childName) total = Number(map[childName]) || 0
  return total
}

export function kernelStatus(
  env: KernelEnv,
  target: Creature,
  name: string,
  stacks?: number,
  opts: StatusApplyOptions = {}
): { before: number; after: number } {
  const template = getStatus(name)
  if (!template) {
    throw new ScriptError(`未知状态 “${name}”（当前版本只能施加规则内置状态或招式声明的自定义状态）`)
  }
  // 防御锁定：忽略新施加状态对物防/特防的负向属性修正（正向仍生效）
  if (target.grandStatus().lockDefense) {
    let stripped = false
    if (template.attributeMdf.pdef < 0) {
      template.attributeMdf.pdef = 0
      stripped = true
    }
    if (template.attributeMdf.sdef < 0) {
      template.attributeMdf.sdef = 0
      stripped = true
    }
    if (stripped) {
      env.hooks.trace(`[守护] ${target.name()}：物防/特防无法被降低（忽略状态「${name}」的负向属性修正）`)
    }
  }
  const def = env.program.statuses?.find((s) => s.name == name)
  const before = target.status.stackOfStatus(name)
  const rawStacks = stacks !== undefined ? Math.floor(Number(stacks) || 0) : undefined

  // 负层数：减少/驱散该状态层数（不触发施加/互斥逻辑）
  if (rawStacks !== undefined && rawStacks < 0) {
    if (before <= 0) return { before, after: before }
    const remove = Math.min(before, -rawStacks)
    reduceStatusStacks(target, name, remove)
    target.shallowRefresh()
    const after = target.status.stackOfStatus(name)
    if (after != before) {
      env.hooks.diff({
        kind: 'status',
        code: target.code(),
        owner: target.name(),
        label: name,
        before: String(before),
        after: String(after),
        reason: after <= 0 ? '移除状态' : '减少状态'
      })
      env.hooks.trace(`[状态] ${target.name()}：${name} ${before} → ${after}（${after <= 0 ? '移除' : '减少'}）`)
      if (after <= 0) {
        env.hooks.reaction?.('onStatusExpire', {
          event: 'onStatusExpire',
          target,
          attacker: env.caster,
          statusName: name,
          canceled: false,
          hpFirst: false
        })
      }
    }
    return { before, after }
  }

  let add =
    rawStacks !== undefined ? Math.max(0, rawStacks) : Math.max(0, Math.floor(Number(template.stack) || 0))
  let expiredOpposite: string | null = null

  // 互斥状态：按层数 1:1 抵消
  if (def?.opposite && add > 0) {
    const oppName = def.opposite
    const oppBefore = target.status.stackOfStatus(oppName)
    if (oppBefore > 0) {
      const cancel = Math.min(add, oppBefore)
      reduceStatusStacks(target, oppName, cancel)
      const oppAfter = target.status.stackOfStatus(oppName)
      if (oppAfter != oppBefore) {
        env.hooks.diff({
          kind: 'status',
          code: target.code(),
          owner: target.name(),
          label: oppName,
          before: String(oppBefore),
          after: String(oppAfter),
          reason: `被${name}抵消`
        })
        env.hooks.trace(`[状态] ${target.name()}：${oppName} ${oppBefore} → ${oppAfter}（被${name}抵消）`)
      }
      if (oppAfter <= 0) expiredOpposite = oppName
      add -= cancel
    }
  }

  // 层数上限
  if (def?.maxStack !== undefined && add > 0) {
    const max = Math.max(0, Math.floor(Number(def.maxStack) || 0))
    const room = Math.max(0, max - before)
    if (add > room) {
      env.hooks.trace(`[状态] ${target.name()}：${name} 达到层数上限 ${max}，本次只增加 ${room} 层`)
      add = room
    }
  }

  if (add > 0 && template.type) {
    const mdf = getEffectiveStatusMdf(target, name, template.parentName, template.childName)
    if (mdf !== 0) {
      const next = Math.max(0, add + Math.round(mdf))
      env.hooks.trace(
        `[状态修正] ${target.name()} 对「${name}」修正 ${mdf >= 0 ? '+' : ''}${Math.round(mdf)}：${add} → ${next} 层`
      )
      add = next
    }
  }

  if (add > 0) {
    template.stack = add
    template.source = opts.source
      ? { ...opts.source }
      : {
          casterCode: env.caster.code(),
          moveName: env.move.name || env.program.name,
          ring: env.ring
        }
    target.status.addStatus(template)
  }
  // 状态变化后刷新聚合缓存（grandStatus / 属性与豁免修正立即生效）
  target.shallowRefresh()
  const after = target.status.stackOfStatus(name)
  if (after != before) {
    env.hooks.diff({
      kind: 'status',
      code: target.code(),
      owner: target.name(),
      label: name,
      before: String(before),
      after: String(after),
      reason: '施加状态'
    })
    env.hooks.trace(`[状态] ${target.name()}：${name} ${before} → ${after}`)
    env.hooks.reaction?.('onStatusApplied', {
      event: 'onStatusApplied',
      target,
      attacker: env.caster,
      statusName: name,
      amount: Math.max(0, after - before),
      canceled: false,
      hpFirst: false
    })
  }
  if (expiredOpposite) {
    env.hooks.reaction?.('onStatusExpire', {
      event: 'onStatusExpire',
      target,
      attacker: env.caster,
      statusName: expiredOpposite,
      canceled: false,
      hpFirst: false
    })
  }
  return { before, after }
}

/** 移除状态：name 缺省或为 all/全部/所有 时清除目标全部状态；指定 stacks 时仅扣减对应层数 */
export function kernelRemoveStatus(
  env: KernelEnv,
  target: Creature,
  name?: string,
  stacks?: number
): number {
  const wanted = (name ?? '').trim()
  const removeAll = wanted === '' || ['all', '全部', '所有', 'any'].includes(wanted.toLowerCase())
  if (!removeAll && !getStatus(wanted)) {
    throw new ScriptError(`未知状态 “${wanted}”（当前版本只能移除规则内置状态或招式声明的自定义状态）`)
  }
  if (stacks !== undefined) {
    if (removeAll) {
      throw new ScriptError('按层数移除状态时必须指定具体状态名')
    }
    const takeStacks = Math.floor(Number(stacks) || 0)
    if (takeStacks <= 0) return 0
    const before = target.status.stackOfStatus(wanted)
    if (before <= 0) return 0
    const remove = Math.min(before, takeStacks)
    reduceStatusStacks(target, wanted, remove)
    target.shallowRefresh()
    const after = target.status.stackOfStatus(wanted)
    if (after != before) {
      env.hooks.diff({
        kind: 'status',
        code: target.code(),
        owner: target.name(),
        label: wanted,
        before: String(before),
        after: String(after),
        reason: after <= 0 ? '移除状态' : '减少状态'
      })
      env.hooks.trace(
        `[状态] ${target.name()}：${wanted} ${before} → ${after}（${after <= 0 ? '移除' : '减少'}）`
      )
      if (after <= 0) {
        env.hooks.reaction?.('onStatusExpire', {
          event: 'onStatusExpire',
          target,
          attacker: env.caster,
          statusName: wanted,
          canceled: false,
          hpFirst: false
        })
      }
    }
    return remove
  }
  const removed: { name: string; before: number }[] = []
  for (const s of target.status.status) {
    if (s.stack <= 0) continue
    if (!removeAll && s.name != wanted) continue
    removed.push({ name: s.name, before: s.stack })
    s.stack = 0
  }
  if (removed.length == 0) return 0
  target.status.refreshList()
  target.shallowRefresh()
  for (const r of removed) {
    env.hooks.diff({
      kind: 'status',
      code: target.code(),
      owner: target.name(),
      label: r.name,
      before: String(r.before),
      after: '0',
      reason: '移除状态'
    })
    env.hooks.trace(`[状态] ${target.name()}：${r.name} ${r.before} → 0（移除）`)
  }
  for (const r of removed) {
    env.hooks.reaction?.('onStatusExpire', {
      event: 'onStatusExpire',
      target,
      attacker: env.caster,
      statusName: r.name,
      canceled: false,
      hpFirst: false
    })
  }
  return removed.length
}

/** 按状态自带的 damageOnTurn 立即结算一次状态伤害（不扣层数、不触发到期） */
export function kernelTickStatus(
  env: KernelEnv,
  target: Creature,
  name: string,
  opts: { modifier?: number } = {}
): number {
  const s = target.status.findStatus(name)
  if (!s || s.stack <= 0) return 0
  const entries = s.damageOnTurn ?? []
  if (entries.length == 0) {
    env.hooks.trace(`[状态] ${target.name()} 的「${name}」无回合伤害条目，跳过即时结算`)
    return 0
  }
  let total = 0
  for (const p of entries) {
    if (!(p.power > 0)) continue
    total += kernelStatusDamage(env, target, p.power, {
      type: p.elemType || '无属性',
      def: p.psType == '物理' ? '物防' : '特防',
      aspect: p.aspect || '无性相',
      modifier: opts.modifier
    })
  }
  return total
}

/** 修改目标对某状态的抗性/易伤修正（负=抗性，正=易伤） */
export function kernelStatusMdfMod(
  env: KernelEnv,
  target: Creature,
  statusName: string,
  delta: number
): { before: number; after: number } {
  const key = statusName.trim()
  if (!key) throw new ScriptError('statusMdfMod 需要提供状态名')
  if (!target.statusMdfMap) target.statusMdfMap = {}
  const d = Number(delta) || 0
  const before = Number(target.statusMdfMap[key]) || 0
  const after = before + d
  target.statusMdfMap[key] = after
  if (after != before) {
    env.hooks.diff({
      kind: 'stat',
      code: target.code(),
      owner: target.name(),
      label: `${key}状态修正`,
      before: String(before),
      after: String(after),
      reason: '状态抗性/易伤修正'
    })
    env.hooks.trace(`[状态修正] ${target.name()} 的「${key}」修正 ${before} → ${after}`)
  }
  return { before, after }
}

/** 按来源元数据筛选并移除状态 */
export function kernelRemoveStatusBySource(
  env: KernelEnv,
  target: Creature,
  filter: { name?: string; caster?: string; move?: string; ring?: number },
  stacks?: number
): number {
  const takeStacks = stacks !== undefined ? Math.floor(Number(stacks) || 0) : undefined
  if (takeStacks !== undefined && takeStacks <= 0) return 0
  const matches = target.status.status.filter((s) => {
    if (s.stack <= 0) return false
    if (filter.name && s.name != filter.name) return false
    const src = s.source
    if (!src) return false
    if (filter.caster && src.casterCode != filter.caster) return false
    if (filter.move && src.moveName != filter.move) return false
    if (filter.ring !== undefined && src.ring != filter.ring) return false
    return true
  })
  if (matches.length == 0) return 0
  let totalRemoved = 0
  const expired: string[] = []
  for (const s of matches) {
    const before = s.stack
    const rm = takeStacks !== undefined ? Math.min(before, takeStacks) : before
    if (rm <= 0) continue
    s.stack -= rm
    totalRemoved += rm
    env.hooks.diff({
      kind: 'status',
      code: target.code(),
      owner: target.name(),
      label: s.name,
      before: String(before),
      after: String(s.stack),
      reason: '按来源移除状态'
    })
    env.hooks.trace(`[状态] ${target.name()}：${s.name} ${before} → ${s.stack}（按来源移除）`)
    if (s.stack <= 0) expired.push(s.name)
  }
  target.status.refreshList()
  target.shallowRefresh()
  for (const name of expired) {
    env.hooks.reaction?.('onStatusExpire', {
      event: 'onStatusExpire',
      target,
      attacker: env.caster,
      statusName: name,
      canceled: false,
      hpFirst: false
    })
  }
  return totalRemoved
}

/** 按标签移除状态（如 "诅咒"） */
export function kernelRemoveStatusByTag(
  env: KernelEnv,
  target: Creature,
  tag: string
): number {
  const wanted = tag.trim()
  if (!wanted) return 0
  const removed: { name: string; before: number }[] = []
  for (const s of target.status.status) {
    if (s.stack <= 0) continue
    if (!(s.tags ?? []).includes(wanted)) continue
    removed.push({ name: s.name, before: s.stack })
    s.stack = 0
  }
  if (removed.length == 0) return 0
  target.status.refreshList()
  target.shallowRefresh()
  for (const r of removed) {
    env.hooks.diff({
      kind: 'status',
      code: target.code(),
      owner: target.name(),
      label: r.name,
      before: String(r.before),
      after: '0',
      reason: `按标签移除（${wanted}）`
    })
    env.hooks.trace(`[状态] ${target.name()}：${r.name} ${r.before} → 0（按标签移除：${wanted}）`)
  }
  for (const r of removed) {
    env.hooks.reaction?.('onStatusExpire', {
      event: 'onStatusExpire',
      target,
      attacker: env.caster,
      statusName: r.name,
      canceled: false,
      hpFirst: false
    })
  }
  return removed.length
}

function parseRestoreTier(tier: string | number): number {
  if (typeof tier == 'number') return Math.max(0, Math.floor(tier))
  const t = tier.trim()
  if (t == '高等' || t == '2') return 2
  if (t == '初等' || t == '次级' || t == '1') return 1
  throw new ScriptError(`未知复原术档位 “${tier}”（可用："初等" / "次级" / "高等"）`)
}

export function getRestoreableStatuses(
  target: Creature,
  tier: string | number
): { name: string; stacks: number; removeAt: number; type: boolean; tags: string[]; source?: StatusSource }[] {
  const maxTier = parseRestoreTier(tier)
  return (target.status?.status ?? [])
    .filter((s) => s.stack > 0 && s.removeAt > 0 && s.removeAt <= maxTier)
    .map((s) => ({
      name: s.name,
      stacks: s.stack,
      removeAt: s.removeAt,
      type: s.type,
      tags: s.tags ? [...s.tags] : [],
      source: s.source ? { ...s.source } : undefined
    }))
}

/** 复原术效果：清除目标身上 removeAt <= tier 的全部状态（初等/次级=1，高等=2） */
export function kernelRestore(
  env: KernelEnv,
  target: Creature,
  tier: string | number
): number {
  const maxTier = parseRestoreTier(tier)
  const removed: { name: string; before: number }[] = []
  for (const s of target.status.status) {
    if (s.stack <= 0) continue
    if (s.removeAt <= 0 || s.removeAt > maxTier) continue
    removed.push({ name: s.name, before: s.stack })
    s.stack = 0
  }
  if (removed.length == 0) return 0
  target.status.refreshList()
  target.shallowRefresh()
  for (const r of removed) {
    env.hooks.diff({
      kind: 'status',
      code: target.code(),
      owner: target.name(),
      label: r.name,
      before: String(r.before),
      after: '0',
      reason: maxTier >= 2 ? '高等复原术' : '次级复原术'
    })
    env.hooks.trace(
      `[复原] ${target.name()}：${r.name} ${r.before} → 0（${maxTier >= 2 ? '高等复原术' : '次级复原术'}）`
    )
  }
  for (const r of removed) {
    env.hooks.reaction?.('onStatusExpire', {
      event: 'onStatusExpire',
      target,
      attacker: env.caster,
      statusName: r.name,
      canceled: false,
      hpFirst: false
    })
  }
  return removed.length
}

/** 擒抱：施加「擒抱」状态并记录施擒者来源 */
export function kernelGrapple(
  env: KernelEnv,
  target: Creature,
  by: Creature
): { before: number; after: number } {
  return kernelStatus(env, target, '擒抱', 1, {
    source: {
      casterCode: by.code(),
      moveName: env.move.name || env.program.name,
      ring: env.ring
    }
  })
}

/** 解除擒抱 */
export function kernelReleaseGrapple(env: KernelEnv, target: Creature): number {
  return kernelRemoveStatus(env, target, '擒抱')
}

