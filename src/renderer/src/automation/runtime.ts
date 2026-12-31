/**
 * 招式脚本运行时：上下文绑定、确定性随机、事件分发、写操作 Diff 记录与触发深度预算。
 * 招式逻辑是纯 JS 代码（每个事件处理器是一段 JS 函数体），通过顶层内置函数 / api 读写战斗状态；
 * 运行时不直接依赖任何界面组件，也不依赖 Vue 响应式；推演（克隆世界）与提交（真实世界）
 * 走的是同一个 runProgram。
 */
import type { Creature } from '../model/Creature'
import { Move, Skill, damageTypeList, type StatusSource } from '../model/DataType'
import { getStatus } from '../model/Status'
import {
  EnvMemory,
  envEffectIntensity,
  envMemory,
  type MapDrawing,
  type PendingEffectRecord
} from '../model/GlobalMemory'
import {
  getEnvLayers,
  getEnvStored,
  resolveEnvState,
  writeEnvState as writeEnvStateToStore
} from './runtimeEnv'
import { creatureTokenDistance } from '../model/CreatureDistance'
import { ScriptError, isCreatureRef, toBool, toNumber, toText, type CreatureRef, type Value } from './values'
import {
  REACTION_EVENTS,
  type CustomFn,
  type EventName,
  type Handler,
  type MoveProgram,
  type VarValue
} from './ir'
import { cloneCreatures } from './clone'
import { getSceneOps } from './sceneOps'
import {
  assertSafeScript,
  compileSandboxFunction,
  formatScriptError,
  type SandboxFn
} from './sandbox'
import { isAllyOf, isEnemyOf, resolveAutoTargets, type ResolvedTargets } from './targeting'
export { isAllyOf, isEnemyOf, resolveAutoTargets, type ResolvedTargets }
import { registerProgramStatuses } from './customStatus'
import { fnArgNames, scriptArgNames } from './scriptScope'
import {
  getLevelBaseValue,
  getLevelValue,
  getRestoreableStatuses,
  getVarValue,
  kernelApplyMoveCost,
  kernelAddCharge,
  kernelAddCooldown,
  kernelAddType,
  kernelAttrMod,
  kernelCheckMoveCost,
  kernelClearMoveRestriction,
  kernelDamage,
  kernelGrantMove,
  kernelGrapple,
  kernelHeal,
  kernelLevelMod,
  kernelReleaseGrapple,
  kernelRemoveShield,
  kernelRemoveStatus,
  kernelRemoveStatusBySource,
  kernelRemoveStatusByTag,
  kernelResource,
  kernelRestore,
  kernelRestrictMoves,
  kernelRevokeMove,
  kernelSetCharge,
  kernelSetCooldown,
  kernelSetType,
  kernelShield,
  kernelStabMod,
  kernelStatus,
  kernelStatusDamage,
  kernelStatusMdfMod,
  kernelTickStatus,
  kernelTypeMdfMod,
  setVarValue,
  type DamageOptions,
  type DamageOutcome,
  type DiffEntry,
  type KernelEnv,
  type KernelState,
  type MapShape,
  type PowerMeta,
  type ReactionContext,
  type RollRecord,
  type RuntimeWorld,
  type ShieldOptions,
  type StatusDamageOptions,
  type ZoneEntity,
  worldMapView
} from './kernel'
import { circleDrawing, coneDrawing, creatureInDrawing, lineDrawing, rectDrawing } from './geometry'

export type { DiffEntry, MapShape, RollRecord, RuntimeWorld, PowerMeta } from './kernel'
import {
  creatureRef,
  healOptionsFromJs,
  makeRng,
  plain,
  round2,
  type ExecInput,
  type ExecResult,
  type PowerOverride
} from './runtimeUtils'
export { makeRng, type ExecInput, type ExecResult, type PowerOverride }

const MAX_TRIGGER_DEPTH = 16
/** 触及范围（米）：棋子从范围外进入该距离内时触发 onEnterReach 被动 */
const ENTER_REACH_DISTANCE = 1.5

const EVENT_LABELS_FOR_ERROR: Record<string, string> = {
  cast: '施放时',
  afterDamage: '造成伤害后',
  onHit: '命中时',
  onCrit: '暴击时',
  onMiss: '未命中时',
  onTurnStart: '回合开始',
  onTurnEnd: '回合结束',
  onRoundStart: '轮开始',
  onRoundEnd: '轮结束',
  onAttacked: '即将被攻击',
  onDamageIncoming: '即将受到伤害',
  onDamaged: '受到伤害后',
  onEnemyCast: '敌方施放招式时',
  onEnterReach: '进入触及范围',
  onLeaveReach: '离开触及范围',
  onStatusExpire: '状态到期时',
  onDeath: '死亡时',
  onRevive: '复活时',
  onConcentrationEnd: '专注结束时',
  onAnyTurnStart: '任意生物回合开始时',
  onRest: '休息结束时',
  onStatusApplied: '获得状态时'
}

class Runner {
  input: ExecInput
  world: RuntimeWorld
  caster!: Creature
  targets: Creature[] = []
  move!: Move
  powerMeta?: PowerMeta
  powerValue = 0
  params: Record<string, number | boolean | string> = {}
  rng: () => number
  triggerDepth = 0
  totalDamage = 0
  lastDamage: { crit: boolean; hit: boolean; dealt: number; natural: number } | null = null
  lastCheck: {
    ok: boolean
    natural: number
    total: number
    dc: number
    advance: number
    bonus: number
    skill: string
    kind: 'save' | 'check'
  } | null = null
  ring = 1
  baseRing = 1
  upcast = 0
  upcastPending = false
  kernelState: KernelState = {}
  currentTarget: Creature | null = null
  reactionCtx: ReactionContext | null = null
  currentEvent: EventName | 'delay' = 'cast'
  bindingTarget: Creature | null = null
  api!: Record<string, unknown>
  ctx!: Record<string, unknown>
  varsProxy!: Record<string, VarValue>
  scriptCache = new Map<string, SandboxFn>()
  fnCache = new Map<string, SandboxFn>()
  fnDepth = 0
  delayCounter = 0
  /** 本次施放的伤害尝试次数 / 其中在掷骰前被取消的次数（用于判断是否豁免招式消耗） */
  damageAttempts = 0
  canceledDamageAttempts = 0
  proxyMap = new Map<object, Creature>()
  proxyCache = new Map<string, Record<string, unknown>>()
  diffs: DiffEntry[] = []
  logs: string[] = []
  trace: string[] = []
  rolls: RollRecord[] = []
  warnings: string[] = []
  env!: KernelEnv

  constructor(input: ExecInput) {
    this.input = input
    this.world = input.world
    this.rng = makeRng(input.seed)
    this.triggerDepth = input.initialDepth ?? 0
  }

  private setup(): void {
    const program = this.input.program
    // 招式包自带的自定义状态先注册进状态目录（幂等；plan/library 也会提前注册）
    registerProgramStatuses(program)
    const caster = this.world.creatures.find((c) => c.code() == this.input.casterCode)
    if (!caster) throw new ScriptError('施法者不存在')
    this.caster = caster
    this.targets = this.input.targetCodes.map((code) => {
      const c = this.world.creatures.find((x) => x.code() == code)
      if (!c) throw new ScriptError(`目标不存在：${code}`)
      return c
    })

    this.move = caster.getMove(this.input.moveName) ?? new Move()
    // ── 环位：基础环位取载体招式（或试算台覆盖），施放环位可临时升环 ──
    const hasCarrierMove = Boolean(this.input.moveName && caster.getMove(this.input.moveName))
    const baseRingRaw = hasCarrierMove
      ? Number(this.move.ring)
      : this.input.baseRing !== undefined
        ? Number(this.input.baseRing)
        : 1
    this.baseRing = isFinite(baseRingRaw) ? Math.max(0, Math.min(12, Math.floor(baseRingRaw))) : 1
    const requestedRing =
      this.input.ring !== undefined ? Math.floor(Number(this.input.ring)) : this.baseRing
    if (!isFinite(requestedRing) || requestedRing < 0) {
      throw new ScriptError(`施放环位非法：${this.input.ring}`)
    }
    if (requestedRing < this.baseRing) {
      throw new ScriptError(`施放环位（${requestedRing}）不能低于招式基础环位（${this.baseRing}）`)
    }
    if (this.baseRing == 0 && requestedRing > 0) {
      throw new ScriptError('戏法不能升环施放')
    }
    if (requestedRing > 12) throw new ScriptError('环位不能超过 12')
    if (requestedRing > this.baseRing) {
      const maxRing = this.caster.maxRing()
      if (requestedRing > maxRing) {
        this.warnings.push(
          `临时升环后的环位（${requestedRing}）超过施法者最大环位（${maxRing}），请确认有物品/特性等额外来源`
        )
      }
    }
    this.ring = requestedRing
    this.upcast = requestedRing - this.baseRing
    this.upcastPending = this.upcast > 0

    const power = this.move.powerList[this.input.powerIdx] ?? null
    this.powerValue = power?.power ?? 0
    this.powerMeta = power
      ? { elemType: power.elemType, psType: power.psType, aspect: power.aspect }
      : undefined
    if (this.input.powerOverride) {
      const po = this.input.powerOverride
      this.powerValue = Number(po.power) || 0
      this.powerMeta = {
        elemType: po.elemType || this.move.elemType || '无属性',
        psType: po.psType == '特殊' ? '特殊' : '物理',
        aspect: po.aspect || '无性相'
      }
    }

    this.params = defaultParams(program)
    for (const key of Object.keys(this.input.params ?? {})) {
      this.params[key] = this.input.params[key]
    }

    this.env = {
      world: this.world,
      caster,
      program,
      move: this.move,
      powerMeta: this.powerMeta,
      moveKey: this.input.moveKey,
      rng: this.rng,
      hooks: {
        diff: (entry) => this.diffs.push(entry),
        trace: (text) => this.trace.push(text),
        roll: (rec) => this.rolls.push(rec),
        warn: (text) => this.warnings.push(text),
        reaction: (reactionEvent, ctx) => this.fireReactions(reactionEvent, ctx)
      },
      state: this.kernelState,
      ring: this.ring,
      baseRing: this.baseRing,
      upcast: this.upcast
    }

    this.varsProxy = this.buildVarsProxy()
    this.api = this.buildApi()
    this.ctx = this.buildContext()
  }

  private serializeDelayValue(value: unknown, seen: Set<object>): unknown {
    if (value === null || value === undefined) return value
    const t = typeof value
    if (t == 'boolean' || t == 'string') return value
    if (t == 'number') {
      if (!Number.isFinite(value)) {
        throw new ScriptError('delay 参数中的数字必须是有限数值（不能为 NaN 或 Infinity）')
      }
      return value
    }
    if (t == 'function' || t == 'symbol' || t == 'bigint') {
      throw new ScriptError('delay 参数不能包含函数 / Symbol / BigInt（仅支持纯数据与生物引用）')
    }
    if (t == 'object') {
      const obj = value as object
      // 生物代理或 CreatureRef 统一归一化为纯 JSON { __kind: 'creature', code }
      const proxied = this.proxyMap.get(obj)
      if (proxied) return creatureRef(proxied)
      if (isCreatureRef(obj)) return { __kind: 'creature', code: obj.code }
      if (seen.has(obj)) {
        throw new ScriptError('delay 参数存在循环引用，无法序列化存档')
      }
      seen.add(obj)
      try {
        if (Array.isArray(obj)) {
          return obj.map((item) => this.serializeDelayValue(item, seen))
        }
        const proto = Object.getPrototypeOf(obj)
        if (proto !== Object.prototype && proto !== null) {
          throw new ScriptError('delay 参数仅支持纯对象、数组、基本类型和生物引用')
        }
        const out: Record<string, unknown> = {}
        for (const k of Object.keys(obj as Record<string, unknown>)) {
          out[k] = this.serializeDelayValue((obj as Record<string, unknown>)[k], seen)
        }
        return out
      } finally {
        seen.delete(obj)
      }
    }
    return undefined
  }

