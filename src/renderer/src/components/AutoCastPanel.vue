<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue'
import Creatures from '@renderer/model/Creature'
import { autoMemory, mapMemory, moveMemory } from '@renderer/model/GlobalMemory'
import { showHP } from '@renderer/model/Damage'
import { factionColor } from '@renderer/gameScene/constants'
import { BUILTIN_PROGRAMS } from '@renderer/automation/presets'
import {
  cloneProgram,
  isBuiltinProgram,
  makeProgramCopy,
  userPrograms
} from '@renderer/automation/library'
import { resolveAutoTargets } from '@renderer/automation/runtime'
import { isAllyOf, isEnemyOf } from '@renderer/automation/targeting'
import { getMoveActionCostOptions } from '@renderer/automation/kernel/stats'
import type { ActionCostMode } from '@renderer/automation/kernel/types'
import {
  commitPlan,
  formatPlanReport,
  previewPlan,
  type Plan,
  type PlanRequest,
  type ReactionOffer
} from '@renderer/automation/plan'
import { IR_SCHEMA, type MoveProgram } from '@renderer/automation/ir'
import PlanView from '@renderer/components/automation/PlanView.vue'
import { showToast } from '@renderer/toast'

const props = defineProps<{ casterCode: string; moveName: string }>()

type OpenPanelFn = (
  component: string,
  id: string,
  title: string,
  params?: Record<string, unknown>
) => void

const openPanel = inject<OpenPanelFn>('openPanel')
const startMapCast = inject<((casterCode: string, moveName: string) => boolean) | undefined>(
  'startMapCast',
  undefined
)
const EMBEDDED_ID = '__embedded__'

/** 按角色+招式+程序记忆上次填写的参数值（避免切换目标/招式后反复重填） */
const lastParamsMemory = new Map<string, Record<string, number | boolean | string>>()
const hideDeadTargets = ref(true)
const manageMenuOpen = ref(false)
const manualDice = ref(false)
const stagedReactions = ref<ReactionOffer[]>([])
const preReactionRolls = ref<Plan['rolls']>([])
const actionCostMode = ref<ActionCostMode>('auto')
const actionCostOptions = computed(() =>
  getMoveActionCostOptions(move.value, castRing.value, program.value)
)
const manualRolls = ref<number[]>([])
const manualRollInput = ref<string | number>('')
const hasManualRollInput = computed(() => String(manualRollInput.value ?? '').trim() !== '')
const manualNaturalPreview = computed(() => {
  const pr = plan.value?.pendingRoll
  if (!pr || pr.bonus === undefined || !hasManualRollInput.value) return ''
  const num = Number(String(manualRollInput.value).trim())
  if (!isFinite(num)) return ''
  const clamped = Math.max(pr.min, Math.min(pr.max, Math.round(num)))
  const nat = Math.max(1, Math.min(20, clamped - Math.round(pr.bonus)))
  const tag = nat === 20 ? '（大成功）' : nat === 1 ? '（大失败）' : ''
  return `→ 自然骰 ${nat}${tag}`
})
const manualRollHistory = ref<{ label: string; formula: string; value: number }[]>([])

function resetManualRolls(): void {
  manualRolls.value = []
  manualRollInput.value = ''
  manualRollHistory.value = []
}

function copyManualFormula(text: string): void {
  if (!text) return
  if (typeof navigator != 'undefined' && navigator.clipboard?.writeText) {
    navigator.clipboard
      .writeText(text)
      .then(() => showToast(`已复制公式：${text}`, 'success', 1800))
      .catch(() => showToast('复制失败，请手动选中复制', 'error'))
  }
}

function submitManualRoll(): void {
  const pr = plan.value?.pendingRoll
  if (!pr) return
  const raw = String(manualRollInput.value ?? '').trim()
  if (!raw) return
  const num = Number(raw)
  if (!isFinite(num)) {
    showToast('请输入有效的数字', 'error', 2000)
    return
  }
  const value = Math.max(pr.min, Math.min(pr.max, Math.round(num)))
  manualRolls.value = [...manualRolls.value, value]
  manualRollHistory.value = [
    ...manualRollHistory.value,
    { label: pr.label, formula: pr.formula, value }
  ]
  manualRollInput.value = ''
  runPreview(true)
}

function autoRollCurrentStep(): void {
  const pr = plan.value?.pendingRoll
  if (!pr) return
  const span = Math.max(1, pr.max - pr.min + 1)
  const value = pr.min + Math.floor(Math.random() * span)
  manualRolls.value = [...manualRolls.value, value]
  manualRollHistory.value = [
    ...manualRollHistory.value,
    { label: pr.label, formula: pr.formula, value }
  ]
  manualRollInput.value = ''
  runPreview(true)
}

function rewindManualRoll(toIndex?: number): void {
  const keep = toIndex !== undefined ? Math.max(0, toIndex) : Math.max(0, manualRolls.value.length - 1)
  manualRolls.value = manualRolls.value.slice(0, keep)
  manualRollHistory.value = manualRollHistory.value.slice(0, keep)
  manualRollInput.value = ''
  runPreview(true)
}

const selectedProgramId = ref(EMBEDDED_ID)
const paramValues = ref<Record<string, number | boolean | string>>({})
const plan = ref<Plan | null>(null)
const executedPlan = ref<Plan | null>(null)
const executedReport = ref('')
const planStale = ref(true)
const notice = ref('')
const hint = ref('')
const targetNote = ref('')
let lastPlanRequest: PlanRequest | null = null

const caster = computed(() => Creatures.value.find((c) => c.code() == props.casterCode) ?? null)
const move = computed(() => caster.value?.getMove(props.moveName) ?? null)
/** 旧版（积木/DSL）内嵌程序已停止支持：不进入可选列表，并给出提示 */
const legacyEmbedded = computed(() => {
  const a = move.value?.auto ?? null
  return Boolean(a && a.schema !== IR_SCHEMA)
})

