import type { Creature } from '../../model/Creature'
import type { Move } from '../../model/DataType'
import type { EnvMemory, MapMemory, PendingEffectRecord } from '../../model/GlobalMemory'
import type { MoveProgram, ReactionEvent, VarValue } from '../ir'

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
  /** onBeforeAttack / onAttacked 阶段追加的本次攻击掷骰优势层数（attackAdv） */
  attackAdv?: number
  /** onBeforeAttack / onAttacked 阶段追加的本次攻击掷骰劣势层数（attackDis） */
  attackDis?: number
  /** onBeforeAttack / onAttacked 阶段标记免疫本次攻击的所有劣势（ignoreDis） */
  ignoreDis?: boolean
  /** onBeforeAttack / onAttacked 阶段追加的伤害修正 x（attackModifier） */
  attackModifier?: number
  /** onBeforeAttack / onAttacked 阶段追加的暴击阈值偏移（attackCritThreshold，负=更容易暴击） */
  attackCritThresholdDelta?: number
  /** 本次攻击标签（如 ["普通攻击", "近战", "武器"]） */
  attackTags?: string[]
  /** onAttackRolled 阶段只读掷骰结果（D16） */
  hit?: boolean
  crit?: boolean
  rawRoll?: number
  /** 反应附加原因（如 onConcentrationEnd 的 "voluntary" / "broken" / "timeout"；onRest 的 "short" / "long"） */
  reason?: string
  /** 本次伤害/施放所用招式名（D15） */
  activeMoveName?: string
  /** 伤害类型元数据（D40） */
  damageType?: string
  damageAspect?: string
  damageDef?: string
  damageAttack?: string
  isStatusDamage?: boolean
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

export interface ZoneEntity {
  id: string
  name: string
  ownerCode: string
  moveName?: string
  /** 固定圆心坐标，或跟随生物 code */
  x?: number
  y?: number
  followCode?: string
  radius: number
  remaining?: number
  /** 任意附加数据（如难度、威力、属性、隐形标记等） */
  data?: Record<string, unknown>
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
  /** 持久区域 / 光环实体列表 */
  zones?: ZoneEntity[]
}

/** 把推演/提交世界的棋子与图形包装成环境计算所需的 MapMemory 视图（只读用途） */
export function worldMapView(world: RuntimeWorld): MapMemory {
  return { drawings: world.drawings ?? [], tokens: world.tokens } as unknown as MapMemory
}

export interface ManualRollRequest {
  /** 本次推演中的掷骰序号（0-based） */
  index: number
  /** 骰子类型：攻击 / 豁免 / 检定 / 通用 d20 / 普通骰表达式 */
  kind: 'attack' | 'save' | 'check' | 'd20' | 'dice'
  /** 面向 DM 的说明标签（如「皮卡丘 → 小火龙 攻击掷骰」） */
  label: string
  /** 可直接复制到菠萝的公式（如 "{2d20kh1}" / "{1d20}" / "{2d6+3}"） */
  formula: string
  /** 附加说明（如「填最终自然值 1–20；计算器自动计入 +6 与暴击/大失败」） */
  detail: string
  /** 合法输入范围 */
  min: number
  max: number
  /** 净优劣势层数（仅展示用） */
  netAdv?: number
  /**
   * 附加调整值：若设置，则 formula 与 min/max 均为含调整值的总值，
   * DM/PL 直接填总值后由运行时按 `total - bonus` 精确还原自然骰。
   */
  bonus?: number
}

export type ActionCostMode = 'auto' | 'action' | 'attackAction' | 'bonusAction' | 'reaction'

export interface KernelEnv {
  world: RuntimeWorld
  caster: Creature
  program: MoveProgram
  move: Move
  powerMeta?: PowerMeta
  moveKey: string
  rng: () => number
  /** 手动投骰模式：按序读取预填自然值，缺失时抛出 NeedManualRollError 中断推演 */
  rollNatural?: (req: Omit<ManualRollRequest, 'index'>) => number
  hooks: KernelHooks
  state: KernelState
  /** 本次施放的环位（临时升环后） */
  ring: number
  /** 招式基础环位（0 = 戏法） */
  baseRing: number
  /** 临时升环数 = ring - baseRing */
  upcast: number
  /** 攻击动作招式的资源消耗方式：action = 消耗普通动作，attackAction/auto = 消耗攻击动作（不足时自动拆分） */
  actionCostMode?: ActionCostMode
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
  /** 本次施放期间脚本已手动扣减过的施法者行动资源字段（避免与招式默认动作消耗重复扣减） */
  touchedCasterResources?: Set<string>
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
  /** 目标对本次属性/性相的基础抗性/易伤修正（>0 易伤，<0 抗性） */
  effectiveness: number
  /** 本次伤害被护盾吸收的量 */
  shieldAbsorbed: number
  linked: boolean
  /** 本次攻击/伤害被反应取消（免疫） */
  prevented: boolean
  /** 本次攻击在掷骰前被 onAttacked 反应取消（preventDamage）；用于豁免本次招式消耗 */
  attackCanceled: boolean
  /** 本次攻击/伤害被反应转移到其他目标 */
  redirected: boolean
  /** 本次攻击的标签 */
  tags?: string[]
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
  /** 优先扣血（先扣 HP 再扣护盾） */
  hpFirst?: boolean
  /** HP 下限（伤害不会使 HP 低于该值） */
  hpFloor?: number
  /** 攻击标签（如 ["普通攻击", "近战", "武器"]），透传至反应上下文 ctx.attackTags */
  tags?: string[]
  /** 原始 d20 掷骰保底（adv/dis 取值后、暴击/大失败判定前生效，范围 1–20） */
  naturalFloor?: number
  /** 原始 d20 掷骰加值（adv/dis 取值后、暴击/大失败判定前生效，结果钳制在 1–20） */
  naturalBonus?: number
  /** 暴击时额外加到攻击掷骰合计上的值（D31） */
  critRollBonus?: number
  /** 跳过攻击前目标反应 onAttacked（D34） */
  noPreAttackReactions?: boolean
  /** 外部预先掷出的原始 d20 掷骰结果（1–20，D50） */
  natural?: number
  /** 无视来自特定来源的属性/性相抗性（D46） */
  ignoreResistFrom?: ('race' | 'classes' | 'ability' | 'equip' | 'state' | 'change' | 'grandStatus')[]
}

export interface ShieldOptions {
  /** 是否与现有护盾叠加（默认 false） */
  stack?: boolean
  /** 将 amount 视为威力，按治疗/护盾公式计算 */
  power?: boolean
  /** 属性（默认招式属性） */
  type?: string
  /** 性相（默认无性相） */
  aspect?: string
  /** 攻击属性（缺省特防） */
  attack?: string
  /** 施法关键属性（缺省无加成） */
  mod?: string
  /** 护盾修正 x */
  modifier?: number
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
  /** 溢出最大 HP 的治疗量自动转为护盾（D28） */
  toShield?: boolean
}

