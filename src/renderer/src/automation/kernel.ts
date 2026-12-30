/**
 * 内核 API：招式程序可以读写的全部战斗状态操作。
 * 每个写操作都包装现有模型函数（damageCalcRaw / takeHP / StatusManager.addStatus …），
 * 并在 hooks 中留下 Diff / Trace / Roll 记录，供预览、溯源与撤销使用。
 */
import type { Creature } from '../model/Creature'
import { Move, damageAspectList, damageTypeList } from '../model/DataType'
import { damageCalcRaw, showHP } from '../model/Damage'
import {
  envTypeMdfTotal,
  type EnvMemory,
  type MapMemory,
  type PendingEffectRecord
} from '../model/GlobalMemory'
import { getStatus } from '../model/Status'
import { ScriptError, toBool, toNumber, toText } from './values'
import type { AssignOp, MoveProgram, ReactionEvent, VarValue } from './ir'

export interface DiffEntry {
  kind:
    | 'hp'
    | 'shield'
    | 'pp'
    | 'status'
    | 'var'
    | 'battleVar'
    | 'moveVar'
    | 'resource'
    | 'charge'
    | 'map'
    | 'stat'
    | 'env'
    | 'concentrate'
    | 'elevation'
    | 'mark'
  /** 涉及的生物 code（变量/战斗级变更可缺省） */
  code?: string
  /** 展示用归属名：生物名 / 战斗 / 招式 */
  owner: string
  /** 属性名：HP / PP / 状态名 / 变量名 / 动作… */
  label: string
  before: string
  after: string
  reason?: string
}

export interface RollRecord {
  label: string
  detail: string
  value: number
}

export interface KernelHooks {
  diff(entry: DiffEntry): void
  trace(text: string): void
  roll(rec: RollRecord): void
  warn(text: string): void
  /** 反应事件钩子：由运行时扫描已挂载招式（Move.auto）的被动程序并执行 */
  reaction?: (event: ReactionEvent, ctx: ReactionContext) => void
}

/**
 * 反应上下文：伤害管线在三个阶段交给运行时触发被动反应，反应程序可读写其中的修正字段。
 * - onAttacked：掷骰前（amount 为基础威力，可改威力/取消/转移目标/设 HP 下限）
 * - onDamageIncoming：掷骰后、扣血前（amount 为最终伤害，可改数值/取消/转移/设 HP 下限/优先扣血）
 * - onDamaged：扣血后（只读，不再允许修改本次伤害）
 */
export interface ReactionContext {
  event: ReactionEvent
  /** 涉及的目标：伤害事件为承受者；onEnemyCast 为施放者；onEnterReach 为移动者 */
  target: Creature
  /** 伤害来源（伤害事件）；onEnemyCast / onEnterReach 为触发者本身 */
  attacker?: Creature
  /** 当前伤害量（attacked: 基础威力；incoming: 最终伤害；damaged: 实际伤害） */
  amount?: number
  /** onEnemyCast 的招式名 */
  moveName?: string
  /** onEnterReach 移动后与被动持有者的距离（米） */
  distance?: number
  /** onStatusExpire 到期的状态名 */
  statusName?: string
  /** 取消本次攻击/伤害（免疫） */
  canceled: boolean
  /** 将伤害转移给另一个生物（替身/掩护） */
  redirectTo?: Creature
  /** HP 下限（伤害不会使 HP 低于该值，如挺住/守住） */
  hpFloor?: number
  /** 优先扣血（先扣 HP 再扣护盾） */
  hpFirst: boolean
  /** onAttacked 阶段追加的本次攻击掷骰劣势层数（attackDis） */
  attackDis?: number
}

export interface PowerMeta {
  elemType: string
  psType: string
  aspect: string
}

/** 地图图形的运行时分片（与 MapDrawing 结构兼容） */
export interface MapShape {
  type: string
  color: string
  alpha: number
  points: { x: number; y: number }[]
  width: number
  angle: number
  field?: unknown
}

export interface RuntimeWorld {
  creatures: Creature[]
  battleVars: Record<string, VarValue>
  moveVars: Record<string, Record<string, VarValue>>
  tokens: { code: string; x: number; y: number; elevation?: number }[]
  /** 地图图形列表：推演时为克隆副本，提交时为 mapMemory.drawings 本体 */
  drawings?: MapShape[]
  /** 环境快照：推演时为克隆副本，提交时为 envMemory 本体（缺省时退回全局 envMemory） */
  env?: EnvMemory
  /** 延迟效果队列：推演时为克隆副本，提交/真实执行为 autoMemory.pendingEffects 本体 */
  pendingEffects?: PendingEffectRecord[]
}