interface ProgramOption {
  id: string
  label: string
  program: MoveProgram
}

const options = computed<ProgramOption[]>(() => {
  const list: ProgramOption[] = []
  const raw = move.value?.auto ?? null
  const embedded = raw && raw.schema === IR_SCHEMA ? raw : null
  if (embedded) list.push({ id: EMBEDDED_ID, label: `招式自带：${embedded.name}`, program: embedded })
  for (const p of userPrograms.value) {
    if (embedded && p.id == embedded.id) continue
    list.push({ id: p.id, label: p.name, program: p })
  }
  for (const p of BUILTIN_PROGRAMS) list.push({ id: p.id, label: `${p.name}（内置）`, program: p })
  return list
})

const program = computed<MoveProgram>(() => {
  const found = options.value.find((o) => o.id == selectedProgramId.value)
  return (found ?? options.value[options.value.length - 1]).program
})

const isEmbedded = computed(() => selectedProgramId.value === EMBEDDED_ID)
const canRun = computed(() => Boolean(caster.value && move.value && props.moveName))
const castRing = ref(1)
const baseRing = computed(() => {
  const r = Number(move.value?.ring ?? 1)
  return isFinite(r) ? Math.max(0, Math.min(12, Math.floor(r))) : 1
})
const upcast = computed(() => Math.max(0, castRing.value - baseRing.value))
const maxRingOfCaster = computed(() => caster.value?.maxRing() ?? 1)

function setCastRing(raw: string): void {
  const n = Math.floor(Number(raw))
  if (!isFinite(n)) return
  castRing.value = Math.max(baseRing.value, Math.min(12, n))
}
const mapControl = computed({
  get: () => autoMemory.value.mapControl,
  set: (v: boolean) => {
    autoMemory.value.mapControl = v
  }
})

function isSelected(code: string): boolean {
  return moveMemory.value.targetCodes.includes(code)
}

function paramMemoryKey(): string {
  return `${props.casterCode}::${props.moveName}::${selectedProgramId.value}`
}

function resetParams(): void {
  const values: Record<string, number | boolean | string> = {}
  const saved = lastParamsMemory.get(paramMemoryKey())
  for (const p of program.value.params ?? []) {
    values[p.key] = saved && p.key in saved ? saved[p.key] : p.default
  }
  paramValues.value = values
}

const estimatedCostPP = computed(() => {
  const base = Math.max(0, Math.floor(Number(move.value?.costPP) || 0))
  if (baseRing.value >= 1 && castRing.value > baseRing.value) {
    return Math.round((base * castRing.value) / baseRing.value)
  }
  return base
})

const ppInsufficient = computed(() =>
  Boolean(caster.value && estimatedCostPP.value > caster.value.currentPP)
)

const restrictionInfo = computed(() => {
  const c = caster.value
  const mv = move.value
  if (!c?.moveRestrictions || !mv) return null
  const r = c.moveRestrictions
  const allow = Array.isArray(r.allow) ? r.allow : []
  const blocked =
    r.deny == 'all' ? !allow.includes(mv.name) : Array.isArray(r.deny) && r.deny.includes(mv.name)
  if (!blocked) return null
  return r.reason || '当前被限制使用'
})

const chargeGroupLabel = computed(() =>
  (move.value?.chargeGroup || program.value.meta?.chargeGroup || '').trim()
)

const visibleCreatures = computed(() =>
  Creatures.value.filter(
    (c) => !hideDeadTargets.value || c.currentHP > 0 || isSelected(c.code())
  )
)

function selectTargetsBySide(side: 'enemy' | 'ally' | 'clear'): void {
  if (side == 'clear') {
    moveMemory.value.targetCodes = []
    targetNote.value = '已清空目标'
    markStale()
    return
  }
  const c = caster.value
  if (!c) return
  const list = Creatures.value.filter(
    (x) => x.currentHP > 0 && (side == 'enemy' ? isEnemyOf(c, x) : isAllyOf(c, x))
  )
  moveMemory.value.targetCodes = list.map((x) => x.code())
  targetNote.value = `已选 ${list.length} 名${side == 'enemy' ? '敌方' : '友方'}`
  markStale()
}

function adjustCasterRes(
  field: 'currentAction' | 'currentBonusAction' | 'currentReaction' | 'currentAttackAction',
  delta: number
): void {
  const c = caster.value
  if (!c) return
  const cur = Number(c[field]) || 0
  if (field == 'currentAttackAction') {
    c[field] = Math.max(0, cur + delta)
    return
  }
  const max =
    field == 'currentAction'
      ? c.maxAction()
      : field == 'currentBonusAction'
        ? c.maxBonusAction()
        : c.maxReaction()
  c[field] = Math.max(0, Math.min(Math.max(max, cur + delta), cur + delta))
}

function splitCasterAction(): void {
  const c = caster.value
  if (!c) return
  c.splitActionToAttack()
}

function jumpToMapAim(): void {
  if (!canRun.value) return
  const ok = startMapCast?.(props.casterCode, props.moveName)
  if (!ok) {
    showToast('请先绑定自动招式程序后再使用地图瞄准', 'info', 3000)
  }
}

function markStale(): void {
  planStale.value = true
  notice.value = ''
}

function applyAutoTargets(): void {
  const c = caster.value
  if (!c) {
    targetNote.value = ''
    return
  }
  const res = resolveAutoTargets(
    program.value.target,
    c,
    Creatures.value,
    mapMemory.value.tokens,
    autoMemory.value.mapControl
  )
  if (res === null) {
    targetNote.value = '手动选择目标'
    markStale()
    return
  }
  moveMemory.value.targetCodes = res.codes
  targetNote.value = res.note
  markStale()
}

