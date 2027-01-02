<script setup lang="ts">
import {
  formatMoveDurationText,
  formatMoveRangeText,
  formatMoveTypeText,
  isNoPowerPlaceholder
} from '@renderer/composables/multiTargetHelpers'
import { ref, computed, watch, onUpdated, nextTick, inject } from 'vue'
import VueNumberInput from '@chenfengyuan/vue-number-input'
import { autoResize, d20, valueToColor } from '@renderer/utils'
import { damageCalcRaw, showHP, handleHP } from '@renderer/model/Damage'
import {
  battleMemory,
  battleMemoryHeal,
  battleMemoryStatus,
  BattleMemory,
  currentMove,
  moveUseCharge,
  moveMemory,
  MoveMemory,
  surviveMemory,
  battleLv,
  battleLvStatus,
  spellTypeStab,
  spellTypeStabHeal,
  spellModifier,
  spellModifierHeal,
  spellModifierStatus,
  spellAttack,
  spellAttackHeal,
  spellAttackHealShield,
  lifeStealCalc,
  envTypeMdfTotal,
  envTypeMdfContributions,
  envEffectIntensity,
  envEffectIntensityContributions,
  localFieldEffectIntensityContributions,
  getAttackAdvantage,
  dicePct,
  applyHealResult,
  applyHealShieldResult,
  applyStatusResult,
  applyHealStatusResult,
  applyHealShieldStatusResult,
  toggleSurviveMemory,
  autoMemory
} from '@renderer/model/GlobalMemory'
import Creatures, { Creature } from '@renderer/model/Creature'
import {
  damageAspectList,
  damageAttackList,
  damageTypeList,
  modifierList,
  MovePower
} from '@renderer/model/DataType'
import type { EnvModifierContribution, PendingEffectRecord } from '@renderer/model/GlobalMemory'
import { factionColor } from '@renderer/gameScene/constants'
import AutoCastPanel from '@renderer/components/AutoCastPanel.vue'
import {
  notifyHpLifecycle,
  settleCreatureNewRound
} from '@renderer/automation/triggers'
import { applyMoveActionCostsForMove, getMoveActionCostOptions } from '@renderer/automation/kernel/stats'
import { findProgramForMove } from '@renderer/automation/library'
import type { ActionCostMode } from '@renderer/automation/kernel/types'
import { showToast } from '@renderer/toast'

const castMode = ref<'manual' | 'auto'>('manual')

interface TargetEntry {
  code: string
  damageMdfD: number
  diceroll: number
  dicerollD: number
  advantageDelta: number
  ctLimit: number
  enableAccuracyAdvance: number
  rollHistory: number[]
}

type TargetRollSettings = Pick<TargetEntry, 'diceroll' | 'ctLimit' | 'rollHistory'>

type PowerInputMode = 'move' | 'customPower' | 'directDamage'
type OpenPanelFn = (
  component: string,
  id: string,
  title: string,
  params?: Record<string, unknown>
) => void

const memory = ref<BattleMemory>(battleMemory.value)
const memoryHeal = ref<BattleMemory>(battleMemoryHeal.value)
const memoryStatus = ref<BattleMemory>(battleMemoryStatus.value)
const movem = ref<MoveMemory>(moveMemory.value)
const targets = ref<TargetEntry[]>([])
let lastTargetRollSettings: TargetRollSettings | null = null
const selectedTargetCodes = computed<Set<string>>(() => new Set(movem.value.targetCodes))
const batchAdvantage = ref<number>(0)
const batchDiceroll = ref<number>(10)
const batchDicerollD = ref<number>(0)
const batchDamageMdfD = ref<number>(0)
const healMode = ref<'heal' | 'shield'>('heal')
const statusMode = ref<'damage' | 'heal' | 'shield'>('damage')
const resolutionSelectionKey = ref('')
const showMoveDescription = ref(false)
const casterExpanded = ref(true)

function handleNewRound(c: Creature): void {
  const res = settleCreatureNewRound(c)
  const parts = [...res.errors, ...res.logs]
  if (parts.length == 0 && res.diffs.length > 0) parts.push(`${res.diffs.length} 项变化`)
  if (parts.length > 0) showToast(parts.join('；'), res.errors.length > 0 ? 'error' : 'info', 4000)
}

interface LifeSink {
  logs: string[]
  errors: string[]
}

/** 手动结算造成 HP 跨过 0 时触发 onDeath / onRevive 被动（与状态面板/自动招式一致） */
function collectLifecycle(
  target: Creature,
  beforeHP: number,
  sourceCode: string | null | undefined,
  sink: LifeSink
): void {
  const life = notifyHpLifecycle(target, beforeHP, sourceCode)
  sink.logs.push(...life.logs)
  sink.errors.push(...life.errors)
}

function flushLifeSink(sink: LifeSink): void {
  const parts = [...sink.errors, ...sink.logs]
  if (parts.length > 0) showToast(parts.join('；'), sink.errors.length > 0 ? 'error' : 'info', 4000)
}

// ── 待生效的后续效果（点击徽标跳转到独立「后续效果」面板） ──
const pendingEffects = computed<PendingEffectRecord[]>(() => autoMemory.value.pendingEffects ?? [])
const pendingReadyCount = computed(
  () => pendingEffects.value.filter((r) => r.state == 'ready' || r.state == 'expired').length
)

function openPendingPanel(): void {
  openPanel?.('PendingEffectsPanel', 'panel-pending', '后续效果', {})
}

// ── 结算防重复：本次结算输入签名 + 本次施法消耗是否已结算 ──
const costSettled = ref(false)
const manualActionCostMode = ref<ActionCostMode>('auto')
const expandedTuneCodes = ref<Record<string, boolean>>({})

function toggleTargetTune(code: string): void {
  expandedTuneCodes.value[code] = !expandedTuneCodes.value[code]
}

function hasCustomTune(entry: TargetEntry): boolean {
  return (
    entry.damageMdfD !== batchDamageMdfD.value ||
    entry.advantageDelta !== batchAdvantage.value ||
    entry.dicerollD !== batchDicerollD.value ||
    entry.ctLimit !== memory.value.ctLimit ||
    Boolean(entry.enableAccuracyAdvance) !== Boolean(memory.value.enableAccuracyAdvance)
  )
}
const manualActionCostOptions = computed(() => {
  const mv = currentMove()
  if (!mv) return []
  return getMoveActionCostOptions(mv, mv.ring, findProgramForMove(mv))
})
const appliedSettlementKey = ref('')

function currentCostPP(): number {
  if (atkType.value == 3) return memoryStatus.value.costPP
  if (atkType.value == 2) return memoryHeal.value.costPP
  if (atkType.value == 0) return movem.value.nullCostPP
  return memory.value.costPP
}

const costApplied = computed(() => costSettled.value && currentCostPP() <= 0)

/** 当前招式的使用次数已用尽（maxCharge > 0 且 charge <= 0） */
const chargeExhausted = computed(() => {
  const mv = currentMove()
  return mv.maxCharge > 0 && mv.charge <= 0
})

/** 本次结算会真正消耗使用次数且次数已用尽：阻止施放（已结算后的「再次应用」不重复扣次数，不拦截） */
const chargeBlocked = computed(
  () => chargeExhausted.value && !(currentCostPP() <= 0 && costSettled.value)
)

function notifyChargeExhausted(): void {
  const mv = currentMove()
  showToast(`招式「${mv.name}」使用次数已用尽（0 / ${mv.maxCharge}）`, 'error', 3500)
}

function scalarConfigKey(obj: object, exclude: string[]): string {
  const rec = obj as Record<string, unknown>
  return Object.keys(rec)
    .filter((k) => !exclude.includes(k) && ['number', 'string', 'boolean'].includes(typeof rec[k]))
    .sort()
    .map((k) => `${k}=${String(rec[k])}`)
    .join('&')
}

const settlementKey = computed(() => {
  const targetKey = targets.value
    .map((t) =>
      [
        t.code,
        t.damageMdfD,
        t.diceroll,
        t.dicerollD,
        t.advantageDelta,
        t.ctLimit,
        t.enableAccuracyAdvance
      ].join(':')
    )
    .join(',')
  return [
    atkType.value,
    memory.value.attacker?.code() ?? '',
    currentMove().name,
    movem.value.selectedPowerIdx,
    healMode.value,
    statusMode.value,
    scalarConfigKey(memory.value, ['costPP']),
    scalarConfigKey(memoryHeal.value, ['costPP']),
    scalarConfigKey(memoryStatus.value, ['costPP']),
    scalarConfigKey(movem.value, ['nullCostPP', 'selectedMove', 'selectedPowerIdx', 'targetCodes']),
    targetKey
  ].join('||')
})

const settlementApplied = computed(
  () => appliedSettlementKey.value !== '' && appliedSettlementKey.value === settlementKey.value
)

function markSettlementApplied(): void {
  appliedSettlementKey.value = settlementKey.value
}

function toggleMoveDescription(): void {
  showMoveDescription.value = !showMoveDescription.value
}

function toggleCasterExpanded(): void {
  casterExpanded.value = !casterExpanded.value
}
const damageDefList = ['物理', '特殊']
const openPanel = inject<OpenPanelFn>('openPanel')
const factionOrder: Record<string, number> = { 玩家: 0, 友方: 1, 中立: 2, 敌方: 3 }

const atkType = computed(() => memory.value.attackType)
const casterMoveList = computed(() => memory.value.attacker?.getMoveInMemoryList() ?? [])
const moveSearch = ref('')
const moveDropdownOpen = ref(false)
const moveActiveIndex = ref(-1)
const moveActiveByKey = ref(false)
const moveListRef = ref<HTMLUListElement | null>(null)
const filteredMoveList = computed(() => {
  const query = moveSearch.value.trim().toLowerCase()
  const selected = movem.value.selectedMove.trim().toLowerCase()
  // 已选中招式时输入框内就是完整招式名，此时应展示全部已预备招式，
  // 否则浏览器/筛选逻辑只会剩下当前这一项，无法直接切换。
  if (!query || query === selected) return casterMoveList.value
  return casterMoveList.value.filter((name) => name.toLowerCase().includes(query))
})
const activeMoveOptionId = computed(() =>
  moveDropdownOpen.value && moveActiveIndex.value >= 0
    ? moveOptionId(moveActiveIndex.value)
    : undefined
)
const sortedCasters = computed<Creature[]>(() =>
  [...Creatures.value].sort((a, b) => {
    const diff = b.initiative() + b.tempInitiative - (a.initiative() + a.tempInitiative)
    if (diff != 0) return diff
    return (factionOrder[a.faction] ?? 4) - (factionOrder[b.faction] ?? 4)
  })
)

function chooseCaster(code: string): void {
  memory.value.attacker = Creatures.value.find((c) => c.code() == code) ?? null
}

function currentPower(): MovePower | null {
  return currentMove().powerList[movem.value.selectedPowerIdx] ?? null
}

function customPowerEnabled(): boolean {
  return memory.value.customPowerEnabled != 0
}

function hasPowerSelection(): boolean {
  if (customPowerEnabled() && memory.value.attacker != null && currentMove().name.length > 0) {
    return true
  }
  const power = currentPower()
  return power != null
}

function currentMoveRangeText(): string {
  return formatMoveRangeText(currentMove())
}

function currentMoveDurationText(): string {
  return formatMoveDurationText(currentMove())
}

function currentMoveTypeText(): string {
  return formatMoveTypeText(currentMove())
}

function currentSpellModName(): string {
  if (atkType.value == 1) return memory.value.spellMod
  if (atkType.value == 2) return memoryHeal.value.spellMod
  if (atkType.value == 3) return memoryStatus.value.spellMod
  return currentMove().castAbility
}

function currentSpellTypeStabText(): string {
  if (atkType.value == 1) {
    const directDamage = currentPowerInputMode() == 'directDamage'
    const type = directDamage ? memory.value.damageType : memory.value.spellType
    return `${type}（${directDamage ? 0 : spellTypeStab()}）`
  }
  if (atkType.value == 2) {
    return `${memoryHeal.value.spellType}（${spellTypeStabHeal()}）`
  }
  if (atkType.value == 3) {
    const type =
      currentPowerInputMode() == 'directDamage'
        ? memoryStatus.value.damageType
        : memoryStatus.value.spellType
    return `${type}（0）`
  }
  return `${currentMove().elemType}（0）`
}

function collapsedCasterSummary(): string {
  if (atkType.value == 1) {
    const aspect = memory.value.damageAspect == '无性相' ? '' : memory.value.damageAspect
    return `${memory.value.spellName} / 威力 ${memory.value.effect} / ${memory.value.damageType}${memory.value.damageDef}${aspect}`
  }
  if (atkType.value == 2) {
    return `${memoryHeal.value.spellName} / 威力 ${memoryHeal.value.effect}`
  }
  if (atkType.value == 3) {
    return `${memoryStatus.value.spellName} / 威力 ${memoryStatus.value.effect}`
  }
  return ''
}

function normalizeCustomPowerFields(): void {
  const mem = memory.value
  if (!isFinite(mem.customPower)) mem.customPower = 50
  mem.customPower = Math.max(0, Math.floor(mem.customPower))
  if (!damageTypeList.includes(mem.customPowerDamageType)) {
    mem.customPowerDamageType = '无属性'
  }
  if (!damageDefList.includes(mem.customPowerDamageDef)) {
    mem.customPowerDamageDef = '物理'
  }
  if (!damageAspectList.includes(mem.customPowerDamageAspect)) {
    mem.customPowerDamageAspect = '无性相'
  }
}

function powerOptionLabel(power: MovePower): string {
  if (isNoPowerPlaceholder(power)) return '无威力'
  if (power.power == 0) {
    const effectType =
      power.elemType == '治疗' || power.elemType == '护盾'
        ? power.elemType
        : `${power.elemType}${power.isStatus ? '状态' : ''}`
    return `无威力 · ${effectType}${power.extra}`
  }
  return power.message()
}

function resolutionModeLabel(): string {
  if (atkType.value == 1) return '攻击'
  if (atkType.value == 2) return healMode.value == 'heal' ? '治疗' : '护盾'
  if (atkType.value == 3) {
    return statusMode.value == 'damage' ? '状态伤害' : statusMode.value == 'heal' ? '治疗' : '护盾'
  }
  return '无效果'
}

function canUseDirectDamageMode(): boolean {
  return atkType.value == 1 || atkType.value == 3
}

function hasPositiveDirectDamage(mem: BattleMemory): boolean {
  return isFinite(mem.customDamage) && mem.customDamage > 0
}

function currentPowerInputMode(): PowerInputMode {
  if (customPowerEnabled()) return 'customPower'
  if (atkType.value == 1 && hasPositiveDirectDamage(memory.value)) return 'directDamage'
  if (atkType.value == 3 && hasPositiveDirectDamage(memoryStatus.value)) return 'directDamage'
  return 'move'
}

function activeDirectDamageMemory(): BattleMemory | null {
  if (atkType.value == 1) return memory.value
  if (atkType.value == 3) return memoryStatus.value
  return null
}

function setPowerInputMode(mode: PowerInputMode): void {
  if (mode == 'move') {
    memory.value.customPowerEnabled = 0
    memory.value.customDamage = 0
    memoryStatus.value.customDamage = 0
    setCurrentMove()
    return
  }

  if (mode == 'customPower') {
    memory.value.customDamage = 0
    memoryStatus.value.customDamage = 0
    memory.value.customPowerEnabled = 1
    setCurrentMove()
    return
  }

  memory.value.customPowerEnabled = 0
  const previousAttackDamage = memory.value.customDamage
  const previousStatusDamage = memoryStatus.value.customDamage
  setCurrentMove()

  const directMemory = activeDirectDamageMemory()
  if (!directMemory) return

  memory.value.customDamage = 0
  memoryStatus.value.customDamage = 0
  const previousDamage = directMemory == memory.value ? previousAttackDamage : previousStatusDamage
  directMemory.customDamage =
    isFinite(previousDamage) && previousDamage > 0 ? Math.floor(previousDamage) : 1
}