/** 把推演/提交世界的棋子与图形包装成环境计算所需的 MapMemory 视图（只读用途） */
export function worldMapView(world: RuntimeWorld): MapMemory {
  return { drawings: world.drawings ?? [], tokens: world.tokens } as unknown as MapMemory
}

export interface KernelEnv {
  world: RuntimeWorld
  caster: Creature
  program: MoveProgram
  move: Move
  powerMeta?: PowerMeta
  moveKey: string
  rng: () => number
  hooks: KernelHooks
  state: KernelState
  /** 本次施放的环位（临时升环后） */
  ring: number
  /** 招式基础环位（0 = 戏法） */
  baseRing: number
  /** 临时升环数 = ring - baseRing */
  upcast: number
}

/** 最近一次普通攻击掷骰的状态（供附伤/反伤 linked 继承） */
export interface AttackState {
  natural: number
  crit: boolean
  hit: boolean
  rollPct: number
  modifier: number
  attackerCode: string
  /** 攻击掷骰加值 d（施法属性调整值 + 状态攻击修正） */
  d: number
  /** 命中回避加值 a */
  a: number
}

export interface KernelState {
  lastAttack?: AttackState
}

export interface DamageOutcome {
  damage: number
  crit: boolean
  hit: boolean
  /** 采用的攻击原始掷骰（优势/劣势时取高/取低后的值） */
  d20: number
  natural: number
  rollPct: number
  type: string
  def: string
  attack: string
  aspect: string
  /** 本次实际使用的伤害修正 x */
  modifier: number
  linked: boolean
  /** 本次攻击/伤害被反应取消（免疫） */
  prevented: boolean
  /** 本次攻击在掷骰前被 onAttacked 反应取消（preventDamage）；用于豁免本次招式消耗 */
  attackCanceled: boolean
  /** 本次攻击/伤害被反应转移到其他目标 */
  redirected: boolean
}

export interface DamageOptions {
  type?: string
  def?: string
  attack?: string
  aspect?: string
  mod?: string
  shieldRatio?: number
  /** 攻击掷骰优势层数（与 dis 抵消后，按净层数掷 |层|+1 个 d20 取高） */
  adv?: number
  /** 攻击掷骰劣势层数 */
  dis?: number
  /** 伤害修正 x（与属性/性相修正相加，倍率 (2+x)/2 或 2/(2-x)） */
  modifier?: number
  /** 暴击阈值（原始掷骰 ≥ 该值即暴击，默认 20） */
  critThreshold?: number
  /** 本次攻击能否暴击（默认 true） */
  canCrit?: boolean
  /** 无视大失败（原始掷骰 1 不归零） */
  noFumble?: boolean
  /** 命中减值无效（命中回避加值 a 不小于 0） */
  ignoreMissPenalty?: boolean
  /** 附伤/反伤：继承最近一次普通攻击的掷骰结果与伤害修正，不重新掷骰、不触发事件 */
  linked?: boolean
  /**
   * 无需攻击掷骰（豁免伤害等）：不掷 d20、不暴击/不大失败、不计命中回避加值；
   * 固定按原始掷骰 10 + 攻击掷骰加值 d（施法属性调整值 + 状态攻击修正）计算掷骰倍率。
   */
  noAttackRoll?: boolean
}

export interface HealOptions {
  /** 将 amount 视为威力，按治疗公式计算（不按固定 HP 回复） */
  power?: boolean
  /** 属性（默认招式属性） */
  type?: string
  /** 性相（默认无性相） */
  aspect?: string
  /** 攻击属性（物攻/特攻/物防/特防/速度；缺省特防，与手动治疗模式一致） */
  attack?: string
  /** 施法关键属性（力量/敏捷/体质/智力/感知/魅力；调整值计入掷骰倍率，缺省无加成） */
  mod?: string
  /** 治疗修正 x（正增负减；与手动治疗模式的「伤害修正」一致） */
  modifier?: number
}

function clampNumber(v: number, lo: number | undefined, hi: number | undefined): number {
  let x = v
  if (lo !== undefined && isFinite(lo)) x = Math.max(lo, x)
  if (hi !== undefined && isFinite(hi)) x = Math.min(hi, x)
  return x
}