function toggleTarget(code: string): void {
  const list = moveMemory.value.targetCodes
  const idx = list.indexOf(code)
  if (idx >= 0) list.splice(idx, 1)
  else list.push(code)
  targetNote.value = '已手动调整目标'
  markStale()
}

function buildRequest(): PlanRequest | null {
  const c = caster.value
  if (!c || !move.value) return null
  return {
    program: cloneProgram(program.value),
    casterCode: c.code(),
    targetCodes: [...moveMemory.value.targetCodes],
    params: { ...paramValues.value },
    moveName: props.moveName,
    powerIdx: moveMemory.value.selectedPowerIdx,
    mapControl: autoMemory.value.mapControl,
    ring: castRing.value,
    manualDice: manualDice.value,
    manualRolls: manualDice.value ? [...manualRolls.value] : undefined,
    actionCostMode: actionCostOptions.value.length > 0 ? actionCostMode.value : undefined,
    stagedReactions: stagedReactions.value.length > 0 ? stagedReactions.value.slice() : undefined,
    preReactionRolls: preReactionRolls.value.length > 0 ? preReactionRolls.value.slice() : undefined
  }
}

const groupedReactionOffers = computed(() => {
  const offers = displayPlan.value?.reactionOffers ?? []
  const map = new Map<string, { ownerCode: string; ownerName: string; offers: ReactionOffer[] }>()
  for (const offer of offers) {
    let g = map.get(offer.ownerCode)
    if (!g) {
      g = { ownerCode: offer.ownerCode, ownerName: offer.ownerName, offers: [] }
      map.set(offer.ownerCode, g)
    }
    g.offers.push(offer)
  }
  return Array.from(map.values())
})

const displayPlan = computed<Plan | null>(() => plan.value ?? executedPlan.value)
const isShowingExecuted = computed(() => !plan.value && executedPlan.value !== null)
const reportText = computed<string>(() => {
  if (plan.value) {
    const casterName = caster.value?.name() ?? props.casterCode
    const targetNames = moveMemory.value.targetCodes.map(
      (code) => Creatures.value.find((c) => c.code() == code)?.name() ?? code
    )
    return formatPlanReport(plan.value, {
      casterName,
      targetNames,
      moveName: props.moveName,
      upcast: upcast.value
    })
  }
  return executedReport.value
})

function copyReport(): void {
  if (!reportText.value) return
  if (typeof navigator != 'undefined' && navigator.clipboard?.writeText) {
    navigator.clipboard
      .writeText(reportText.value)
      .then(() => showToast('已复制战斗日志到剪贴板', 'success'))
      .catch(() => showToast('复制失败，请手动选中复制', 'error'))
  }
}

function clearExecuted(): void {
  executedPlan.value = null
  executedReport.value = ''
  notice.value = ''
}

function onTriggerReaction(offer: ReactionOffer): void {
  if (
    stagedReactions.value.some(
      (o) => o.ownerCode == offer.ownerCode && o.moveName == offer.moveName
    )
  ) {
    return
  }
  if (stagedReactions.value.length === 0 && displayPlan.value?.rolls) {
    preReactionRolls.value = displayPlan.value.rolls.slice()
  }
  stagedReactions.value = [...stagedReactions.value, offer]
  showToast(`已将 ${offer.ownerName} 的「${offer.moveName}」加入本次推演（执行时一并生效）`, 'info', 3000)
  runPreview(true)
}

function runPreview(keepManualTape = false): void {
  if (!keepManualTape && manualDice.value) {
    resetManualRolls()
  }
  const req = buildRequest()
  if (!req) return
  notice.value = ''
  executedPlan.value = null
  executedReport.value = ''
  lastPlanRequest = req
  plan.value = previewPlan(req)
  planStale.value = false
}

function execute(): void {
  const req = buildRequest()
  if (!req) return
  if (!plan.value || planStale.value || !plan.value.ok || !lastPlanRequest) {
    runPreview()
  }
  const current = plan.value
  if (!current || !current.ok || !lastPlanRequest) return
  const result = commitPlan(lastPlanRequest, current.seed)
  if (!result.ok) {
    plan.value = result
    planStale.value = false
    return
  }
  const casterName = caster.value?.name() ?? lastPlanRequest.casterCode
  const targetNames = lastPlanRequest.targetCodes.map(
    (code) => Creatures.value.find((c) => c.code() == code)?.name() ?? code
  )
  const report = formatPlanReport(result, {
    casterName,
    targetNames,
    moveName: lastPlanRequest.moveName,
    upcast: upcast.value
  })
  if (report && typeof navigator != 'undefined' && navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(report).catch(() => {})
  }
  executedPlan.value = result
  executedReport.value = report
  plan.value = null
  planStale.value = true
  lastPlanRequest = null
  resetManualRolls()
  const endTurnNote = caster.value?.endTurnMarked
    ? '；已标记本回合立即结束，请点击先攻面板「下一位」推进'
    : ''
  notice.value = `已执行（${result.diffs.length} 项变化），日志已复制，可用撤销回退${endTurnNote}`
}

function editProgram(): void {
  const p = program.value
  if (isEmbedded.value || !isBuiltinProgram(p.id)) {
    openPanel?.('MoveEditorPanel', `move-editor-${p.id}`, `招式编辑 · ${p.name}`, {
      programId: p.id,
      program: cloneProgram(p)
    })
    return
  }
  // 内置示例：自动复制为自定义招式后再编辑
  const copy = makeProgramCopy(p, '（副本）')
  openPanel?.('MoveEditorPanel', `move-editor-${copy.id}`, `招式编辑 · ${copy.name}`, { program: copy })
}