function normalizedCustomDamage(mem: BattleMemory): number {
  if (!isFinite(mem.customDamage)) mem.customDamage = 0
  mem.customDamage = Math.max(0, Math.floor(mem.customDamage))
  return mem.customDamage
}

function normalizedShieldDamageRatio(mem: BattleMemory): number {
  if (!isFinite(mem.shieldDamageRatio)) mem.shieldDamageRatio = 1
  mem.shieldDamageRatio = Math.max(1, Math.floor(mem.shieldDamageRatio))
  return mem.shieldDamageRatio
}

function customDamageWithMdf(mem: BattleMemory, mdf: number): number {
  return damageCalcRaw(normalizedCustomDamage(mem), 100, 1, 1, 0, mdf, 100)
}

function syncDamageDefense(mem: BattleMemory): void {
  mem.damageDefense = mem.damageDef == '物理' ? '物防' : '特防'
}

function syncTargetBonuses(defaultAdvantage: number): void {
  for (const entry of targets.value) {
    // 切换技能后，目标的结算加成仍应与上方保留的公共加成一致。
    entry.damageMdfD = batchDamageMdfD.value
    entry.dicerollD = batchDicerollD.value
    entry.advantageDelta = defaultAdvantage
    entry.enableAccuracyAdvance = memory.value.enableAccuracyAdvance
  }
}

function setCurrentMove(): void {
  const caster = memory.value.attacker
  const mov = currentMove()
  const moveNameKey = `${caster?.code() ?? ''}:${mov.name}`
  // 重新选择招式/施法者/威力视为新的一次施法：重置消耗与已应用状态
  costSettled.value = false
  appliedSettlementKey.value = ''

  movem.value.dcDelta = 0
  movem.value.selectedPowerIdx = Math.min(
    Math.max(0, movem.value.selectedPowerIdx),
    mov.powerList.length - 1
  )
  const pwr = currentPower()
  if (!caster || !mov.name) {
    memory.value.attackType = 0
    return
  }

  let costPPOverride = mov.costPP
  if (pwr) {
    const ppMatch = /([0-9]+)[Pp][Pp]/.exec(pwr.extra)
    if (ppMatch) costPPOverride = Number(ppMatch[1])
  }

  let elemTypeOverride = mov.elemType
  if (pwr) {
    for (const name of damageTypeList) {
      if (pwr.extra.includes(name)) elemTypeOverride = name
    }
  }

  let spellAttackOverride =
    (pwr?.psType ?? memory.value.customPowerDamageDef) == '物理' ? '物攻' : '特攻'
  if (pwr) {
    for (const name of damageAttackList) {
      if (pwr.extra.includes(name)) spellAttackOverride = name
    }
  }

  let spellModOverride = mov.castAbility
  if (pwr) {
    for (const name of modifierList) {
      if (pwr.extra.includes(name)) spellModOverride = name
    }
  }

  let advantageOverride: number | null = null
  if (pwr) {
    const advMatch = pwr.extra.match(/([0-9]+)\s*优势/)
    const disMatch = pwr.extra.match(/([0-9]+)\s*劣势/)
    if (advMatch) advantageOverride = Number(advMatch[1])
    else if (disMatch) advantageOverride = -Number(disMatch[1])
  }

  const defaultAdvantage = advantageOverride ?? batchAdvantage.value

  if (!pwr || (isNoPowerPlaceholder(pwr) && !customPowerEnabled())) {
    memory.value.attackType = 0
    movem.value.nullCostPP = costPPOverride
    movem.value.lastMoveName = pwr ? `${moveNameKey}:${pwr.idx}:move` : moveNameKey
    return
  }

  const damageDefense = pwr.psType == '物理' ? '物防' : '特防'
  const selectionKey = `${moveNameKey}:${pwr.idx}`
  const powerKey = `${selectionKey}:${customPowerEnabled() ? 'custom' : 'move'}`
  const isNewPower = powerKey != movem.value.lastMoveName

  if (selectionKey != resolutionSelectionKey.value) {
    if (pwr.isStatus) {
      statusMode.value =
        pwr.elemType == '治疗' ? 'heal' : pwr.elemType == '护盾' ? 'shield' : 'damage'
    } else if (!damageTypeList.includes(pwr.elemType)) {
      healMode.value = pwr.elemType == '护盾' ? 'shield' : 'heal'
    }
    resolutionSelectionKey.value = selectionKey
  }

  if (pwr.isStatus) {
    memory.value.attackType = 3
    memoryStatus.value.costPP = costPPOverride
    memoryStatus.value.battleLvD = 0
    memoryStatus.value.spellName = mov.name
    memoryStatus.value.effect = pwr.power
    memoryStatus.value.spellType = elemTypeOverride
    memoryStatus.value.spellTypeStabD = 0
    memoryStatus.value.spellAttack = spellAttackOverride
    memoryStatus.value.spellAttackD = 0
    memoryStatus.value.spellMod = spellModOverride
    memoryStatus.value.spellModD = 0
    memoryStatus.value.damageType = pwr.elemType
    memoryStatus.value.damageAspect = pwr.aspect
    memoryStatus.value.damageDef = pwr.psType
    memoryStatus.value.damageDefense = damageDefense
    memoryStatus.value.damageDefenseD = 0
    memoryStatus.value.customDamage = 0
    memoryStatus.value.enableCT = 0
    memoryStatus.value.enableMiss = 0
    memoryStatus.value.enableAccuracyAdvance = 0
    if (isNewPower) {
      memoryStatus.value.damageMdfD = 0
      memoryStatus.value.dicerollD = 0
      memoryStatus.value.advantageDelta = defaultAdvantage
    }
  } else if (damageTypeList.includes(pwr.elemType)) {
    memory.value.attackType = 1
    memory.value.costPP = costPPOverride
    memory.value.battleLvD = 0
    memory.value.spellName = mov.name
    memory.value.effect = pwr.power
    memory.value.spellType = elemTypeOverride
    memory.value.spellTypeStabD = 0
    memory.value.spellAttack = spellAttackOverride
    memory.value.spellAttackD = 0
    memory.value.spellMod = spellModOverride
    memory.value.spellModD = 0
    memory.value.damageType = pwr.elemType
    memory.value.damageAspect = pwr.aspect
    memory.value.damageDef = pwr.psType
    memory.value.damageDefense = damageDefense
    memory.value.damageDefenseD = 0
    memory.value.customDamage = 0
    memory.value.enableCT = 1
    memory.value.enableMiss = 1
    memory.value.enableAccuracyAdvance = 1
    if (isNewPower) {
      memory.value.damageMdfD = 0
      memory.value.dicerollD = 0
      memory.value.advantageDelta = defaultAdvantage
      memory.value.lifeStealPercent = 0
    }
  } else {
    memory.value.attackType = 2
    memoryHeal.value.costPP = costPPOverride
    memoryHeal.value.battleLvD = 100 - caster.battleLv()
    memoryHeal.value.spellName = mov.name
    memoryHeal.value.effect = pwr.power
    memoryHeal.value.spellType = elemTypeOverride
    memoryHeal.value.spellTypeStabD = 0
    memoryHeal.value.spellAttack = '特防'
    memoryHeal.value.spellAttackShield = '物防'
    for (const name of damageAttackList) {
      if (pwr.extra.includes(name)) {
        memoryHeal.value.spellAttack = name
        memoryHeal.value.spellAttackShield = name
      }
    }
    memoryHeal.value.spellAttackD = 0
    memoryHeal.value.spellAttackShieldD = 0
    memoryHeal.value.spellMod = spellModOverride
    memoryHeal.value.spellModD = 0
    memoryHeal.value.damageType = pwr.elemType
    memoryHeal.value.damageAspect = pwr.aspect
    memoryHeal.value.damageDef = pwr.psType
    memoryHeal.value.damageDefense = damageDefense
    memoryHeal.value.damageDefenseD = 0
    memoryHeal.value.customDamage = 0
    memoryHeal.value.enableCT = 1
    memoryHeal.value.enableMiss = 0
    memoryHeal.value.enableAccuracyAdvance = 0
    if (isNewPower) {
      memoryHeal.value.damageMdfD = 0
      memoryHeal.value.dicerollD = 0
      memoryHeal.value.advantageDelta = defaultAdvantage
    }
  }

  if (customPowerEnabled()) {
    normalizeCustomPowerFields()
    if (memory.value.attackType == 1) {
      memory.value.effect = memory.value.customPower
      memory.value.spellType = memory.value.customPowerDamageType
      memory.value.damageType = memory.value.customPowerDamageType
      memory.value.damageDef = memory.value.customPowerDamageDef
      memory.value.damageAspect = memory.value.customPowerDamageAspect
      memory.value.damageDefense = memory.value.customPowerDamageDef == '物理' ? '物防' : '特防'
      memory.value.spellAttack = memory.value.customPowerDamageDef == '物理' ? '物攻' : '特攻'
    } else if (memory.value.attackType == 2) {
      memoryHeal.value.effect = memory.value.customPower
    } else if (memory.value.attackType == 3) {
      memoryStatus.value.effect = memory.value.customPower
    }
  }

  if (isNewPower) {
    batchAdvantage.value = defaultAdvantage
    syncTargetBonuses(defaultAdvantage)
  }
  movem.value.lastMoveName = powerKey
  ensureTargetData()
}

function moveOptionId(index: number): string {
  return `spell-move-option-${index}`
}

function openMoveDropdown(): void {
  if (moveDropdownOpen.value) return
  moveDropdownOpen.value = true
  moveActiveByKey.value = false
  const selectedIdx = filteredMoveList.value.indexOf(movem.value.selectedMove)
  moveActiveIndex.value =
    selectedIdx >= 0 ? selectedIdx : filteredMoveList.value.length > 0 ? 0 : -1
}

function closeMoveDropdown(restoreOnly = false): void {
  moveDropdownOpen.value = false
  moveActiveIndex.value = -1
  if (!restoreOnly) {
    const typed = moveSearch.value.trim().toLowerCase()
    if (typed && typed != movem.value.selectedMove.trim().toLowerCase()) {
      const exact = casterMoveList.value.find((name) => name.toLowerCase() == typed)
      if (exact) {
        selectMove(exact)
        return
      }
    }
  }
  moveSearch.value = movem.value.selectedMove
}

function selectMove(name: string): void {
  if (!casterMoveList.value.includes(name)) return
  const changed = movem.value.selectedMove != name
  movem.value.selectedMove = name
  moveSearch.value = name
  moveDropdownOpen.value = false
  moveActiveIndex.value = -1
  if (changed) setCurrentMove()
}

function onMoveInput(event: Event): void {
  moveSearch.value = (event.target as HTMLInputElement).value
  moveDropdownOpen.value = true
  moveActiveByKey.value = false
  moveActiveIndex.value = filteredMoveList.value.length > 0 ? 0 : -1
}

function moveActive(delta: number): void {
  if (!moveDropdownOpen.value) openMoveDropdown()
  const list = filteredMoveList.value
  if (list.length == 0) {
    moveActiveIndex.value = -1
    return
  }
  moveActiveByKey.value = true
  const current = moveActiveIndex.value
  if (current < 0) {
    moveActiveIndex.value = delta > 0 ? 0 : list.length - 1
  } else {
    moveActiveIndex.value = (current + delta + list.length) % list.length
  }
  nextTick(() => {
    const el = moveListRef.value?.children[moveActiveIndex.value] as HTMLElement | undefined
    el?.scrollIntoView({ block: 'nearest' })
  })
}

function commitMoveInput(): void {
  const list = filteredMoveList.value
  const active = moveActiveIndex.value
  const hasActive = moveDropdownOpen.value && active >= 0 && active < list.length
  const typed = moveSearch.value.trim().toLowerCase()
  const exact = casterMoveList.value.find((name) => name.toLowerCase() == typed)
  if (moveActiveByKey.value && hasActive) {
    selectMove(list[active])
    return
  }
  if (exact) {
    selectMove(exact)
    return
  }
  if (hasActive) {
    selectMove(list[active])
    return
  }
  closeMoveDropdown(true)
}

function handleMoveFocusOut(event: FocusEvent): void {
  const next = event.relatedTarget as Node | null
  if (next && (event.currentTarget as HTMLElement).contains(next)) return
  closeMoveDropdown()
}

watch(
  () => movem.value.selectedMove,
  (name) => {
    moveSearch.value = name
  },
  { immediate: true }
)

function moveWheel(event: { preventDefault(): unknown; deltaY: number }): void {
  const moveList = casterMoveList.value
  if (moveList.length > 0) {
    const index = moveList.indexOf(movem.value.selectedMove)
    if (event.deltaY < 0) movem.value.selectedMove = moveList[Math.max(index - 1, 0)]
    else if (event.deltaY > 0)
      movem.value.selectedMove = moveList[Math.min(index + 1, moveList.length - 1)]
    movem.value.selectedPowerIdx = 1
  } else {
    movem.value.selectedMove = ''
  }
  setCurrentMove()
  event.preventDefault()
}

function movePowerWheel(event: { preventDefault(): unknown; deltaY: number }): void {
  if (currentMove().powerList.length > 0) {
    if (event.deltaY < 0) movem.value.selectedPowerIdx -= 1
    else if (event.deltaY > 0) movem.value.selectedPowerIdx += 1
    movem.value.selectedPowerIdx = Math.min(
      Math.max(0, movem.value.selectedPowerIdx),
      currentMove().powerList.length - 1
    )
    setCurrentMove()
  }
  event.preventDefault()
}

function currentDC(): number {
  const caster = memory.value.attacker
  if (!caster) return 10 + movem.value.dcDelta
  return (
    caster.getMoveDC(currentMove().name) +
    movem.value.dcDelta +
    envEffectIntensity(currentMove().elemType, caster)
  )
}

const envDcContributions = computed<EnvModifierContribution[]>(() => {
  const caster = memory.value.attacker
  if (!caster || currentMove().name.length <= 0) return []
  return envEffectIntensityContributions(currentMove().elemType, caster)
})

const envDamageMdfContributions = computed<EnvModifierContribution[]>(() => {
  const caster = memory.value.attacker
  if (!caster || currentMove().name.length <= 0 || !hasPowerSelection()) return []
  if (atkType.value == 1) {
    return envTypeMdfContributions(
      [memory.value.damageType, memory.value.damageAspect],
      caster,
      null
    )
  }
  if (atkType.value == 2) {
    return envTypeMdfContributions(
      [memoryHeal.value.damageType, memoryHeal.value.damageAspect],
      caster,
      null
    )
  }
  if (atkType.value == 3) {
    return envTypeMdfContributions(
      [memoryStatus.value.damageType, memoryStatus.value.damageAspect],
      caster,
      null
    )
  }
  return []
})

function contributionTotal(items: EnvModifierContribution[]): number {
  return items.reduce((sum, item) => sum + item.value, 0)
}

function contributionValueText(value: number): string {
  const rounded = Math.round(value * 10) / 10
  return `${rounded > 0 ? '+' : ''}${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}`
}

function contributionListText(items: EnvModifierContribution[]): string {
  return items
    .map((item) => `${item.name} ${item.layers}层 ${contributionValueText(item.value)}`)
    .join('、')
}

function setSaveForTargets(skill: string): void {
  surviveMemory.value.chosen = new Set(movem.value.targetCodes)
  surviveMemory.value.checkSkill = skill
  surviveMemory.value.isSave = 1
  surviveMemory.value.rollMode = 'save'
  surviveMemory.value.abilityOverride = ''
  surviveMemory.value.difficulty = currentDC()
  surviveMemory.value.chooseMode = 0
  openPanel?.('SurvivePanel', 'panel-survive', '检定与豁免', {})
}