function ensureVars(creature: Creature): Record<string, VarValue> {
  if (!creature.vars || typeof creature.vars != 'object') creature.vars = {}
  return creature.vars
}

function varDefOf(env: KernelEnv, key: string) {
  return env.program.vars.find((v) => v.key == key)
}

function varStorage(env: KernelEnv, creature: Creature, key: string): Record<string, VarValue> {
  const def = varDefOf(env, key)
  const scope = def?.scope ?? 'caster'
  if (scope == 'battle') return env.world.battleVars
  if (scope == 'move') {
    if (!env.world.moveVars[env.moveKey]) env.world.moveVars[env.moveKey] = {}
    return env.world.moveVars[env.moveKey]
  }
  return ensureVars(creature)
}

/** 变量类型由声明里的 initial 推断：数字 / 开关 / 文本；读写都按该类型强制转换 */
type VarKind = 'number' | 'bool' | 'string'

function varKindOf(def: { initial?: VarValue } | undefined): VarKind {
  const init = def?.initial
  if (typeof init == 'boolean') return 'bool'
  if (typeof init == 'string') return 'string'
  return 'number'
}

function clampVarNumber(n: number, def?: { min?: number; max?: number }): number {
  return clampNumber(isFinite(n) ? n : 0, def?.min, def?.max)
}

function coerceVarValue(value: unknown, def: { initial?: VarValue; min?: number; max?: number } | undefined): VarValue {
  const kind = varKindOf(def)
  if (kind == 'bool') return toBool(value)
  if (kind == 'string') return toText(value)
  return clampVarNumber(toNumber(value), def)
}

export function getVarValue(env: KernelEnv, creature: Creature, key: string): VarValue {
  const def = varDefOf(env, key)
  const storage = varStorage(env, creature, key)
  const raw = storage[key]
  const value: VarValue = raw === undefined ? (def?.initial ?? 0) : raw
  return coerceVarValue(value, def)
}

export function setVarValue(
  env: KernelEnv,
  creature: Creature,
  key: string,
  op: AssignOp,
  value: unknown
): { before: VarValue; after: VarValue } {
  const def = varDefOf(env, key)
  const storage = varStorage(env, creature, key)
  const before = getVarValue(env, creature, key)
  const kind = varKindOf(def)
  let next: VarValue = before
  if (op == '=') {
    next = coerceVarValue(value, def)
  } else if (kind == 'string' && op == '+=') {
    next = toText(before) + toText(value)
  } else if (kind == 'bool') {
    const bn = toBool(before) ? 1 : 0
    const vn = toBool(value) ? 1 : 0
    let n = bn
    if (op == '+=') n = bn + vn
    else if (op == '-=') n = bn - vn
    else if (op == '*=') n = bn * vn
    next = n !== 0
  } else {
    const b = toNumber(before)
    const v = toNumber(value)
    let n = b
    if (op == '+=') n = b + v
    else if (op == '-=') n = b - v
    else if (op == '*=') n = b * v
    next = clampVarNumber(n, def)
  }
  if (next === before && storage[key] !== undefined) {
    return { before, after: next }
  }
  storage[key] = next
  if (next !== before) {
    const scope = def?.scope ?? 'caster'
    const kind: DiffEntry['kind'] = scope == 'battle' ? 'battleVar' : scope == 'move' ? 'moveVar' : 'var'
    env.hooks.diff({
      kind,
      code: scope == 'battle' || scope == 'move' ? undefined : creature.code(),
      owner: scope == 'battle' ? '战斗' : scope == 'move' ? '招式' : creature.name(),
      label: def?.label || key,
      before: String(before),
      after: String(next),
      reason: '变量变化'
    })
  }
  return { before, after: next }
}

/**
 * 标准攻击结算（按《玩家手册》第 7 章伤害计算）：
 * 伤害 = 威力 × 攻击方挑战等级/100 × 攻击能力值/防御能力值 × 属性一致加成倍率 × 伤害修正倍率 × 攻击掷骰倍率
 * - 伤害修正倍率：x≥0 → (2+x)/2；x<0 → 2/(2-x)，其中 x = 属性/性相/状态修正 + opts.modifier
 * - 攻击掷骰倍率：暴击 (原始掷骰 + d + max(0,a) + 10)/20；大失败 0；其他 (原始掷骰 + d + a)/20
 * - 优势/劣势：净层数 |net| 对应掷 |net|+1 个 d20 取最高/最低
 */