function bindToMove(): void {
  const m = move.value
  if (!m) return
  if (m.auto) {
    const strip = (p: MoveProgram): string =>
      JSON.stringify({ ...p, description: undefined })
    if (strip(m.auto) !== strip(program.value)) {
      if (
        !window.confirm(
          `招式「${m.name}」当前已绑定程序「${m.auto.name}」。确定用「${program.value.name}」覆盖吗？`
        )
      ) {
        return
      }
    }
  }
  m.auto = cloneProgram(program.value)
  selectedProgramId.value = EMBEDDED_ID
  hint.value = `已绑定到招式「${m.name}」，以后施放该招式会自动使用此程序`
}

function openLibrary(): void {
  openPanel?.('MoveLibraryPanel', 'panel-move-library', '招式库', {})
}

// 招式变化时，自动切换到该招式自带的程序（若有），否则沿用上次选择
watch(
  () => [props.casterCode, props.moveName] as const,
  () => {
    const raw = move.value?.auto ?? null
    const embedded = raw && raw.schema === IR_SCHEMA ? raw : null
    if (embedded) {
      if (selectedProgramId.value !== EMBEDDED_ID) selectedProgramId.value = EMBEDDED_ID
      return
    }
    const valid = options.value.some((o) => o.id == selectedProgramId.value)
    if (selectedProgramId.value === EMBEDDED_ID || !valid) {
      const last = autoMemory.value.lastProgramId
      selectedProgramId.value = options.value.some((o) => o.id == last)
        ? last
        : BUILTIN_PROGRAMS[0].id
    }
  },
  { immediate: true }
)

watch(
  [() => props.casterCode, () => props.moveName, selectedProgramId],
  ([, , id]) => {
    if (id !== EMBEDDED_ID) autoMemory.value.lastProgramId = id
    hint.value = ''
    plan.value = null
    executedPlan.value = null
    executedReport.value = ''
    lastPlanRequest = null
    castRing.value = baseRing.value
    resetParams()
    applyAutoTargets()
  },
  { immediate: true }
)

watch(castRing, () => markStale())

watch(
  () => autoMemory.value.mapControl,
  () => {
    if (program.value.target.mode == 'inRange') applyAutoTargets()
    else markStale()
  }
)

watch(
  paramValues,
  (val) => {
    if (props.casterCode && props.moveName) {
      lastParamsMemory.set(paramMemoryKey(), { ...val })
    }
    markStale()
  },
  { deep: true }
)
watch(
  () => [...moveMemory.value.targetCodes],
  () => {
    markStale()
    if (manualDice.value && manualRolls.value.length > 0) resetManualRolls()
  }
)
watch(manualDice, () => {
  resetManualRolls()
  markStale()
})
watch(actionCostMode, () => {
  markStale()
  if (plan.value && !planStale.value) runPreview(true)
})
</script>

