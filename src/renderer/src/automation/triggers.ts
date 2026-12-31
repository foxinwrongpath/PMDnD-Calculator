/**
 * 回合/轮事件触发器：由先攻面板推进回合时调用。
 * 遍历相关角色身上已挂载招式（Move.auto）的程序：
 *  - 执行对应事件的处理器（onTurnStart / onTurnEnd / onRoundStart / onRoundEnd）；
 *  - 回收生命周期到期的变量（turn → 回合结束；round → 轮结束）。
 * 直接在真实世界上执行（带撤销标签），与普通施放共用同一套运行时与内核 API。
 */
import Creatures from '../model/Creature'
import type { Creature } from '../model/Creature'
import { autoMemory, type PendingEffectRecord } from '../model/GlobalMemory'
import { EVENT_LABELS, type MoveProgram } from './ir'
import type { ReactionContext } from './kernel'
import { buildLiveWorld, makeMoveKey, newSeed } from './plan'
import { defaultParams, runProgram, type DiffEntry, type PowerOverride } from './runtime'
import { registerProgramStatuses } from './customStatus'
import { setNextHistoryLabel } from './historyLabel'

export type TurnEvent = 'onTurnStart' | 'onTurnEnd' | 'onRoundStart' | 'onRoundEnd'

export interface TriggerResult {
  ranPrograms: number
  logs: string[]
  diffs: DiffEntry[]
  warnings: string[]
  errors: string[]
}

function lifetimeMatches(lifetime: string, event: TurnEvent): boolean {
  if (lifetime == 'turn') return event == 'onTurnEnd'
  if (lifetime == 'round') return event == 'onRoundEnd'
  return false
}

function cleanupProgramVars(
  creature: Creature,
  program: MoveProgram,
  moveKey: string,
  event: TurnEvent
): void {
  for (const def of program.vars ?? []) {
    if (!lifetimeMatches(def.lifetime, event)) continue
    if (def.scope == 'battle') {
      if (event == 'onRoundEnd') delete autoMemory.value.battleVars[def.key]
      continue
    }
    if (def.scope == 'move') {
      const store = autoMemory.value.moveVars[moveKey]
      if (store) delete store[def.key]
      continue
    }
    if (creature.vars && def.key in creature.vars) delete creature.vars[def.key]
  }
}

function emptyResult(): TriggerResult {
  return {
    ranPrograms: 0,
    logs: [],
    diffs: [],
    warnings: [],
    errors: []
  }
}

function mergeRun(result: TriggerResult, res: ReturnType<typeof runProgram>, label: string): void {
  result.ranPrograms += 1
  result.logs.push(...res.logs)
  result.diffs.push(...res.diffs)
  result.warnings.push(...res.warnings)
  if (!res.ok) result.errors.push(`${label}：${res.error ?? '执行失败'}`)
}

/** 执行单条延迟效果记录（调用方负责先从队列移除） */
function executePendingRecord(
  rec: PendingEffectRecord,
  result: TriggerResult,
  nextSeed: () => number,
  ensureLabel: (text: string) => void
): void {
  const program = rec.program as MoveProgram
  const caster = Creatures.value.find((c) => c.code() == rec.casterCode)
  if (!caster) {
    result.warnings.push(`延迟效果「${rec.label}」的施法者不存在，已跳过`)
    return
  }
  registerProgramStatuses(program)
  ensureLabel('自动招式：延迟效果')
  const res = runProgram({
    program,
    world: buildLiveWorld(),
    casterCode: rec.casterCode,
    targetCodes: rec.targetCodes ?? [],
    params: rec.params ?? defaultParams(program),
    moveName: rec.moveName ?? '',
    powerIdx: rec.powerIdx ?? 0,
    powerOverride: rec.powerOverride as PowerOverride | undefined,
    moveKey: rec.moveKey ?? makeMoveKey(rec.casterCode, rec.moveName ?? ''),
    seed: nextSeed(),
    mapControl: autoMemory.value.mapControl,
    mode: 'live',
    ring: rec.ring,
    baseRing: rec.baseRing,
    pendingScript: rec.code,
    pendingFnName: rec.fnName,
    pendingFnArgs: rec.fnArgs,
    pendingLabel: rec.label
  })
  mergeRun(result, res, `延迟效果「${rec.label}」`)
}