/** HP 跨过 0 时触发 onDeath / onRevive 反应事件（来源缺省为当前施法者） */
export function fireHpTransition(
  env: KernelEnv,
  target: Creature,
  beforeHP: number,
  source?: Creature
): void {
  const afterHP = target.currentHP
  if (!env.hooks.reaction) return
  const src = source ?? env.caster
  if (beforeHP > 0 && afterHP <= 0) {
    env.hooks.trace(`[死亡] ${target.name()} 倒下（来源：${src.name()}，HP ${beforeHP} → ${afterHP}）`)
    env.hooks.reaction('onDeath', {
      event: 'onDeath',
      target,
      attacker: src,
      amount: 0,
      canceled: false,
      hpFirst: false
    })
  } else if (beforeHP <= 0 && afterHP > 0) {
    env.hooks.trace(`[复活] ${target.name()} 恢复意识（HP ${beforeHP} → ${afterHP}）`)
    env.hooks.reaction('onRevive', {
      event: 'onRevive',
      target,
      attacker: src,
      amount: afterHP,
      canceled: false,
      hpFirst: false
    })
  }
}

export function kernelDamage(
  env: KernelEnv,
  target: Creature,
  amount: number,
  opts: DamageOptions = {}
): DamageOutcome {
  const caster = env.caster
  const type = opts.type || env.powerMeta?.elemType || env.move.elemType || '无属性'
  if (!damageTypeList.includes(type)) {
    throw new ScriptError(`未知伤害属性 “${type}”`)
  }
  const attack = opts.attack || (env.powerMeta?.psType == '特殊' ? '特攻' : '物攻')
  const def = opts.def || (attack == '特攻' ? '特防' : '物防')
  const aspect = opts.aspect || env.powerMeta?.aspect || '无性相'
  if (!damageAspectList.includes(aspect)) {
    throw new ScriptError(`未知性相 “${aspect}”`)
  }
  const mod = opts.mod || '无加成'

  const linked = Boolean(opts.linked)
  const last = env.state.lastAttack
  if (linked && !last) {
    throw new ScriptError('附伤/反伤（linked）之前必须有一次普通伤害结算')
  }

  let victim = target
  let powerAmount = Math.max(0, Number(amount) || 0)
  let hpFloor: number | undefined
  let hpFirst = false
  let prevented = false
  let attackCanceled = false
  let reactionDis = 0

  // ── 反应：即将被攻击（掷骰前，可取消 / 改威力 / 转移目标 / 设 HP 下限 / 本次攻击劣势）──
  if (!linked && env.hooks.reaction) {
    const ctx: ReactionContext = {
      event: 'onAttacked',
      target: victim,
      attacker: caster,
      amount: powerAmount,
      canceled: false,
      hpFirst: false
    }
    env.hooks.reaction('onAttacked', ctx)
    if (ctx.canceled) {
      env.hooks.trace(`[反应] ${caster.name()} → ${victim.name()}：攻击被取消（未掷骰）`)
      env.hooks.roll({ label: `攻击掷骰 → ${victim.name()}`, detail: '被反应取消，未掷骰', value: 0 })
      return {
        damage: 0,
        crit: false,
        hit: false,
        d20: 0,
        natural: 0,
        rollPct: 0,
        type,
        def,
        attack,
        aspect,
        modifier: 0,
        linked: false,
        prevented: true,
        attackCanceled: true,
        redirected: false
      }
    }
    if (ctx.redirectTo && ctx.redirectTo !== victim) {
      env.hooks.trace(`[反应] 攻击目标转移：${victim.name()} → ${ctx.redirectTo.name()}`)
      victim = ctx.redirectTo
    }
    if (ctx.amount !== undefined && isFinite(Number(ctx.amount))) {
      powerAmount = Math.max(0, Number(ctx.amount))
    }
    hpFloor = ctx.hpFloor
    hpFirst = ctx.hpFirst
    reactionDis = Math.max(0, Math.min(20, Math.round(Number(ctx.attackDis) || 0)))
  }

  const defValue = Math.max(1, Math.floor(victim.getAttributeByName(def)))
  const baseMdf =
    victim.typeMdf(type) +
    victim.typeMdf(aspect) +
    victim.grandStatus().grandMdf +
    envTypeMdfTotal([type, aspect], caster, victim, env.world.env, worldMapView(env.world))
  const modifierRaw = opts.modifier !== undefined ? Number(opts.modifier) : linked ? last!.modifier : 0
  const modifier = isFinite(modifierRaw) ? modifierRaw : 0
  const totalMdf = baseMdf + modifier
  const stab = Math.floor(caster.typeStab(type))
  const cr = caster.battleLv()
  const atk = Math.max(1, Math.floor(caster.getAttackAttributeByName(attack)))
  const modValue = Math.floor(caster.getModifierByName(mod))
  const statusAdv =
    Math.floor(caster.getAttackAdvantageWithStatus(mod)) +
    Math.floor(victim.getUnderAttackAdvantageWithStatus())

  let natural = 0
  let crit = false
  let fumble = false
  let rollPct = 0
  let diceList: number[] = []
  let netAdv = 0
  let d = 0
  let a = 0
  const fixedNoRoll = !linked && Boolean(opts.noAttackRoll)

  if (linked) {
    natural = last!.natural
    crit = last!.crit
    rollPct = last!.rollPct
    diceList = [natural]
  } else if (fixedNoRoll) {
    // 无需攻击掷骰：固定原始掷骰 10，只计攻击掷骰加值 d（施法属性调整值 + 状态攻击修正），
    // 不计命中回避加值 a，不触发暴击/大失败。
    natural = 10
    crit = false
    fumble = false
    diceList = []
    a = 0
    d = modValue + statusAdv
    rollPct = Math.max(0, (10 + d) * 5)
  } else {
    netAdv = Math.round(Number(opts.adv) || 0) - Math.round(Number(opts.dis) || 0) - reactionDis
    netAdv = Math.max(-20, Math.min(20, netAdv))
    const diceCount = Math.abs(netAdv) + 1
    for (let i = 0; i < diceCount; i++) {
      diceList.push(1 + Math.floor(env.rng() * 20))
    }
    natural =
      netAdv > 0 ? Math.max(...diceList) : netAdv < 0 ? Math.min(...diceList) : diceList[0]
    a = caster.accuracy() - victim.evasion()
    if (opts.ignoreMissPenalty) a = Math.max(0, a)
    d = modValue + statusAdv
    const ctLimit =
      opts.critThreshold !== undefined
        ? Math.max(1, Math.min(20, Math.round(Number(opts.critThreshold) || 20)))
        : 20
    crit = opts.canCrit !== false && natural >= ctLimit
    fumble = opts.noFumble ? false : natural <= 1
    if (fumble) {
      rollPct = 0
    } else if (crit) {
      rollPct = Math.max(0, (natural + d + Math.max(0, a) + 10) * 5)
    } else {
      rollPct = Math.max(0, (natural + d + a) * 5)
    }
  }

  const raw = damageCalcRaw(powerAmount, cr, atk, defValue, stab, totalMdf, rollPct)
  let final = victim.attackDamageAfterToughness(raw)
  let hit = final > 0 && !fumble
  const shieldRatio = opts.shieldRatio && opts.shieldRatio >= 1 ? Math.floor(opts.shieldRatio) : 1

  // ── 反应：即将受到伤害（掷骰后、扣血前，可取消 / 改数值 / 转移 / 设 HP 下限 / 优先扣血）──
  if (!linked && env.hooks.reaction && final > 0) {
    const ctx: ReactionContext = {
      event: 'onDamageIncoming',
      target: victim,
      attacker: caster,
      amount: final,
      canceled: false,
      hpFirst,
      hpFloor
    }
    env.hooks.reaction('onDamageIncoming', ctx)
    if (ctx.canceled) {
      env.hooks.trace(`[反应] ${victim.name()} 抵挡/免疫了本次伤害（${final} → 0）`)
      final = 0
      hit = false
      prevented = true
    } else {
      const next = Math.max(0, Math.round(Number(ctx.amount ?? final)))
      if (next !== final) {
        env.hooks.trace(`[反应] 伤害量调整：${final} → ${next}`)
        final = next
      }
      if (ctx.redirectTo && ctx.redirectTo !== victim) {
        env.hooks.trace(`[反应] 伤害转移：${victim.name()} → ${ctx.redirectTo.name()}（${final}）`)
        victim = ctx.redirectTo
      }
      hpFirst = ctx.hpFirst
      hpFloor = ctx.hpFloor
      if (final <= 0) hit = false
    }
  }

  // HP 下限（挺住/守住）：限制最终伤害，使 HP 不会低于 floor
  if (!linked && final > 0 && hpFloor !== undefined) {
    const floor = Math.max(0, Math.floor(Number(hpFloor) || 0))
    const shieldCap = !hpFirst && victim.tempHP > 0 ? Math.ceil(victim.tempHP / shieldRatio) : 0
    const cap = Math.max(0, victim.currentHP - floor) + shieldCap
    if (cap < final) {
      env.hooks.trace(`[反应] HP 下限 ${floor} 生效：伤害 ${final} → ${cap}`)
      final = cap
      if (final <= 0) hit = false
    }
  }

  if (!linked) {
    env.state.lastAttack = {
      natural,
      crit,
      hit,
      rollPct,
      modifier,
      attackerCode: caster.code(),
      d,
      a
    }
  }

  const hpBefore = [victim.currentHP, victim.tempHP]
  const victimHpBefore = victim.currentHP
  if (final > 0) {
    if (hpFirst) {
      // 优先扣血：先扣 HP，剩余伤害再扣护盾
      const hpLoss = Math.min(final, Math.max(0, victim.currentHP))
      victim.currentHP -= hpLoss
      const rest = final - hpLoss
      if (rest > 0 && victim.tempHP > 0) {
        victim.tempHP = Math.max(0, victim.tempHP - Math.min(victim.tempHP, rest * shieldRatio))
      }
    } else {
      victim.takeHP([-final, 0], shieldRatio)
    }
  }
  const hpAfter = [victim.currentHP, victim.tempHP]
  if (showHP(hpBefore) != showHP(hpAfter)) {
    env.hooks.diff({
      kind: 'hp',
      code: victim.code(),
      owner: victim.name(),
      label: 'HP',
      before: showHP(hpBefore),
      after: showHP(hpAfter),
      reason: linked
        ? `${type}附伤${crit ? '（暴击）' : ''}`
        : `${type}伤害${crit ? '（暴击）' : ''}${fumble ? '（大失败）' : ''}`
    })
  }

  if (!linked) {
    env.hooks.roll({
      label: fixedNoRoll ? `伤害掷骰（无需攻击掷骰） → ${victim.name()}` : `攻击掷骰 → ${victim.name()}`,
      detail: fixedNoRoll
        ? `固定原始掷骰 10 + 修正 ${d}（不计命中回避），倍率 ${rollPct}%（不掷 d20，不暴击/大失败）`
        : `D20=${diceList.join('/')}→${natural}` +
          `${netAdv ? `（${netAdv > 0 ? '优势' : '劣势'} ${Math.abs(netAdv)} 层）` : ''}` +
          `${crit ? ' 暴击' : ''}${fumble ? ' 大失败' : ''}，倍率 ${rollPct}%`,
      value: natural
    })
  }
  const modText = modifier !== 0 ? ` + 修正(${modifier})` : ''
  env.hooks.trace(
    `[${linked ? '附伤' : '伤害'}] ${caster.name()} → ${victim.name()}：威力 ${Math.round(powerAmount * 100) / 100} × 等级系数 ${cr} × ${attack} ${atk}` +
      ` × 属性一致(${stab}) × 伤害修正(${baseMdf}${modText} → ${totalMdf})` +
      ` × 骰子(${rollPct}%, 原始掷骰=${natural}${fixedNoRoll ? ', 无需攻击掷骰' : ''}${crit ? ', 暴击' : ''}${fumble ? ', 大失败' : ''}${
        !linked && netAdv ? `, ${netAdv > 0 ? '优势' : '劣势'}${Math.abs(netAdv)}层` : ''
      })` +
      ` ÷ ${def} ${defValue} = ${final}（${type}${aspect == '无性相' ? '' : aspect}）`
  )

  // ── 反应：受到伤害后（可反击/叠层等；此时不再允许修改本次伤害）──
  if (!linked && final > 0 && env.hooks.reaction) {
    const ctx: ReactionContext = {
      event: 'onDamaged',
      target: victim,
      attacker: caster,
      amount: final,
      canceled: false,
      hpFirst: false
    }
    env.hooks.reaction('onDamaged', ctx)
  }

  // ── 死亡触发：伤害/后续反应结算后 HP 跨过 0 ──
  fireHpTransition(env, victim, victimHpBefore, caster)

  return {
    damage: final,
    crit,
    hit,
    d20: natural,
    natural,
    rollPct,
    type,
    def,
    attack,
    aspect,
    modifier,
    linked,
    prevented,
    attackCanceled,
    redirected: victim !== target
  }
}