function targetDisplayName(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return '未命名'
  // 目标卡片空间有限，只展示第一个名字，避免中英文全名撑破卡片被操作按钮遮挡。
  const first = trimmed.split(/[\s(（]/)[0].trim()
  return first || trimmed
}

function targetFieldEffectContributions(entry: TargetEntry): EnvModifierContribution[] {
  return localFieldEffectIntensityContributions(
    currentMove().elemType,
    getCreature(entry.code) ?? null
  )
}

function targetFieldEffectHint(entry: TargetEntry): string {
  const items = targetFieldEffectContributions(entry)
  if (items.length == 0) return ''
  return `非全局场地使效应强度 ${contributionValueText(contributionTotal(items))}：${contributionListText(items)}`
}

function targetDamageEnvContributions(entry: TargetEntry): EnvModifierContribution[] {
  const caster = memory.value.attacker
  const defender = getCreature(entry.code) ?? null
  if (!caster || !defender) return []
  if (atkType.value == 1) {
    return envTypeMdfContributions(
      [memory.value.damageType, memory.value.damageAspect],
      caster,
      defender
    )
  }
  if (atkType.value == 2) {
    return envTypeMdfContributions(
      [memoryHeal.value.damageType, memoryHeal.value.damageAspect],
      caster,
      defender
    )
  }
  if (atkType.value == 3) {
    return envTypeMdfContributions(
      [memoryStatus.value.damageType, memoryStatus.value.damageAspect],
      caster,
      defender
    )
  }
  return []
}

function targetDamageEnvHint(entry: TargetEntry): string {
  const items = targetDamageEnvContributions(entry)
  if (items.length == 0) return ''
  return `环境 ${contributionValueText(contributionTotal(items))}：${contributionListText(items)}`
}

function openConcentrationSave(entry: TargetEntry, damage: number): void {
  const defender = getCreature(entry.code)
  if (!defender || !defender.concentrating || damage <= 0) return
  toggleSurviveMemory(
    defender.code(),
    '专注',
    1,
    defender.concentrationSaveFromDamage(damage, currentDC())
  )
  surviveMemory.value.chooseMode = 1
  openPanel?.('SurvivePanel', 'panel-survive', '检定与豁免', {})
}

function openDamageDetails(entry: TargetEntry): void {
  const mem = memory.value
  const defender = getCreature(entry.code)
  if (!mem.attacker || !defender) return
  mem.defender = defender
  mem.damageMdfD = entry.damageMdfD
  mem.diceroll = entry.diceroll
  mem.dicerollD = entry.dicerollD
  openPanel?.('BattlePanel', 'panel-battle', '伤害详细编辑', {})
}

watch(
  () => memory.value.attacker?.code() ?? '',
  () => {
    const caster = memory.value.attacker
    if (!caster) {
      movem.value.selectedMove = ''
      return
    }
    caster.shallowRefresh()
    if (!casterMoveList.value.includes(movem.value.selectedMove)) {
      movem.value.selectedMove = casterMoveList.value[0] ?? ''
      movem.value.selectedPowerIdx = 1
    }
    setCurrentMove()
  },
  { immediate: true }
)

watch(
  () => [
    memory.value.customPower,
    memory.value.customPowerDamageType,
    memory.value.customPowerDamageDef,
    memory.value.customPowerDamageAspect
  ],
  () => {
    if (customPowerEnabled()) setCurrentMove()
  }
)

function ensureTargetData(): void {
  const creaturesByCode = new Map(Creatures.value.map((creature) => [creature.code(), creature]))
  const defenderCodes = new Set(
    movem.value.targetCodes.filter((code) => code != 'DM' && creaturesByCode.has(code))
  )
  const removedTargets = targets.value.filter((target) => !defenderCodes.has(target.code))
  const previousTarget = removedTargets[0] ?? targets.value[0]
  if (previousTarget) {
    lastTargetRollSettings = {
      diceroll: previousTarget.diceroll,
      ctLimit: previousTarget.ctLimit,
      rollHistory: [...previousTarget.rollHistory]
    }
  }
  for (const code of defenderCodes) {
    const creature = creaturesByCode.get(code)
    const autoCrit =
      !movem.value.dmControlRoll &&
      atkType.value == 1 &&
      (creature?.grandStatus().autoCrit ?? false)
    const existing = targets.value.find((t) => t.code == code)
    if (!existing) {
      // 更换目标沿用已有结算设置；取消全部目标后也保留最后一组设置。
      const inherited = removedTargets.shift() ?? lastTargetRollSettings
      const diceroll = inherited?.diceroll ?? (autoCrit ? 20 : memory.value.diceroll)
      targets.value.push({
        code,
        damageMdfD: batchDamageMdfD.value,
        diceroll,
        dicerollD: batchDicerollD.value,
        advantageDelta: batchAdvantage.value,
        ctLimit: inherited?.ctLimit ?? memory.value.ctLimit,
        enableAccuracyAdvance: memory.value.enableAccuracyAdvance,
        rollHistory: inherited ? [...inherited.rollHistory] : [diceroll]
      })
    }
  }
  // remove deselected
  targets.value = targets.value.filter((target) => defenderCodes.has(target.code))
}

watch(() => [...movem.value.targetCodes].sort().join('\u0000'), ensureTargetData, {
  immediate: true
})
watch(() => Creatures.value.length, ensureTargetData)
watch(atkType, ensureTargetData)

function getCreature(code: string): Creature | undefined {
  return Creatures.value.find((c) => c.code() == code)
}

function toggleChosen(code: string): void {
  if (selectedTargetCodes.value.has(code)) {
    movem.value.targetCodes = movem.value.targetCodes.filter((targetCode) => targetCode != code)
  } else {
    movem.value.targetCodes = [...movem.value.targetCodes, code]
  }
  ensureTargetData()
}

// ── 批量操作 ──

function batchRoll(): void {
  if (movem.value.dmControlRoll) {
    for (const entry of targets.value) setControlledRoll(entry, batchDiceroll.value)
    return
  }

  for (const t of targets.value) {
    if (atkType.value == 1) {
      const c = getCreature(t.code)
      if (c?.grandStatus().autoCrit) {
        t.diceroll = 20
        t.rollHistory = [20]
        continue
      }
    }
    const n = 1 + Math.abs(t.advantageDelta)
    const rolls = Array.from({ length: n }, () => d20())
    t.rollHistory = rolls
    t.diceroll =
      t.advantageDelta > 0
        ? Math.max(...rolls)
        : t.advantageDelta < 0
          ? Math.min(...rolls)
          : rolls[0]
  }
}

function batchSetAdvantage(): void {
  for (const t of targets.value) {
    t.advantageDelta = batchAdvantage.value
  }
}

function batchSetDicerollD(): void {
  for (const t of targets.value) {
    t.dicerollD = batchDicerollD.value
  }
}

function normalizedCritLimit(value: number): number {
  return Math.min(20, Math.max(1, Math.floor(Number(value) || 1)))
}

function setBatchCritLimit(value: number): void {
  const limit = normalizedCritLimit(value)
  memory.value.ctLimit = limit
  memoryHeal.value.ctLimit = limit
  memoryStatus.value.ctLimit = limit
  if (lastTargetRollSettings) lastTargetRollSettings.ctLimit = limit
  for (const entry of targets.value) entry.ctLimit = limit
}

function toggleBatchAccuracyAdvance(): void {
  const enabled = memory.value.enableAccuracyAdvance ? 0 : 1
  memory.value.enableAccuracyAdvance = enabled
  for (const entry of targets.value) entry.enableAccuracyAdvance = enabled
}

function toggleTargetAccuracyAdvance(entry: TargetEntry): void {
  entry.enableAccuracyAdvance = entry.enableAccuracyAdvance ? 0 : 1
}

function batchSetDamageMdf(value: number = batchDamageMdfD.value): void {
  batchDamageMdfD.value = value
  for (const t of targets.value) {
    t.damageMdfD = value
  }
}

watch(batchAdvantage, batchSetAdvantage)
watch(batchDicerollD, batchSetDicerollD)
watch(batchDamageMdfD, () => batchSetDamageMdf())

function rollSingle(entry: TargetEntry): void {
  entry.diceroll = d20()
  entry.rollHistory = [entry.diceroll]
}

function setAutoCrit(entry: TargetEntry): void {
  entry.diceroll = 20
  entry.rollHistory = [20]
}

function setControlledRoll(entry: TargetEntry, newValue: number): void {
  const controlledRoll = Math.min(20, Math.max(1, Math.floor(Number(newValue) || 1)))
  const count = 1 + Math.abs(entry.advantageDelta)

  if (count <= 1) {
    entry.diceroll = controlledRoll
    entry.rollHistory = [controlledRoll]
    return
  }

  const isAdvantage = entry.advantageDelta > 0
  const rolls = Array.from({ length: count }, () =>
    isAdvantage
      ? Math.floor(Math.random() * controlledRoll) + 1
      : Math.floor(Math.random() * (21 - controlledRoll)) + controlledRoll
  )

  // 将其中一枚骰子固定为控骰值；其余骰子受上下界限制，
  // 从而保证优势取最高、劣势取最低时的最终结果都是控骰值。
  rolls[Math.floor(Math.random() * count)] = controlledRoll
  entry.rollHistory = rolls
  entry.diceroll = controlledRoll
}

function setEntryDiceroll(entry: TargetEntry, newValue: number): void {
  if (movem.value.dmControlRoll) {
    setControlledRoll(entry, newValue)
  } else {
    modifyWorldline(entry, newValue)
  }
}

function toggleDmControlRoll(): void {
  movem.value.dmControlRoll = !movem.value.dmControlRoll
}

function modifyWorldline(entry: TargetEntry, newValue: number): void {
  const n = entry.rollHistory.length
  if (n <= 1) {
    entry.diceroll = newValue
    entry.rollHistory = [newValue]
    return
  }

  const isAdv = entry.advantageDelta > 0
  const rolls: number[] = []
  for (let i = 0; i < n; i++) {
    rolls.push(
      isAdv
        ? Math.floor(Math.random() * newValue) + 1 // 1d(target)
        : Math.floor(Math.random() * (21 - newValue)) + newValue // target..20
    )
  }
  // 随机将一个骰子设为目标值，确保取最高/最低时就是它
  rolls[Math.floor(Math.random() * n)] = newValue

  entry.rollHistory = rolls
  entry.diceroll = isAdv ? Math.max(...rolls) : Math.min(...rolls)
}

// ── 模式 1：攻击 ──

interface TargetResult {
  code: string
  name: string
  defValue: number
  damage: number
  mdf: number
  roll: number
  rollPct: number
}

function computeResult(entry: TargetEntry): TargetResult {
  const mem = memory.value
  const defender = getCreature(entry.code)
  if (!mem.attacker || !defender) {
    return { code: entry.code, name: '?', defValue: 0, damage: 0, mdf: 0, roll: 0, rollPct: 0 }
  }

  const defValue = Math.max(
    1,
    Math.floor(defender.getAttributeByName(mem.damageDefense) + mem.damageDefenseD)
  )
  const baseMdf =
    defender.typeMdf(mem.damageType) +
    defender.typeMdf(mem.damageAspect) +
    defender.grandStatus().grandMdf
  const mdf =
    baseMdf +
    envTypeMdfTotal([mem.damageType, mem.damageAspect], mem.attacker, defender) +
    entry.damageMdfD

  const ctLimit = normalizedCritLimit(entry.ctLimit)
  const accAdv =
    entry.enableAccuracyAdvance && entry.diceroll < ctLimit
      ? mem.attacker.accuracy() - defender.evasion()
      : Math.max(0, mem.attacker.accuracy() - defender.evasion())

  const { roll, rollPct } = dicePct(
    entry.diceroll,
    entry.dicerollD,
    accAdv + spellModifier() + getAttackAdvantage(mem.spellMod),
    mem.enableCT,
    ctLimit,
    mem.enableMiss
  )

  return {
    code: entry.code,
    name: defender.name(),
    defValue,
    damage: defender.attackDamageAfterToughness(
      normalizedCustomDamage(mem) > 0
        ? customDamageWithMdf(mem, mdf)
        : damageCalcRaw(
            mem.effect,
            battleLv(),
            spellAttack(),
            defValue,
            spellTypeStab(),
            mdf,
            rollPct
          )
    ),
    mdf,
    roll,
    rollPct
  }
}

const results = computed<TargetResult[]>(() => targets.value.map(computeResult))

// ── 模式 2：治疗 / 护盾（逐目标计算）──

interface HealResult {
  code: string
  name: string
  heal: number
  shield: number
  roll: number
  rollPct: number
  mdf: number
}

function computeHealResult(entry: TargetEntry): HealResult {
  const mem = memory.value
  const mh = memoryHeal.value
  const attacker = mem.attacker
  const creature = getCreature(entry.code)
  if (!attacker || !creature) {
    return { code: entry.code, name: '?', heal: 0, shield: 0, roll: 0, rollPct: 0, mdf: 0 }
  }

  const cr = battleLv() + mh.battleLvD
  const stab = spellTypeStabHeal()
  const mdf =
    envTypeMdfTotal([mh.damageType, mh.damageAspect], attacker, creature) + entry.damageMdfD
  const healAtk = spellAttackHeal()
  const shieldAtk = spellAttackHealShield()

  const { roll, rollPct } = dicePct(
    entry.diceroll,
    entry.dicerollD,
    spellModifierHeal(),
    mh.enableCT,
    mh.ctLimit,
    mh.enableMiss
  )

  return {
    code: entry.code,
    name: creature.name(),
    heal: damageCalcRaw(mh.effect, cr, healAtk, 200, stab, mdf, rollPct),
    shield: damageCalcRaw(mh.effect, cr, shieldAtk, 200, stab, mdf, rollPct),
    roll,
    rollPct,
    mdf
  }
}

const healResults = computed<HealResult[]>(() => targets.value.map(computeHealResult))

// ── 模式 3：状态（逐目标计算）──

interface StatusResult {
  code: string
  name: string
  damage: number
  heal: number
  shield: number
  roll: number
  rollPct: number
  mdf: number
}

function computeStatusResult(entry: TargetEntry): StatusResult {
  const ms = memoryStatus.value
  const creature = getCreature(entry.code)
  if (!creature) {
    return {
      code: entry.code,
      name: '?',
      damage: 0,
      heal: 0,
      shield: 0,
      roll: 0,
      rollPct: 0,
      mdf: 0
    }
  }

  const { roll, rollPct } = dicePct(
    entry.diceroll,
    entry.dicerollD,
    spellModifierStatus(),
    ms.enableCT,
    ms.ctLimit,
    ms.enableMiss
  )

  const cr = battleLvStatus(creature)
  const defValue = Math.max(
    1,
    Math.floor(creature.getAttackAttributeByName(ms.damageDefense) + ms.damageDefenseD)
  )
  const baseMdf = creature.typeMdf(ms.damageType) + creature.typeMdf(ms.damageAspect)
  const mdf =
    baseMdf +
    envTypeMdfTotal([ms.damageType, ms.damageAspect], memory.value.attacker, creature) +
    entry.damageMdfD
  const healMdfVal = ms.damageMdfD + entry.damageMdfD
  const customDamage = normalizedCustomDamage(ms)

  return {
    code: entry.code,
    name: creature.name(),
    damage:
      customDamage > 0
        ? customDamageWithMdf(ms, mdf)
        : damageCalcRaw(ms.effect, cr, cr * 2, defValue, 0, mdf, rollPct),
    heal: damageCalcRaw(ms.effect, cr, 2, 1, 0, healMdfVal, rollPct),
    shield: damageCalcRaw(ms.effect, cr, 2, 1, 0, healMdfVal, rollPct),
    roll,
    rollPct,
    mdf
  }
}

const statusResults = computed<StatusResult[]>(() => targets.value.map(computeStatusResult))

// ── 日志预览 ──

const logText = computed<string>(() => {
  const mem = memory.value
  const atk = mem.attacker
  if (atkType.value != 3 && atkType.value != 0 && !atk) return ''

  const atkName = atk?.name() ?? '环境'
  const lines: string[] = []
  const spellName =
    atkType.value == 3
      ? memoryStatus.value.spellName
      : atkType.value == 2
        ? memoryHeal.value.spellName
        : atkType.value == 0
          ? currentMove().name
          : mem.spellName

  const ppCost =
    atkType.value == 3
      ? memoryStatus.value.costPP
      : atkType.value == 2
        ? memoryHeal.value.costPP
        : atkType.value == 0
          ? movem.value.nullCostPP
          : mem.costPP
  const ppLog =
    atk && ppCost != 0 ? `（PP ${atk.currentPP} -> ${Math.max(0, atk.currentPP - ppCost)}）` : ''
  if (targets.value.length > 0) {
    const targetNames = targets.value.map((t) => getCreature(t.code)?.name() ?? '?').join('、')
    if (atk) {
      lines.push(`${atkName}对${targetNames}使用了${spellName}${ppLog}。`)
    } else {
      lines.push(`${targetNames}受到${spellName}的影响。`)
    }
  } else if (atk) {
    lines.push(`${atkName}使用了${spellName}${ppLog}。`)
  } else {
    lines.push(`${spellName}的影响。`)
  }

  // 每个防御方
  for (let i = 0; i < targets.value.length; i++) {
    const entry = targets.value[i]
    const creature = getCreature(entry.code)
    if (!creature) continue

    const bonus =
      (atkType.value == 1
        ? (results.value[i]?.roll ?? 0)
        : atkType.value == 2
          ? (healResults.value[i]?.roll ?? 0)
          : (statusResults.value[i]?.roll ?? 0)) - entry.diceroll

    const ct =
      atkType.value == 1
        ? { e: mem.enableCT, l: normalizedCritLimit(entry.ctLimit), m: mem.enableMiss }
        : atkType.value == 2
          ? {
              e: memoryHeal.value.enableCT,
              l: memoryHeal.value.ctLimit,
              m: memoryHeal.value.enableMiss
            }
          : {
              e: memoryStatus.value.enableCT,
              l: memoryStatus.value.ctLimit,
              m: memoryStatus.value.enableMiss
            }

    for (const v of entry.rollHistory) {
      const { roll: dv, rollPct: dp } = dicePct(v, 0, bonus, ct.e, ct.l, ct.m)
      lines.push(
        `【骰子】(${atkName}：${spellName})[${dp}%]D20${bonus > 0 ? '+' : ''}${bonus != 0 ? bonus : ''}=${dv}`
      )
    }

    if (atkType.value == 1) {
      const r = results.value[i]
      if (!r) continue
      const hp = [creature.currentHP, creature.tempHP]
      const preview = handleHP(
        hp,
        creature.maxHP(),
        [-r.damage, 0],
        normalizedShieldDamageRatio(mem)
      )
      if (r.damage <= 0) {
        lines.push(`${creature.name()}没有受到伤害。`)
      } else {
        const dt =
          mem.damageType + mem.damageDef + (mem.damageAspect == '无性相' ? '' : mem.damageAspect)
        lines.push(
          `${creature.name()}受到了 ${r.damage} ${dt}伤害（HP ${showHP(hp)} -> ${showHP(preview)}）。`
        )
      }
    } else if (atkType.value == 2) {
      const r = healResults.value[i]
      if (!r) continue
      const hp = [creature.currentHP, creature.tempHP]
      const amt = healMode.value == 'heal' ? r.heal : r.shield
      if (healMode.value == 'heal') {
        lines.push(
          `${creature.name()}回复了 ${amt} HP（HP ${showHP(hp)} -> ${showHP(handleHP(hp, creature.maxHP(), [amt, 0]))}）。`
        )
      } else {
        lines.push(
          `${creature.name()}获得了 ${amt} 护盾（HP ${showHP(hp)} -> ${showHP(handleHP(hp, creature.maxHP(), [0, amt], 1, memoryHeal.value.stackShield))}）。`
        )
      }
    } else if (atkType.value == 3) {
      const r = statusResults.value[i]
      if (!r) continue
      const hp = [creature.currentHP, creature.tempHP]
      const ms = memoryStatus.value
      if (statusMode.value == 'damage') {
        if (r.damage <= 0) {
          lines.push(`${creature.name()}没有受到状态伤害。`)
        } else {
          const dt =
            ms.damageType + ms.damageDef + (ms.damageAspect == '无性相' ? '' : ms.damageAspect)
          lines.push(
            `${creature.name()}受到了 ${r.damage} ${dt}状态伤害（HP ${showHP(hp)} -> ${showHP(handleHP(hp, creature.maxHP(), [-r.damage, 0], normalizedShieldDamageRatio(ms)))}）。`
          )
        }
      } else if (statusMode.value == 'heal') {
        lines.push(
          `${creature.name()}回复了 ${r.heal} HP（HP ${showHP(hp)} -> ${showHP(handleHP(hp, creature.maxHP(), [r.heal, 0]))}）。`
        )
      } else {
        lines.push(
          `${creature.name()}获得了 ${r.shield} 护盾（HP ${showHP(hp)} -> ${showHP(handleHP(hp, creature.maxHP(), [0, r.shield], 1, ms.stackShield))}）。`
        )
      }
    }
  }

  if (atkType.value == 1 && atk) {
    const totalDamage = results.value.reduce((total, result) => total + result.damage, 0)
    const lifeSteal = lifeStealCalc(totalDamage)
    if (lifeSteal > 0) {
      let hp = atk.hpSet()
      const selfTargetIndex = results.value.findIndex((result) => result.code == atk.code())
      if (selfTargetIndex >= 0) {
        hp = handleHP(
          hp,
          atk.maxHP(),
          [-results.value[selfTargetIndex].damage, 0],
          normalizedShieldDamageRatio(mem)
        )
      }
      lines.push(
        `${atk.name()}吸取了 ${lifeSteal} HP（HP ${showHP(hp)} -> ${showHP(handleHP(hp, atk.maxHP(), [lifeSteal, 0]))}）。`
      )
    }
  }

  return lines.join('\n')
})

function applyCasterCost(): void {
  const atk = memory.value.attacker
  if (!atk) return
  const cost = currentCostPP()
  // 本次施法已结算过消耗且本次消耗为 0（免费招式/已清零）：不再重复扣次数与冷却
  if (cost <= 0 && costSettled.value) return
  if (cost > 0) atk.currentPP = Math.max(0, atk.currentPP - cost)
  // 本次施法只扣一次 PP，后续多打结算沿用零消耗。
  if (atkType.value == 3) {
    memoryStatus.value.costPP = 0
  } else if (atkType.value == 2) {
    memoryHeal.value.costPP = 0
  } else if (atkType.value == 0) {
    movem.value.nullCostPP = 0
  } else {
    memory.value.costPP = 0
  }
  costSettled.value = true
  const mv = currentMove()
  if (mv) {
    applyMoveActionCostsForMove(atk, mv, {
      actionCostMode: manualActionCostOptions.value.length > 0 ? manualActionCostMode.value : 'auto'
    })
  }
  moveUseCharge()
}

function applyAllAttack(): void {
  if (chargeBlocked.value) {
    notifyChargeExhausted()
    return
  }
  const log = logText.value
  const sink: LifeSink = { logs: [], errors: [] }
  if (atkType.value == 0) {
    applyCasterCost()
  } else if (targets.value.length > 0) {
    const lifeSteal = lifeStealCalc(
      results.value.reduce((total, result) => total + result.damage, 0)
    )
    const attacker = memory.value.attacker
    const sourceCode = attacker?.code() ?? null
    for (let i = 0; i < targets.value.length; i++) {
      const defender = getCreature(targets.value[i].code)
      const result = results.value[i]
      if (!defender || !result) continue
      const beforeHP = defender.currentHP
      defender.takeHP(
        [-result.damage, 0],
        normalizedShieldDamageRatio(memory.value)
      )
      collectLifecycle(defender, beforeHP, sourceCode, sink)
    }
    if (attacker) {
      const beforeHP = attacker.currentHP
      attacker.takeHP([lifeSteal, 0])
      collectLifecycle(attacker, beforeHP, attacker.code(), sink)
    }
    applyCasterCost()
  } else {
    applyCasterCost()
  }
  markSettlementApplied()
  flushLifeSink(sink)
  navigator.clipboard.writeText(log)
}

function applyHealShield(
  entry: TargetEntry,
  action: 'heal' | 'shield',
  sink: LifeSink,
  skipCharge: boolean
): void {
  const mem = memory.value
  const defender = getCreature(entry.code)
  if (!mem.attacker || !defender) return

  const mh = memoryHeal.value
  const origDefender = mem.defender
  const origMdfD = mh.damageMdfD
  const origDiceroll = mh.diceroll
  const origDicerollD = mh.dicerollD

  mem.defender = defender
  mh.damageMdfD = entry.damageMdfD
  mh.diceroll = entry.diceroll
  mh.dicerollD = entry.dicerollD
  const beforeHP = defender.currentHP
  const sourceCode = mem.attacker.code()

  if (action == 'heal') {
    applyHealResult(skipCharge)
  } else {
    applyHealShieldResult(skipCharge)
  }
  collectLifecycle(defender, beforeHP, sourceCode, sink)

  mem.defender = origDefender
  mh.damageMdfD = origMdfD
  mh.diceroll = origDiceroll
  mh.dicerollD = origDicerollD
}

function applyAllHeal(action: 'heal' | 'shield'): void {
  if (chargeBlocked.value) {
    notifyChargeExhausted()
    return
  }
  const log = logText.value
  const sink: LifeSink = { logs: [], errors: [] }
  if (targets.value.length > 0) {
    // 本次施法消耗/次数/冷却只结算一次，多目标治疗/护盾共用
    applyCasterCost()
    for (const entry of targets.value) applyHealShield(entry, action, sink, true)
  } else {
    applyCasterCost()
  }
  markSettlementApplied()
  flushLifeSink(sink)
  navigator.clipboard.writeText(log)
}

function applyStatus(
  entry: TargetEntry,
  action: 'damage' | 'heal' | 'shield',
  sink: LifeSink,
  skipCharge: boolean
): void {
  const defender = getCreature(entry.code)
  if (!defender) return

  const mem = memory.value
  const ms = memoryStatus.value
  const origDefender = mem.defender
  const origMdfD = ms.damageMdfD
  const origDiceroll = ms.diceroll
  const origDicerollD = ms.dicerollD
  const origCustomDamage = ms.customDamage

  mem.defender = defender
  ms.damageMdfD = entry.damageMdfD
  ms.diceroll = entry.diceroll
  ms.dicerollD = entry.dicerollD
  if (action != 'damage') ms.customDamage = 0
  const beforeHP = defender.currentHP
  const sourceCode = mem.attacker?.code() ?? null

  if (action == 'heal') {
    applyHealStatusResult(skipCharge)
  } else if (action == 'shield') {
    applyHealShieldStatusResult(skipCharge)
  } else {
    applyStatusResult(skipCharge)
  }
  collectLifecycle(defender, beforeHP, sourceCode, sink)

  mem.defender = origDefender
  ms.damageMdfD = origMdfD
  ms.diceroll = origDiceroll
  ms.dicerollD = origDicerollD
  ms.customDamage = origCustomDamage
}

function applyAllStatus(action: 'damage' | 'heal' | 'shield'): void {
  if (chargeBlocked.value) {
    notifyChargeExhausted()
    return
  }
  const log = logText.value
  const sink: LifeSink = { logs: [], errors: [] }
  if (targets.value.length > 0) {
    // 本次施法消耗/次数/冷却只结算一次，多目标状态结算共用
    applyCasterCost()
    for (const entry of targets.value) applyStatus(entry, action, sink, true)
  } else {
    applyCasterCost()
  }
  markSettlementApplied()
  flushLifeSink(sink)
  navigator.clipboard.writeText(log)
}

function copyLogToClipboard(): void {
  navigator.clipboard.writeText(logText.value)
}

onUpdated(() => {
  nextTick(() => {
    document.querySelectorAll<HTMLTextAreaElement>('textarea[data-autosize]').forEach(autoResize)
  })
})
</script>

<template>
  <div class="multi-target-panel panel-page">
    <div class="spell-selector-panel">
      <div class="spell-selector-header">
        <div v-if="casterExpanded" class="spell-selector-main">
          <label class="spell-field spell-field-caster">
            <span class="spell-field-label">施法者</span>
            <select
              :value="memory.attacker?.code() ?? ''"
              class="w3-select w3-border spell-control"
              @change="chooseCaster(($event.target as HTMLSelectElement).value)"
            >
              <option value="">未选择</option>
              <option v-for="c in sortedCasters" :key="c.code()" :value="c.code()">
                {{ c.name() }} {{ c.code() }}
              </option>
            </select>
          </label>

          <template v-if="memory.attacker != null">
            <div class="spell-field spell-field-move">
              <label class="spell-field-label" for="spell-move-input">招式（输入或选择）</label>
              <div class="move-combobox" @focusout="handleMoveFocusOut">
                <input
                  id="spell-move-input"
                  v-model="moveSearch"
                  class="w3-input spell-control"
                  type="text"
                  autocomplete="off"
                  role="combobox"
                  aria-autocomplete="list"
                  :aria-expanded="moveDropdownOpen"
                  aria-controls="spell-move-listbox"
                  :aria-activedescendant="activeMoveOptionId"
                  placeholder="输入或选择已预备招式"
                  title="滚轮可快速切换已预备招式"
                  @focus="openMoveDropdown"
                  @click="openMoveDropdown"
                  @input="onMoveInput"
                  @keydown.down.prevent="moveActive(1)"
                  @keydown.up.prevent="moveActive(-1)"
                  @keydown.enter.prevent="commitMoveInput"
                  @keydown.esc="closeMoveDropdown(true)"
                  @wheel="moveWheel"
                />
                <ul
                  v-if="moveDropdownOpen"
                  id="spell-move-listbox"
                  ref="moveListRef"
                  class="move-combobox-list"
                  role="listbox"
                >
                  <li
                    v-for="(name, idx) in filteredMoveList"
                    :id="moveOptionId(idx)"
                    :key="name"
                    role="option"
                    class="move-combobox-option"
                    :class="{
                      'move-combobox-option--active': idx === moveActiveIndex,
                      'move-combobox-option--selected': name === movem.selectedMove
                    }"
                    :aria-selected="name === movem.selectedMove"
                    @mousedown.prevent="selectMove(name)"
                    @mouseenter="moveActiveIndex = idx"
                  >
                    {{ name }}
                  </li>
                  <li v-if="filteredMoveList.length === 0" class="move-combobox-empty">
                    无匹配的已预备招式
                  </li>
                </ul>
              </div>
            </div>
          </template>
        </div>

        <p
          v-if="
            !casterExpanded &&
            memory.attacker != null &&
            currentMove().name.length > 0 &&
            hasPowerSelection()
          "
          class="spell-selector-summary"
        >
          <span class="spell-summary-role">{{ atkType == 1 ? '攻击方' : '施法者' }}</span>
          <strong>{{ memory.attacker!.name() }}</strong>
          <span>{{ collapsedCasterSummary() }}</span>
        </p>

        <div class="spell-header-actions">
          <div class="cast-mode-switch" role="tablist" aria-label="结算方式">
            <button
              type="button"
              role="tab"
              class="cast-mode-btn"
              :class="{ active: castMode === 'manual' }"
              :aria-selected="castMode === 'manual'"
              title="逐项配置与批量结算"
              @click="castMode = 'manual'"
            >
              手动
            </button>
            <button
              type="button"
              role="tab"
              class="cast-mode-btn"
              :class="{ active: castMode === 'auto' }"
              :aria-selected="castMode === 'auto'"
              title="按招式程序自动推演并结算"
              @click="castMode = 'auto'"
            >
              自动
            </button>
          </div>
          <button
            v-if="pendingEffects.length > 0"
            type="button"
            class="pending-jump-btn"
            :class="{ 'pending-jump-btn--ready': pendingReadyCount > 0 }"
            title="打开「后续效果 / 计时板」处理延迟效果与提醒卡片"
            @click="openPendingPanel"
          >
            后续效果 {{ pendingEffects.length }}<span v-if="pendingReadyCount > 0">（{{ pendingReadyCount }}待处理）</span>
          </button>
          <button
            class="w3-button spell-description-toggle"
            :class="{ active: showMoveDescription }"
            :disabled="memory.attacker == null"
            @click="toggleMoveDescription"
          >
            {{ showMoveDescription ? '收起描述' : '招式描述' }}
          </button>
          <button class="w3-button spell-collapse-button" @click="toggleCasterExpanded">
            {{ casterExpanded ? '收起' : '展开' }}
          </button>
        </div>
      </div>

      <div v-if="casterExpanded && currentMove().name.length > 0" class="spell-selector-body">
        <div
          v-if="
            currentMove().inMemory.length <= 0 ||
            currentMove().maxCharge > 0 ||
            currentMove().cooldownTurns > 0 ||
            currentMove().cooldown.length > 0
          "
          class="spell-status-row"
        >
          <span v-if="currentMove().inMemory.length <= 0" class="spell-warning">未预备</span>
          <span v-if="currentMove().maxCharge > 0" class="spell-status-pill">
            次数 {{ currentMove().chargeAt }} {{ currentMove().charge }} /
            {{ currentMove().maxCharge }}
          </span>
          <span v-if="chargeExhausted" class="spell-warning">次数已用尽</span>
          <span v-if="currentMove().cooldownTurns > 0" class="spell-status-pill">
            冷却 {{ currentMove().cooldownLeft }}/{{ currentMove().cooldownTurns }}
          </span>
          <span v-else-if="currentMove().cooldown.length > 0" class="spell-status-pill">
            冷却 {{ currentMove().cooldown }}
          </span>
        </div>

        <div class="spell-meta-strip">
          <div class="spell-meta-item">
            <span>类型/环位</span>
            <strong>{{ currentMoveTypeText() }}</strong>
          </div>
          <div class="spell-meta-item">
            <span>属性一致加成</span>
            <strong>{{ currentSpellTypeStabText() }}</strong>
          </div>
          <div class="spell-meta-item">
            <span>施法关键属性</span>
            <strong>{{ currentSpellModName() }}</strong>
          </div>
          <div class="spell-meta-item">
            <span>施法距离</span>
            <strong>{{ currentMoveRangeText() }}</strong>
          </div>
          <div class="spell-meta-item">
            <span>持续时间</span>
            <strong>{{ currentMoveDurationText() }}</strong>
          </div>
          <div class="spell-meta-item">
            <span>资源</span>
            <strong>{{ currentMove().costs() }}</strong>
          </div>
          <div class="spell-meta-item spell-meta-item--wrap">
            <span>施法成分</span>
            <strong>{{ currentMove().components() }}</strong>
          </div>
        </div>

        <div class="spell-cast-controls">
          <label class="spell-control-item">
            <span class="spell-control-label">本次消耗</span>
            <span class="spell-cost-control">
                <vue-number-input
                  v-if="atkType == 0"
                  v-model="movem.nullCostPP"
                  size="small"
                  inline
                  center
                  controls
                  :step="15"
                  :min="0"
                />
                <vue-number-input
                  v-if="atkType == 1"
                  v-model="memory.costPP"
                  size="small"
                  inline
                  center
                  controls
                  :step="15"
                  :min="0"
                />
                <vue-number-input
                  v-if="atkType == 2"
                  v-model="memoryHeal.costPP"
                  size="small"
                  inline
                  center
                  controls
                  :step="15"
                  :min="0"
                />
                <vue-number-input
                  v-if="atkType == 3"
                  v-model="memoryStatus.costPP"
                  size="small"
                  inline
                  center
                  controls
                  :step="15"
                  :min="0"
                />
                <strong>PP</strong>
              </span>
            </label>
          <div v-if="manualActionCostOptions.length > 0" class="spell-control-item" title="选择本次施放要消耗的动作资源">
            <span class="spell-control-label">动作消耗</span>
            <div class="spell-seg-group">
              <button
                v-for="opt in manualActionCostOptions"
                :key="opt.mode"
                type="button"
                class="spell-seg-btn"
                :class="{ active: manualActionCostMode === opt.mode || (manualActionCostMode === 'auto' && opt.mode === manualActionCostOptions[0].mode) }"
                @click="manualActionCostMode = opt.mode"
              >
                {{ opt.label }}
              </button>
            </div>
          </div>
        </div>

        <div
          v-if="envDcContributions.length > 0 || envDamageMdfContributions.length > 0"
          class="env-auto-effects"
        >
          <span class="env-auto-title">环境自动修正</span>
          <span v-if="envDcContributions.length > 0" class="env-auto-pill">
            DC {{ contributionValueText(contributionTotal(envDcContributions)) }}：{{
              contributionListText(envDcContributions)
            }}
          </span>
          <span v-if="envDamageMdfContributions.length > 0" class="env-auto-pill">
            伤害修正
            {{ contributionValueText(contributionTotal(envDamageMdfContributions)) }}：{{
              contributionListText(envDamageMdfContributions)
            }}
          </span>
        </div>

        <div class="spell-config-panel">
          <div class="spell-config-row">
            <span class="spell-config-label">威力</span>
            <div class="power-mode-switch" aria-label="威力模式">
                <button
                  class="w3-button power-mode-button"
                  :class="{ active: currentPowerInputMode() == 'move' }"
                  @click="setPowerInputMode('move')"
                >
                  使用招式威力
                </button>
                <button
                  class="w3-button power-mode-button"
                  :class="{ active: currentPowerInputMode() == 'customPower' }"
                  @click="setPowerInputMode('customPower')"
                >
                  手动填写威力
                </button>
                <button
                  class="w3-button power-mode-button"
                  :class="{ active: currentPowerInputMode() == 'directDamage' }"
                  :disabled="!canUseDirectDamageMode()"
                  @click="setPowerInputMode('directDamage')"
                >
                  直接填写伤害
                </button>
              </div>

              <div class="power-mode-fields">
                <template v-if="currentPowerInputMode() == 'move'">
                  <label
                    v-if="currentMove().powerList.length > 0"
                    class="spell-inline-field spell-inline-field-power"
                  >
                    <select
                      v-model="movem.selectedPowerIdx"
                      class="w3-select w3-border spell-control"
                      @change="setCurrentMove()"
                      @wheel="movePowerWheel"
                    >
                      <option
                        v-for="pwr in currentMove().powerList"
                        :key="pwr.idx"
                        :value="pwr.idx"
                      >
                        {{ powerOptionLabel(pwr) }}
                      </option>
                    </select>
                  </label>
                  <span v-else class="spell-stat-pill">无可选威力</span>
                </template>

                <template v-if="currentPowerInputMode() == 'customPower'">
                  <label class="spell-inline-field spell-number-field">
                    <span>威力</span>
                    <vue-number-input
                      v-model="memory.customPower"
                      size="small"
                      inline
                      center
                      controls
                      :min="0"
                      :step="5"
                    />
                  </label>
                  <select
                    v-if="atkType == 1"
                    v-model="memory.customPowerDamageType"
                    class="w3-select w3-border compact-select"
                  >
                    <option v-for="name in damageTypeList" :key="name" :value="name">
                      {{ name }}
                    </option>
                  </select>
                  <select
                    v-if="atkType == 1"
                    v-model="memory.customPowerDamageDef"
                    class="w3-select w3-border mini-select"
                  >
                    <option v-for="name in damageDefList" :key="name" :value="name">
                      {{ name }}
                    </option>
                  </select>
                  <select
                    v-if="atkType == 1"
                    v-model="memory.customPowerDamageAspect"
                    class="w3-select w3-border compact-select"
                  >
                    <option v-for="name in damageAspectList" :key="name" :value="name">
                      {{ name }}
                    </option>
                  </select>
                  <span class="spell-stat-pill">按“{{ resolutionModeLabel() }}”结算</span>
                </template>

                <template v-if="currentPowerInputMode() == 'directDamage'">
                  <label class="spell-inline-field spell-number-field">
                    <span>伤害</span>
                    <vue-number-input
                      v-if="atkType == 1"
                      v-model="memory.customDamage"
                      size="small"
                      inline
                      center
                      controls
                      :min="1"
                      :step="1"
                    />
                    <vue-number-input
                      v-if="atkType == 3"
                      v-model="memoryStatus.customDamage"
                      size="small"
                      inline
                      center
                      controls
                      :min="1"
                      :step="1"
                    />
                  </label>
                  <select
                    v-if="atkType == 1"
                    v-model="memory.damageType"
                    class="w3-select w3-border compact-select"
                  >
                    <option v-for="name in damageTypeList" :key="name" :value="name">
                      {{ name }}
                    </option>
                  </select>
                  <select
                    v-if="atkType == 3"
                    v-model="memoryStatus.damageType"
                    class="w3-select w3-border compact-select"
                  >
                    <option v-for="name in damageTypeList" :key="name" :value="name">
                      {{ name }}
                    </option>
                  </select>
                  <select
                    v-if="atkType == 1"
                    v-model="memory.damageDef"
                    class="w3-select w3-border mini-select"
                    @change="syncDamageDefense(memory)"
                  >
                    <option v-for="name in damageDefList" :key="name" :value="name">
                      {{ name }}
                    </option>
                  </select>
                  <select
                    v-if="atkType == 3"
                    v-model="memoryStatus.damageDef"
                    class="w3-select w3-border mini-select"
                    @change="syncDamageDefense(memoryStatus)"
                  >
                    <option v-for="name in damageDefList" :key="name" :value="name">
                      {{ name }}
                    </option>
                  </select>
                  <select
                    v-if="atkType == 1"
                    v-model="memory.damageAspect"
                    class="w3-select w3-border compact-select"
                  >
                    <option v-for="name in damageAspectList" :key="name" :value="name">
                      {{ name }}
                    </option>
                  </select>
                  <select
                    v-if="atkType == 3"
                    v-model="memoryStatus.damageAspect"
                    class="w3-select w3-border compact-select"
                  >
                    <option v-for="name in damageAspectList" :key="name" :value="name">
                      {{ name }}
                    </option>
                  </select>
                </template>

                <label
                  v-if="atkType == 1 || atkType == 3"
                  class="spell-inline-field spell-number-field"
                  title="对护盾伤害倍率"
                >
                  <span>护盾倍率</span>
                  <vue-number-input
                    v-if="atkType == 1"
                    v-model="memory.shieldDamageRatio"
                    size="small"
                    inline
                    center
                    controls
                    :min="1"
                    :step="1"
                  />
                  <vue-number-input
                    v-if="atkType == 3"
                    v-model="memoryStatus.shieldDamageRatio"
                    size="small"
                    inline
                    center
                    controls
                    :min="1"
                    :step="1"
                  />
                </label>
              </div>
          </div>

          <div class="spell-config-row">
              <span class="spell-config-label">豁免</span>
              <span class="spell-stat-pill">当前 DC {{ currentDC() }}</span>
              <label class="spell-inline-field spell-dc-field">
                <span>基础 {{ currentDC() - movem.dcDelta }} +</span>
                <vue-number-input
                  v-model="movem.dcDelta"
                  size="small"
                  inline
                  center
                  controls
                  :step="1"
                />
              </label>
              <div class="save-button-row">
                <button
                  v-for="skill in ['力量', '敏捷', '体质', '智力', '感知', '魅力']"
                  :key="skill"
                  class="w3-button save-button"
                  @click="setSaveForTargets(skill)"
                >
                  {{ skill }}
                </button>
              </div>
          </div>
        </div>
      </div>
    </div>

    <template v-if="castMode === 'manual'">
    <div v-if="memory.attacker != null && currentMove().name.length > 0" class="manual-layout">
      <div class="manual-main">
      <!-- 目标选择 -->
      <div v-if="hasPowerSelection()" class="target-picker">
        <div class="target-picker-head">
          <p class="target-picker-title">选择目标</p>
          <span class="target-picker-count">
            已选 {{ selectedTargetCodes.size }} / {{ Creatures.length }}
          </span>
        </div>
        <div class="target-choice-list">
          <div
            v-for="c in Creatures"
            :key="c.code()"
            class="target-choice"
            :class="{ 'target-choice--selected': selectedTargetCodes.has(c.code()) }"
          >
            <button
              type="button"
              class="target-select-button"
              :aria-pressed="selectedTargetCodes.has(c.code())"
              :title="`${selectedTargetCodes.has(c.code()) ? '取消选择' : '选择'} ${c.name()}（${c.code()}）`"
              @click="toggleChosen(c.code())"
            >
              <span
                class="target-faction-dot"
                :style="{ backgroundColor: factionColor[c.faction] ?? '#888' }"
                aria-hidden="true"
              ></span>
              <span class="target-name">{{ targetDisplayName(c.name()) }}</span>
              <span class="target-vitals">{{ showHP([c.currentHP, c.tempHP]) }}/{{ c.maxHP() }}</span>
              <span class="target-check" aria-hidden="true">
                {{ selectedTargetCodes.has(c.code()) ? '✓' : '' }}
              </span>
            </button>
            <div class="target-choice-actions">
              <label
                class="target-concentration"
                :class="{ active: c.concentrating }"
                :title="c.concentrating ? '正在专注；点击取消' : '点击标记为正在专注'"
              >
                <input v-model="c.concentrating" type="checkbox" />
                <span>专注</span>
              </label>
              <button
                class="target-new-round"
                type="button"
                title="结算该角色的状态流逝/严重状态转化、递减冷却并按有效上限重置动作与移动资源，触发状态到期被动；不触发先攻回合事件（推进回合请用先攻面板「下一位 / 新一轮」）"
                @click="handleNewRound(c)"
              >
                本回合结算（状态/冷却/资源）
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- 全局修正 / 批量操作 -->
      <div v-if="targets.length > 0" class="batch-panel">
        <span class="batch-title">全局修正 / 批量操作</span>
        <div class="batch-header-actions">
          <button
            class="w3-button spell-toggle"
            :class="{ active: movem.dmControlRoll }"
            @click="toggleDmControlRoll"
          >
            {{ movem.dmControlRoll ? '禁用DM控骰' : '启用DM控骰' }}
          </button>
          <button class="w3-button w3-blue batch-roll-button" @click="batchRoll">
            {{ movem.dmControlRoll ? '应用控骰结果' : '一键掷骰' }}
          </button>
        </div>
        <div class="batch-grid">
          <div
            v-if="atkType == 1 || atkType == 2 || atkType == 3"
            class="batch-group batch-judgement-group"
          >
            <span class="batch-label">判定</span>
            <template v-if="atkType == 1">
              <button
                class="w3-button spell-toggle"
                :class="{ active: memory.enableCT }"
                :aria-pressed="Boolean(memory.enableCT)"
                title="点击切换暴击是否启用（开启时达到暴击阈值即暴击）"
                @click="memory.enableCT = memory.enableCT ? 0 : 1"
              >
                {{ '暴击：' + (memory.enableCT ? '开' : '关') }}
              </button>
              <label class="spell-inline-field spell-number-field">
                <span>暴击阈值</span>
                <vue-number-input
                  :model-value="memory.ctLimit"
                  size="small"
                  inline
                  center
                  controls
                  :step="1"
                  :min="1"
                  :max="20"
                  @update:model-value="setBatchCritLimit"
                />
              </label>
              <button
                class="w3-button spell-toggle"
                :class="{ active: memory.enableMiss }"
                :aria-pressed="Boolean(memory.enableMiss)"
                title="点击切换大失败是否启用（自然 1 触发大失败）"
                @click="memory.enableMiss = memory.enableMiss ? 0 : 1"
              >
                {{ '大失败：' + (memory.enableMiss ? '开' : '关') }}
              </button>
              <button
                class="w3-button spell-toggle"
                :class="{ active: memory.enableAccuracyAdvance }"
                :aria-pressed="Boolean(memory.enableAccuracyAdvance)"
                title="点击切换命中减值是否生效（对所有目标同步）"
                @click="toggleBatchAccuracyAdvance"
              >
                {{ '命中减值：' + (memory.enableAccuracyAdvance ? '有效' : '无效') }}
              </button>
            </template>
            <template v-if="atkType == 2">
              <button
                class="w3-button spell-toggle"
                :class="{ active: memoryHeal.enableCT }"
                :aria-pressed="Boolean(memoryHeal.enableCT)"
                title="点击切换暴击是否启用（开启时达到暴击阈值即暴击）"
                @click="memoryHeal.enableCT = memoryHeal.enableCT ? 0 : 1"
              >
                {{ '暴击：' + (memoryHeal.enableCT ? '开' : '关') }}
              </button>
              <label class="spell-inline-field spell-number-field">
                <span>暴击阈值</span>
                <vue-number-input
                  :model-value="memoryHeal.ctLimit"
                  size="small"
                  inline
                  center
                  controls
                  :step="1"
                  :min="1"
                  :max="20"
                  @update:model-value="setBatchCritLimit"
                />
              </label>
              <button
                class="w3-button spell-toggle"
                :class="{ active: memoryHeal.enableMiss }"
                :aria-pressed="Boolean(memoryHeal.enableMiss)"
                title="点击切换大失败是否启用（自然 1 触发大失败）"
                @click="memoryHeal.enableMiss = memoryHeal.enableMiss ? 0 : 1"
              >
                {{ '大失败：' + (memoryHeal.enableMiss ? '开' : '关') }}
              </button>
            </template>
            <template v-if="atkType == 3">
              <span class="spell-stat-pill">状态等级 {{ battleLvStatus() }}</span>
              <button
                class="w3-button spell-toggle"
                :class="{ active: memoryStatus.enableCT }"
                :aria-pressed="Boolean(memoryStatus.enableCT)"
                title="点击切换暴击是否启用（开启时达到暴击阈值即暴击）"
                @click="memoryStatus.enableCT = memoryStatus.enableCT ? 0 : 1"
              >
                {{ '暴击：' + (memoryStatus.enableCT ? '开' : '关') }}
              </button>
              <label class="spell-inline-field spell-number-field">
                <span>暴击阈值</span>
                <vue-number-input
                  :model-value="memoryStatus.ctLimit"
                  size="small"
                  inline
                  center
                  controls
                  :step="1"
                  :min="1"
                  :max="20"
                  @update:model-value="setBatchCritLimit"
                />
              </label>
              <button
                class="w3-button spell-toggle"
                :class="{ active: memoryStatus.enableMiss }"
                :aria-pressed="Boolean(memoryStatus.enableMiss)"
                title="点击切换大失败是否启用（自然 1 触发大失败）"
                @click="memoryStatus.enableMiss = memoryStatus.enableMiss ? 0 : 1"
              >
                {{ '大失败：' + (memoryStatus.enableMiss ? '开' : '关') }}
              </button>
            </template>
          </div>
          <div class="batch-group batch-damage-group">
            <span class="batch-label">伤害修正</span>
            <vue-number-input v-model="batchDamageMdfD" size="small" inline center :step="0.1" />
            <button
              class="w3-button w3-tiny w3-border"
              title="把批量伤害修正设为 -1（攻击动作）"
              @click="batchSetDamageMdf(-1)"
            >
              攻击动作(-1)
            </button>
            <button
              class="w3-button w3-tiny w3-border"
              title="把批量伤害修正设为 -2（附赠动作）"
              @click="batchSetDamageMdf(-2)"
            >
              附赠动作(-2)
            </button>
          </div>
          <div class="batch-group">
            <span class="batch-label">优劣势</span>
            <vue-number-input v-model="batchAdvantage" size="small" inline center :step="1" />
          </div>
          <div class="batch-group">
            <span class="batch-label">调整值</span>
            <vue-number-input v-model="batchDicerollD" size="small" inline center :step="1" />
          </div>
          <div v-if="atkType == 1" class="batch-group">
            <span class="batch-label">吸血比例</span>
            <vue-number-input
              v-model="memory.lifeStealPercent"
              size="small"
              inline
              center
              :step="1"
              :min="0"
            />
            <span>%</span>
          </div>
          <div
            v-if="movem.dmControlRoll"
            class="batch-group"
            title="填写后点击“应用控骰结果”，才会写入下方目标"
          >
            <span class="batch-label">DM控骰结果</span>
            <vue-number-input
              v-model="batchDiceroll"
              size="small"
              inline
              center
              :min="1"
              :max="20"
              :step="1"
            />
          </div>
        </div>
      </div>

      <!-- ── 模式 1：攻击 ── -->
      <div v-if="atkType == 1 && targets.length > 0">
        <div class="atk-card-list">
          <div
            v-for="(entry, idx) in targets"
            :key="entry.code"
            class="atk-card"
            :class="{ 'atk-card--tuned': hasCustomTune(entry) }"
          >
            <div class="atk-card-main">
              <div class="atk-card-target">
                <div class="atk-card-name-row">
                  <strong class="atk-card-name">{{ results[idx]?.name }}</strong>
                  <span class="atk-card-code">{{ entry.code }}</span>
                  <span class="atk-card-def" title="目标防御值">防 {{ results[idx]?.defValue }}</span>
                </div>
                <div v-if="targetFieldEffectHint(entry)" class="target-field-effect-hint">
                  {{ targetFieldEffectHint(entry) }}
                </div>
                <div v-if="targetDamageEnvHint(entry)" class="target-env-damage-hint">
                  {{ targetDamageEnvHint(entry) }}
                </div>
              </div>

              <div class="atk-card-roll">
                <vue-number-input
                  :model-value="entry.diceroll"
                  size="small"
                  inline
                  center
                  :min="1"
                  :max="20"
                  :step="1"
                  @update:model-value="(v: number) => setEntryDiceroll(entry, v)"
                />
                <button
                  v-if="!movem.dmControlRoll && getCreature(entry.code)?.grandStatus().autoCrit"
                  class="w3-button w3-tiny w3-red atk-mini-btn"
                  style="color: white"
                  title="该目标处于自动暴击状态：点击把攻击掷骰直接设为 20（自然 20，触发暴击）"
                  @click="setAutoCrit(entry)"
                >
                  暴击20
                </button>
                <button
                  v-else-if="!movem.dmControlRoll"
                  class="w3-button w3-tiny w3-border atk-mini-btn"
                  title="重掷该目标的攻击掷骰（d20）"
                  aria-label="重掷该目标的攻击掷骰"
                  @click="rollSingle(entry)"
                >
                  🎲
                </button>
              </div>

              <div class="atk-card-result">
                <span
                  class="atk-card-final-roll"
                  :style="{ color: valueToColor(-results[idx]?.roll) }"
                  title="最终掷骰（倍率）"
                >
                  {{ results[idx]?.roll }} <small>({{ results[idx]?.rollPct }}%)</small>
                </span>
                <span
                  class="atk-card-damage"
                  :style="{ color: results[idx]?.damage > 0 ? '#e53935' : '#8c959f' }"
                  title="预计伤害"
                >
                  {{ results[idx]?.damage }}
                </span>
              </div>

              <div class="atk-card-actions">
                <button
                  v-if="getCreature(entry.code)?.concentrating && (results[idx]?.damage ?? 0) > 0"
                  class="w3-button w3-tiny w3-amber result-action-button atk-mini-btn"
                  :title="`设置 DC ${getCreature(entry.code)?.concentrationSaveFromDamage(results[idx]?.damage ?? 0, currentDC())} 的专注豁免`"
                  @click="openConcentrationSave(entry, results[idx]?.damage ?? 0)"
                >
                  专注 DC{{
                    getCreature(entry.code)?.concentrationSaveFromDamage(
                      results[idx]?.damage ?? 0,
                      currentDC()
                    )
                  }}
                </button>
                <button
                  type="button"
                  class="atk-tune-btn"
                  :class="{
                    active: expandedTuneCodes[entry.code],
                    tuned: hasCustomTune(entry)
                  }"
                  :title="
                    hasCustomTune(entry)
                      ? '该目标存在与全局不同的单独微调项，点击展开/收起'
                      : '展开/收起该目标的单独微调项（伤害修正、优劣势、调整值、暴击阈值、命中减值）'
                  "
                  @click="toggleTargetTune(entry.code)"
                >
                  微调 {{ expandedTuneCodes[entry.code] ? '▴' : '▾' }}
                </button>
                <button
                  class="w3-button w3-tiny w3-border result-action-button atk-mini-btn"
                  title="打开该目标的伤害详细编辑面板"
                  @click="openDamageDetails(entry)"
                >
                  详情
                </button>
              </div>
            </div>

            <div v-if="expandedTuneCodes[entry.code]" class="atk-card-tune">
              <label class="atk-tune-field">
                <span>伤害修正</span>
                <vue-number-input
                  v-model="entry.damageMdfD"
                  size="small"
                  inline
                  center
                  :step="0.1"
                />
              </label>
              <label class="atk-tune-field">
                <span>优劣势</span>
                <vue-number-input
                  v-model="entry.advantageDelta"
                  size="small"
                  inline
                  center
                  :step="1"
                />
              </label>
              <label class="atk-tune-field">
                <span>其他调整</span>
                <vue-number-input v-model="entry.dicerollD" size="small" inline center :step="1" />
              </label>
              <label class="atk-tune-field">
                <span>暴击阈值</span>
                <vue-number-input
                  v-model="entry.ctLimit"
                  size="small"
                  inline
                  center
                  :step="1"
                  :min="1"
                  :max="20"
                />
              </label>
              <label
                class="atk-tune-field atk-tune-check"
                :title="
                  entry.enableAccuracyAdvance
                    ? '该目标命中减值有效（点击取消）'
                    : '该目标命中减值无效（点击启用）'
                "
              >
                <input
                  type="checkbox"
                  :checked="Boolean(entry.enableAccuracyAdvance)"
                  :aria-label="`${entry.code} 命中减值有效`"
                  @change="toggleTargetAccuracyAdvance(entry)"
                />
                <span>命中减值有效</span>
              </label>
            </div>
          </div>
        </div>
        <div class="sticky-action-bar">
          <button
            class="w3-button w3-red"
            :disabled="settlementApplied || chargeBlocked"
            @click="applyAllAttack"
          >
            {{ settlementApplied ? '已应用 ✓' : '全部应用' }}
          </button>
          <button
            v-if="settlementApplied"
            class="w3-button w3-light-gray"
            title="对相同目标与结果再次应用（不会重复扣 PP；若已重新填写本次消耗，则按新一次施法扣次数与冷却）"
            @click="applyAllAttack"
          >
            再次应用
          </button>
          <button
            class="w3-button w3-light-gray"
            @click="copyLogToClipboard"
          >
            复制到剪贴板
          </button>
        </div>
      </div>

      <!-- ── 模式 2：治疗 / 护盾 ── -->
      <div v-if="atkType == 2 && targets.length > 0">
        <div class="resolution-toolbar">
          <span class="resolution-label">结算方式</span>
          <button
            class="w3-button w3-tiny"
            :class="{ 'w3-green': healMode == 'heal', 'w3-light-gray': healMode != 'heal' }"
            @click="healMode = 'heal'"
          >
            治疗
          </button>
          <button
            class="w3-button w3-tiny"
            :class="{ 'w3-blue': healMode == 'shield', 'w3-light-gray': healMode != 'shield' }"
            @click="healMode = 'shield'"
          >
            护盾
          </button>
          <label v-if="healMode == 'shield'" class="shield-stack-option">
            <input v-model="memoryHeal.stackShield" type="checkbox" />
            <span>叠加现有护盾（不勾选则取较高值）</span>
          </label>
          <span class="resolution-hint">默认按招式记录选择，DM 可在此调整</span>
        </div>
        <div class="resolution-table-scroll">
        <table class="w3-table w3-bordered">
          <thead>
            <tr class="w3-light-gray">
              <th>目标</th>
              <th>HP</th>
              <th>伤害修正</th>
              <th>优劣势</th>
              <th>治疗掷骰</th>
              <th>其他调整值</th>
              <th>最终掷骰</th>
              <th style="font-weight: bold">{{ healMode == 'heal' ? '治疗' : '护盾' }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(entry, idx) in targets" :key="entry.code">
              <td>
                {{ healResults[idx]?.name }}
                <span style="font-size: small; color: gray">{{ entry.code }}</span>
                <div v-if="targetFieldEffectHint(entry)" class="target-field-effect-hint">
                  {{ targetFieldEffectHint(entry) }}
                </div>
              </td>
              <td>
                {{ getCreature(entry.code)?.currentHP }} / {{ getCreature(entry.code)?.maxHP() }}
                <span v-if="(getCreature(entry.code)?.tempHP ?? 0) > 0"
                  >+{{ getCreature(entry.code)?.tempHP }}</span
                >
              </td>
              <td>
                <vue-number-input
                  v-model="entry.damageMdfD"
                  size="small"
                  inline
                  center
                  :step="0.1"
                />
                <div v-if="targetDamageEnvHint(entry)" class="target-env-damage-hint">
                  {{ targetDamageEnvHint(entry) }}
                </div>
              </td>
              <td>
                <vue-number-input
                  v-model="entry.advantageDelta"
                  size="small"
                  inline
                  center
                  :step="1"
                />
              </td>
              <td>
                <div style="display: flex; align-items: center; gap: 0.2em">
                  <vue-number-input
                    :model-value="entry.diceroll"
                    size="small"
                    inline
                    center
                    :min="1"
                    :max="20"
                    :step="1"
                    @update:model-value="(v: number) => setEntryDiceroll(entry, v)"
                  />
                  <button
                    v-if="!movem.dmControlRoll"
                    class="w3-button w3-tiny w3-border"
                    @click="rollSingle(entry)"
                  >
                    🎲
                  </button>
                </div>
              </td>
              <td>
                <vue-number-input v-model="entry.dicerollD" size="small" inline center :step="1" />
              </td>
              <td>
                <span :style="{ color: valueToColor(-healResults[idx]?.roll), fontWeight: 'bold' }">
                  {{ healResults[idx]?.roll }} ({{ healResults[idx]?.rollPct }}%)
                </span>
              </td>
              <td>
                <span
                  style="font-weight: bold; font-size: larger"
                  :style="{ color: healMode == 'heal' ? '#4caf50' : '#2196f3' }"
                  >{{
                    healMode == 'heal' ? healResults[idx]?.heal : healResults[idx]?.shield
                  }}</span
                >
              </td>
            </tr>
          </tbody>
        </table>
        </div>
        <div class="sticky-action-bar">
          <button
            class="w3-button"
            :class="healMode == 'heal' ? 'w3-green' : 'w3-blue'"
            :disabled="settlementApplied || chargeBlocked"
            @click="applyAllHeal(healMode)"
          >
            {{
              settlementApplied
                ? '已应用 ✓'
                : '全部' + (healMode == 'heal' ? '治疗' : '护盾')
            }}
          </button>
          <button
            v-if="settlementApplied"
            class="w3-button w3-light-gray"
            title="对相同目标与结果再次应用（不会重复扣 PP；若已重新填写本次消耗，则按新一次施法扣次数与冷却）"
            @click="applyAllHeal(healMode)"
          >
            再次应用
          </button>
          <button
            class="w3-button w3-light-gray"
            @click="copyLogToClipboard"
          >
            复制到剪贴板
          </button>
        </div>
      </div>

      <!-- ── 模式 3：状态 ── -->
      <div v-if="atkType == 3 && targets.length > 0">
        <div class="resolution-toolbar">
          <span class="resolution-label">结算方式</span>
          <button
            class="w3-button w3-tiny"
            :class="{ 'w3-red': statusMode == 'damage', 'w3-light-gray': statusMode != 'damage' }"
            @click="statusMode = 'damage'"
          >
            状态伤害
          </button>
          <button
            class="w3-button w3-tiny"
            :class="{ 'w3-green': statusMode == 'heal', 'w3-light-gray': statusMode != 'heal' }"
            @click="statusMode = 'heal'"
          >
            治疗
          </button>
          <button
            class="w3-button w3-tiny"
            :class="{ 'w3-blue': statusMode == 'shield', 'w3-light-gray': statusMode != 'shield' }"
            @click="statusMode = 'shield'"
          >
            护盾
          </button>
          <label v-if="statusMode == 'shield'" class="shield-stack-option">
            <input v-model="memoryStatus.stackShield" type="checkbox" />
            <span>叠加现有护盾（不勾选则取较高值）</span>
          </label>
          <span class="resolution-hint">默认按招式记录选择，DM 可在此调整</span>
        </div>
        <div class="resolution-table-scroll">
        <table class="w3-table w3-bordered">
          <thead>
            <tr class="w3-light-gray">
              <th>目标</th>
              <th>HP</th>
              <th>伤害修正</th>
              <th>优劣势</th>
              <th>状态掷骰</th>
              <th>其他调整值</th>
              <th>最终掷骰</th>
              <th style="font-weight: bold">
                {{ statusMode == 'damage' ? '状态伤害' : statusMode == 'heal' ? '治疗' : '护盾' }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(entry, idx) in targets" :key="entry.code">
              <td>
                {{ statusResults[idx]?.name }}
                <span style="font-size: small; color: gray">{{ entry.code }}</span>
                <div v-if="targetFieldEffectHint(entry)" class="target-field-effect-hint">
                  {{ targetFieldEffectHint(entry) }}
                </div>
              </td>
              <td>
                {{ getCreature(entry.code)?.currentHP }} / {{ getCreature(entry.code)?.maxHP() }}
                <span v-if="(getCreature(entry.code)?.tempHP ?? 0) > 0"
                  >+{{ getCreature(entry.code)?.tempHP }}</span
                >
              </td>
              <td>
                <vue-number-input
                  v-model="entry.damageMdfD"
                  size="small"
                  inline
                  center
                  :step="0.1"
                />
                <div v-if="targetDamageEnvHint(entry)" class="target-env-damage-hint">
                  {{ targetDamageEnvHint(entry) }}
                </div>
              </td>
              <td>
                <vue-number-input
                  v-model="entry.advantageDelta"
                  size="small"
                  inline
                  center
                  :step="1"
                />
              </td>
              <td>
                <div style="display: flex; align-items: center; gap: 0.2em">
                  <vue-number-input
                    :model-value="entry.diceroll"
                    size="small"
                    inline
                    center
                    :min="1"
                    :max="20"
                    :step="1"
                    @update:model-value="(v: number) => setEntryDiceroll(entry, v)"
                  />
                  <button
                    v-if="!movem.dmControlRoll"
                    class="w3-button w3-tiny w3-border"
                    @click="rollSingle(entry)"
                  >
                    🎲
                  </button>
                </div>
              </td>
              <td>
                <vue-number-input v-model="entry.dicerollD" size="small" inline center :step="1" />
              </td>
              <td>
                <span
                  :style="{ color: valueToColor(-statusResults[idx]?.roll), fontWeight: 'bold' }"
                >
                  {{ statusResults[idx]?.roll }} ({{ statusResults[idx]?.rollPct }}%)
                </span>
              </td>
              <td>
                <span
                  style="font-weight: bold; font-size: larger"
                  :style="{
                    color:
                      statusMode == 'damage'
                        ? '#e53935'
                        : statusMode == 'heal'
                          ? '#4caf50'
                          : '#2196f3'
                  }"
                  >{{
                    statusMode == 'damage'
                      ? statusResults[idx]?.damage
                      : statusMode == 'heal'
                        ? statusResults[idx]?.heal
                        : statusResults[idx]?.shield
                  }}</span
                >
              </td>
            </tr>
          </tbody>
        </table>
        </div>
        <div class="sticky-action-bar">
          <button
            class="w3-button"
            :class="statusMode == 'damage' ? 'w3-red' : statusMode == 'heal' ? 'w3-green' : 'w3-blue'"
            :disabled="settlementApplied || chargeBlocked"
            @click="applyAllStatus(statusMode)"
          >
            {{
              settlementApplied
                ? '已应用 ✓'
                : '全部' +
                  (statusMode == 'damage' ? '状态伤害' : statusMode == 'heal' ? '治疗' : '护盾')
            }}
          </button>
          <button
            v-if="settlementApplied"
            class="w3-button w3-light-gray"
            title="对相同目标与结果再次应用（不会重复扣 PP；若已重新填写本次消耗，则按新一次施法扣次数与冷却）"
            @click="applyAllStatus(statusMode)"
          >
            再次应用
          </button>
          <button
            class="w3-button w3-light-gray"
            @click="copyLogToClipboard"
          >
            复制到剪贴板
          </button>
        </div>
      </div>
      </div>

      <!-- 日志预览 -->
      <aside class="manual-log-aside">
        <div class="manual-log-head">
          <span>战斗日志（可发给 PL）</span>
          <button type="button" class="w3-button w3-tiny w3-light-gray" @click="copyLogToClipboard">
            复制
          </button>
        </div>
        <textarea
          data-autosize
          :value="logText"
          class="manual-log-textarea"
          readonly
        ></textarea>
      </aside>
    </div>

    <div
      v-if="atkType == 0 || !hasPowerSelection() || targets.length == 0"
      style="margin-top: 0.5em"
    >
      <button
        class="w3-button w3-light-gray"
        :disabled="costApplied || chargeBlocked"
        :title="
          chargeBlocked
            ? '招式使用次数已用尽，无法施放（长休/短休或手动补满次数后再试）'
            : costApplied
              ? '本次施法的消耗与次数/冷却已结算；重新选择招式或修改「本次消耗」后可再次消耗'
              : '仅扣除本次 PP 消耗与使用次数并进入冷却（不结算伤害/治疗/状态）'
        "
        @click="applyAllAttack()"
      >
        {{ costApplied ? '已扣 PP / 次数 ✓' : '仅扣 PP / 次数' }}
      </button>
      <button
        class="w3-button w3-light-gray"
        style="margin-left: 0.3em"
        @click="copyLogToClipboard"
      >
        复制到剪贴板
      </button>
    </div>
    </template>

    <template v-else>
      <AutoCastPanel
        v-if="memory.attacker != null && currentMove().name.length > 0"
        :caster-code="memory.attacker.code()"
        :move-name="currentMove().name"
      />
      <p v-else class="cast-mode-empty">请先在上方选择施法者与招式，再使用自动结算。</p>
    </template>

    <Teleport to="body">
      <div
        v-if="showMoveDescription && memory.attacker != null && currentMove().name.length > 0"
        class="move-desc-float"
        role="dialog"
        aria-label="招式描述"
      >
        <header class="move-desc-head">
          <strong class="move-desc-title">{{ currentMove().name }} · 招式描述</strong>
          <button
            type="button"
            class="move-desc-close"
            aria-label="关闭招式描述"
            @click="showMoveDescription = false"
          >
            ✕
          </button>
        </header>
        <textarea
          v-model="currentMove().description"
          spellcheck="false"
          class="move-desc-textarea"
          placeholder="暂无招式描述，可直接在此补充"
        ></textarea>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.multi-target-panel {
  container-type: inline-size;
}

.cast-mode-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5em 0.75em;
  margin-bottom: 0.6em;
}