/** 推进延迟效果队列：onRoundStart 递减轮延迟；施法者的 onTurnStart 递减回合延迟；到期执行并移除 */
function tickPendingEffects(
  event: TurnEvent,
  creatureCode: string | null | undefined,
  result: TriggerResult,
  nextSeed: () => number,
  ensureLabel: (text: string) => void
): void {
  const list = autoMemory.value.pendingEffects
  if (!Array.isArray(list) || list.length == 0) return
  const due: PendingEffectRecord[] = []
  for (const rec of list) {
    if (rec.state == 'ready' || rec.state == 'expired') continue
    if (rec.unit == 'turn') {
      if (event != 'onTurnStart' || !creatureCode || creatureCode != rec.casterCode) continue
    } else if (event != 'onRoundStart') continue
    rec.remaining = Math.max(0, Math.floor(Number(rec.remaining) || 0)) - 1
    if (rec.remaining <= 0) {
      if (rec.kind == 'note' || rec.kind == 'once') {
        rec.state = 'expired'
        rec.remaining = 0
        result.warnings.push(`后续效果「${rec.label}」已到期（请确认或移除）`)
      } else if (rec.confirmMode == 'ask') {
        rec.state = 'ready'
        rec.remaining = 0
        result.warnings.push(`延迟效果「${rec.label}」已到期，请在「后续效果」面板确认应用或取消`)
      } else {
        due.push(rec)
      }
    }
  }
  if (due.length == 0) return
  for (const rec of due) {
    const idx = list.indexOf(rec)
    if (idx >= 0) list.splice(idx, 1)
  }
  for (const rec of due) {
    executePendingRecord(rec, result, nextSeed, ensureLabel)
  }
}

/** 延长/缩短一条待生效卡片的剩余轮数或回合数 */
export function extendPendingEffect(id: string, delta = 1): { ok: boolean; remaining?: number } {
  const list = autoMemory.value.pendingEffects
  const rec = Array.isArray(list) ? list.find((r) => r.id == id) : undefined
  if (!rec) return { ok: false }
  const next = Math.max(0, Math.floor(Number(rec.remaining) || 0) + Math.floor(delta))
  rec.remaining = next
  if (next > 0 && (rec.state == 'ready' || rec.state == 'expired')) {
    rec.state = 'waiting'
  }
  setNextHistoryLabel(`调整后续效果：${rec.label}`)
  return { ok: true, remaining: next }
}

export interface PendingEffectPatch {
  label?: string
  description?: string
  casterCode?: string
  targetCodes?: string[]
  remaining?: number
  unit?: 'round' | 'turn'
  kind?: 'countdown' | 'once' | 'note'
  confirmMode?: 'ask' | 'auto'
  state?: 'waiting' | 'ready' | 'expired'
}

/** 更新一条待生效卡片的设置（供「后续效果」面板点击展开编辑） */
export function updatePendingEffect(
  id: string,
  patch: PendingEffectPatch
): { ok: boolean; record?: PendingEffectRecord } {
  const list = autoMemory.value.pendingEffects
  const rec = Array.isArray(list) ? list.find((r) => r.id == id) : undefined
  if (!rec) return { ok: false }

  if (patch.label !== undefined) {
    const trimmed = patch.label.trim()
    if (trimmed) rec.label = trimmed
  }
  if (patch.description !== undefined) {
    rec.description = patch.description.trim() || undefined
  }
  if (patch.casterCode !== undefined && patch.casterCode) {
    rec.casterCode = patch.casterCode
  }
  if (patch.targetCodes !== undefined) {
    rec.targetCodes = [...patch.targetCodes]
  }
  if (patch.unit == 'round' || patch.unit == 'turn') {
    rec.unit = patch.unit
  }
  if (patch.kind !== undefined) {
    const hasProgram = Boolean(rec.program && (rec.fnName || rec.code))
    if (patch.kind != 'countdown' || hasProgram) rec.kind = patch.kind
  }
  if (patch.confirmMode == 'ask' || patch.confirmMode == 'auto') {
    rec.confirmMode = patch.confirmMode
  }
  if (patch.remaining !== undefined) {
    const next = Math.max(0, Math.floor(Number(patch.remaining) || 0))
    rec.remaining = next
    if (patch.state === undefined && next > 0 && (rec.state == 'ready' || rec.state == 'expired')) {
      rec.state = 'waiting'
    }
  }
  if (patch.state == 'waiting' || patch.state == 'ready' || patch.state == 'expired') {
    rec.state = patch.state
  }
  setNextHistoryLabel(`编辑后续效果：${rec.label}`)
  return { ok: true, record: rec }
}