export function kernelHeal(
  env: KernelEnv,
  target: Creature,
  amount: number,
  opts: HealOptions = {}
): number {
  let value = Math.max(0, Math.floor(Number(amount) || 0))
  let formulaDetail = ''
  if (opts.power) {
    // 威力治疗：与手动治疗模式同一公式
    // damageCalcRaw(威力, 战斗等级, 攻击属性, 200, STAB, 治疗修正, 掷骰倍率)
    const caster = env.caster
    const type = opts.type || env.powerMeta?.elemType || env.move.elemType || '无属性'
    if (!damageTypeList.includes(type)) {
      throw new ScriptError(`未知治疗属性 “${type}”`)
    }
    const aspect = opts.aspect || env.powerMeta?.aspect || '无性相'
    if (!damageAspectList.includes(aspect)) {
      throw new ScriptError(`未知性相 “${aspect}”`)
    }
    const attack = opts.attack || '特防'
    const mod = opts.mod || '无加成'
    const modifierRaw = opts.modifier !== undefined ? Number(opts.modifier) : 0
    const modifier = isFinite(modifierRaw) ? modifierRaw : 0
    // 与手动治疗模式（computeHealResult / healCalc）一致：战斗等级按 100 计
    const cr = 100
    const atk = Math.max(1, Math.floor(caster.getAttackAttributeByName(attack)))
    const stab = Math.floor(caster.typeStab(type))
    const baseMdf = envTypeMdfTotal(
      [type, aspect],
      caster,
      target,
      env.world.env,
      worldMapView(env.world)
    )
    const totalMdf = baseMdf + modifier
    const modValue = Math.floor(caster.getModifierByName(mod))
    const rollPct = Math.max(0, (10 + modValue) * 5)
    const power = Math.max(0, Number(amount) || 0)
    value = damageCalcRaw(power, cr, atk, 200, stab, totalMdf, rollPct)
    formulaDetail =
      `；威力公式：威力 ${Math.round(power * 100) / 100} × 战斗等级 ${cr} × 攻击属性 ${atk} / 200` +
      ` × STAB ${stab}% × 治疗修正 ${totalMdf} × 倍率 ${rollPct}%（关键属性 ${mod} 调整值 ${modValue}）`
  }
  const hpBefore = [target.currentHP, target.tempHP]
  const beforeHP = target.currentHP
  if (value > 0) target.takeHP([value, 0])
  const hpAfter = [target.currentHP, target.tempHP]
  const healed = Math.max(0, hpAfter[0] - hpBefore[0])
  if (showHP(hpBefore) != showHP(hpAfter)) {
    env.hooks.diff({
      kind: 'hp',
      code: target.code(),
      owner: target.name(),
      label: 'HP',
      before: showHP(hpBefore),
      after: showHP(hpAfter),
      reason: '治疗'
    })
  }
  env.hooks.trace(
    `[治疗] ${env.caster.name()} → ${target.name()}：回复 ${healed} HP（申请 ${value}${formulaDetail}）`
  )
  fireHpTransition(env, target, beforeHP, env.caster)
  return healed
}

export function kernelShield(
  env: KernelEnv,
  target: Creature,
  amount: number,
  stack: boolean = false
): number {
  const value = Math.max(0, Math.floor(Number(amount) || 0))
  const before = target.tempHP
  if (value > 0) target.takeHP([0, value], 1, stack)
  const after = target.tempHP
  const gained = Math.max(0, after - before)
  if (after != before) {
    env.hooks.diff({
      kind: 'shield',
      code: target.code(),
      owner: target.name(),
      label: '护盾',
      before: String(before),
      after: String(after),
      reason: '获得护盾'
    })
  }
  env.hooks.trace(`[护盾] ${env.caster.name()} → ${target.name()}：获得 ${gained} 护盾（${before} → ${after}）`)
  return gained
}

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

const RESOURCE_LABELS: Record<string, string> = {
  pp: 'PP',
  hp: 'HP',
  action: '动作',
  bonus: '附赠动作',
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
    reaction: 'currentReaction',
    mov: 'currentMov'
  }
  const field = fieldMap[key]
  if (!field) {
    throw new ScriptError(`未知资源 “${res}”（可用：pp / hp / action / bonus / reaction / mov）`)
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