<template>
  <div class="auto-cast">
    <div class="auto-cast-head">
      <label class="auto-field">
        <span class="auto-label">自动程序</span>
        <select v-model="selectedProgramId" class="auto-select">
          <option v-for="o in options" :key="o.id" :value="o.id">{{ o.label }}</option>
        </select>
      </label>
      <label
        v-if="baseRing >= 1"
        class="auto-field auto-field--ring"
        title="施放环位：可直接输入基础环位或更高环位（最高 12，如 7/8/9 环）；高于基础环位即临时升环——首次伤害默认威力 +10（招式可用 upcastBonus:false 自定义），PP 按环位比例计算"
      >
        <span class="auto-label">施放环位（可输入）</span>
        <span class="auto-ring-row">
          <input
            type="number"
            :min="baseRing"
            max="12"
            step="1"
            class="auto-input auto-input--ring"
            :value="castRing"
            @input="setCastRing(($event.target as HTMLInputElement).value)"
          />
          <span class="auto-ring-unit">环</span>
        </span>
      </label>
      <label
        class="auto-map-toggle"
        :title="
          mapControl
            ? '开启：允许招式程序读写距离/范围并执行击退、拉近、冲刺、传送与高度层修改'
            : '关闭：跳过位移，仅做只读查询'
        "
      >
        <input v-model="mapControl" type="checkbox" />
        <span>控制地图</span>
      </label>
      <span class="auto-head-actions">
        <button
          v-if="startMapCast"
          type="button"
          class="auto-btn auto-btn-ghost"
          :disabled="!canRun || !isEmbedded"
          :title="isEmbedded ? '切换到战术地图并进入瞄准模式' : '请先将程序绑定到当前招式'"
          @click="jumpToMapAim"
        >
          地图瞄准
        </button>
        <div class="auto-menu-wrap">
          <button
            type="button"
            class="auto-btn auto-btn-ghost"
            :class="{ 'auto-btn-warn-dot': canRun && !isEmbedded }"
            title="管理招式程序（编辑、绑定、招式库）"
            @click="manageMenuOpen = !manageMenuOpen"
          >
            管理 ▾
          </button>
          <div v-if="manageMenuOpen" class="auto-menu-backdrop" @click="manageMenuOpen = false" />
          <div v-if="manageMenuOpen" class="auto-menu-popover">
            <button
              type="button"
              class="auto-menu-item"
              title="在招式编辑器中打开当前程序"
              @click="manageMenuOpen = false; editProgram()"
            >
              编辑程序
            </button>
            <button
              type="button"
              class="auto-menu-item"
              :disabled="!canRun || isEmbedded"
              :title="
                isEmbedded
                  ? '当前招式已绑定此程序'
                  : '把当前程序写入该招式（内嵌保存）；若招式已有不同程序会先确认覆盖'
              "
              @click="manageMenuOpen = false; bindToMove()"
            >
              {{ isEmbedded ? '已绑定到招式' : '绑定到招式' }}
            </button>
            <button
              type="button"
              class="auto-menu-item"
              title="打开招式库管理自定义招式程序"
              @click="manageMenuOpen = false; openLibrary()"
            >
              招式库
            </button>
          </div>
        </div>
      </span>
    </div>

    <div v-if="move" class="auto-status-strip">
      <div class="auto-status-info">
        <span class="auto-pill" :class="{ 'auto-pill--warn': ppInsufficient }">
          预计 {{ estimatedCostPP }} PP<template v-if="ppInsufficient">（不足）</template>
        </span>
        <span
          v-if="move.cooldownTurns > 0 || move.cooldownLeft > 0"
          class="auto-pill"
          :class="{ 'auto-pill--warn': move.cooldownLeft > 0 }"
        >
          冷却 {{ move.cooldownLeft }}/{{ move.cooldownTurns }}
        </span>
        <span
          v-if="move.maxCharge > 0"
          class="auto-pill"
          :class="{ 'auto-pill--warn': move.charge <= 0 }"
        >
          次数 {{ move.charge }}/{{ move.maxCharge }}<template v-if="move.chargeAt"> · {{ move.chargeAt }}</template><template v-if="chargeGroupLabel"> · 池:{{ chargeGroupLabel }}</template>
        </span>
        <span v-if="restrictionInfo" class="auto-pill auto-pill--warn">
          受限：{{ restrictionInfo }}
        </span>
      </div>
      <div v-if="caster" class="auto-res-group" title="动作资源微调（左键 -1，右键 +1）">
        <button
          type="button"
          class="auto-pill auto-pill--btn"
          :class="{ 'auto-pill--empty': (caster.currentAction ?? 0) <= 0 }"
          :title="`动作 ${caster.currentAction ?? 0}/${caster.maxAction()}（左键 -1，右键 +1）`"
          @click="adjustCasterRes('currentAction', -1)"
          @contextmenu.prevent="adjustCasterRes('currentAction', 1)"
        >
          动 {{ caster.currentAction ?? 0 }}/{{ caster.maxAction() }}
        </button>
        <button
          type="button"
          class="auto-pill auto-pill--btn"
          :class="{ 'auto-pill--empty': (caster.currentBonusAction ?? 0) <= 0 }"
          :title="`附赠动作 ${caster.currentBonusAction ?? 0}/${caster.maxBonusAction()}（左键 -1，右键 +1）`"
          @click="adjustCasterRes('currentBonusAction', -1)"
          @contextmenu.prevent="adjustCasterRes('currentBonusAction', 1)"
        >
          附 {{ caster.currentBonusAction ?? 0 }}/{{ caster.maxBonusAction() }}
        </button>
        <button
          type="button"
          class="auto-pill auto-pill--btn"
          :class="{ 'auto-pill--empty': (caster.currentReaction ?? 0) <= 0 }"
          :title="`反应 ${caster.currentReaction ?? 0}/${caster.maxReaction()}（左键 -1，右键 +1）`"
          @click="adjustCasterRes('currentReaction', -1)"
          @contextmenu.prevent="adjustCasterRes('currentReaction', 1)"
        >
          反 {{ caster.currentReaction ?? 0 }}/{{ caster.maxReaction() }}
        </button>
        <button
          type="button"
          class="auto-pill auto-pill--btn"
          :class="{ 'auto-pill--empty': (caster.currentAttackAction ?? 0) <= 0 }"
          :title="`攻击动作 ${caster.currentAttackAction ?? 0}（左键 -1，右键 +1；每回合重置为 0，可由动作拆分）`"
          @click="adjustCasterRes('currentAttackAction', -1)"
          @contextmenu.prevent="adjustCasterRes('currentAttackAction', 1)"
        >
          攻 {{ caster.currentAttackAction ?? 0 }}
        </button>
        <button
          v-if="(caster.currentAction ?? 0) > 0"
          type="button"
          class="auto-pill auto-pill--btn"
          :title="`消耗 1 个动作，拆分为 ${caster.attackAction > 0 ? caster.attackAction : 2} 个攻击动作`"
          @click="splitCasterAction"
        >
          拆攻
        </button>
      </div>
    </div>

    <p v-if="program.description" class="auto-desc">{{ program.description }}</p>
    <p v-if="baseRing === 0" class="auto-desc">戏法（0 环）：不能升环施放。</p>
    <p v-if="legacyEmbedded" class="auto-hint">
      该招式内嵌的是旧版（积木/DSL）程序，已停止支持：请从上方选择新的代码版程序，或打开招式编辑器重写后「绑定到招式」。
    </p>
    <p v-if="upcast > 0" class="auto-hint">
      临时升环 +{{ upcast }}：首次伤害威力默认 +10（招式若自定义了升环效应则不叠加）；PP 按环位比例计算。
      <template v-if="castRing > maxRingOfCaster">
        （提示：已超过施法者最大环位 {{ maxRingOfCaster }}，推演时会给出来源提示）
      </template>
    </p>
    <p v-if="hint" class="auto-hint">{{ hint }}</p>

    <div v-if="(program.params ?? []).length > 0" class="auto-params">
      <span class="auto-section-title">施放参数</span>
      <label v-for="p in program.params" :key="p.key" class="auto-param">
        <span>{{ p.label || p.key }}</span>
        <input
          v-if="p.type == 'number'"
          v-model.number="paramValues[p.key]"
          type="number"
          class="auto-input"
        />
        <input v-else-if="p.type == 'bool'" v-model="paramValues[p.key]" type="checkbox" />
        <input v-else v-model="paramValues[p.key]" type="text" class="auto-input" />
      </label>
    </div>

    <div class="auto-targets">
      <div class="auto-targets-head">
        <span class="auto-section-title">目标</span>
        <span class="auto-target-note">{{ targetNote || '请选择目标' }}</span>
        <div class="auto-segmented-group">
          <button
            type="button"
            class="auto-btn auto-btn-ghost auto-btn-seg"
            title="全选敌方"
            @click="selectTargetsBySide('enemy')"
          >
            敌
          </button>
          <button
            type="button"
            class="auto-btn auto-btn-ghost auto-btn-seg"
            title="全选友方"
            @click="selectTargetsBySide('ally')"
          >
            友
          </button>
          <button
            type="button"
            class="auto-btn auto-btn-ghost auto-btn-seg"
            title="清空目标"
            @click="selectTargetsBySide('clear')"
          >
            清
          </button>
          <button
            type="button"
            class="auto-btn auto-btn-ghost auto-btn-seg"
            title="按招式程序的目标规则重新选择目标（会覆盖当前手动选择）"
            @click="applyAutoTargets"
          >
            自动
          </button>
        </div>
        <label class="auto-map-toggle auto-map-toggle--compact" title="隐藏 HP ≤ 0 的角色（已选中的目标仍会保留显示）">
          <input v-model="hideDeadTargets" type="checkbox" />
          <span>隐藏倒下</span>
        </label>
      </div>
      <div class="auto-target-list">
        <button
          v-for="c in visibleCreatures"
          :key="c.code()"
          type="button"
          class="auto-target-chip"
          :class="{ active: isSelected(c.code()) }"
          :title="`${c.name()}（${c.code()}）`"
          @click="toggleTarget(c.code())"
        >
          <span
            class="auto-target-dot"
            :style="{ backgroundColor: factionColor[c.faction] ?? '#888' }"
          ></span>
          <span class="auto-target-name">{{ c.name() }}</span>
          <span class="auto-target-hp">{{ showHP([c.currentHP, c.tempHP]) }}/{{ c.maxHP() }}</span>
        </button>
      </div>
    </div>

    <div class="auto-actions">
      <div class="auto-actions-left">
        <span v-if="actionCostOptions.length > 0" class="auto-action-mode" title="选择本招式要消耗的动作资源">
          <button
            v-for="opt in actionCostOptions"
            :key="opt.mode"
            type="button"
            class="auto-btn auto-btn-xs"
            :class="{ 'auto-btn-primary': actionCostMode === opt.mode || (actionCostMode === 'auto' && opt.mode === actionCostOptions[0].mode) }"
            @click="actionCostMode = opt.mode"
          >
            {{ opt.label }}
          </button>
        </span>
        <label
          class="auto-map-toggle auto-map-toggle--compact"
          title="开启后，每次需要掷骰时会暂停并给出菠萝骰娘公式（如 {1d20} / {2d20kh1}），由 DM 填回自然骰值后继续"
        >
          <input v-model="manualDice" type="checkbox" />
          <span>手动投骰</span>
        </label>
        <span v-if="notice" class="auto-notice">{{ notice }}</span>
        <span v-else-if="planStale && plan" class="auto-stale">配置已变，请重推</span>
      </div>
      <div class="auto-actions-right">
        <button
          type="button"
          class="auto-btn"
          :disabled="!canRun"
          :title="manualDice ? '从头开始逐步手动投骰推演' : '在克隆世界上预览结果，不改变真实状态'"
          @click="runPreview(false)"
        >
          {{ manualDice ? '逐步投骰' : '推演' }}
        </button>
        <button
          type="button"
          class="auto-btn auto-btn-primary"
          :disabled="!canRun || Boolean(plan?.pendingRoll)"
          title="按当前程序在真实世界执行并结算消耗，写入历史（可用 Ctrl/⌘+Z 撤销）"
          @click="execute"
        >
          执行
        </button>
      </div>
    </div>

    <div v-if="manualDice && (plan?.pendingRoll || manualRollHistory.length > 0)" class="auto-manual-roll-card">
      <div v-if="plan?.pendingRoll" class="auto-manual-roll-head">
        <span class="auto-manual-badge">第 {{ plan.pendingRoll.index + 1 }} 步</span>
        <strong class="auto-manual-label">{{ plan.pendingRoll.label }}</strong>
      </div>
      <div v-if="plan?.pendingRoll" class="auto-manual-formula-row">
        <code class="auto-manual-formula">{{ plan.pendingRoll.formula }}</code>
        <button
          type="button"
          class="auto-btn auto-btn-ghost"
          @click="copyManualFormula(plan.pendingRoll.formula)"
        >
          复制公式
        </button>
        <span class="auto-manual-detail">{{ plan.pendingRoll.detail }}</span>
      </div>
      <div v-if="plan?.pendingRoll" class="auto-manual-input-row">
        <input
          v-model="manualRollInput"
          type="number"
          class="auto-input auto-manual-input"
          :min="plan.pendingRoll.min"
          :max="plan.pendingRoll.max"
          step="1"
          :placeholder="`输入数字 (${plan.pendingRoll.min}–${plan.pendingRoll.max})`"
          @keyup.enter="submitManualRoll"
        />
        <button
          type="button"
          class="auto-btn auto-btn-primary"
          :disabled="!hasManualRollInput"
          @click="submitManualRoll"
        >
          确认并继续
        </button>
        <button
          type="button"
          class="auto-btn auto-btn-ghost"
          title="临时随机代掷这一颗骰子"
          @click="autoRollCurrentStep"
        >
          代掷此骰
        </button>
        <button
          v-if="manualRollHistory.length > 0"
          type="button"
          class="auto-btn auto-btn-ghost"
          @click="rewindManualRoll()"
        >
          撤销上一步
        </button>
        <span v-if="manualNaturalPreview" class="auto-manual-detail">{{ manualNaturalPreview }}</span>
      </div>
      <div v-if="manualRollHistory.length > 0" class="auto-manual-history">
        <span class="auto-section-title">已填掷骰：</span>
        <button
          v-for="(item, idx) in manualRollHistory"
          :key="idx"
          type="button"
          class="auto-manual-chip"
          :title="`点击从第 ${idx + 1} 步重新填写`"
          @click="rewindManualRoll(idx)"
        >
          #{{ idx + 1 }} {{ item.label }} = {{ item.value }}
        </button>
      </div>
    </div>

    <div v-if="displayPlan && !displayPlan.pendingRoll" class="auto-result-box" :class="{ 'auto-result-box--done': isShowingExecuted }">
      <div class="auto-result-head">
        <span class="auto-result-badge" :class="{ 'auto-result-badge--done': isShowingExecuted }">
          {{ isShowingExecuted ? '✓ 已执行结果' : '推演预览（未结算）' }}
        </span>
        <button
          v-if="reportText"
          type="button"
          class="auto-btn auto-btn-ghost"
          @click="copyReport"
        >
          复制战斗日志
        </button>
        <button
          v-if="isShowingExecuted"
          type="button"
          class="auto-btn auto-btn-ghost"
          @click="clearExecuted"
        >
          收起结果
        </button>
      </div>
      <div
        v-if="!isShowingExecuted && groupedReactionOffers.length > 0"
        class="auto-reaction-bar"
      >
        <span class="auto-reaction-label">⚡ 可用反应</span>
        <div class="auto-reaction-groups">
          <div
            v-for="group in groupedReactionOffers"
            :key="group.ownerCode"
            class="auto-reaction-group"
          >
            <span class="auto-reaction-owner">{{ group.ownerName }}</span>
            <button
              v-for="offer in group.offers"
              :key="`${offer.ownerCode}::${offer.moveName}`"
              type="button"
              class="auto-btn auto-reaction-btn"
              :title="`让 ${offer.ownerName} 使用「${offer.moveName}」并重算\n${offer.reason}`"
              @click="onTriggerReaction(offer)"
            >
              {{ offer.moveName }}
            </button>
          </div>
        </div>
      </div>
      <PlanView :plan="displayPlan" />
      <div v-if="reportText" class="auto-report">
        <span class="auto-section-title">战斗日志（可发给 PL）</span>
        <textarea
          class="auto-report-text"
          readonly
          rows="4"
          :value="reportText"
        ></textarea>
      </div>
    </div>
  </div>