  private hydrateDelayValue(value: unknown): unknown {
    if (value === null || value === undefined || typeof value != 'object') return value
    if (isCreatureRef(value)) {
      const found = this.world.creatures.find((c) => c.code() == value.code)
      if (!found) {
        this.warnings.push(`延迟效果引用的生物（${value.code}）已不在场上，已传为 null`)
        return null
      }
      return this.creatureProxy(found)
    }
    if (Array.isArray(value)) return value.map((item) => this.hydrateDelayValue(item))
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(value as Record<string, unknown>)) {
      out[k] = this.hydrateDelayValue((value as Record<string, unknown>)[k])
    }
    return out
  }

  run(): void {
    this.setup()
    const program = this.input.program

    // 延迟效果到期：优先执行命名自定义函数，否则执行回调源码（不重新触发 onEnemyCast / 不扣招式消耗）
    if (this.input.pendingFnName) {
      this.currentEvent = 'delay'
      if (this.input.pendingLabel) this.trace.push(`[延迟] ${this.input.pendingLabel} 到期触发`)
      const def = (program.functions ?? []).find((f) => f.name == this.input.pendingFnName)
      if (!def) {
        throw new ScriptError(`延迟效果引用的自定义函数「${this.input.pendingFnName}」不存在`)
      }
      const rawArgs = Array.isArray(this.input.pendingFnArgs) ? this.input.pendingFnArgs : []
      const hydratedArgs = rawArgs.map((a) => this.hydrateDelayValue(a))
      this.callCustomFunction(def, hydratedArgs)
      this.cleanupCastVars()
      return
    }
    if (this.input.pendingScript) {
      this.currentEvent = 'delay'
      if (this.input.pendingLabel) this.trace.push(`[延迟] ${this.input.pendingLabel} 到期触发`)
      this.runPendingScript(this.input.pendingScript)
      this.cleanupCastVars()
      return
    }

    const event: EventName = this.input.event ?? 'cast'
    this.currentEvent = event
    if (event == 'cast') {
      // 施放前先检查招式可用性（冷却 / 使用次数），避免先结算效果再报错
      kernelCheckMoveCost(this.env)
      // 敌方施放招式时：先触发其他角色已挂载招式的 onEnemyCast 被动
      if (!this.input.reaction) {
        this.fireReactions('onEnemyCast', {
          event: 'onEnemyCast',
          target: this.caster,
          attacker: this.caster,
          moveName: this.move.name || program.name,
          canceled: false,
          hpFirst: false
        })
      }
      this.runHandlers('cast', null)
      const waiveCost = this.damageAttempts > 0 && this.canceledDamageAttempts === this.damageAttempts
      kernelApplyMoveCost(this.env, { waive: waiveCost })
      this.cleanupCastVars()
    } else if ((REACTION_EVENTS as string[]).includes(event)) {
      const ctx = this.input.reaction
      if (ctx) {
        this.reactionCtx = ctx
        this.currentTarget = ctx.target
        this.runHandlers(event, ctx.target)
      }
    } else {
      this.runHandlers(event, null)
    }
  }

  // ── 脚本执行 ──

  private handlerNames(): string[] {
    return scriptArgNames(this.input.program)
  }

  private runHandlers(event: EventName, target: Creature | null): void {
    const list = (this.input.program.handlers ?? []).filter((h) => h.on == event)
    for (const h of list) this.runHandler(h, target)
  }

  private runHandler(h: Handler, target: Creature | null): void {
    const prevTarget = this.currentTarget
    const prevBinding = this.bindingTarget
    if (target) this.currentTarget = target
    this.bindingTarget = target
    try {
      const names = this.handlerNames()
      const bindings = this.buildBindings(target)
      const cacheKey = `${h.on}\u0000${h.code}`
      let fn = this.scriptCache.get(cacheKey)
      if (!fn) {
        fn = compileSandboxFunction(h.code, names)
        this.scriptCache.set(cacheKey, fn)
      }
      fn(this.api, ...names.map((n) => bindings[n]))
    } catch (e) {
      throw formatScriptError(e, `处理器「${EVENT_LABELS_FOR_ERROR[h.on] ?? h.on}」执行出错`)
    } finally {
      this.currentTarget = prevTarget
      this.bindingTarget = prevBinding
    }
  }

  private runPendingScript(code: string): void {
    const names = this.handlerNames()
    const bindings = this.buildBindings(null)
    try {
      const compiled = compileSandboxFunction(`return (${code});`, names)
      const fn = compiled(this.api, ...names.map((n) => bindings[n]))
      if (typeof fn != 'function') throw new ScriptError('延迟效果的回调不是函数')
      ;(fn as (api: unknown, ctx: unknown) => unknown)(this.api, this.ctx)
    } catch (e) {
      throw formatScriptError(e, '延迟效果执行出错')
    }
  }

  private callCustomFunction(def: CustomFn, args: unknown[]): unknown {
    if (this.fnDepth >= 64) {
      throw new ScriptError(`函数 ${def.name} 递归过深（上限 64 层）`)
    }
    // 允许省略可选尾部参数（默认 undefined）或传入多余参数（与 JS 语义一致）
    const normalizedArgs = args.slice(0, def.params.length)
    while (normalizedArgs.length < def.params.length) normalizedArgs.push(undefined)
    const names = fnArgNames(this.input.program, def.params)
    const cacheKey = `${def.name}\u0000${def.params.join(',')}\u0000${def.code}`
    let fn = this.fnCache.get(cacheKey)
    if (!fn) {
      fn = compileSandboxFunction(def.code, names)
      this.fnCache.set(cacheKey, fn)
    }
    const bindings = this.buildBindings(this.bindingTarget)
    const baseCount = names.length - def.params.length
    const baseValues = names.slice(0, baseCount).map((n) => bindings[n])
    this.fnDepth += 1
    try {
      return fn(this.api, ...baseValues, ...normalizedArgs)
    } catch (e) {
      if (e instanceof ScriptError && e.message.startsWith(`函数 ${def.name}`)) throw e
      throw formatScriptError(e, `函数 ${def.name} 执行出错`)
    } finally {
      this.fnDepth -= 1
    }
  }

  private buildBindings(target: Creature | null): Record<string, unknown> {
    const program = this.input.program
    const out: Record<string, unknown> = {}
    for (const name of scriptArgNames(program)) {
      if (name == 'ctx') out[name] = this.ctx
      else if (name == 'caster') out[name] = this.creatureProxy(this.caster)
      else if (name == 'targets') out[name] = this.targets.map((c) => this.creatureProxy(c))
      else if (name == 'target') out[name] = target ? this.creatureProxy(target) : null
      else if (name == 'attacker') {
        const a = this.reactionCtx?.attacker ?? null
        out[name] = a ? this.creatureProxy(a) : null
      } else if (name == 'amount') out[name] = this.reactionCtx?.amount ?? 0
      else if (name == 'moveName') out[name] = this.reactionCtx?.moveName ?? ''
      else if (name == 'statusName') out[name] = this.reactionCtx?.statusName ?? ''
      else if (name == 'power') out[name] = this.powerValue
      else if (name == 'moveType')
        out[name] = this.powerMeta?.elemType || this.move.elemType || '无属性'
      else if (name == 'ring') out[name] = this.ring
      else if (name == 'baseRing') out[name] = this.baseRing
      else if (name == 'upcast') out[name] = this.upcast
      else if (name == 'castStat') out[name] = this.move.castAbility || '无加成'
      else if (name == 'params') out[name] = this.params
      else if (name == 'vars') out[name] = this.varsProxy
      else if (name == 'env') out[name] = this.api.env
      else if (name == 'zone') out[name] = this.api.zone
      else if (name in this.params) out[name] = this.params[name]
      else if (typeof this.api[name] == 'function') out[name] = this.api[name]
      else {
        const def = (program.functions ?? []).find((f) => f.name == name)
        if (def) out[name] = (...args: unknown[]) => this.callCustomFunction(def, args)
      }
    }
    return out
  }

  private buildContext(): Record<string, unknown> {
    const self = this
    const obj: Record<string, unknown> = Object.create(null)
    const def = (key: string, getter: () => unknown): void => {
      Object.defineProperty(obj, key, { enumerable: true, configurable: true, get: getter })
    }
    def('event', () => self.currentEvent)
    def('target', () => {
      const t = self.bindingTarget
      return t ? self.creatureProxy(t) : null
    })
    def('attacker', () => {
      const a = self.reactionCtx?.attacker ?? null
      return a ? self.creatureProxy(a) : null
    })
    def('amount', () => self.reactionCtx?.amount)
    def('moveName', () => self.reactionCtx?.moveName)
    def('distance', () => self.reactionCtx?.distance)
    def('statusName', () => self.reactionCtx?.statusName)
    def('attackTags', () => [...(self.reactionCtx?.attackTags ?? [])])
    def('reason', () => self.reactionCtx?.reason)
    def('activeMoveName', () => self.reactionCtx?.activeMoveName ?? '')
    def('damageType', () => self.reactionCtx?.damageType ?? '')
    def('damageAspect', () => self.reactionCtx?.damageAspect ?? '')
    def('damageDef', () => self.reactionCtx?.damageDef ?? '')
    def('damageAttack', () => self.reactionCtx?.damageAttack ?? '')
    def('isStatusDamage', () => Boolean(self.reactionCtx?.isStatusDamage))
    def('canceled', () => self.reactionCtx?.canceled ?? false)
    def('hit', () => self.lastDamage?.hit ?? false)
    def('crit', () => self.lastDamage?.crit ?? false)
    def('dealt', () => self.lastDamage?.dealt ?? 0)
    def('rawRoll', () => self.lastDamage?.natural ?? 0)
    def('totalDamage', () => self.totalDamage)
    def('lastDamage', () => (self.lastDamage ? { ...self.lastDamage } : null))
    def('checkOk', () => self.lastCheck?.ok ?? false)
    def('checkNatural', () => self.lastCheck?.natural ?? 0)
    def('checkTotal', () => self.lastCheck?.total ?? 0)
    def('checkDC', () => self.lastCheck?.dc ?? 0)
    def('checkAdvance', () => self.lastCheck?.advance ?? 0)
    def('checkBonus', () => self.lastCheck?.bonus ?? 0)
    def('lastCheck', () => (self.lastCheck ? { ...self.lastCheck } : null))
    def('params', () => self.params)
    def('caster', () => self.creatureProxy(self.caster))
    def('aimDir', () => self.input.aimDir ?? null)
    def('aimPoint', () =>
      self.input.aimPoint ? plain({ x: self.input.aimPoint.x, y: self.input.aimPoint.y }) : null
    )
    def('aimLength', () => self.input.aimLength ?? null)
    return obj
  }

  private buildVarsProxy(): Record<string, VarValue> {
    const self = this
    const has = (prop: string | symbol): prop is string =>
      typeof prop == 'string' && (self.input.program.vars ?? []).some((v) => v.key == prop)
    return new Proxy(Object.create(null) as Record<string, VarValue>, {
      get(_t, prop) {
        if (!has(prop)) throw new ScriptError(`未声明的变量 “${String(prop)}”，请先在变量中声明`)
        return getVarValue(self.env, self.varOwner(prop), prop)
      },
      set(_t, prop, value) {
        if (!has(prop)) throw new ScriptError(`未声明的变量 “${String(prop)}”，请先在变量中声明`)
        setVarValue(self.env, self.varOwner(prop), prop, '=', value)
        return true
      },
      has(_t, prop) {
        return has(prop)
      },
      ownKeys() {
        return (self.input.program.vars ?? []).map((v) => v.key)
      },
      getOwnPropertyDescriptor(_t, prop) {
        if (!has(prop)) return undefined
        return {
          configurable: true,
          enumerable: true,
          value: getVarValue(self.env, self.varOwner(prop), prop),
          writable: true
        }
      }
    })
  }

  private varOwner(key: string): Creature {
    const def = (this.input.program.vars ?? []).find((v) => v.key == key)
    if (def?.scope == 'target') return this.currentTarget ?? this.caster
    return this.caster
  }

  private requireVar(key: string): void {
    if (!(this.input.program.vars ?? []).some((v) => v.key == key)) {
      throw new ScriptError(`未声明的变量 “${key}”，请先在变量中声明`)
    }
  }

  private noteDamageOutcome(outcome: DamageOutcome): void {
    if (outcome.linked) return
    this.damageAttempts += 1
    if (outcome.attackCanceled) this.canceledDamageAttempts += 1
  }

  private doEndTurn(): void {
    const caster = this.caster
    if (this.input.mode == 'live') {
      caster.endTurnMarked = true
      this.trace.push(`[回合] ${caster.name()}：已标记本回合立即结束（由先攻面板「下一位」推进）`)
    } else {
      this.trace.push(`[回合] ${caster.name()}：将标记本回合立即结束（推演）`)
    }
  }

  /**
   * 触发全局反应事件：遍历世界中存活生物已挂载招式（Move.auto）里声明了对应事件处理器的被动程序，
   * 以确定性种子（由父 RNG 派生）嵌套执行，并把日志/差异/溯源/掷骰按时间顺序合并回当前结果。
   */
  private fireReactions(event: EventName, ctx: ReactionContext, onlyOwner?: Creature): void {
    if (this.triggerDepth >= 8) {
      this.warnings.push(`反应事件「${event}」嵌套过深，已跳过本次触发`)
      return
    }
    const candidates: { owner: Creature; moveName: string; program: MoveProgram }[] = []
    for (const c of this.world.creatures) {
      const allowDead = event == 'onDeath' && c === ctx.target
      if (c.currentHP <= 0 && !allowDead) continue
      if (onlyOwner && c !== onlyOwner) continue
      if ((event == 'onBeforeAttack' || event == 'onDealtCrit') && ctx.attacker && c !== ctx.attacker) {
        continue
      }
      if ((event == 'onEnemyCast' || event == 'onEnterReach' || event == 'onLeaveReach') && c.code() == ctx.target.code()) continue
      for (const mv of c.moves ?? []) {
        const prog = mv.auto
        if (!prog) continue
        if (!(prog.handlers ?? []).some((h) => h.on == event)) continue
        candidates.push({ owner: c, moveName: mv.name, program: prog })
      }
    }
    if (candidates.length == 0) return
    this.triggerDepth += 1
    try {
      for (const cand of candidates) {
        const seed = Math.floor(this.rng() * 0xffffffff) >>> 0
        const res = runProgram({
          program: cand.program,
          world: this.world,
          casterCode: cand.owner.code(),
          targetCodes: [],
          params: defaultParams(cand.program),
          moveName: cand.moveName,
          powerIdx: 0,
          moveKey: `${cand.owner.code()}::${cand.moveName}`,
          seed,
          mapControl: this.input.mapControl,
          event,
          mode: this.input.mode,
          initialDepth: this.triggerDepth,
          reaction: ctx
        })
        this.logs.push(...res.logs)
        this.trace.push(...res.trace)
        this.diffs.push(...res.diffs)
        this.rolls.push(...res.rolls)
        this.warnings.push(...res.warnings)
        if (!res.ok) {
          throw new ScriptError(`反应招式「${cand.program.name}」触发失败：${res.error ?? '执行失败'}`)
        }
      }
    } finally {
      this.triggerDepth -= 1
    }
  }

  // ── 环境（天气/气候/场地/地表层数）──

  private envStore(): EnvMemory {
    return this.world.env ?? envMemory.value
  }

  private envStateOf(name: string) {
    return resolveEnvState(name)
  }

  private envLayersOf(store: EnvMemory, name: string): number {
    return getEnvLayers(store, name)
  }

  private envStoredOf(store: EnvMemory, state: { category: string }, name: string): number {
    return getEnvStored(store, state, name)
  }

  private writeEnvState(
    store: EnvMemory,
    state: { category: string },
    name: string,
    layers: number
  ): void {
    writeEnvStateToStore(store, state, name, layers)
  }

  private applyEnv(op: 'set' | 'add' | 'clear', name: string, value: number): void {
    const store = this.envStore()
    if (op == 'clear') {
      const records = [store.climateBase, store.weatherLayers, store.fieldLayers, store.surfaceLayers]
      const names = new Set<string>()
      for (const rec of records) {
        for (const key of Object.keys(rec)) if ((rec[key] ?? 0) > 0) names.add(key)
      }
      if (names.size == 0) return
      const beforeMap = new Map<string, number>()
      for (const n of names) beforeMap.set(n, this.envLayersOf(store, n))
      for (const rec of records) {
        for (const key of Object.keys(rec)) delete rec[key]
      }
      for (const [n, before] of beforeMap) {
        if (before > 0) {
          this.diffs.push({
            kind: 'env',
            owner: '环境',
            label: n,
            before: String(before),
            after: '0',
            reason: '清空环境'
          })
          this.trace.push(`[环境] ${n} ${before} → 0（清空环境）`)
        }
      }
      return
    }
    const state = this.envStateOf(name)
    const before = this.envLayersOf(store, name)
    const raw = Math.floor(Number(value) || 0)
    const next =
      op == 'set' ? Math.max(0, raw) : Math.max(0, this.envStoredOf(store, state, name) + raw)
    this.writeEnvState(store, state, name, next)
    const after = this.envLayersOf(store, name)
    if (after != before) {
      this.diffs.push({
        kind: 'env',
        owner: '环境',
        label: name,
        before: String(before),
        after: String(after),
        reason: op == 'set' ? '设置环境' : '增减环境'
      })
      this.trace.push(`[环境] ${name} ${before} → ${after}`)
    }
  }

  // ── 专注 ──

  private setConcentrate(target: Creature, active: boolean, reason = ''): void {
    const before = Boolean(target.concentrating)
    if (before === active) return
    if (active && target.grandStatus().cannotConcentrate) {
      this.trace.push(`[专注] ${target.name()} 处于无法专注状态，无法进入专注`)
      return
    }
    target.concentrating = active
    this.diffs.push({
      kind: 'concentrate',
      code: target.code(),
      owner: target.name(),
      label: '专注',
      before: before ? '专注中' : '未专注',
      after: active ? '专注中' : '未专注',
      reason: reason || (active ? '开始专注' : '结束专注')
    })
    this.trace.push(
      `[专注] ${target.name()} ${active ? '开始专注' : '结束专注'}${reason ? `（${reason}）` : ''}`
    )
    if (before && !active) {
      this.fireReactions(
        'onConcentrationEnd',
        {
          event: 'onConcentrationEnd',
          target,
          attacker: this.caster,
          reason: reason || 'voluntary',
          canceled: false,
          hpFirst: false
        },
        target
      )
    }
  }

  private doConcentrationSave(
    target: Creature,
    damage: number,
    dcOpt?: number
  ): { ok: boolean; natural: number; total: number; dc: number } {
    const dmg = Math.max(0, Math.floor(Number(damage) || 0))
    const dc =
      dcOpt !== undefined && isFinite(dcOpt) ? dcOpt : target.concentrationSaveFromDamage(dmg)
    this.currentTarget = target
    const result = this.performRoll('save', target, '专注', dc)
    if (!result.ok) {
      if (target.concentrating) this.setConcentrate(target, false, 'broken')
    } else if (target.concentrating) {
      this.trace.push(`[专注] ${target.name()} 维持专注（DC ${round2(dc)}）`)
    }
    return plain({ ok: result.ok, natural: result.natural, total: result.total, dc: result.dc })
  }

  // ── 范围几何选目标 ──

  private parseSide(raw: unknown): 'any' | 'enemy' | 'ally' | 'other' {
    if (raw === undefined || raw === null) return 'any'
    const s = toText(raw).trim().toLowerCase()
    if (s == '' || s == 'any' || s == 'all' || s == '全部' || s == '所有') return 'any'
    if (s == 'enemy' || s == '敌方' || s == '敌人' || s == '敌') return 'enemy'
    if (s == 'ally' || s == '友方' || s == '己方' || s == '队友' || s == '友') return 'ally'
    if (s == 'other' || s == '其他' || s == '其它') return 'other'
    throw new ScriptError(`未知阵营筛选 “${s}”（可用：enemy / ally / other / any）`)
  }

  private shapeTargets(drawing: MapDrawing, sideRaw: unknown): Value[] {
    const side = this.parseSide(sideRaw)
    const list: Value[] = []
    for (const c of this.world.creatures) {
      if (c.currentHP <= 0) continue
      if (side == 'enemy' && !isEnemyOf(this.caster, c)) continue
      if (side == 'ally' && !isAllyOf(this.caster, c)) continue
      if (side == 'other' && c.code() == this.caster.code()) continue
      const token = this.tokenOf(c.code())
      if (!token) continue
      if (creatureInDrawing(token, c, drawing)) list.push(creatureRef(c))
    }
    return list
  }

  private geometryTargets(shape: 'circle' | 'cone' | 'line' | 'rect', args: Value[]): Value[] {
    if (shape == 'circle') {
      if (args[2] === undefined) {
        throw new ScriptError('inCircle 用法：inCircle(中心X, 中心Y, 半径[, 阵营])')
      }
      return this.shapeTargets(
        circleDrawing(toNumber(args[0]), toNumber(args[1]), toNumber(args[2])),
        args[3]
      )
    }
    if (shape == 'cone') {
      if (args[3] === undefined) {
        throw new ScriptError('inCone 用法：inCone(顶点X, 顶点Y, 方向角度, 长度[, 夹角, 阵营])')
      }
      let angle = 45
      let side: Value | undefined = args[5]
      if (args[4] !== undefined) {
        if (typeof args[4] == 'string' && isNaN(Number(args[4]))) side = args[4]
        else angle = toNumber(args[4])
      }
      return this.shapeTargets(
        coneDrawing(
          toNumber(args[0]),
          toNumber(args[1]),
          toNumber(args[2]),
          toNumber(args[3]),
          angle
        ),
        side
      )
    }
    if (shape == 'line') {
      if (args[3] === undefined) {
        throw new ScriptError('inLine 用法：inLine(起点X, 起点Y, 方向角度, 长度[, 宽度, 阵营])')
      }
      let width = 1
      let side: Value | undefined = args[5]
      if (args[4] !== undefined) {
        if (typeof args[4] == 'string' && isNaN(Number(args[4]))) side = args[4]
        else width = toNumber(args[4])
      }
      return this.shapeTargets(
        lineDrawing(
          toNumber(args[0]),
          toNumber(args[1]),
          toNumber(args[2]),
          toNumber(args[3]),
          width
        ),
        side
      )
    }
    if (args[3] === undefined) {
      throw new ScriptError('inRect 用法：inRect(角X1, 角Y1, 角X2, 角Y2[, 阵营])')
    }
    return this.shapeTargets(
      rectDrawing(toNumber(args[0]), toNumber(args[1]), toNumber(args[2]), toNumber(args[3])),
      args[4]
    )
  }

  private tokenAngle(a: Creature, b: Creature): number {
    const ta = this.tokenOf(a.code())
    const tb = this.tokenOf(b.code())
    if (!ta || !tb) throw new ScriptError('angleTo 需要双方都在地图上有棋子')
    let deg = (Math.atan2(tb.y - ta.y, tb.x - ta.x) * 180) / Math.PI
    if (deg < 0) deg += 360
    return Math.round(deg * 100) / 100
  }

  private tokenDistance(a: Creature, b: Creature): number {
    const ta = this.tokenOfCreature(a.code())
    const tb = this.tokenOfCreature(b.code())
    if (!ta || !tb) throw new ScriptError('distance 需要双方都在地图上有棋子')
    return Math.round(this.reachDistance(ta, a, tb, b) * 100) / 100
  }

  /** 反应修正原语（preventDamage / modifyDamage / redirectDamage / hpFloor / hpFirst / attackAdv / attackDis） */
  private applyReact(op: string, args: Value[]): void {
    const ctx = this.reactionCtx
    if (
      !ctx ||
      (ctx.event != 'onBeforeAttack' &&
        ctx.event != 'onAttacked' &&
        ctx.event != 'onDamageIncoming')
    ) {
      throw new ScriptError(
        '反应修正（preventDamage / modifyDamage / redirectDamage / hpFloor / hpFirst / attackAdv / attackDis）只能在「即将发起攻击 / 即将被攻击 / 即将受到伤害」事件中使用'
      )
    }
    const owner = this.caster.name()
    if (op == 'prevent') {
      ctx.canceled = true
      this.trace.push(`[反应] ${owner} 取消了本次${ctx.event == 'onDamageIncoming' ? '伤害' : '攻击'}`)
    } else if (op == 'attackAdv') {
      if (ctx.event != 'onBeforeAttack' && ctx.event != 'onAttacked') {
        throw new ScriptError('本次攻击优势（attackAdv）只能在「即将发起攻击 / 即将被攻击」事件中使用（掷骰前）')
      }
      const layers = Math.max(0, Math.round(toNumber(args[0] ?? 1)))
      if (layers > 0) {
        ctx.attackAdv = Math.min(20, (ctx.attackAdv ?? 0) + layers)
        this.trace.push(`[反应] ${owner}：本次攻击掷骰获得优势 ${layers} 层`)
      }
    } else if (op == 'attackDis') {
      if (ctx.event != 'onBeforeAttack' && ctx.event != 'onAttacked') {
        throw new ScriptError('本次攻击劣势（attackDis）只能在「即将发起攻击 / 即将被攻击」事件中使用（掷骰前）')
      }
      const layers = Math.max(0, Math.round(toNumber(args[0] ?? 1)))
      if (layers > 0) {
        ctx.attackDis = Math.min(20, (ctx.attackDis ?? 0) + layers)
        this.trace.push(`[反应] ${owner}：本次攻击掷骰获得劣势 ${layers} 层`)
      }
    } else if (op == 'ignoreDis') {
      if (ctx.event != 'onBeforeAttack' && ctx.event != 'onAttacked') {
        throw new ScriptError('免疫本次攻击劣势（ignoreDis）只能在「即将发起攻击 / 即将被攻击」事件中使用（掷骰前）')
      }
      if (!ctx.ignoreDis) {
        ctx.ignoreDis = true
        this.trace.push(`[反应] ${owner}：本次攻击免疫所有劣势`)
      }
    } else if (op == 'attackModifier') {
      if (ctx.event != 'onBeforeAttack' && ctx.event != 'onAttacked') {
        throw new ScriptError('本次攻击伤害修正（attackModifier）只能在「即将发起攻击 / 即将被攻击」事件中使用（掷骰前）')
      }
      const delta = toNumber(args[0] ?? 0)
      if (delta !== 0) {
        ctx.attackModifier = (ctx.attackModifier ?? 0) + delta
        this.trace.push(`[反应] ${owner}：本次攻击伤害修正 ${delta >= 0 ? '+' : ''}${round2(delta)}`)
      }
    } else if (op == 'modify') {
      const delta = toNumber(args[0])
      const before = ctx.amount ?? 0
      ctx.amount = Math.max(0, Math.round((before + delta) * 100) / 100)
      this.trace.push(
        `[反应] ${owner} 调整伤害量：${round2(before)} ${delta >= 0 ? '+' : ''}${round2(delta)} → ${round2(ctx.amount)}`
      )
    } else if (op == 'redirect') {
      const c = this.requireCreature(args[0])
      if (c === ctx.target) throw new ScriptError('不能把伤害转移给目标自己')
      ctx.redirectTo = c
      this.trace.push(`[反应] ${owner} 将伤害转移给 ${c.name()}`)
    } else if (op == 'hpFloor') {
      const v = Math.max(0, Math.floor(toNumber(args[0])))
      ctx.hpFloor = v
      this.trace.push(`[反应] ${owner} 设定 HP 下限为 ${v}`)
    } else if (op == 'hpFirst') {
      ctx.hpFirst = true
      this.trace.push(`[反应] ${owner} 使伤害优先扣除 HP`)
    }
  }

  private cleanupCastVars(): void {
    for (const def of this.input.program.vars ?? []) {
      if (def.lifetime != 'cast') continue
      if (def.scope == 'battle') {
        delete this.world.battleVars[def.key]
      } else if (def.scope == 'move') {
        const s = this.world.moveVars[this.input.moveKey]
        if (s) delete s[def.key]
      } else {
        for (const c of [this.caster, ...this.targets]) {
          if (c.vars) delete c.vars[def.key]
        }
      }
    }
  }

  // ── 脚本可见的 api 对象 ──

  private resolveApiTarget(target: unknown): Creature {
    if (typeof target == 'string') {
      const c = this.world.creatures.find((x) => x.code() == target)
      if (!c) throw new ScriptError(`生物不存在：${target}`)
      return c
    }
    if (target && typeof target == 'object') {
      const c = this.proxyMap.get(target)
      if (c) return c
    }
    throw new ScriptError('api 的目标参数应为生物对象（如 target / caster / t）或其代码')
  }

  private creatureProxy(c: Creature): Record<string, unknown> {
    const cached = this.proxyCache.get(c.code())
    if (cached) return cached
    const proxy: Record<string, unknown> = Object.create(null)
    // 动态属性：脚本里调用 api 修改状态后再次读取能拿到最新值
    const def = (key: string, getter: () => unknown): void => {
      Object.defineProperty(proxy, key, { enumerable: true, configurable: true, get: getter })
    }
    def('code', () => c.code())
    def('name', () => c.name())
    def('hp', () => c.currentHP)
    def('currentHP', () => c.currentHP)
    def('tempHP', () => c.tempHP)
    def('maxHp', () => c.maxHP())
    def('maxHP', () => c.maxHP())
    def('pp', () => c.currentPP)
    def('currentPP', () => c.currentPP)
    def('maxPP', () => c.maxPP())
    def('lv', () => c.battleLv())
    def('raceLevel', () =>
      Math.floor(
        c.contributingRaces().reduce((sum, r) => sum + (r.type == '种族' ? Number(r.lv) || 0 : 0), 0)
      )
    )
    def('faction', () => c.faction)
    def('species', () => c.profile?.species ?? '')
    def('gender', () => c.profile?.gender ?? '')
    def('size', () => c.sizeAbility?.size ?? 1)
    def('weight', () => Number(c.sizeAbility?.weight) || 0)
    def('totalWeight', () => c.totalWeight())
    def('concentrating', () => Boolean(c.concentrating))
    def('dead', () => c.currentHP <= 0)
    def('types', () => damageTypeList.filter((t) => c.typeStab(t) > 0))
    def('statuses', () =>
      (c.status?.status ?? [])
        .filter((s) => s.stack > 0)
        .map((s) =>
          plain({
            name: s.name,
            stacks: s.stack,
            tags: s.tags ? [...s.tags] : [],
            source: s.source ? { ...s.source } : undefined
          })
        )
    )
    def('moves', () => (c.moves ?? []).map((m) => m.name))
    def('preparedMoves', () =>
      (c.moves ?? [])
        .filter((m) => m.inMemory == '是')
        .map((m) =>
          plain({
            name: m.name,
            ring: m.ring,
            elemType: m.elemType,
            granted: Boolean(m.granted),
            grantedBy: m.grantedBy ?? ''
          })
        )
    )
    def('recentMoves', () =>
      (c.recentMovesList ?? []).map((r) => plain({ name: r.name, ring: r.ring }))
    )
    def('hpRatio', () => (c.maxHP() > 0 ? c.currentHP / c.maxHP() : 0))
    def('x', () => this.tokenOfCreature(c.code())?.x)
    def('y', () => this.tokenOfCreature(c.code())?.y)
    def('elevation', () => this.tokenElevation(this.tokenOfCreature(c.code())))
    def('opportunity', () => Boolean(c.opportunityMark))
    def('action', () => c.action ?? 0)
    def('currentAction', () => c.currentAction ?? 0)
    def('bonusAction', () => c.bonusAction ?? 0)
    def('currentBonusAction', () => c.currentBonusAction ?? 0)
    def('reaction', () => c.reaction ?? 0)
    def('currentReaction', () => c.currentReaction ?? 0)
    def('mov', () => c.sizeAbility?.mov ?? 0)
    def('currentMov', () => c.currentMov ?? 0)
    const methods: Record<string, unknown> = {
      var: (key: unknown) => {
        const k = toText(key)
        this.requireVar(k)
        return getVarValue(this.env, c, k)
      },
      status: (name: unknown) => c.status.stackOfStatus(toText(name)),
      hasStatus: (name: unknown) => c.status.stackOfStatus(toText(name)) > 0,
      hasStatusFrom: (name: unknown, moveOrCaster: unknown) => {
        const s = c.status.findStatus(toText(name))
        if (!s || s.stack <= 0 || !s.source) return false
        const k = toText(moveOrCaster)
        return s.source.moveName == k || s.source.casterCode == k
      },
      statusMdf: (name: unknown) => Number(c.statusMdfMap?.[toText(name)]) || 0,
      hasType: (elem: unknown) => c.typeStab(toText(elem)) > 0,
      stab: (elem: unknown) => c.typeStab(toText(elem)) + (Number(c.stabMods?.[toText(elem)]) || 0),
      ability: (name: unknown) => {
        const idx = ['力量', '敏捷', '体质', '智力', '感知', '魅力'].indexOf(toText(name))
        if (idx < 0) return 0
        return Number(c.abilityBase.get(idx) + c.abilityBaseD.get(idx)) || 0
      },
      typeMdf: (elem: unknown) => c.typeMdf(toText(elem)),
      hasMove: (name: unknown) => Boolean(c.getMove(toText(name))),
      isPrepared: (name: unknown) => c.getMove(toText(name))?.inMemory == '是',
      attr: (name: unknown) => c.getAttributeByName(toText(name)),
      mod: (name: unknown) => c.getModifierByName(toText(name)),
      save: (name: unknown) => c.skillSave(toText(name)),
      check: (name: unknown) => c.skillMod(toText(name)),
      saveAdvance: (name: unknown) => c.skillSaveAdvanceWithStatus(toText(name)),
      checkAdvance: (name: unknown) => c.skillCheckAdvanceWithStatus(toText(name)),
      level: (name: unknown) => getLevelValue(c, toText(name)),
      acc: () => c.accuracy(),
      eva: () => c.evasion(),
      maxAction: () => c.maxAction(),
      maxBonusAction: () => c.maxBonusAction(),
      maxReaction: () => c.maxReaction(),
      maxMov: () => c.maxMov()
    }
    for (const key of Object.keys(methods)) {
      Object.defineProperty(proxy, key, {
        enumerable: true,
        configurable: true,
        value: methods[key]
      })
    }
    this.proxyCache.set(c.code(), proxy)
    this.proxyMap.set(proxy, c)
    return proxy
  }

  private toJsValue(v: Value): unknown {
    if (isCreatureRef(v)) {
      const c = this.resolveRef(v)
      return this.creatureProxy(c)
    }
    if (Array.isArray(v)) return v.map((x) => this.toJsValue(x))
    return v
  }

  private fromJsValue(v: unknown): Value {
    if (v === undefined || v === null) return undefined
    if (typeof v == 'number' || typeof v == 'string' || typeof v == 'boolean') return v
    if (v && typeof v == 'object') {
      const c = this.proxyMap.get(v)
      if (c) return creatureRef(c)
    }
    if (Array.isArray(v)) return v.map((x) => this.fromJsValue(x)) as Value
    return String(v)
  }

  private buildApi(): Record<string, unknown> {
    return Object.assign(Object.create(null) as Record<string, unknown>, {
      ring: this.ring,
      baseRing: this.baseRing,
      upcast: this.upcast,
      params: this.params,
      vars: this.varsProxy,
      maxRing: () => this.caster.maxRing(),
      moveDC: () => this.defaultDC(),
      log: (...parts: unknown[]) => {
        this.logs.push(parts.map((p) => (typeof p == 'string' ? p : String(p ?? ''))).join(' '))
      },
      warn: (text: unknown) => {
        this.warnings.push(String(text ?? ''))
      },
      hint: (text: unknown) => {
        const msg = String(text ?? '').trim()
        if (msg) this.warnings.push(`[提示] ${msg}`)
      },
      damage: (target: unknown, amount: unknown, opts?: unknown) => {
        const c = this.resolveApiTarget(target)
        const o = (opts && typeof opts == 'object' ? opts : {}) as Record<string, unknown>
        const pick = (...keys: string[]): unknown => {
          for (const k of keys) if (o[k] !== undefined) return o[k]
          return undefined
        }
        const num = (...keys: string[]): number | undefined => {
          const v = pick(...keys)
          return v === undefined ? undefined : Number(v)
        }
        const bool = (...keys: string[]): boolean | undefined => {
          const v = pick(...keys)
          return v === undefined ? undefined : Boolean(v)
        }
        const str = (...keys: string[]): string | undefined => {
          const v = pick(...keys)
          return v === undefined || v === null ? undefined : String(v)
        }
        const options: DamageOptions = {
          type: str('type'),
          def: str('def'),
          attack: str('attack'),
          aspect: str('aspect'),
          mod: str('mod'),
          shieldRatio: num('shieldRatio', '护盾伤害比'),
          adv: num('adv', '优势'),
          dis: num('dis', '劣势'),
          modifier: num('modifier', '伤害修正'),
          critThreshold: num('critThreshold', '暴击阈值'),
          canCrit: bool('canCrit', '可暴击'),
          noFumble: bool('noFumble', '无视大失败'),
          ignoreMissPenalty: bool('ignoreMissPenalty', '命中减值无效'),
          linked: bool('linked', '附伤'),
          noAttackRoll: bool('noAttackRoll', '无需攻击掷骰'),
          hpFirst: bool('hpFirst', '优先扣血'),
          hpFloor: num('hpFloor', 'HP下限'),
          tags: Array.isArray(pick('tags', '标签'))
            ? (pick('tags', '标签') as unknown[]).map((t) => String(t ?? '').trim()).filter(Boolean)
            : undefined,
          naturalFloor: num('naturalFloor', '自然值保底'),
          naturalBonus: num('naturalBonus', '自然值加值'),
          critRollBonus: num('critRollBonus', '暴击掷骰加值'),
          noPreAttackReactions: bool('noPreAttackReactions', '屏蔽受击前反应')
        }
        let dmgAmount = toNumber(amount)
        this.currentTarget = c
        // 临时升环默认效应：首次伤害威力 +10（招式可传 upcastBonus: false 关闭并自定义升环效应）
        if (!options.linked && this.upcastPending) {
          const flag = bool('upcastBonus', '升环加成')
          this.upcastPending = false
          if (flag === undefined || flag) {
            const before = dmgAmount
            dmgAmount = dmgAmount + 10
            this.trace.push(
              `[升环] 临时升环 +${this.upcast}：首次伤害威力 +10（${round2(before)} → ${round2(dmgAmount)}）`
            )
          }
        }
        const outcome = kernelDamage(this.env, c, dmgAmount, options)
        this.noteDamageOutcome(outcome)
        this.totalDamage += outcome.damage
        if (!outcome.linked) {
          // 附伤不覆盖主攻击的 crit/hit/dealt/rawRoll，也不触发事件（同属一个攻击掷骰）
          this.lastDamage = {
            crit: outcome.crit,
            hit: outcome.hit,
            dealt: outcome.damage,
            natural: outcome.natural
          }
          this.dispatch('afterDamage', c)
          if (outcome.hit) this.dispatch('onHit', c)
          if (outcome.crit) this.dispatch('onCrit', c)
          if (!outcome.hit) this.dispatch('onMiss', c)
        }
        return plain({
          damage: outcome.damage,
          crit: outcome.crit,
          hit: outcome.hit,
          natural: outcome.natural,
          rawRoll: outcome.natural,
          rollPct: outcome.rollPct,
          modifier: outcome.modifier,
          effectiveness: outcome.effectiveness,
          shieldAbsorbed: outcome.shieldAbsorbed,
          linked: outcome.linked,
          prevented: outcome.prevented,
          redirected: outcome.redirected,
          attackCanceled: outcome.attackCanceled,
          tags: outcome.tags ?? []
        })
      },
      save: (target: unknown, skill: unknown, opts?: unknown) => {
        const c = this.resolveApiTarget(target)
        const o = (opts && typeof opts == 'object' ? opts : {}) as Record<string, unknown>
        const res = this.performRoll(
          'save',
          c,
          String(skill ?? ''),
          o.dc !== undefined ? Number(o.dc) : undefined,
          o.adv !== undefined ? Number(o.adv) : undefined,
          o.dis !== undefined ? Number(o.dis) : undefined
        )
        return plain({ ok: res.ok, natural: res.natural, total: res.total, dc: res.dc, advance: res.advance })
      },
      check: (target: unknown, skill: unknown, opts?: unknown) => {
        const c = this.resolveApiTarget(target)
        const o = (opts && typeof opts == 'object' ? opts : {}) as Record<string, unknown>
        const res = this.performRoll(
          'check',
          c,
          String(skill ?? ''),
          o.dc !== undefined ? Number(o.dc) : undefined,
          o.adv !== undefined ? Number(o.adv) : undefined,
          o.dis !== undefined ? Number(o.dis) : undefined
        )
        return plain({ ok: res.ok, natural: res.natural, total: res.total, dc: res.dc, advance: res.advance })
      },
      heal: (target: unknown, amount: unknown, opts?: unknown) => {
        const c = this.resolveApiTarget(target)
        this.currentTarget = c
        return kernelHeal(this.env, c, toNumber(amount), healOptionsFromJs(opts))
      },
      shield: (target: unknown, amount: unknown, stackOrOpts?: unknown) => {
        const c = this.resolveApiTarget(target)
        this.currentTarget = c
        if (stackOrOpts && typeof stackOrOpts == 'object') {
          const o = stackOrOpts as Record<string, unknown>
          const opts: ShieldOptions = {
            stack: o.stack !== undefined ? Boolean(o.stack) : undefined,
            power: o.power !== undefined ? Boolean(o.power) : undefined,
            type: o.type !== undefined ? String(o.type) : undefined,
            aspect: o.aspect !== undefined ? String(o.aspect) : undefined,
            attack: o.attack !== undefined ? String(o.attack) : undefined,
            mod: o.mod !== undefined ? String(o.mod) : undefined,
            modifier: o.modifier !== undefined ? Number(o.modifier) : undefined
          }
          return kernelShield(this.env, c, toNumber(amount), opts)
        }
        return kernelShield(this.env, c, toNumber(amount), Boolean(stackOrOpts))
      },
      removeShield: (target: unknown, amount?: unknown) => {
        const c = this.resolveApiTarget(target)
        this.currentTarget = c
        return kernelRemoveShield(
          this.env,
          c,
          amount === undefined ? undefined : toNumber(amount)
        )
      },
      status: (target: unknown, name: unknown, stacks?: unknown, opts?: unknown) => {
        const c = this.resolveApiTarget(target)
        this.currentTarget = c
        let source: StatusSource | undefined
        if (opts && typeof opts == 'object') {
          const o = opts as Record<string, unknown>
          if (o.source && typeof o.source == 'object') {
            const so = o.source as Record<string, unknown>
            source = {
              casterCode: so.casterCode !== undefined ? String(so.casterCode) : undefined,
              moveName: so.moveName !== undefined ? String(so.moveName) : undefined,
              ring: so.ring !== undefined ? Number(so.ring) : undefined
            }
          }
        }
        const result = kernelStatus(
          this.env,
          c,
          String(name ?? ''),
          stacks === undefined ? undefined : toNumber(stacks),
          source ? { source } : undefined
        )
        return result.after
      },
      statusDamage: (target: unknown, power: unknown, opts?: unknown) => {
        const c = this.resolveApiTarget(target)
        this.currentTarget = c
        const o = (opts && typeof opts == 'object' ? opts : {}) as Record<string, unknown>
        const sdOpts: StatusDamageOptions = {
          type: o.type !== undefined ? String(o.type) : undefined,
          def: o.def !== undefined ? String(o.def) : undefined,
          aspect: o.aspect !== undefined ? String(o.aspect) : undefined,
          modifier: o.modifier !== undefined ? Number(o.modifier) : undefined,
          hpFirst: o.hpFirst !== undefined ? Boolean(o.hpFirst) : undefined,
          hpFloor: o.hpFloor !== undefined ? Number(o.hpFloor) : undefined
        }
        return kernelStatusDamage(this.env, c, toNumber(power), sdOpts)
      },
      tickStatus: (target: unknown, name: unknown, opts?: unknown) => {
        const c = this.resolveApiTarget(target)
        this.currentTarget = c
        const o = (opts && typeof opts == 'object' ? opts : {}) as Record<string, unknown>
        return kernelTickStatus(this.env, c, String(name ?? ''), {
          modifier: o.modifier !== undefined ? Number(o.modifier) : undefined
        })
      },
      statusConvertCheck: (target: unknown, from: unknown, to?: unknown, opts?: unknown) => {
        const c = this.resolveApiTarget(target)
        this.currentTarget = c
        const fromName = String(from ?? '').trim()
        const curStacks = c.status.stackOfStatus(fromName)
        if (curStacks <= 0) return plain({ ok: true, converted: false, natural: 0, total: 0, dc: 0 })
        const tpl = getStatus(fromName)
        if (!tpl) throw new ScriptError(`未知状态 “${fromName}”`)
        const o = (opts && typeof opts == 'object' ? opts : {}) as Record<string, unknown>
        const toName = (to !== undefined && to !== null && String(to).trim() ? String(to).trim() : tpl.parentName).trim()
        if (!toName) throw new ScriptError(`状态「${fromName}」没有默认的进阶持续型状态，请显式传入目标状态名`)
        const skill = o.skill !== undefined ? String(o.skill) : tpl.parentSave || '体质'
        const dc = o.dc !== undefined ? Number(o.dc) : curStacks + 15
        const res = this.performRoll('save', c, skill, dc, o.adv !== undefined ? Number(o.adv) : undefined, o.dis !== undefined ? Number(o.dis) : undefined)
        if (!res.ok) {
          kernelRemoveStatus(this.env, c, fromName)
          const toTpl = getStatus(toName)
          const toStacks =
            o.stacks !== undefined
              ? Number(o.stacks)
              : toTpl && toTpl.stack > 0
                ? undefined
                : 1
          kernelStatus(this.env, c, toName, toStacks)
          this.trace.push(`[状态转化] ${c.name()}：${fromName}（${curStacks}层）转化为「${toName}」`)
          return plain({ ok: false, converted: true, natural: res.natural, total: res.total, dc: res.dc })
        }
        return plain({ ok: true, converted: false, natural: res.natural, total: res.total, dc: res.dc })
      },
      statusMdfMod: (target: unknown, statusName: unknown, delta: unknown) => {
        const c = this.resolveApiTarget(target)
        return kernelStatusMdfMod(this.env, c, String(statusName ?? ''), toNumber(delta)).after
      },
      removeStatusBySource: (target: unknown, filter: unknown, stacks?: unknown) => {
        const c = this.resolveApiTarget(target)
        this.currentTarget = c
        const o = (filter && typeof filter == 'object' ? filter : {}) as Record<string, unknown>
        return kernelRemoveStatusBySource(
          this.env,
          c,
          {
            name: o.name !== undefined ? String(o.name) : undefined,
            caster: o.caster !== undefined ? String(o.caster) : undefined,
            move: o.move !== undefined ? String(o.move) : undefined,
            ring: o.ring !== undefined ? Number(o.ring) : undefined
          },
          stacks === undefined ? undefined : toNumber(stacks)
        )
      },
      removeStatusByTag: (target: unknown, tag: unknown) => {
        const c = this.resolveApiTarget(target)
        this.currentTarget = c
        return kernelRemoveStatusByTag(this.env, c, String(tag ?? ''))
      },
      restore: (target: unknown, tier: unknown) => {
        const c = this.resolveApiTarget(target)
        this.currentTarget = c
        const t = typeof tier == 'number' ? tier : String(tier ?? '次级')
        return kernelRestore(this.env, c, t)
      },
      restoreableStatuses: (target: unknown, tier: unknown) => {
        const c = this.resolveApiTarget(target)
        const t = typeof tier == 'number' ? tier : String(tier ?? '次级')
        return getRestoreableStatuses(c, t).map((x) => plain(x))
      },
      grapple: (target: unknown, by?: unknown) => {
        const c = this.resolveApiTarget(target)
        const grappler = by === undefined || by === null ? this.caster : this.resolveApiTarget(by)
        this.currentTarget = c
        return kernelGrapple(this.env, c, grappler).after
      },
      releaseGrapple: (target: unknown) => {
        const c = this.resolveApiTarget(target)
        this.currentTarget = c
        return kernelReleaseGrapple(this.env, c)
      },
      grappledBy: (target: unknown) => {
        const c = this.resolveApiTarget(target)
        const s = c.status.findStatus('擒抱')
        const code = s?.stack && s.source?.casterCode ? s.source.casterCode : ''
        if (!code) return null
        const found = this.world.creatures.find((x) => x.code() == code)
        return found ? this.creatureProxy(found) : null
      },
      removeStatus: (target: unknown, name?: unknown, stacks?: unknown) => {
        const c = this.resolveApiTarget(target)
        this.currentTarget = c
        return kernelRemoveStatus(
          this.env,
          c,
          name === undefined ? undefined : String(name),
          stacks === undefined ? undefined : toNumber(stacks)
        )
      },
      cleanse: (target: unknown) => {
        const c = this.resolveApiTarget(target)
        this.currentTarget = c
        return kernelRemoveStatus(this.env, c)
      },
      resource: (target: unknown, res: unknown, delta: unknown) => {
        const c = this.resolveApiTarget(target)
        this.currentTarget = c
        kernelResource(this.env, c, String(res ?? ''), toNumber(delta))
      },
      grantMove: (target: unknown, opts: unknown) => {
        const c = this.resolveApiTarget(target)
        const o = (opts && typeof opts == 'object' ? opts : {}) as Record<string, unknown>
        return kernelGrantMove(this.env, c, {
          name: String(o.name ?? ''),
          ring: o.ring !== undefined ? Number(o.ring) : undefined,
          power: o.power !== undefined ? Number(o.power) : undefined,
          elemType: o.elemType !== undefined ? String(o.elemType) : undefined,
          psType: o.psType !== undefined ? String(o.psType) : undefined,
          costPP: o.costPP !== undefined ? Number(o.costPP) : undefined,
          cooldown: o.cooldown !== undefined ? Number(o.cooldown) : undefined,
          maxCharge: o.maxCharge !== undefined ? Number(o.maxCharge) : undefined,
          chargeAt: o.chargeAt !== undefined ? String(o.chargeAt) : undefined,
          program: o.program as MoveProgram | undefined,
          replace: o.replace !== undefined ? Boolean(o.replace) : undefined
        })
      },
      revokeMove: (target: unknown, nameOrFilter: unknown) => {
        const c = this.resolveApiTarget(target)
        if (typeof nameOrFilter == 'string') return kernelRevokeMove(this.env, c, nameOrFilter)
        const o = (nameOrFilter && typeof nameOrFilter == 'object' ? nameOrFilter : {}) as Record<string, unknown>
        return kernelRevokeMove(this.env, c, {
          name: o.name !== undefined ? String(o.name) : undefined,
          grantedBy: o.grantedBy !== undefined ? String(o.grantedBy) : undefined
        })
      },
      restrictMoves: (target: unknown, opts: unknown) => {
        const c = this.resolveApiTarget(target)
        const o = (opts && typeof opts == 'object' ? opts : {}) as Record<string, unknown>
        kernelRestrictMoves(this.env, c, {
          allow: Array.isArray(o.allow) ? o.allow.map((x) => String(x)) : undefined,
          deny: o.deny == 'all' ? 'all' : Array.isArray(o.deny) ? o.deny.map((x) => String(x)) : undefined,
          reason: o.reason !== undefined ? String(o.reason) : undefined,
          turns: o.turns !== undefined ? Number(o.turns) : undefined
        })
      },
      clearMoveRestriction: (target: unknown) => {
        const c = this.resolveApiTarget(target)
        kernelClearMoveRestriction(this.env, c)
      },
      zone: Object.assign(Object.create(null) as Record<string, unknown>, {
        create: (opts: unknown) => {
          const o = (opts && typeof opts == 'object' ? opts : {}) as Record<string, unknown>
          const name = String(o.name ?? '').trim() || this.input.program.name
          const owner =
            o.owner !== undefined && o.owner !== null
              ? this.resolveApiTarget(o.owner)
              : this.caster
          const radius = Math.max(0, Number(o.radius) || 0)
          const list = (this.world.zones ??= [])
          if (o.maxPerOwner !== undefined) {
            const cap = Math.max(1, Math.floor(Number(o.maxPerOwner) || 1))
            const owned = list.filter((z) => z.ownerCode == owner.code() && z.name == name)
            while (owned.length >= cap) {
              const oldest = owned.shift()!
              const idx = list.indexOf(oldest)
              if (idx >= 0) list.splice(idx, 1)
            }
          }
          let x: number | undefined
          let y: number | undefined
          let followCode: string | undefined
          if (o.center && typeof o.center == 'object') {
            const proxied = this.proxyMap.get(o.center as object)
            if (proxied) {
              followCode = proxied.code()
            } else {
              const co = o.center as Record<string, unknown>
              if (co.x !== undefined) x = Number(co.x) || 0
              if (co.y !== undefined) y = Number(co.y) || 0
            }
          } else if (typeof o.center == 'string') {
            followCode = this.resolveApiTarget(o.center).code()
          }
          const rec: ZoneEntity = {
            id: `zone-${this.input.seed}-${list.length + 1}`,
            name,
            ownerCode: owner.code(),
            moveName: this.input.moveName || this.input.program.name,
            x,
            y,
            followCode,
            radius,
            remaining:
              o.rounds !== undefined
                ? Math.max(0, Math.floor(Number(o.rounds) || 0))
                : o.remaining !== undefined
                  ? Math.max(0, Math.floor(Number(o.remaining) || 0))
                  : undefined,
            data: o.data && typeof o.data == 'object' ? { ...(o.data as Record<string, unknown>) } : undefined
          }
          list.push(rec)
          this.trace.push(`[区域] 创建「${name}」（半径 ${radius}m，来源：${owner.name()}）`)
          return plain(rec)
        },
        list: (filter?: unknown) => {
          const list = this.world.zones ?? []
          const f = (filter && typeof filter == 'object' ? filter : {}) as Record<string, unknown>
          const ownerCode =
            f.owner !== undefined && f.owner !== null
              ? this.resolveApiTarget(f.owner).code()
              : undefined
          const name = f.name !== undefined ? String(f.name) : undefined
          return list
            .filter((z) => (!ownerCode || z.ownerCode == ownerCode) && (!name || z.name == name))
            .map((z) => plain(z))
        },
        get: (idOrName: unknown) => {
          const key = String(idOrName ?? '')
          const found = (this.world.zones ?? []).find((z) => z.id == key || z.name == key)
          return found ? plain(found) : null
        },
        remove: (idOrName: unknown, filter?: unknown) => {
          const key = String(idOrName ?? '')
          const list = this.world.zones
          if (!list || list.length == 0) return 0
          const f = (filter && typeof filter == 'object' ? filter : {}) as Record<string, unknown>
          const ownerCode =
            f.owner !== undefined && f.owner !== null
              ? this.resolveApiTarget(f.owner).code()
              : undefined
          let removed = 0
          for (let i = list.length - 1; i >= 0; i--) {
            const z = list[i]
            if ((z.id == key || z.name == key) && (!ownerCode || z.ownerCode == ownerCode)) {
              list.splice(i, 1)
              removed++
            }
          }
          if (removed > 0) this.trace.push(`[区域] 移除「${key}」×${removed}`)
          return removed
        },
        inZone: (target: unknown, idOrName: unknown) => {
          const c = this.resolveApiTarget(target)
          const key = String(idOrName ?? '')
          const matches = (this.world.zones ?? []).filter(
            (item) => item.id == key || item.name == key
          )
          if (matches.length == 0) return false
          const tTok = this.tokenOfCreature(c.code())
          if (!tTok) return false
          return matches.some((z) => {
            let cx = z.x ?? 0
            let cy = z.y ?? 0
            if (z.followCode) {
              const fTok = this.tokenOfCreature(z.followCode)
              if (!fTok) return false
              cx = fTok.x
              cy = fTok.y
            }
            return Math.hypot(tTok.x - cx, tTok.y - cy) <= z.radius + 1e-6
          })
        },
        creaturesIn: (idOrName: unknown, side?: unknown) => {
          const key = String(idOrName ?? '')
          const matches = (this.world.zones ?? []).filter(
            (item) => item.id == key || item.name == key
          )
          if (matches.length == 0) return []
          const centers: { x: number; y: number; r: number }[] = []
          for (const z of matches) {
            if (z.followCode) {
              const fTok = this.tokenOfCreature(z.followCode)
              if (!fTok) continue
              centers.push({ x: fTok.x, y: fTok.y, r: z.radius })
            } else {
              centers.push({ x: z.x ?? 0, y: z.y ?? 0, r: z.radius })
            }
          }
          if (centers.length == 0) return []
          const sideStr = this.parseSide(side)
          return this.world.creatures
            .filter((c) => {
              if (c.currentHP <= 0) return false
              if (sideStr == 'enemy' && !isEnemyOf(this.caster, c)) return false
              if (sideStr == 'ally' && !isAllyOf(this.caster, c)) return false
              if (sideStr == 'other' && c.code() == this.caster.code()) return false
              const tok = this.tokenOfCreature(c.code())
              return Boolean(
                tok && centers.some((ct) => Math.hypot(tok.x - ct.x, tok.y - ct.y) <= ct.r + 1e-6)
              )
            })
            .map((c) => this.creatureProxy(c))
        }
      }),
      setCooldown: (target: unknown, moveName: unknown, turns: unknown) => {
        const c = this.resolveApiTarget(target)
        return kernelSetCooldown(this.env, c, String(moveName ?? ''), toNumber(turns)).after
      },
      addCooldown: (target: unknown, moveName: unknown, delta: unknown) => {
        const c = this.resolveApiTarget(target)
        return kernelAddCooldown(this.env, c, String(moveName ?? ''), toNumber(delta)).after
      },
      setCharge: (target: unknown, moveName: unknown, value: unknown) => {
        const c = this.resolveApiTarget(target)
        return kernelSetCharge(this.env, c, String(moveName ?? ''), toNumber(value)).after
      },
      addCharge: (target: unknown, moveName: unknown, delta: unknown) => {
        const c = this.resolveApiTarget(target)
        return kernelAddCharge(this.env, c, String(moveName ?? ''), toNumber(delta)).after
      },
      setType: (target: unknown, types: unknown) => {
        const c = this.resolveApiTarget(target)
        const list = Array.isArray(types) ? types.map((x) => String(x ?? '')) : [String(types ?? '')]
        kernelSetType(this.env, c, list)
      },
      addType: (target: unknown, elem: unknown) => {
        const c = this.resolveApiTarget(target)
        kernelAddType(this.env, c, String(elem ?? ''))
      },
      nextAttackMod: (target: unknown, opts: unknown) => {
        const c = this.resolveApiTarget(target)
        const o = (opts && typeof opts == 'object' ? opts : {}) as Record<string, unknown>
        const list = (c.nextAttackMods ??= [])
        list.push({
          adv: o.adv !== undefined ? Number(o.adv) : undefined,
          dis: o.dis !== undefined ? Number(o.dis) : undefined,
          ignoreDis: o.ignoreDis !== undefined ? Boolean(o.ignoreDis) : undefined,
          modifier: o.modifier !== undefined ? Number(o.modifier) : undefined,
          naturalFloor: o.naturalFloor !== undefined ? Number(o.naturalFloor) : undefined,
          naturalBonus: o.naturalBonus !== undefined ? Number(o.naturalBonus) : undefined,
          critThreshold: o.critThreshold !== undefined ? Number(o.critThreshold) : undefined,
          critRollBonus: o.critRollBonus !== undefined ? Number(o.critRollBonus) : undefined,
          noFumble: o.noFumble !== undefined ? Boolean(o.noFumble) : undefined,
          ignoreMissPenalty: o.ignoreMissPenalty !== undefined ? Boolean(o.ignoreMissPenalty) : undefined,
          noPreAttackReactions:
            o.noPreAttackReactions !== undefined ? Boolean(o.noPreAttackReactions) : undefined,
          tags: Array.isArray(o.tags) ? o.tags.map((t) => String(t)) : undefined,
          uses: Math.max(1, Math.floor(Number(o.uses ?? 1) || 1)),
          label: o.label !== undefined ? String(o.label) : this.input.program.name
        })
        this.trace.push(`[修正注入] ${c.name()} 获得下一次攻击修正（剩余 ${Math.max(1, Math.floor(Number(o.uses ?? 1) || 1))} 次）`)
      },
      clearNextAttackMod: (target: unknown) => {
        const c = this.resolveApiTarget(target)
        c.nextAttackMods = []
      },
      stabMod: (target: unknown, elem: unknown, delta: unknown) => {
        const c = this.resolveApiTarget(target)
        return kernelStabMod(this.env, c, String(elem ?? ''), toNumber(delta)).after
      },
      setNoOpportunity: (target: unknown, active: unknown) => {
        const c = this.resolveApiTarget(target)
        c.noOpportunityMove = Boolean(active)
      },
      fallDamage: (target: unknown, heightMeters: unknown, opts?: unknown) => {
        const c = this.resolveApiTarget(target)
        const h = Math.max(0, Number(heightMeters) || 0)
        const o = (opts && typeof opts == 'object' ? opts : {}) as Record<string, unknown>
        const power = Math.round(h * 10)
        const dealt = kernelStatusDamage(this.env, c, power, {
          type: '一般',
          def: '物防',
          aspect: '钝击',
          modifier: o.modifier !== undefined ? Number(o.modifier) : 0
        })
        if (o.prone !== false && h > 0) {
          kernelStatus(this.env, c, '倒地', 1)
        }
        return dealt
      },
      concentrationDC: (target: unknown, damage: unknown) => {
        const c = this.resolveApiTarget(target)
        return c.concentrationSaveFromDamage(Math.max(0, Math.floor(Number(damage) || 0)))
      },
      moveComponents: () =>
        plain({
          V: this.move.V || '',
          S: this.move.S || '',
          M: this.move.M || ''
        }),
      typeMdfMod: (target: unknown, elem: unknown, delta: unknown) => {
        const c = this.resolveApiTarget(target)
        return kernelTypeMdfMod(this.env, c, String(elem ?? ''), toNumber(delta)).after
      },
      levelMod: (target: unknown, stat: unknown, delta: unknown) => {
        const c = this.resolveApiTarget(target)
        this.currentTarget = c
        return kernelLevelMod(this.env, c, String(stat ?? ''), toNumber(delta)).after
      },
      levelOf: (target: unknown, stat: unknown) => {
        const c = this.resolveApiTarget(target)
        return getLevelValue(c, String(stat ?? ''))
      },
      levelBaseOf: (target: unknown, stat: unknown) => {
        const c = this.resolveApiTarget(target)
        return getLevelBaseValue(c, String(stat ?? ''))
      },
      endTurn: () => {
        this.doEndTurn()
      },
      attrMod: (target: unknown, stat: unknown, delta: unknown) => {
        const c = this.resolveApiTarget(target)
        this.currentTarget = c
        return kernelAttrMod(this.env, c, String(stat ?? ''), toNumber(delta)).after
      },
      getVar: (target: unknown, key: unknown) => {
        const c = this.resolveApiTarget(target)
        const k = String(key ?? '')
        this.requireVar(k)
        return getVarValue(this.env, c, k)
      },
      setVar: (target: unknown, key: unknown, value: unknown) => {
        const c = this.resolveApiTarget(target)
        const k = String(key ?? '')
        this.requireVar(k)
        return setVarValue(this.env, c, k, '=', value).after
      },
      addVar: (target: unknown, key: unknown, delta: unknown) => {
        const c = this.resolveApiTarget(target)
        const k = String(key ?? '')
        this.requireVar(k)
        return setVarValue(this.env, c, k, '+=', delta).after
      },
      delay: (turns: unknown, callback: unknown, opts?: unknown) => {
        const rawTurns = Math.floor(Number(turns))
        const n = Math.max(1, Math.min(999, Number.isFinite(rawTurns) ? rawTurns : 1))
        const o = (opts && typeof opts == 'object' ? opts : {}) as Record<string, unknown>
        const unit = o.unit === 'turn' ? 'turn' : 'round'
        const label =
          typeof o.label == 'string' && o.label
            ? o.label
            : `${this.input.program.name}（${n} ${unit == 'turn' ? '回合' : '轮'}后）`
        let code = ''
        let fnName: string | undefined
        let fnArgs: unknown[] | undefined
        if (typeof callback == 'string') {
          const def = (this.input.program.functions ?? []).find((f) => f.name == callback)
          if (!def) {
            throw new ScriptError(`delay 引用的自定义函数「${callback}」不存在`)
          }
          fnName = callback
          const rawArgs = Array.isArray(o.args) ? o.args : []
          fnArgs = rawArgs.map((item) => this.serializeDelayValue(item, new Set()))
        } else if (typeof callback == 'function') {
          code = Function.prototype.toString.call(callback)
          assertSafeScript(code)
        } else {
          throw new ScriptError(
            'delay 的第二个参数应为本招式自定义函数名或回调函数，例如 delay(1, "延迟函数") 或 delay(1, () => { ... })'
          )
        }
        const list = (this.world.pendingEffects ??= [])
        const record: PendingEffectRecord = {
          id: `delay-${this.input.seed}-${this.delayCounter++}-${list.length}`,
          label,
          casterCode: this.caster.code(),
          targetCodes: this.targets.map((c) => c.code()),
          remaining: n,
          unit,
          program: JSON.parse(JSON.stringify(this.input.program)),
          code,
          fnName,
          fnArgs,
          moveName: this.input.moveName,
          powerIdx: this.input.powerIdx,
          powerOverride: this.input.powerOverride ? { ...this.input.powerOverride } : undefined,
          ring: this.ring,
          baseRing: this.baseRing,
          params: { ...this.params },
          moveKey: this.input.moveKey,
          kind: o.kind === 'once' ? 'once' : 'countdown',
          trigger: typeof o.trigger == 'string' ? o.trigger : undefined,
          description: typeof o.description == 'string' && o.description ? o.description : undefined,
          confirmMode: o.confirm === true ? 'ask' : 'auto',
          state: 'waiting'
        }
        list.push(record)
        this.trace.push(
          `[延迟] 已预约：${n} ${unit == 'turn' ? '回合' : '轮'}后${o.confirm === true ? '待 DM 确认' : '执行'}（${label}）`
        )
      },
      remind: (label: unknown, description?: unknown, opts?: unknown) => {
        const text = String(label ?? '').trim() || this.input.program.name
        const desc = typeof description == 'string' && description.trim() ? description.trim() : undefined
        const o = (opts && typeof opts == 'object' ? opts : {}) as Record<string, unknown>
        const rawTurns = Math.floor(Number(o.turns ?? 10))
        const n = Math.max(1, Math.min(999, Number.isFinite(rawTurns) ? rawTurns : 10))
        const unit = o.unit === 'turn' ? 'turn' : 'round'
        const targetCodes = Array.isArray(o.targets)
          ? o.targets.map((t) => this.resolveApiTarget(t).code())
          : this.targets.map((c) => c.code())
        const list = (this.world.pendingEffects ??= [])
        const record: PendingEffectRecord = {
          id: `remind-${this.input.seed}-${this.delayCounter++}-${list.length}`,
          label: text,
          description: desc,
          casterCode: this.caster.code(),
          targetCodes,
          remaining: n,
          unit,
          program: null,
          code: '',
          moveName: this.input.moveName || this.input.program.name,
          powerIdx: 0,
          kind: 'note',
          trigger: typeof o.trigger == 'string' ? o.trigger : 'manual',
          confirmMode: 'ask',
          state: 'waiting'
        }
        list.push(record)
        this.trace.push(`[提醒] 已添加卡片：${text}（有效期 ${n} ${unit == 'turn' ? '回合' : '轮'}）`)
      },
      push: (target: unknown, distance: unknown, ...rest: unknown[]) =>
        this.apiDisplaceCall('push', target, [toNumber(distance), ...rest]),
      pull: (target: unknown, distance: unknown, ...rest: unknown[]) =>
        this.apiDisplaceCall('pull', target, [toNumber(distance), ...rest]),
      pathDash: (target: unknown, dir: unknown, distance: unknown, ...rest: unknown[]) =>
        this.apiDisplaceCall('pathDash', target, [toNumber(dir), toNumber(distance), ...rest]),
      teleportToFree: (target: unknown, x: unknown, y: unknown, ...rest: unknown[]) =>
        this.apiDisplaceCall('teleportToFree', target, [toNumber(x), toNumber(y), ...rest]),
      moveAdjacent: (target: unknown, anchor?: unknown, opts?: unknown) => {
        const c = this.resolveApiTarget(target)
        const args: Value[] = [creatureRef(c)]
        const named: Record<string, Value> = {}
        let rest = opts
        if (anchor !== undefined && anchor !== null) {
          if (typeof anchor == 'string' || (typeof anchor == 'object' && this.proxyMap.has(anchor as object))) {
            args.push(creatureRef(this.resolveApiTarget(anchor)))
          } else if (typeof anchor == 'object') {
            rest = anchor
          }
        }
        if (rest && typeof rest == 'object') {
          const o = rest as Record<string, unknown>
          if (o.noOpportunity !== undefined) named.noOpportunity = Boolean(o.noOpportunity)
        }
        this.applyDisplace('moveAdjacent', args, named)
      },
      setElevation: (target: unknown, value: unknown) =>
        this.setElevation(this.resolveApiTarget(target), 'set', Number(value) || 0),
      elevate: (target: unknown, delta: unknown) =>
        this.setElevation(this.resolveApiTarget(target), 'add', Number(delta) || 0),
      elevation: (target: unknown) => {
        const c = this.resolveApiTarget(target)
        return this.tokenElevation(this.tokenOfCreature(c.code()))
      },
      markOpportunity: (target: unknown) =>
        this.setOpportunityMark(this.resolveApiTarget(target), true),
      clearOpportunity: (target: unknown) =>
        this.setOpportunityMark(this.resolveApiTarget(target), false),
      opportunity: (target: unknown) => Boolean(this.resolveApiTarget(target).opportunityMark),
      env: Object.assign(Object.create(null) as Record<string, unknown>, {
        get: (name: unknown) => this.envLayersOf(this.envStore(), String(name ?? '')),
        set: (name: unknown, layers: unknown) =>
          this.applyEnv('set', String(name ?? ''), Number(layers) || 0),
        add: (name: unknown, delta: unknown) =>
          this.applyEnv('add', String(name ?? ''), Number(delta) || 0),
        clear: () => this.applyEnv('clear', '', 0),
        list: () => {
          const store = this.envStore()
          const out: Record<string, unknown>[] = []
          const pushMap = (category: string, map: Record<string, number> | undefined): void => {
            if (!map) return
            for (const name of Object.keys(map)) {
              const layers = Number(map[name]) || 0
              if (layers > 0) out.push(plain({ name, category, layers }))
            }
          }
          pushMap('基本气候', store.climateBase)
          pushMap('天气', store.weatherLayers)
          pushMap('场地', store.fieldLayers)
          pushMap('地表', store.surfaceLayers)
          return out
        },
        intensity: (elem: unknown) =>
          envEffectIntensity(
            String(elem ?? ''),
            this.caster,
            this.envStore(),
            worldMapView(this.world)
          )
      }),
      concentrate: (target: unknown) => this.setConcentrate(this.resolveApiTarget(target), true),
      endConcentrate: (target: unknown, reason?: unknown) =>
        this.setConcentrate(
          this.resolveApiTarget(target),
          false,
          reason === undefined ? 'voluntary' : String(reason)
        ),
      concentrationSave: (target: unknown, damage: unknown, dc?: unknown) => {
        const c = this.resolveApiTarget(target)
        return this.doConcentrationSave(
          c,
          Number(damage) || 0,
          dc === undefined ? undefined : Number(dc)
        )
      },
      inCircle: (...args: unknown[]) => this.toJsValue(this.geometryTargets('circle', args as Value[])),
      inCone: (...args: unknown[]) => this.toJsValue(this.geometryTargets('cone', args as Value[])),
      inLine: (...args: unknown[]) => this.toJsValue(this.geometryTargets('line', args as Value[])),
      inRect: (...args: unknown[]) => this.toJsValue(this.geometryTargets('rect', args as Value[])),
      distance: (a: unknown, b: unknown) =>
        this.tokenDistance(this.resolveApiTarget(a), this.resolveApiTarget(b)),
      angleTo: (a: unknown, b: unknown) =>
        this.tokenAngle(this.resolveApiTarget(a), this.resolveApiTarget(b)),
      isAlly: (a: unknown, b: unknown) =>
        isAllyOf(this.resolveApiTarget(a), this.resolveApiTarget(b)),
      isEnemy: (a: unknown, b: unknown) =>
        isEnemyOf(this.resolveApiTarget(a), this.resolveApiTarget(b)),
      allCreatures: () => this.world.creatures.map((c) => this.creatureProxy(c)),
      allies: (of?: unknown) => {
        const anchor = of === undefined || of === null ? this.caster : this.resolveApiTarget(of)
        return this.world.creatures.filter((c) => isAllyOf(anchor, c)).map((c) => this.creatureProxy(c))
      },
      enemies: (of?: unknown) => {
        const anchor = of === undefined || of === null ? this.caster : this.resolveApiTarget(of)
        return this.world.creatures.filter((c) => isEnemyOf(anchor, c)).map((c) => this.creatureProxy(c))
      },
      getCreature: (codeOrName: unknown) => {
        const key = String(codeOrName ?? '').trim()
        if (!key) return null
        const found =
          this.world.creatures.find((c) => c.code() == key) ??
          this.world.creatures.find((c) => c.name() == key)
        return found ? this.creatureProxy(found) : null
      },
      preventDamage: () => this.applyReact('prevent', []),
      modifyDamage: (delta: unknown) => this.applyReact('modify', [toNumber(delta)]),
      redirectDamage: (target: unknown) =>
        this.applyReact('redirect', [creatureRef(this.resolveApiTarget(target))]),
      hpFloor: (value: unknown) => this.applyReact('hpFloor', [toNumber(value)]),
      hpFirst: () => this.applyReact('hpFirst', []),
      attackAdv: (layers?: unknown) =>
        this.applyReact('attackAdv', [layers === undefined ? 1 : toNumber(layers)]),
      attackDis: (layers?: unknown) =>
        this.applyReact('attackDis', [layers === undefined ? 1 : toNumber(layers)]),
      ignoreDis: () => this.applyReact('ignoreDis', []),
      attackModifier: (delta?: unknown) =>
        this.applyReact('attackModifier', [delta === undefined ? 0 : toNumber(delta)]),
      dice: (expr: unknown) => this.rollDice(String(expr ?? '1d6')),
      d20: () => 1 + Math.floor(this.rng() * 20),
      randInt: (min: unknown, max: unknown) => {
        const a = Math.floor(toNumber(min))
        const b = Math.floor(toNumber(max))
        const lo = Math.min(a, b)
        const hi = Math.max(a, b)
        return lo + Math.floor(this.rng() * (hi - lo + 1))
      },
      pick: (list: unknown) => {
        if (!Array.isArray(list) || list.length == 0) return undefined
        const idx = Math.floor(this.rng() * list.length)
        return list[Math.min(list.length - 1, Math.max(0, idx))]
      },
      clamp: (value: unknown, min: unknown, max: unknown) => {
        const v = toNumber(value)
        const a = toNumber(min)
        const b = toNumber(max)
        const lo = Math.min(a, b)
        const hi = Math.max(a, b)
        return Math.max(lo, Math.min(hi, v))
      },
      moveToken: (code: unknown, x: unknown, y: unknown) =>
        this.apiMap('moveToken', [String(code ?? ''), toNumber(x), toNumber(y)]),
      shiftToken: (code: unknown, dx: unknown, dy: unknown) =>
        this.apiMap('shiftToken', [String(code ?? ''), toNumber(dx), toNumber(dy)]),
      template: (shape: unknown, x: unknown, y: unknown, size: unknown, angle?: unknown) =>
        this.apiMap(
          'template',
          angle === undefined
            ? [String(shape ?? ''), toNumber(x), toNumber(y), toNumber(size)]
            : [String(shape ?? ''), toNumber(x), toNumber(y), toNumber(size), toNumber(angle)]
        ),
      center: (code: unknown) => this.apiMap('center', [String(code ?? '')])
    })
  }

  /** 触及距离（米）：水平距离与高度差合成的 3D 距离 */
  private reachDistance(
    aToken: { x: number; y: number; elevation?: number },
    a: Creature,
    bToken: { x: number; y: number; elevation?: number },
    b: Creature
  ): number {
    const horizontal = creatureTokenDistance(aToken, a, bToken, b)
    const dz = this.tokenElevation(aToken) - this.tokenElevation(bToken)
    return Math.hypot(horizontal, dz)
  }

  private tokenElevation(token: { elevation?: number } | undefined): number {
    return Number(token?.elevation) || 0
  }

  private creatureFootprintOf(c: Creature): number {
    const size = c.sizeAbility.size
    return size < 1 ? 0.5 : Math.max(1, Math.floor(size))
  }

  /** 与地图拖拽一致的网格吸附：1m 生物落在半格中心，2m 生物落在整数中心 */
  private snapToGrid(fp: number, val: number): number {
    if (fp < 1) return Math.round((val - 0.25) * 2) / 2 + 0.25
    if (fp % 2 == 1) return Math.round(val - 0.5) + 0.5
    return Math.round(val)
  }

  private tokenOfCreature(code: string) {
    return this.world.tokens.find((t) => t.code == code)
  }

  /** 目标位置是否可站立：不与任何存活的其他生物棋子占地重叠 */
  private positionFree(x: number, y: number, fp: number, ignoreCode: string): boolean {
    for (const c of this.world.creatures) {
      if (c.code() == ignoreCode || c.currentHP <= 0) continue
      const t = this.tokenOfCreature(c.code())
      if (!t) continue
      const ofp = this.creatureFootprintOf(c)
      if (Math.abs(x - t.x) < (fp + ofp) / 2 - 1e-6 && Math.abs(y - t.y) < (fp + ofp) / 2 - 1e-6) {
        return false
      }
    }
    return true
  }

  /** 触及范围（米）：棋子移动前后跨越该距离时触发 onEnterReach / onLeaveReach 被动 */
  private collectReachWatchers(code: string): { owner: Creature; before: number }[] {
    const mover = this.world.creatures.find((c) => c.code() == code)
    const moverToken = this.tokenOfCreature(code)
    if (!mover || !moverToken) return []
    const list: { owner: Creature; before: number }[] = []
    for (const c of this.world.creatures) {
      if (c.code() == code || c.currentHP <= 0) continue
      const has = (c.moves ?? []).some(
        (mv) =>
          mv.auto &&
          (mv.auto.handlers ?? []).some((h) => h.on == 'onEnterReach' || h.on == 'onLeaveReach')
      )
      if (!has) continue
      const token = this.tokenOfCreature(c.code())
      if (!token) continue
      list.push({ owner: c, before: this.reachDistance(moverToken, mover, token, c) })
    }
    return list
  }

  private triggerReachEvents(
    code: string,
    watchers: { owner: Creature; before: number }[],
    noOpportunity = false
  ): void {
    if (watchers.length == 0) return
    const mover = this.world.creatures.find((c) => c.code() == code)
    const moverToken = this.tokenOfCreature(code)
    if (!mover || !moverToken) return
    for (const w of watchers) {
      const token = this.tokenOfCreature(w.owner.code())
      if (!token) continue
      const after = this.reachDistance(moverToken, mover, token, w.owner)
      if (w.before > ENTER_REACH_DISTANCE + 1e-6 && after <= ENTER_REACH_DISTANCE + 1e-6) {
        this.fireReactions(
          'onEnterReach',
          {
            event: 'onEnterReach',
            target: mover,
            attacker: mover,
            distance: after,
            canceled: false,
            hpFirst: false
          },
          w.owner
        )
      } else if (w.before <= ENTER_REACH_DISTANCE + 1e-6 && after > ENTER_REACH_DISTANCE + 1e-6) {
        if (noOpportunity || mover.noOpportunityMove || mover.grandStatus().noOpportunity) continue
        if (w.owner.opportunityMark) continue
        this.fireReactions(
          'onLeaveReach',
          {
            event: 'onLeaveReach',
            target: mover,
            attacker: mover,
            distance: after,
            canceled: false,
            hpFirst: false
          },
          w.owner
        )
      }
    }
  }

  /** 把棋子移动到指定坐标（写差异/溯源、触发进入/离开触及反应）；返回是否实际移动 */
  private moveTokenTo(
    code: string,
    x: number,
    y: number,
    opts: { reason?: string; noOpportunity?: boolean } = {}
  ): boolean {
    const token = this.tokenOfCreature(code)
    if (!token) throw new ScriptError(`地图上没有棋子：${code}`)
    const before = `(${round2(token.x)}, ${round2(token.y)})`
    const watchers = this.collectReachWatchers(code)
    token.x = x
    token.y = y
    const after = `(${round2(token.x)}, ${round2(token.y)})`
    if (before == after) return false
    const owner = this.world.creatures.find((c) => c.code() == code)?.name() ?? code
    const reason = opts.reason ?? '移动棋子'
    this.diffs.push({
      kind: 'map',
      code,
      owner,
      label: '棋子位置',
      before,
      after,
      reason
    })
    this.trace.push(
      `[地图] ${owner} 的棋子 ${before} → ${after}${reason == '移动棋子' ? '' : `（${reason}）`}`
    )
    if (this.input.mode == 'live') getSceneOps()?.refresh()
    this.triggerReachEvents(code, watchers, Boolean(opts.noOpportunity))
    return true
  }

  // ── 位移（击退/拉近/传送/移动到身旁/路径冲刺）──

  private namedBool(named: Record<string, Value>, ...keys: string[]): boolean {
    for (const k of keys) {
      if (named[k] !== undefined) return toBool(named[k])
    }
    return false
  }

  private namedNum(named: Record<string, Value>, ...keys: string[]): number | undefined {
    for (const k of keys) {
      if (named[k] !== undefined) return toNumber(named[k])
    }
    return undefined
  }

  private applyDisplace(op: string, args: Value[], named: Record<string, Value>): void {
    if (!this.input.mapControl) {
      this.warnings.push(`已跳过位移操作 ${op}（未开启地图控制）`)
      return
    }
    const noOpportunity = this.namedBool(named, 'noOpportunity', '不招致借机')
    if (op == 'push' || op == 'pull') {
      const target = this.requireCreature(args[0])
      const distance = Math.max(0, toNumber(args[1]))
      const targetToken = this.tokenOfCreature(target.code())
      if (!targetToken) throw new ScriptError(`地图上没有棋子：${target.name()}`)
      let dirDeg: number | undefined
      if (typeof args[2] == 'number') dirDeg = args[2]
      else {
        const nd = this.namedNum(named, 'dir', 'direction', '方向')
        if (nd !== undefined) dirDeg = nd
      }
      if (dirDeg === undefined) {
        const originToken = this.tokenOfCreature(this.caster.code())
        if (!originToken) {
          throw new ScriptError(
            `${op == 'push' ? '击退' : '拉近'}需要施法者在地图上有棋子，或显式给出方向角度`
          )
        }
        const dx = op == 'push' ? targetToken.x - originToken.x : originToken.x - targetToken.x
        const dy = op == 'push' ? targetToken.y - originToken.y : originToken.y - targetToken.y
        if (Math.hypot(dx, dy) <= 1e-6) {
          this.trace.push(
            `[位移] ${target.name()} 与施法者位置重叠，无法${op == 'push' ? '击退' : '拉近'}`
          )
          return
        }
        dirDeg = (Math.atan2(dy, dx) * 180) / Math.PI
      }
      this.slideToken(target, dirDeg, distance, op == 'push' ? '击退' : '拉近', noOpportunity)
      return
    }
    if (op == 'pathDash') {
      const target = this.requireCreature(args[0])
      const dirDeg = toNumber(args[1])
      const distance = Math.max(0, toNumber(args[2]))
      this.slideToken(target, dirDeg, distance, '冲刺', noOpportunity, true)
      return
    }
    if (op == 'teleportToFree') {
      const target = this.requireCreature(args[0])
      const x = toNumber(args[1])
      const y = toNumber(args[2])
      const token = this.tokenOfCreature(target.code())
      if (!token) throw new ScriptError(`地图上没有棋子：${target.name()}`)
      const fp = this.creatureFootprintOf(target)
      const bx = this.snapToGrid(fp, x)
      const by = this.snapToGrid(fp, y)
      const step = fp < 1 ? 0.5 : 1
      const candidates: { x: number; y: number; d: number }[] = []
      for (let i = -12; i <= 12; i++) {
        for (let j = -12; j <= 12; j++) {
          const cx = bx + i * step
          const cy = by + j * step
          const d = Math.hypot(cx - x, cy - y)
          if (d > 12) continue
          candidates.push({ x: cx, y: cy, d })
        }
      }
      candidates.sort((a, b) => a.d - b.d)
      const spot = candidates.find((c) => this.positionFree(c.x, c.y, fp, target.code()))
      if (!spot) throw new ScriptError(`目标位置 (${round2(x)}, ${round2(y)}) 附近没有可传送的空位`)
      this.moveTokenTo(target.code(), spot.x, spot.y, { reason: '传送', noOpportunity })
      return
    }
    // moveAdjacent
    const target = this.requireCreature(args[0])
    const anchor = args[1] !== undefined ? this.requireCreature(args[1]) : this.caster
    if (anchor.code() == target.code()) {
      throw new ScriptError('moveAdjacent 的目标不能与参照生物相同')
    }
    const token = this.tokenOfCreature(target.code())
    const anchorToken = this.tokenOfCreature(anchor.code())
    if (!token || !anchorToken) {
      throw new ScriptError('moveAdjacent 需要目标与参照生物都在地图上有棋子')
    }
    const fp = this.creatureFootprintOf(target)
    if (this.reachDistance(token, target, anchorToken, anchor) <= ENTER_REACH_DISTANCE + 1e-6) {
      this.trace.push(`[位移] ${target.name()} 已在 ${anchor.name()} 的触及范围内`)
      return
    }
    const step = fp < 1 ? 0.5 : 1
    const bx = this.snapToGrid(fp, anchorToken.x)
    const by = this.snapToGrid(fp, anchorToken.y)
    const candidates: { x: number; y: number; score: number }[] = []
    for (let i = -8; i <= 8; i++) {
      for (let j = -8; j <= 8; j++) {
        const cx = bx + i * step
        const cy = by + j * step
        const edge = this.reachDistance({ x: cx, y: cy }, target, anchorToken, anchor)
        if (edge > ENTER_REACH_DISTANCE + 1e-6) continue
        if (!this.positionFree(cx, cy, fp, target.code())) continue
        candidates.push({ x: cx, y: cy, score: Math.hypot(cx - token.x, cy - token.y) })
      }
    }
    candidates.sort((a, b) => a.score - b.score)
    const spot = candidates[0]
    if (!spot) throw new ScriptError(`没有可移动到 ${anchor.name()} 身旁的空位`)
    this.moveTokenTo(target.code(), spot.x, spot.y, { reason: '移动到身旁', noOpportunity })
  }

  private slideToken(
    target: Creature,
    dirDeg: number,
    distance: number,
    reason: string,
    noOpportunity: boolean,
    passThrough = false
  ): void {
    const token = this.tokenOfCreature(target.code())
    if (!token) throw new ScriptError(`地图上没有棋子：${target.name()}`)
    const fp = this.creatureFootprintOf(target)
    const gridStep = fp < 1 ? 0.5 : 1
    const rad = (dirDeg * Math.PI) / 180
    const ux = Math.cos(rad)
    const uy = Math.sin(rad)
    const startX = token.x
    const startY = token.y
    const path: { x: number; y: number }[] = [{ x: startX, y: startY }]
    const steps = Math.floor((distance + 1e-6) / gridStep)
    for (let i = 1; i <= steps; i++) {
      const t = i * gridStep
      const cx = this.snapToGrid(fp, startX + ux * t)
      const cy = this.snapToGrid(fp, startY + uy * t)
      const prev = path[path.length - 1]
      if (cx === prev.x && cy === prev.y) continue
      if (!passThrough && !this.positionFree(cx, cy, fp, target.code())) break
      path.push({ x: cx, y: cy })
    }
    let spot = path[path.length - 1]
    if (passThrough) {
      // 冲刺可穿过生物，但终点必须为空位；被占据时停在最后一个空位
      for (let i = path.length - 1; i >= 0; i--) {
        if (this.positionFree(path[i].x, path[i].y, fp, target.code())) {
          spot = path[i]
          break
        }
      }
    }
    if (spot.x === startX && spot.y === startY) {
      this.trace.push(`[位移] ${target.name()} 的${reason}被阻挡（未能移动）`)
      return
    }
    this.moveTokenTo(target.code(), spot.x, spot.y, { reason, noOpportunity })
  }

  // ── 高度层与借机攻击标记 ──

  private setElevation(target: Creature, op: 'set' | 'add', value: number): void {
    if (!this.input.mapControl) {
      this.warnings.push('已跳过高度操作（未开启地图控制）')
      return
    }
    const token = this.tokenOfCreature(target.code())
    if (!token) {
      throw new ScriptError(
        `生物 ${target.name()} 不在地图上，无法${op == 'set' ? '设置' : '调整'}高度`
      )
    }
    const before = this.tokenElevation(token)
    const raw = op == 'set' ? value : before + value
    const after = Math.max(-100, Math.min(1000, Math.round(raw * 100) / 100))
    if (after === before) return
    token.elevation = after
    this.diffs.push({
      kind: 'elevation',
      code: target.code(),
      owner: target.name(),
      label: '高度',
      before: `${before}m`,
      after: `${after}m`,
      reason: op == 'set' ? '设置高度' : '调整高度'
    })
    this.trace.push(`[高度] ${target.name()} ${before}m → ${after}m`)
    if (this.input.mode == 'live') getSceneOps()?.refresh()
  }

  private setOpportunityMark(target: Creature, active: boolean): void {
    const before = Boolean(target.opportunityMark)
    if (before === active) return
    target.opportunityMark = active
    this.diffs.push({
      kind: 'mark',
      code: target.code(),
      owner: target.name(),
      label: '借机攻击标记',
      before: before ? '已标记' : '无',
      after: active ? '已标记' : '无',
      reason: active ? '标记借机攻击' : '清除借机攻击标记'
    })
    this.trace.push(`[借机] ${target.name()} ${active ? '标记借机攻击' : '清除借机攻击标记'}`)
  }

  private apiDisplaceCall(op: string, target: unknown, rest: unknown[]): void {
    const c = this.resolveApiTarget(target)
    const args: Value[] = [creatureRef(c)]
    const named: Record<string, Value> = {}
    for (const item of rest) {
      if (item && typeof item == 'object') {
        const o = item as Record<string, unknown>
        for (const k of Object.keys(o)) {
          const v = o[k]
          if (typeof v == 'number' || typeof v == 'string' || typeof v == 'boolean') {
            named[k] = v as Value
          }
        }
      } else if (item !== undefined && item !== null) {
        args.push(item as Value)
      }
    }
    this.applyDisplace(op, args, named)
  }

  private apiMap(op: string, args: Value[]): void {
    if (!this.input.mapControl) {
      this.warnings.push(`已跳过地图操作 ${op}（未开启地图控制）`)
      return
    }
    this.runMapOp(op, args, {})
  }

  private runMapOp(op: string, args: Value[], named: Record<string, Value>): void {
    const live = this.input.mode == 'live'

    if (op == 'moveToken' || op == 'shiftToken') {
      const code = toText(args[0])
      const a = toNumber(args[1])
      const b = toNumber(args[2])
      const token = this.tokenOfCreature(code)
      if (!token) throw new ScriptError(`地图上没有棋子：${code}`)
      const noOpportunity = this.namedBool(named, 'noOpportunity', '不招致借机')
      const nx = op == 'moveToken' ? a : token.x + a
      const ny = op == 'moveToken' ? b : token.y + b
      this.moveTokenTo(code, nx, ny, { noOpportunity })
      return
    }

    if (op == 'template') {
      const shape = toText(args[0])
      const x = toNumber(args[1])
      const y = toNumber(args[2])
      const size = Math.max(0, toNumber(args[3]))
      const color = named.color !== undefined ? toText(named.color) : '#ff7043'
      const angle = args[4] !== undefined ? toNumber(args[4]) : named.angle !== undefined ? toNumber(named.angle) : 45
      let drawing: MapShape
      let label: string
      if (shape == 'circle') {
        drawing = {
          type: 'circle',
          color,
          alpha: 0.3,
          points: [
            { x, y },
            { x: x + size, y }
          ],
          width: 0,
          angle: 0
        }
        label = `圆形 中心(${round2(x)}, ${round2(y)}) 半径${round2(size)}`
      } else if (shape == 'cone') {
        drawing = {
          type: 'cone',
          color,
          alpha: 0.3,
          points: [
            { x, y },
            { x: x + size, y }
          ],
          width: 0,
          angle
        }
        label = `锥形 顶点(${round2(x)}, ${round2(y)}) 长${round2(size)} 角${round2(angle)}°`
      } else if (shape == 'rectangle') {
        const half = size / 2
        drawing = {
          type: 'rectangle',
          color,
          alpha: 0.3,
          points: [
            { x: x - half, y: y - half },
            { x: x + half, y: y + half }
          ],
          width: 0,
          angle: 0
        }
        label = `方形 中心(${round2(x)}, ${round2(y)}) 边长${round2(size)}`
      } else {
        throw new ScriptError(`未知模板形状 “${shape}”（可用：circle / cone / rectangle）`)
      }
      if (!this.world.drawings) this.world.drawings = []
      this.world.drawings.push(drawing)
      this.diffs.push({
        kind: 'map',
        owner: '地图',
        label: '模板',
        before: '—',
        after: label,
        reason: '放置范围模板'
      })
      this.trace.push(`[地图] 放置模板：${label}`)
      if (live) getSceneOps()?.refresh()
      return
    }

    if (op == 'center') {
      const code = toText(args[0])
      this.trace.push(`[地图] 镜头聚焦 ${code}`)
      if (live) getSceneOps()?.centerOn(code)
      return
    }

    throw new ScriptError(`未知地图操作 “${op}”`)
  }

  // ── 豁免 / 检定（规则：净优势层数 = 层数，掷 |层|+1 个 d20 取高/取低；自然 1 必败、20 必成）──

  private defaultDC(): number {
    const elem = this.powerMeta?.elemType || this.move.elemType || '无属性'
    return (
      this.caster.getMoveDC(this.input.moveName) +
      envEffectIntensity(elem, this.caster, this.envStore(), worldMapView(this.world))
    )
  }

  private performRoll(
    kind: 'save' | 'check',
    target: Creature,
    skill: string,
    dcOpt?: number,
    advOpt?: number,
    disOpt?: number
  ): {
    ok: boolean
    natural: number
    total: number
    dc: number
    advance: number
    bonus: number
    skill: string
    kind: 'save' | 'check'
    dice: number[]
    auto: boolean
  } {
    const validSkills = ['力量', '敏捷', '体质', '智力', '感知', '魅力', ...Skill.nameList]
    if (!validSkills.includes(skill)) {
      throw new ScriptError(
        `未知的${kind == 'save' ? '豁免' : '检定'}项目 “${skill}”（可用：六属性或技能名）`
      )
    }
    const dc = dcOpt !== undefined && isFinite(dcOpt) ? dcOpt : this.defaultDC()
    const bonusRaw = kind == 'save' ? target.skillSave(skill) : target.skillMod(skill)
    const bonus = isFinite(bonusRaw) ? bonusRaw : 0
    const baseAdvanceRaw =
      kind == 'save' ? target.skillSaveAdvanceWithStatus(skill) : target.skillCheckAdvanceWithStatus(skill)
    const baseAdvance = isFinite(baseAdvanceRaw) ? baseAdvanceRaw : 0
    const advance = Math.max(-99, Math.min(99, Math.round(baseAdvance + (advOpt ?? 0) - (disOpt ?? 0))))
    const advText = advance > 0 ? `（优势 ${advance} 层）` : advance < 0 ? `（劣势 ${Math.abs(advance)} 层）` : ''
    let ok = false
    let natural = 20
    let total = 20 + bonus
    let dice: number[] = []
    let auto = false

    if (advance >= 99) {
      ok = true
      auto = true
    } else if (advance <= -99) {
      ok = false
      auto = true
      natural = 1
      total = 1 + bonus
    } else {
      const diceCount = Math.min(20, Math.abs(advance) + 1)
      const minRollRaw = Math.floor(Number(target.skillMin.get(skill)) || 0)
      const minRoll = Math.max(1, Math.min(20, minRollRaw))
      let successCount = 0
      for (let i = 0; i < diceCount; i++) {
        const raw = 1 + Math.floor(this.rng() * 20)
        const nat = Math.min(20, Math.max(raw, minRoll))
        dice.push(nat)
        const tot = nat + bonus
        if (nat == 20 || (nat != 1 && tot >= dc)) successCount += 1
      }
      natural = advance > 0 ? Math.max(...dice) : advance < 0 ? Math.min(...dice) : dice[0]
      total = natural + bonus
      ok = advance > 0 ? successCount > 0 : advance < 0 ? successCount == diceCount : successCount > 0
    }

    this.lastCheck = { ok, natural, total, dc, advance, bonus, skill, kind }
    this.rolls.push({
      label: `${kind == 'save' ? '豁免' : '检定'} → ${target.name()}（${skill}）`,
      detail: auto
        ? `自动${ok ? '成功' : '失败'}（${advance >= 99 ? '优势' : '劣势'} ${Math.abs(advance)} 层）`
        : `D20=${dice.join('/')}→${natural} ${bonus >= 0 ? '+' : ''}${bonus} = ${total} / DC ${round2(dc)}${advText} → ${ok ? '通过' : '未通过'}`,
      value: natural
    })
    this.trace.push(
      `[${kind == 'save' ? '豁免' : '检定'}] ${target.name()} ${skill}：D20(${auto ? '自动' : dice.join('/')}) → ${natural} ${bonus >= 0 ? '+' : ''}${bonus} = ${total} vs DC ${round2(dc)}${advText} → ${ok ? '通过' : '未通过'}`
    )
    return { ok, natural, total, dc, advance, bonus, skill, kind, dice, auto }
  }

  private dispatch(event: EventName, target: Creature): void {
    const handlers = (this.input.program.handlers ?? []).filter((h) => h.on == event)
    if (handlers.length == 0) return
    this.triggerDepth += 1
    if (this.triggerDepth > MAX_TRIGGER_DEPTH) {
      this.triggerDepth -= 1
      throw new ScriptError('事件触发嵌套过深（可能存在递归触发）')
    }
    try {
      for (const h of handlers) {
        this.runHandler(h, target)
      }
    } finally {
      this.triggerDepth -= 1
    }
  }

  private requireCreature(v: Value): Creature {
    if (isCreatureRef(v)) return this.resolveRef(v)
    throw new ScriptError('此处需要一个生物目标（例如 target 或 t）')
  }

  private resolveRef(ref: CreatureRef): Creature {
    const c = this.world.creatures.find((x) => x.code() == ref.code)
    if (!c) throw new ScriptError(`生物不存在：${ref.code}`)
    return c
  }

  private tokenOf(code: string): { x: number; y: number; elevation?: number } | undefined {
    return this.world.tokens.find((t) => t.code == code)
  }

  private rollDice(expr: string): number {
    const m = /^(\d*)[dD](\d+)([+-]\d+)?$/.exec(expr.replace(/\s+/g, ''))
    if (!m) throw new ScriptError(`无法解析骰子表达式 “${expr}”（示例："2d6+3"）`)
    const count = Math.max(1, Math.min(100, m[1] ? parseInt(m[1], 10) : 1))
    const sides = Math.max(1, Math.min(1000, parseInt(m[2], 10)))
    const mod = m[3] ? parseInt(m[3], 10) : 0
    let total = 0
    const parts: number[] = []
    for (let i = 0; i < count; i++) {
      const v = 1 + Math.floor(this.rng() * sides)
      parts.push(v)
      total += v
    }
    total += mod
    this.rolls.push({
      label: '掷骰',
      detail: `${expr} = ${parts.join('+')}${mod ? (mod > 0 ? '+' : '') + mod : ''}`,
      value: total
    })
    return total
  }

  /** 供编辑器「函数测试」直接调用自定义函数（不执行事件处理器/不写世界） */
  testCustomFunction(name: string, args: unknown[]): Value {
    const def = (this.input.program.functions ?? []).find((f) => f.name == name)
    if (!def) throw new ScriptError(`未找到函数 “${name}”`)
    return this.fromJsValue(this.callCustomFunction(def, args))
  }

  /** 仅初始化上下文（供函数测试等不执行事件处理器的场景） */
  prepare(): void {
    this.setup()
  }

  /** 供函数测试把生物参数转成脚本里的生物对象 */
  creatureProxyForTest(c: Creature): Record<string, unknown> {
    return this.creatureProxy(c)
  }
}