.cast-mode-title {
  font-size: 12px;
  color: var(--theme-text-muted);
}

.cast-mode-switch {
  display: inline-flex;
  border: 1px solid var(--theme-border);
  border-radius: 8px;
  overflow: hidden;
  background: var(--theme-surface);
}

.cast-mode-btn {
  border: none;
  background: transparent;
  color: var(--theme-text);
  padding: 4px 14px;
  font-size: 13px;
  cursor: pointer;
}

.cast-mode-btn + .cast-mode-btn {
  border-left: 1px solid var(--theme-border);
}

.cast-mode-btn:hover {
  background: var(--theme-hover);
}

.cast-mode-btn.active {
  background: var(--theme-accent);
  color: #fff;
}

.cast-mode-tip {
  font-size: 12px;
  color: var(--theme-text-muted);
}

.pending-effects {
  border: 1px solid var(--theme-border);
  border-radius: 8px;
  background: var(--theme-surface);
  margin-bottom: 0.6em;
  overflow: hidden;
}

.pending-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.35em 0.6em;
  padding: 4px 8px;
  background: var(--theme-bg-soft);
}

.pending-toggle {
  border: none;
  background: transparent;
  color: var(--theme-text);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  padding: 2px 4px;
}

.pending-tip {
  font-size: 12px;
  color: var(--theme-text-muted);
}