</template>

<style scoped>
.auto-cast {
  display: flex;
  flex-direction: column;
  gap: 0.6em;
  margin-top: 0.25em;
}

.auto-cast-head {
  display: flex;
  align-items: flex-end;
  flex-wrap: wrap;
  gap: 0.5em 0.75em;
}

.auto-field {
  display: flex;
  flex-direction: column;
  gap: 0.2em;
  min-width: 12em;
}

.auto-label,
.auto-section-title {
  color: var(--theme-text-muted);
  font-size: 12px;
}

.auto-section-title {
  font-weight: 500;
}

.auto-select,
.auto-input {
  background: var(--theme-surface);
  color: var(--theme-text);
  border: 1px solid var(--theme-border);
  border-radius: 6px;
  padding: 4px 8px;
  font-size: 13px;
  max-width: 100%;
}

.auto-input {
  width: 6.5em;
}

.auto-input--ring {
  width: 4.6em;
}

.auto-ring-row {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.auto-ring-unit {
  font-size: 12px;
  color: var(--theme-text-muted);
}

.auto-action-mode {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.auto-map-toggle {
  display: inline-flex;
  align-items: center;
  gap: 0.35em;
  font-size: 13px;
  padding: 4px 8px;
  border: 1px solid var(--theme-border);
  border-radius: 6px;
  background: var(--theme-surface);
  cursor: pointer;
}

.auto-map-hint {
  font-size: 12px;
  color: var(--theme-text-muted);
  padding-bottom: 4px;
}

.auto-head-actions {
  display: inline-flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 6px;
  margin-left: auto;
}

.auto-menu-wrap {
  position: relative;
}

.auto-btn-warn-dot::after {
  content: '';
  display: inline-block;
  width: 6px;
  height: 6px;
  margin-left: 4px;
  border-radius: 50%;
  background: #f59e0b;
  vertical-align: middle;
}

.auto-menu-backdrop {
  position: fixed;
  inset: 0;
  z-index: 40;
}

.auto-menu-popover {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 41;
  min-width: 132px;
  display: flex;
  flex-direction: column;
  padding: 4px;
  border: 1px solid var(--theme-border);
  border-radius: 8px;
  background: var(--theme-surface);
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.14);
}

.auto-menu-item {
  width: 100%;
  padding: 6px 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--theme-text);
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
}