export function defaultParams(program: MoveProgram): Record<string, number | boolean | string> {
  const out: Record<string, number | boolean | string> = {}
  for (const p of program.params ?? []) out[p.key] = p.default
  return out
}

export function runProgram(input: ExecInput): ExecResult {
  const runner = new Runner(input)
  try {
    runner.run()
    return {
      ok: true,
      diffs: runner.diffs,
      logs: runner.logs,
      trace: runner.trace,
      rolls: runner.rolls,
      warnings: runner.warnings,
      seed: input.seed
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return {
      ok: false,
      error: message,
      diffs: [],
      logs: runner.logs,
      trace: runner.trace,
      rolls: runner.rolls,
      warnings: runner.warnings,
      seed: input.seed
    }
  }
}

export type FunctionTestArg = number | string | boolean | { creature: string }

export interface FunctionTestResult {
  ok: boolean
  value?: string | number | boolean
  error?: string
  diffs?: DiffEntry[]
  logs?: string[]
}

/**
 * 编辑器「函数测试」：在克隆世界上用给定参数直接调用招式程序里的自定义函数
 * （不执行事件处理器、不改动真实角色/存档）。
 * 生物参数传 { creature: 角色代码 }；返回可显示的值及干跑产生的差异与日志。
 */
export function testProgramFunction(
  program: MoveProgram,
  fnName: string,
  args: FunctionTestArg[],
  creatures: Creature[] = [],
  casterCode = ''
): FunctionTestResult {
  const safeCreatures = cloneCreatures(creatures)
  const targetCodes = args
    .filter((a): a is { creature: string } => Boolean(a && typeof a == 'object'))
    .map((a) => a.creature)
  const caster =
    casterCode && safeCreatures.some((c) => c.code() == casterCode)
      ? casterCode
      : (safeCreatures[0]?.code() ?? '')
  if (!caster) return { ok: false, error: '请先选择施法者（需要场上至少有一个角色）' }
  const runner = new Runner({
    program,
    world: {
      creatures: safeCreatures,
      battleVars: {},
      moveVars: {},
      tokens: [],
      env: new EnvMemory()
    },
    casterCode: caster,
    targetCodes,
    params: defaultParams(program),
    moveName: '',
    powerIdx: 0,
    moveKey: '',
    seed: 1,
    mapControl: false,
    mode: 'dry'
  })
  try {
    runner.prepare()
    const valueArgs = args.map((a) => {
      if (a && typeof a == 'object') {
        const c = safeCreatures.find((x) => x.code() == a.creature)
        if (!c) throw new ScriptError(`生物不存在：${a.creature}`)
        return runner.creatureProxyForTest(c)
      }
      return a
    })
    const value = runner.testCustomFunction(fnName, valueArgs)
    if (isCreatureRef(value)) {
      const c = safeCreatures.find((x) => x.code() == value.code)
      return {
        ok: true,
        value: c ? `${c.name()}（${c.code()}）` : value.code,
        diffs: runner.diffs,
        logs: runner.logs
      }
    }
    if (typeof value == 'number' || typeof value == 'string' || typeof value == 'boolean') {
      return { ok: true, value, diffs: runner.diffs, logs: runner.logs }
    }
    return { ok: true, value: String(value), diffs: runner.diffs, logs: runner.logs }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