.pending-list {
  display: flex;
  flex-direction: column;
}

.pending-item {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.35em 0.75em;
  padding: 6px 8px;
  border-top: 1px solid var(--theme-border);
}

.pending-main {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.3em 0.75em;
  flex: 1;
  min-width: 12em;
}

.pending-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--theme-text);
}

.pending-meta {
  font-size: 12px;
  color: var(--theme-text-muted);
}

.pending-remain {
  font-size: 12px;
  color: var(--theme-accent);
}

.pending-actions {
  display: inline-flex;
  gap: 6px;
}

.pending-btn {
  border: 1px solid var(--theme-border);
  background: var(--theme-surface);
  color: var(--theme-text);
  border-radius: 6px;
  padding: 3px 9px;
  font-size: 12px;
  cursor: pointer;
}

.pending-btn:hover {
  background: var(--theme-hover);
}

.pending-btn-danger {
  color: var(--theme-error-text, #c62828);
  border-color: var(--theme-error-border, rgba(198, 40, 40, 0.4));
}

.cast-mode-empty {
  margin: 0.5em 0;
  font-size: 13px;
  color: var(--theme-text-muted);
}

.multi-target-panel :is(input, select, textarea) {
  max-width: 100%;
}

.multi-target-panel :is(input, select)[style*='width'] {
  max-width: 100% !important;
}

.multi-target-panel :is(table.w3-table, table.w3-table-all) {
  display: table;
  width: 100%;
  max-width: none;
  white-space: nowrap;
}

.multi-target-panel .w3-container {
  max-width: 100%;
}

.spell-selector-panel {
  margin-bottom: 0.75em;
  padding: 10px;
  border: 1px solid #d9dde3;
  background: #fafbfc;
}

.spell-selector-header {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 0.75em;
}

.spell-selector-main {
  display: grid;
  grid-template-columns: minmax(12em, 1.1fr) minmax(12em, 1fr);
  gap: 0.6em;
  align-items: end;
  flex: 1;
  min-width: 0;
}

.spell-field,
.spell-inline-field {
  display: flex;
  min-width: 0;
  gap: 0.25em;
}

.spell-field {
  flex-direction: column;
}

.spell-inline-field {
  align-items: center;
  flex-wrap: wrap;
}

.spell-field-label,
.spell-inline-field > span,
.spell-config-label,
.spell-meta-item > span:first-child {
  color: #57606a;
  font-size: 12px;
  font-weight: 700;
  line-height: 1.25;
}

.spell-control {
  width: 100%;
  min-width: 0;
}

.move-combobox {
  position: relative;
  width: 100%;
  min-width: 0;
}

.move-combobox-list {
  position: absolute;
  z-index: 30;
  top: calc(100% + 2px);
  left: 0;
  right: 0;
  max-height: 240px;
  margin: 0;
  padding: 4px 0;
  overflow-y: auto;
  list-style: none;
  border: 1px solid #d0d7de;
  border-radius: 4px;
  background: #fff;
  box-shadow: 0 6px 18px rgba(31, 35, 40, 0.16);
}

.move-combobox-option {
  padding: 5px 10px;
  overflow: hidden;
  color: #24292f;
  font-size: 13px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}

.move-combobox-option--active {
  background: #eaeef2;
}

.move-combobox-option--selected {
  color: #0969da;
  font-weight: 600;
}

.move-combobox-option--selected.move-combobox-option--active {
  background: #ddf4ff;
}

.move-combobox-empty {
  padding: 6px 10px;
  color: #8c959f;
  font-size: 12px;
}

.spell-header-actions {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 0.4em;
}

.spell-description-toggle {
  padding: 6px 10px;
  border: 1px solid #d0d7de;
  background: #fff;
  color: #24292f;
  font-size: 13px;
  line-height: 1.35;
}

.spell-description-toggle.active {
  border-color: #24292f;
  background: #24292f;
  color: #fff;
}

.spell-description-toggle:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.spell-collapse-button {
  flex: 0 0 auto;
  min-width: 4.5em;
  padding: 6px 10px;
  border: 1px solid #d0d7de;
  background: #fff;
}

.spell-selector-summary {
  display: flex;
  align-items: center;
  gap: 0.55em;
  min-width: 0;
  margin: 0;
  flex: 1;
  overflow: hidden;
  color: #24292f;
  white-space: nowrap;
}

.spell-selector-summary > span {
  overflow: hidden;
  text-overflow: ellipsis;
}

.spell-summary-role {
  flex: 0 0 auto;
  color: #57606a;
  font-size: 12px;
  font-weight: 700;
}

.spell-selector-body {
  display: flex;
  flex-direction: column;
  gap: 0.5em;
  margin-top: 0.6em;
}

.spell-status-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4em;
}

