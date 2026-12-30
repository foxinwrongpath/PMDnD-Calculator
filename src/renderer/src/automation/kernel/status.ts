import type { Creature } from '../../model/Creature'
import { getStatus } from '../../model/Status'
import { ScriptError } from '../values'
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

export function kernelStatus(
  env: KernelEnv,
  target: Creature,
  name: string,
  stacks?: number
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

  if (add > 0) {
    template.stack = add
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

/** 移除状态：name 缺省或为 all/全部/所有 时清除目标全部状态；否则移除指定状态 */
export function kernelRemoveStatus(env: KernelEnv, target: Creature, name?: string): number {
  const wanted = (name ?? '').trim()
  const removeAll = wanted === '' || ['all', '全部', '所有', 'any'].includes(wanted.toLowerCase())
  if (!removeAll && !getStatus(wanted)) {
    throw new ScriptError(`未知状态 “${wanted}”（当前版本只能移除规则内置状态或招式声明的自定义状态）`)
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