.auto-menu-item:hover:not(:disabled) {
  background: var(--theme-hover);
}

.auto-menu-item:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.auto-status-info {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.auto-res-group {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  margin-left: auto;
  padding-left: 8px;
  border-left: 1px solid var(--theme-border);
}

.auto-segmented-group {
  display: inline-flex;
  align-items: center;
  overflow: hidden;
  border: 1px solid var(--theme-border);
  border-radius: 6px;
  background: var(--theme-surface);
}

.auto-btn-seg {
  border: 0 !important;
  border-right: 1px solid var(--theme-border) !important;
  border-radius: 0 !important;
  padding: 2px 8px !important;
  font-size: 12px !important;
}

.auto-btn-seg:last-child {
  border-right: 0 !important;
}

.auto-map-toggle--compact {
  padding: 2px 7px;
  font-size: 12px;
}

.auto-desc {
  margin: 0;
  font-size: 12px;
  color: var(--theme-text-muted);
  line-height: 1.5;
}

.auto-hint {
  margin: 0;
  font-size: 12px;
  color: var(--theme-success-text, #1c6b2e);
  background: var(--theme-success-bg, #e7f6ea);
  padding: 4px 8px;
  border-radius: 6px;
}

.auto-params {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5em 0.9em;
  padding: 6px 8px;
  border: 1px solid var(--theme-border);
  border-radius: 8px;
  background: var(--theme-bg-soft);
}

.auto-param {
  display: inline-flex;
  align-items: center;
  gap: 0.4em;
  font-size: 13px;
}

.auto-targets {
  border: 1px solid var(--theme-border);
  border-radius: 8px;
  padding: 8px;
  background: var(--theme-bg-soft);
}

.auto-targets-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5em;
  margin-bottom: 6px;
}

.auto-target-note {
  font-size: 12px;
  color: var(--theme-text-muted);
  flex: 1;
  min-width: 8em;
}

.auto-target-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.auto-target-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border: 1px solid var(--theme-border);
  border-radius: 999px;
  background: var(--theme-surface);
  color: var(--theme-text);
  font-size: 12px;
  cursor: pointer;
}

.auto-target-chip:hover {
  background: var(--theme-hover);
}

.auto-target-chip.active {
  border-color: var(--theme-accent);
  background: var(--theme-accent-soft);
}

.auto-target-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex: none;
}