.spell-warning,
.spell-status-pill,
.spell-stat-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border: 1px solid #d0d7de;
  background: #fff;
  font-size: 12px;
  line-height: 1.5;
}

.spell-warning {
  border-color: #ffccd5;
  background: #fff1f3;
  color: #cf222e;
  font-weight: 700;
}

.atk-card-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.atk-card {
  border: 1px solid var(--theme-border, #d9dde5);
  border-radius: 8px;
  background: var(--theme-surface, #ffffff);
  overflow: hidden;
}

.atk-card--tuned {
  border-color: #f59e0b;
}

.atk-card-main {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  padding: 7px 10px;
}

.atk-card-target {
  flex: 1 1 150px;
  min-width: 120px;
}

.atk-card-name-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
}

.atk-card-name {
  font-size: 13.5px;
  color: var(--theme-text, #242936);
}

.atk-card-code {
  font-size: 11px;
  color: var(--theme-text-muted, #687184);
}

.atk-card-def {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--theme-bg-soft, #f5f6f8);
  color: var(--theme-text-muted, #687184);
  font-size: 11.5px;
  font-weight: 500;
}

.atk-card-roll {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.atk-card-result {
  display: inline-flex;
  align-items: baseline;
  gap: 10px;
  min-width: 120px;
}

.atk-card-final-roll {
  font-size: 13px;
  font-weight: 700;
  white-space: nowrap;
}

.atk-card-final-roll small {
  font-size: 11.5px;
  font-weight: 500;
}

.atk-card-damage {
  font-size: 16px;
  font-weight: 700;
  min-width: 2.2em;
  text-align: right;
}

.atk-card-actions {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  margin-left: auto;
}

.atk-mini-btn {
  border-radius: 6px !important;
  padding: 3px 8px !important;
  line-height: 1.3;
}

.atk-tune-btn {
  position: relative;
  padding: 3px 8px;
  border: 1px solid var(--theme-border, #d9dde5);
  border-radius: 6px;
  background: var(--theme-bg-soft, #f5f6f8);
  color: var(--theme-text, #242936);
  font-size: 12px;
  cursor: pointer;
}

.atk-tune-btn:hover {
  background: #eceef2;
}

.atk-tune-btn.active {
  border-color: var(--theme-accent, #6652be);
  background: var(--theme-accent-soft, #e8e5f6);
  color: var(--theme-accent, #6652be);
}

.atk-tune-btn.tuned::after {
  content: '';
  display: inline-block;
  width: 6px;
  height: 6px;
  margin-left: 4px;
  border-radius: 50%;
  background: #f59e0b;
  vertical-align: middle;
}

.atk-card-tune {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 14px;
  padding: 8px 10px;
  border-top: 1px solid #eef0f5;
  background: var(--theme-bg-soft, #f5f6f8);
}

.atk-tune-field {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--theme-text-muted, #687184);
  margin: 0;
}

.atk-tune-check {
  color: var(--theme-text, #242936);
  cursor: pointer;
}

.atk-tune-check input[type='checkbox'] {
  accent-color: var(--theme-accent, #6652be);
  cursor: pointer;
}

.atk-card-list :deep(.vue-number-input) {
  width: 68px;
}

.spell-meta-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 0;
  padding: 5px 10px;
  border: 1px solid #d9dde5;
  border-radius: 8px;
  background: #f8f9fc;
}

.spell-cast-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
  padding: 6px 10px;
  border: 1px solid #d9dde5;
  border-radius: 8px;
  background: #ffffff;
}

.spell-control-item {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin: 0;
}

.spell-control-label {
  font-size: 12px;
  font-weight: 500;
  color: #57606a;
}

.spell-seg-group {
  display: inline-flex;
  align-items: stretch;
  overflow: hidden;
  border: 1px solid #d9dde5;
  border-radius: 6px;
  background: #f8f9fc;
}

.spell-seg-btn {
  padding: 4px 10px;
  border: 0;
  border-right: 1px solid #d9dde5;
  background: transparent;
  color: #3a4252;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.3;
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}

.spell-seg-btn:last-child {
  border-right: 0;
}

.spell-seg-btn:hover:not(.active) {
  background: #eef1f6;
}

.spell-seg-btn.active {
  background: var(--theme-accent, #6652be);
  color: #ffffff;
}

.spell-meta-item {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  flex: 0 0 auto;
  min-width: 0;
  max-width: 100%;
  padding: 2px 9px;
  border-left: 1px solid #e8ebef;
}

.spell-meta-item:first-child {
  padding-left: 2px;
  border-left: 0;
}

.spell-meta-item > span:first-child {
  flex: 0 0 auto;
  white-space: nowrap;
}

.spell-meta-item--wrap {
  flex: 1 1 14em;
}

.spell-meta-item strong {
  min-width: 0;
  color: #1f2328;
  font-size: 13px;
  font-weight: 700;
  line-height: 1.4;
  white-space: nowrap;
}

.spell-meta-item--wrap strong {
  white-space: normal;
  overflow-wrap: anywhere;
}

.spell-cost-item {
  align-items: center;
}

.spell-cost-control {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.25em;
  min-width: 0;
}

.spell-cost-control strong {
  flex: 0 0 auto;
}

.spell-config-panel {
  border: 1px solid #e3e6ea;
  border-radius: 4px;
  background: #fff;
}

.spell-config-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  padding: 5px 8px;
}

.spell-config-row + .spell-config-row {
  border-top: 1px solid #eef0f3;
}

.spell-config-label {
  flex: 0 0 auto;
  min-width: 2.6em;
  color: #24292f;
}

.spell-config-row .spell-stat-pill {
  padding: 1px 7px;
}

.power-mode-switch {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: stretch;
  overflow: hidden;
  border: 1px solid #d9dde5;
  border-radius: 6px;
  background: #f8f9fc;
}

.power-mode-button {
  min-width: 5.4em;
  padding: 5px 10px;
  border: 0;
  border-right: 1px solid #d9dde5;
  background: transparent;
  color: #3a4252;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.35;
}

.power-mode-button:last-child {
  border-right: 0;
}

.power-mode-button.active {
  background: var(--theme-accent, #6652be);
  color: #fff;
}

.power-mode-button:disabled {
  color: #8c959f;
  cursor: not-allowed;
  opacity: 0.55;
}

.power-mode-fields {
  display: flex;
  flex: 1 1 22em;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4em;
  min-width: 0;
}

.resolution-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.35em;
  margin: 0.55em 0;
}

.resolution-label {
  margin-right: 0.2em;
  color: #57606a;
  font-size: 12px;
  font-weight: 700;
}

.resolution-hint {
  color: #6e7781;
  font-size: 12px;
}

.shield-stack-option {
  display: inline-flex;
  align-items: center;
  gap: 0.3em;
  margin-left: 0.4em;
  padding: 4px 8px;
  border: 1px solid #90caf9;
  background: #e3f2fd;
  color: #0d47a1;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}

.shield-stack-option input {
  margin: 0;
}

.spell-inline-field-power {
  flex: 1 1 18em;
}

.spell-dc-field,
.spell-number-field {
  flex: 0 0 auto;
}

.spell-toggle {
  flex: 0 0 auto;
  padding: 4px 8px;
  border: 1px solid #d0d7de;
  background: #f6f8fa;
  color: #24292f;
  font-size: 12px;
  line-height: 1.35;
}

.spell-toggle.active {
  border-color: #24292f;
  background: #24292f;
  color: #fff;
}

.spell-check-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.spell-check-toggle input {
  width: 15px;
  height: 15px;
  cursor: pointer;
}

.save-button-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.3em;
  min-width: 0;
}

.save-button {
  flex: 0 0 auto;
  min-width: 3.2em;
  padding: 4px 7px;
  border: 1px solid #d0d7de;
  background: #f6f8fa;
  font-size: 13px;
  line-height: 1.3;
}

.spell-description-block {
  margin-top: 0;
}

.spell-description-textarea {
  width: 100%;
  min-height: 6em;
  box-sizing: border-box;
  resize: vertical;
}

.env-auto-effects {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4em;
}

.target-picker {
  margin-bottom: 0.75em;
}

.target-picker-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 0.45em;
}

.target-picker-title {
  margin: 0;
  font-weight: 700;
}

.target-picker-count {
  color: #57606a;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.target-choice-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
  gap: 0.5em;
}

.target-choice {
  display: flex;
  min-width: 0;
  flex-direction: column;
  align-items: stretch;
  overflow: hidden;
  border: 1px solid #d5d9e0;
  border-radius: 6px;
  background: #fff;
  transition:
    border-color 120ms ease,
    background-color 120ms ease;
}

.target-choice:hover {
  border-color: #a9b2c3;
}

.target-choice--selected {
  border-color: #6655ad;
  background: #f4f2fb;
  box-shadow: inset 3px 0 #6655ad;
}

.target-select-button {
  display: flex;
  width: 100%;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 36px;
  align-items: center;
  gap: 7px;
  padding: 6px 8px 6px 10px;
  overflow: hidden;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: #24292f;
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.target-select-button:hover {
  background: rgba(102, 85, 173, 0.07);
}

.target-select-button:focus-visible {
  outline: 2px solid #6655ad;
  outline-offset: -2px;
}

.target-faction-dot {
  width: 9px;
  height: 9px;
  flex: 0 0 9px;
  border-radius: 50%;
}

.target-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.target-vitals {
  flex: 0 0 auto;
  margin-left: auto;
  color: #4f5968;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.target-check {
  display: grid;
  width: 16px;
  height: 16px;
  flex: 0 0 16px;
  place-items: center;
  border: 1px solid #c5ccd8;
  border-radius: 4px;
  background: #fff;
  color: #493c88;
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
}

.target-choice--selected .target-check {
  border-color: #6655ad;
  background: #6655ad;
  color: #fff;
}

.target-choice-actions {
  display: flex;
  flex: 0 0 auto;
  align-items: stretch;
  justify-content: flex-end;
  border-top: 1px solid #e2e5ea;
  background: rgba(31, 35, 40, 0.02);
}

.target-concentration {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  padding: 3px 8px;
  color: #737b89;
  font-size: 11px;
  cursor: pointer;
  user-select: none;
  white-space: nowrap;
}

.target-concentration.active {
  background: #fff3cd;
  color: #775b00;
  font-weight: 700;
}

.target-concentration input {
  margin: 0;
}

.target-new-round {
  padding: 3px 8px;
  border: 0;
  border-left: 1px solid #e2e5ea;
  border-radius: 0;
  background: transparent;
  color: #4f5968;
  font: inherit;
  font-size: 11px;
  white-space: nowrap;
  cursor: pointer;
}

.target-new-round:hover {
  background: #e8f0fe;
  color: #1f4f8a;
}

.target-field-effect-hint {
  width: 10em;
  max-width: 100%;
  margin-top: 0.2em;
  color: #b15c00;
  font-size: 0.78em;
  line-height: 1.35;
  white-space: normal;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.target-env-damage-hint {
  max-width: 24em;
  margin-top: 0.2em;
  color: #5d6470;
  font-size: 0.72em;
  line-height: 1.3;
}

.result-action-button {
  min-width: 4.8em;
  white-space: nowrap;
}

.resolution-table-scroll {
  max-width: 100%;
  overflow-x: auto;
}

.attack-resolution-table {
  min-width: 900px;
  table-layout: fixed;
  font-size: 12px;
}

.attack-resolution-table :is(th, td) {
  padding: 5px 3px;
  overflow-wrap: anywhere;
  text-align: center;
  vertical-align: middle;
  white-space: normal;
}

.attack-resolution-table :is(th, td):nth-child(1) {
  width: 12%;
}

.attack-resolution-table :is(th, td):nth-child(2) {
  width: 5%;
}

.attack-resolution-table :is(th, td):nth-child(3) {
  width: 9%;
}

.attack-resolution-table :is(th, td):nth-child(4) {
  width: 7%;
}

.attack-resolution-table :is(th, td):nth-child(5) {
  width: 11%;
}

.attack-resolution-table :is(th, td):nth-child(6),
.attack-resolution-table :is(th, td):nth-child(7),
.attack-resolution-table :is(th, td):nth-child(8),
.attack-resolution-table :is(th, td):nth-child(12) {
  width: 8%;
}

.attack-resolution-table :is(th, td):nth-child(9),
.attack-resolution-table :is(th, td):nth-child(11) {
  width: 9%;
}

.attack-resolution-table :is(th, td):nth-child(10) {
  width: 6%;
}

.attack-resolution-table :deep(.vue-number-input) {
  width: 5.4em !important;
  max-width: 100%;
}

.attack-resolution-table :deep(.vue-number-input__input) {
  min-width: 0;
  padding-right: 1.4em;
  padding-left: 1.4em;
}

.attack-resolution-table .spell-toggle,
.attack-resolution-table .result-action-button {
  min-width: 0;
  padding-right: 5px;
  padding-left: 5px;
}

.env-auto-title {
  font-weight: 600;
  color: #444;
}

.env-auto-pill {
  display: inline-flex;
  align-items: center;
  max-width: 100%;
  padding: 2px 8px;
  border: 1px solid #d9dde3;
  background: #f6f8fa;
  color: #333;
  font-size: 12px;
  line-height: 1.5;
}

.batch-panel {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  margin-bottom: 0.6em;
  padding: 6px 8px;
  border: 1px solid #d9dde3;
  border-radius: 4px;
  background: #f7f8fa;
}

.batch-title {
  flex: 0 0 auto;
  color: #1f2328;
  font-size: 13px;
  font-weight: 700;
}

.batch-grid {
  display: flex;
  flex: 1 1 0;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  min-width: 0;
}

.batch-header-actions {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 0.4em;
}

.batch-roll-button {
  min-width: 6em;
}

.batch-group {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.3em;
  min-width: 0;
  padding: 2px 0;
}

.batch-judgement-group .spell-toggle {
  min-width: 0;
}

.batch-label {
  flex: 0 0 auto;
  color: #555;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.batch-group .w3-button {
  flex: 0 0 auto;
  padding: 3px 7px;
  font-size: 12px;
  line-height: 1.35;
}

.batch-group :deep(.vue-number-input) {
  flex: 0 0 auto;
}

.batch-hint {
  color: #6e7781;
  font-size: 11px;
  line-height: 1.3;
}

.custom-combat-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4em;
  margin-top: 0.5em;
}

.compact-select {
  width: 7em;
}

.mini-select {
  width: 5em;
}

.custom-control-hint {
  color: #666;
  font-size: 12px;
}

@container (max-width: 900px) {
  .spell-meta-strip {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    align-items: start;
    gap: 6px 10px;
    padding: 6px 10px;
  }

  .spell-meta-item,
  .spell-meta-item:first-child {
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    padding: 0;
    border-left: 0;
  }

  .spell-meta-item--wrap {
    grid-column: span 2;
  }

  .spell-meta-item strong {
    white-space: normal;
    overflow-wrap: anywhere;
  }

  .spell-cost-item {
    grid-column: span 2;
  }

  .spell-selector-main {
    grid-template-columns: 1fr 1fr;
  }

  .spell-field-caster,
  .spell-field-move {
    grid-column: 1 / -1;
  }

  .batch-grid {
    flex-basis: 100%;
  }
}

@container (max-width: 620px) {
  .spell-meta-strip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .spell-meta-item--wrap,
  .spell-cost-item {
    grid-column: 1 / -1;
  }

  .spell-selector-header {
    align-items: stretch;
    flex-direction: column;
  }

  .spell-selector-main {
    grid-template-columns: 1fr;
  }

  .spell-header-actions {
    width: 100%;
  }

  .spell-header-actions > button {
    flex: 1 1 0;
  }

  .spell-config-row {
    align-items: stretch;
  }

  .spell-config-label {
    flex: 1 1 100%;
  }

  .power-mode-switch {
    width: 100%;
  }

  .power-mode-button {
    flex: 1 1 0;
    min-width: 0;
  }

  .spell-inline-field-power,
  .spell-dc-field,
  .spell-number-field {
    flex: 1 1 100%;
  }

  .save-button-row {
    width: 100%;
  }

  .save-button {
    flex: 1 1 4.8em;
  }

  .batch-panel {
    align-items: stretch;
    flex-direction: column;
  }

  .batch-grid,
  .batch-header-actions {
    width: 100%;
    margin-left: 0;
  }

  .batch-header-actions > button {
    flex: 1 1 0;
  }

  .batch-group {
    flex-wrap: wrap;
  }
}

.pending-jump-btn {
  border: 1px solid var(--theme-border, #d9dde5);
  background: var(--theme-bg-soft, #f5f6f8);
  color: var(--theme-text, #242936);
  border-radius: 999px;
  padding: 3px 9px;
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}

.pending-jump-btn:hover {
  background: var(--theme-hover, #eef0f5);
}

.pending-jump-btn--ready {
  border-color: var(--theme-warning-text, #c26d00);
  background: var(--theme-warning-bg, #fff3cd);
  color: var(--theme-warning-text, #9c5700);
  font-weight: 600;
}

.manual-layout {
  display: flex;
  flex-direction: column;
  gap: 10px;
  container-type: inline-size;
}

.manual-main {
  min-width: 0;
}

.manual-log-aside {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 8px;
  border: 1px solid var(--theme-border, #d9dde5);
  border-radius: 8px;
  background: var(--theme-bg-soft, #f5f6f8);
}

.manual-log-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  font-weight: 600;
  color: var(--theme-text-muted, #687184);
}

.manual-log-textarea {
  width: 100%;
  min-height: 6em;
  resize: vertical;
  box-sizing: border-box;
  border: 1px solid var(--theme-border, #d9dde5);
  border-radius: 6px;
  background: var(--theme-surface, #fff);
  color: var(--theme-text, #242936);
  font-size: 12px;
  line-height: 1.5;
  padding: 6px 8px;
}

.sticky-action-bar {
  position: sticky;
  bottom: 0;
  z-index: 5;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 0.55em;
  padding: 7px 10px;
  border-top: 1px solid var(--theme-border, #d9dde5);
  background: var(--theme-surface, #fff);
  box-shadow: 0 -2px 8px var(--theme-shadow, rgba(0, 0, 0, 0.08));
}

@container (min-width: 900px) {
  .manual-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 280px;
    align-items: start;
    gap: 12px;
  }

  .manual-log-aside {
    position: sticky;
    top: 8px;
  }

  .manual-log-textarea {
    min-height: 16em;
  }
}

.move-desc-float {
  position: fixed;
  top: 72px;
  right: 20px;
  z-index: 1900;
  width: min(400px, calc(100vw - 32px));
  max-height: min(65vh, 520px);
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--theme-border, #d9dde5);
  background: var(--theme-surface, #fff);
  color: var(--theme-text, #242936);
  box-shadow: 0 10px 28px var(--theme-shadow, rgba(0, 0, 0, 0.22));
}

.move-desc-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  border-bottom: 1px solid var(--theme-border, #d9dde5);
  padding-bottom: 6px;
}

.move-desc-title {
  font-size: 13px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.move-desc-close {
  border: 1px solid transparent;
  background: transparent;
  color: var(--theme-text-muted, #687184);
  width: 24px;
  height: 24px;
  border-radius: 6px;
  cursor: pointer;
  flex: none;
}

.move-desc-close:hover {
  background: var(--theme-hover, #eef0f5);
  color: var(--theme-text, #242936);
}

.move-desc-textarea {
  width: 100%;
  min-height: 180px;
  max-height: 52vh;
  resize: vertical;
  box-sizing: border-box;
  border: 1px solid var(--theme-border, #d9dde5);
  border-radius: 6px;
  background: var(--theme-bg-soft, #f5f6f8);
  color: var(--theme-text, #242936);
  font: inherit;
  font-size: 13px;
  line-height: 1.6;
  padding: 8px 10px;
}
</style>