/** 手动添加一条纯人工提醒或一次性效果卡片 */
export function addManualPendingNote(input: {
  label: string
  description?: string
  casterCode: string
  targetCodes?: string[]
  remaining?: number
  unit?: 'round' | 'turn'
  kind?: 'note' | 'once'
  trigger?: string
}): PendingEffectRecord {
  const list = (autoMemory.value.pendingEffects ??= [])
  const remaining = Math.max(1, Math.floor(Number(input.remaining) || 10))
  const rec: PendingEffectRecord = {
    id: `note-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    label: input.label.trim() || '未命名提醒',
    description: input.description?.trim() || undefined,
    casterCode: input.casterCode,
    targetCodes: input.targetCodes ?? [],
    remaining,
    unit: input.unit == 'turn' ? 'turn' : 'round',
    program: null,
    code: '',
    moveName: input.label.trim() || '未命名提醒',
    powerIdx: 0,
    kind: input.kind ?? 'note',
    trigger: input.trigger ?? 'manual',
    confirmMode: 'ask',
    state: 'waiting'
  }
  list.unshift(rec)
  setNextHistoryLabel(`新建后续效果：${rec.label}`)
  return rec
}

/**
 * DM 撤回一条待生效的延迟效果：从队列移除并写入撤销标签（不执行效果）。
 * 队列属于 AutoMemory，会被历史快照记录，因此撤回后可用撤销恢复。
 */
export function cancelPendingEffect(id: string): { ok: boolean; label?: string; error?: string } {
  const list = autoMemory.value.pendingEffects
  if (!Array.isArray(list)) return { ok: false, error: '没有待生效的延迟效果' }
  const idx = list.findIndex((r) => r.id == id)
  if (idx < 0) return { ok: false, error: '该延迟效果已不存在（可能已到期或被撤回）' }
  const [rec] = list.splice(idx, 1)
  setNextHistoryLabel(`撤回延迟效果：${rec.label}`)
  return { ok: true, label: rec.label }
}

/** DM 立即触发一条待生效的延迟效果：从队列移除并立刻在当前世界上执行（不扣 PP/次数、不触发 onEnemyCast） */
export function triggerPendingEffectNow(id: string): TriggerResult {
  const result = emptyResult()
  const list = autoMemory.value.pendingEffects
  const idx = Array.isArray(list) ? list.findIndex((r) => r.id == id) : -1
  if (idx < 0) {
    result.errors.push('该延迟效果已不存在（可能已到期或被撤回）')
    return result
  }
  const [rec] = list.splice(idx, 1)
  let seed = newSeed()
  let labelled = false
  const ensureLabel = (text: string): void => {
    if (labelled) return
    setNextHistoryLabel(text)
    labelled = true
  }
  executePendingRecord(rec, result, () => seed++, ensureLabel)
  return result
}

/** 触发 onStatusExpire 被动反应（状态层数归零时） */
function fireStatusExpireReactions(
  target: Creature,
  names: string[],
  result: TriggerResult
): void {
  let seed = newSeed()
  let labelled = false
  for (const name of names) {
    for (const holder of [...Creatures.value]) {
      if (holder.currentHP <= 0) continue
      for (const move of [...(holder.moves ?? [])]) {
        const program = move.auto
        if (!program) continue
        if (!(program.handlers ?? []).some((h) => h.on == 'onStatusExpire')) continue
        registerProgramStatuses(program)
        if (!labelled) {
          setNextHistoryLabel('自动招式：状态到期')
          labelled = true
        }
        const ctx: ReactionContext = {
          event: 'onStatusExpire',
          target,
          attacker: target,
          statusName: name,
          canceled: false,
          hpFirst: false
        }
        const res = runProgram({
          program,
          world: buildLiveWorld(),
          casterCode: holder.code(),
          targetCodes: [],
          params: defaultParams(program),
          moveName: move.name,
          powerIdx: 0,
          moveKey: makeMoveKey(holder.code(), move.name),
          seed: seed++,
          mapControl: autoMemory.value.mapControl,
          event: 'onStatusExpire',
          mode: 'live',
          reaction: ctx
        })
        mergeRun(result, res, `状态到期反应「${program.name}」`)
      }
    }
  }
}

/**
 * 面板手动造成 HP 跨 0（如状态伤害结算）时触发 onDeath / onRevive 被动。
 * 自动化伤害/治疗/资源调整由内核钩子直接触发，无需调用本函数。
 */
export function notifyHpLifecycle(
  target: Creature,
  beforeHP: number,
  sourceCode?: string | null
): TriggerResult {
  const result = emptyResult()
  const afterHP = target.currentHP
  let event: 'onDeath' | 'onRevive' | null = null
  if (beforeHP > 0 && afterHP <= 0) event = 'onDeath'
  else if (beforeHP <= 0 && afterHP > 0) event = 'onRevive'
  if (!event) return result
  const src = (sourceCode ? Creatures.value.find((c) => c.code() == sourceCode) : null) ?? target
  let seed = newSeed()
  let labelled = false
  for (const holder of [...Creatures.value]) {
    const allowDead = event == 'onDeath' && holder === target
    if (holder.currentHP <= 0 && !allowDead) continue
    for (const move of [...(holder.moves ?? [])]) {
      const program = move.auto
      if (!program) continue
      if (!(program.handlers ?? []).some((h) => h.on == event)) continue
      registerProgramStatuses(program)
      if (!labelled) {
        setNextHistoryLabel(event == 'onDeath' ? '自动招式：死亡时' : '自动招式：复活时')
        labelled = true
      }
      const ctx: ReactionContext = {
        event,
        target,
        attacker: src,
        amount: afterHP > 0 ? afterHP : 0,
        canceled: false,
        hpFirst: false
      }
      const res = runProgram({
        program,
        world: buildLiveWorld(),
        casterCode: holder.code(),
        targetCodes: [],
        params: defaultParams(program),
        moveName: move.name,
        powerIdx: 0,
        moveKey: makeMoveKey(holder.code(), move.name),
        seed: seed++,
        mapControl: autoMemory.value.mapControl,
        event,
        mode: 'live',
        reaction: ctx
      })
      mergeRun(result, res, `${EVENT_LABELS[event]}反应「${program.name}」`)
    }
  }
  return result
}

/**
 * 角色新回合（替代直接调用 Creature.newRound）：先记录状态层数，再执行模型的新回合结算
 * （状态流逝/转化、冷却递减、资源按有效上限重置），最后对层数归零的状态触发 onStatusExpire 被动。
 */
export function settleCreatureNewRound(creature: Creature): TriggerResult {
  const result = emptyResult()
  const before = new Map<string, number>()
  for (const s of creature.status.status) {
    if (s.stack > 0) before.set(s.name, s.stack)
  }
  creature.newRound()
  const expired: string[] = []
  for (const [name, stack] of before) {
    if (stack > 0 && creature.status.stackOfStatus(name) <= 0) expired.push(name)
  }
  if (expired.length > 0) fireStatusExpireReactions(creature, expired, result)
  // restrictMoves 自动递减：有 turns 计数的限制在角色回合开始时减 1，归零自动解除
  const restriction = creature.moveRestrictions
  if (restriction && restriction.turns !== undefined) {
    const next = Math.max(0, Math.floor(Number(restriction.turns) || 0) - 1)
    if (next <= 0) {
      creature.moveRestrictions = undefined
      result.logs.push(`${creature.name()} 的招式使用限制已自动解除`)
    } else {
      restriction.turns = next
    }
  }
  return result
}

/** 清理全部生命周期为 encounter 的自动招式变量（结束战斗时调用） */
export function cleanupEncounterVars(): number {
  let cleared = 0
  for (const creature of Creatures.value) {
    for (const move of creature.moves ?? []) {
      const program = move.auto
      if (!program) continue
      const moveKey = makeMoveKey(creature.code(), move.name)
      for (const def of program.vars ?? []) {
        if (def.lifetime != 'encounter') continue
        if (def.scope == 'battle') {
          if (def.key in autoMemory.value.battleVars) {
            delete autoMemory.value.battleVars[def.key]
            cleared += 1
          }
          continue
        }
        if (def.scope == 'move') {
          const store = autoMemory.value.moveVars[moveKey]
          if (store && def.key in store) {
            delete store[def.key]
            cleared += 1
          }
          continue
        }
        if (creature.vars && def.key in creature.vars) {
          delete creature.vars[def.key]
          cleared += 1
        }
      }
    }
  }
  return cleared
}

export function fireTurnEvent(event: TurnEvent, creatureCode?: string | null): TriggerResult {
  const result = emptyResult()
  const isRound = event == 'onRoundStart' || event == 'onRoundEnd'
  let targets: Creature[]
  if (isRound) {
    targets = [...Creatures.value]
  } else {
    const creature = Creatures.value.find((c) => c.code() == creatureCode)
    if (!creature) return result
    targets = [creature]
  }

  const baseSeed = newSeed()
  let seed = baseSeed
  const nextSeed = (): number => seed++
  let labelled = false
  const ensureLabel = (text: string): void => {
    if (labelled) return
    setNextHistoryLabel(text)
    labelled = true
  }

  // 延迟效果队列先于普通回合处理器结算（到期效果在轮/回合开始时触发）
  tickPendingEffects(event, creatureCode, result, nextSeed, ensureLabel)

  for (const creature of targets) {
    for (const move of [...(creature.moves ?? [])]) {
      const program = move.auto
      if (!program) continue
      registerProgramStatuses(program)
      const hasHandler = (program.handlers ?? []).some((h) => h.on == event)
      if (hasHandler) {
        ensureLabel(`自动招式：${EVENT_LABELS[event]}`)
        const res = runProgram({
          program,
          world: buildLiveWorld(),
          casterCode: creature.code(),
          targetCodes: [],
          params: defaultParams(program),
          moveName: move.name,
          powerIdx: 0,
          moveKey: makeMoveKey(creature.code(), move.name),
          seed: nextSeed(),
          mapControl: autoMemory.value.mapControl,
          event,
          mode: 'live'
        })
        mergeRun(result, res, program.name)
      }
      cleanupProgramVars(creature, program, makeMoveKey(creature.code(), move.name), event)
    }
    // D21: 跨生物 onAnyTurnStart 反应（任意生物回合开始时，通知场上所有存活持有者）
    if (event == 'onTurnStart') {
      for (const observer of Creatures.value) {
        if (observer.currentHP <= 0) continue
        for (const move of [...(observer.moves ?? [])]) {
          const program = move.auto
          if (!program) continue
          if (!(program.handlers ?? []).some((h) => h.on == 'onAnyTurnStart')) continue
          ensureLabel(`自动招式：${EVENT_LABELS.onAnyTurnStart}`)
          const res = runProgram({
            program,
            world: buildLiveWorld(),
            casterCode: observer.code(),
            targetCodes: [],
            params: defaultParams(program),
            moveName: move.name,
            powerIdx: 0,
            moveKey: makeMoveKey(observer.code(), move.name),
            seed: nextSeed(),
            mapControl: autoMemory.value.mapControl,
            event: 'onAnyTurnStart',
            mode: 'live',
            reaction: {
              event: 'onAnyTurnStart',
              target: creature,
              attacker: creature,
              canceled: false,
              hpFirst: false
            }
          })
          mergeRun(result, res, program.name)
        }
      }
    }
  }
  return result
}

/** D30: 休息结算时触发所有存活角色已挂载招式的 onRest 反应 */
export function fireRestEvent(kind: 'short' | 'long'): TriggerResult {
  const result = emptyResult()
  const baseSeed = newSeed()
  let seed = baseSeed
  const nextSeed = (): number => seed++
  for (const creature of Creatures.value) {
    if (creature.currentHP <= 0) continue
    for (const move of [...(creature.moves ?? [])]) {
      const program = move.auto
      if (!program) continue
      if (!(program.handlers ?? []).some((h) => h.on == 'onRest')) continue
      const res = runProgram({
        program,
        world: buildLiveWorld(),
        casterCode: creature.code(),
        targetCodes: [],
        params: defaultParams(program),
        moveName: move.name,
        powerIdx: 0,
        moveKey: makeMoveKey(creature.code(), move.name),
        seed: nextSeed(),
        mapControl: autoMemory.value.mapControl,
        event: 'onRest',
        mode: 'live',
        reaction: {
          event: 'onRest',
          target: creature,
          attacker: creature,
          reason: kind,
          canceled: false,
          hpFirst: false
        }
      })
      mergeRun(result, res, program.name)
    }
  }
  return result
}