.auto-target-hp {
  color: var(--theme-text-muted);
}

.auto-actions {
  position: sticky;
  bottom: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.5em;
  padding: 8px 10px;
  margin: 0 -2px;
  border: 1px solid var(--theme-border);
  border-radius: 8px;
  background: var(--theme-surface);
  box-shadow: 0 -4px 12px rgba(15, 23, 42, 0.05);
}

.auto-actions-left,
.auto-actions-right {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.auto-btn {
  border: 1px solid var(--theme-border);
  background: var(--theme-surface);
  color: var(--theme-text);
  border-radius: 6px;
  padding: 5px 14px;
  font-size: 13px;
  cursor: pointer;
}

.auto-btn:hover:not(:disabled) {
  background: var(--theme-hover);
}

.auto-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.auto-btn-primary {
  border-color: var(--theme-accent);
  background: var(--theme-accent);
  color: #fff;
}

.auto-btn-primary:hover:not(:disabled) {
  background: var(--theme-accent);
  filter: brightness(1.08);
}

.auto-btn-ghost {
  padding: 3px 9px;
  font-size: 12px;
}

.auto-notice {
  font-size: 12px;
  color: var(--theme-text-muted);
}

.auto-stale {
  font-size: 12px;
  color: var(--theme-text-muted);
}

.auto-result-box {
  display: flex;
  flex-direction: column;
  gap: 0.55em;
  padding: 8px 10px;
  border: 1px solid var(--theme-border);
  border-radius: 8px;
  background: var(--theme-bg-soft);
}

.auto-result-box--done {
  border-color: var(--theme-success-text, #2f855a);
}

.auto-result-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.auto-result-badge {
  font-size: 11px;
  font-weight: 600;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--theme-accent-soft);
  color: var(--theme-accent);
  margin-right: auto;
}

.auto-result-badge--done {
  background: var(--theme-success-bg, #e7f6ea);
  color: var(--theme-success-text, #1c6b2e);
}

.auto-report {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.auto-status-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.auto-pill {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--theme-border);
  background: var(--theme-bg-soft);
  color: var(--theme-text-muted);
}

.auto-pill--warn {
  border-color: #d97706;
  background: rgba(245, 158, 11, 0.14);
  color: #b45309;
  font-weight: 600;
}

.auto-pill--btn {
  cursor: pointer;
  color: var(--theme-text);
}

.auto-pill--btn:hover {
  border-color: var(--theme-accent);
}

.auto-pill--empty {
  opacity: 0.45;
}

.auto-report-text {
  width: 100%;
  box-sizing: border-box;
  resize: vertical;
  border: 1px solid var(--theme-border);
  border-radius: 6px;
  background: var(--theme-surface);
  color: var(--theme-text);
  font-size: 12px;
  line-height: 1.5;
  padding: 6px 8px;
}

.auto-manual-roll-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--theme-accent);
  border-radius: 8px;
  background: var(--theme-surface);
}

.auto-manual-roll-head,
.auto-manual-formula-row,
.auto-manual-input-row,
.auto-manual-history {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.auto-manual-badge {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 6px;
  border-radius: 999px;
  background: var(--theme-accent);
  color: #fff;
}

.auto-manual-label {
  font-size: 13px;
  color: var(--theme-text);
}

.auto-manual-formula {
  font-size: 13px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 5px;
  border: 1px solid var(--theme-border);
  background: var(--theme-bg, rgba(0, 0, 0, 0.04));
  color: var(--theme-text);
}

.auto-manual-detail {
  font-size: 12px;
  color: var(--theme-text-muted, #6b7280);
}

.auto-manual-input {
  width: 140px;
}

.auto-manual-chip {
  font-size: 11px;
  padding: 2px 7px;
  border-radius: 999px;
  border: 1px solid var(--theme-border);
  background: transparent;
  color: var(--theme-text);
  cursor: pointer;
}

.auto-manual-chip:hover {
  border-color: var(--theme-accent);
}

.auto-reaction-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  padding: 8px 10px;
  margin-bottom: 8px;
  border: 1px solid rgba(245, 158, 11, 0.45);
  border-radius: 8px;
  background: rgba(245, 158, 11, 0.1);
}

.auto-reaction-label {
  font-size: 12px;
  font-weight: 700;
  color: #b45309;
  white-space: nowrap;
}

.auto-reaction-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.auto-reaction-groups {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.auto-reaction-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
}

.auto-reaction-owner {
  font-size: 12px;
  font-weight: 600;
  color: var(--theme-text);
  margin-right: 2px;
}

.auto-reaction-btn {
  padding: 2px 9px;
  border: 1px solid rgba(217, 119, 6, 0.55);
  border-radius: 999px;
  background: #fffbeb;
  color: #92400e;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.auto-reaction-btn:hover {
  background: #fef3c7;
}
</style>
