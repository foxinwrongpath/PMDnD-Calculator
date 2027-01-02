<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { MoveProgram } from '@renderer/automation/ir'
import type { MoveActionCostOption } from '@renderer/automation/kernel/stats'
import type { ActionCostMode } from '@renderer/automation/kernel/types'
import { formatPlanReport, type Plan, type ReactionOffer } from '@renderer/automation/plan'
import PlanView from '@renderer/components/automation/PlanView.vue'
import { showToast } from '@renderer/toast'

const props = defineProps<{
  casterName: string
  moveName: string
  targetNames?: string[]
  program: MoveProgram
  plan: Plan | null
  paramValues: Record<string, number | boolean | string>
  rangeNote?: string
  manualDice?: boolean
  mapControl?: boolean
  manualRollHistory?: { label: string; formula: string; value: number }[]
  canChooseAttackAction?: boolean
  actionCostOptions?: MoveActionCostOption[]
  actionCostNote?: string
  actionCostMode?: ActionCostMode
}>()

const manualRollInput = ref<string | number>('')
const hasManualRollInput = computed(() => String(manualRollInput.value ?? '').trim() !== '')
const manualNaturalPreview = computed(() => {
  const pr = props.plan?.pendingRoll
  if (!pr || pr.bonus === undefined || !hasManualRollInput.value) return ''
  const num = Number(String(manualRollInput.value).trim())
  if (!isFinite(num)) return ''
  const clamped = Math.max(pr.min, Math.min(pr.max, Math.round(num)))
  const nat = Math.max(1, Math.min(20, clamped - Math.round(pr.bonus)))
  const tag = nat === 20 ? '（大成功）' : nat === 1 ? '（大失败）' : ''
  return `→ 自然骰 ${nat}${tag}`
})
watch(
  () => props.plan?.pendingRoll?.index,
  () => {
    manualRollInput.value = ''
  }
)

function copyManualFormula(text: string): void {
  if (!text) return
  if (typeof navigator != 'undefined' && navigator.clipboard?.writeText) {
    navigator.clipboard
      .writeText(text)
      .then(() => showToast(`已复制公式：${text}`, 'success', 1800))
      .catch(() => showToast('复制失败，请手动选中复制', 'error'))
  }
}

function onSubmitManualRoll(): void {
  const text = String(manualRollInput.value ?? '').trim()
  if (!text) return
  emit('submitManualRoll', text)
}

const groupedReactionOffers = computed(() => {
  const offers = props.plan?.reactionOffers ?? []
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

const reportText = computed(() =>
  props.plan?.ok
    ? formatPlanReport(props.plan, {
        casterName: props.casterName,
        moveName: props.moveName,
        targetNames: props.targetNames ?? [],
        includeWarnings: false
      })
    : ''
)

const copyState = ref<'idle' | 'copied' | 'failed'>('idle')
async function copyReport(): Promise<void> {
  if (!reportText.value) return
  try {
    await navigator.clipboard.writeText(reportText.value)
    copyState.value = 'copied'
    window.setTimeout(() => {
      copyState.value = 'idle'
    }, 1500)
  } catch {
    copyState.value = 'failed'
    window.setTimeout(() => {
      copyState.value = 'idle'
    }, 1500)
  }
}

const emit = defineEmits<{
  confirm: []
  reroll: []
  reaim: []
  openFull: []
  cancel: []
  updateParam: [key: string, value: number | boolean | string]
  updateManualDice: [enabled: boolean]
  updateMapControl: [enabled: boolean]
  updateActionCostMode: [mode: ActionCostMode]
  submitManualRoll: [value: string]
  autoRollStep: []
  rewindManualRoll: [toIndex?: number]
  triggerReaction: [offer: ReactionOffer]
}>()
</script>

<template>
  <aside class="map-cast-preview" role="dialog" aria-label="施法结算预览" @click.stop @mousedown.stop @pointerdown.stop>
    <header class="mcp-head">
      <div class="mcp-title">
        <strong>⚡ {{ moveName }}</strong>
        <span class="mcp-sub">{{ casterName }}{{ rangeNote ? ` · ${rangeNote}` : '' }}</span>
      </div>
      <div class="mcp-head-right">
        <label
          class="mcp-manual-toggle"
          title="开启后允许自动招式读写距离并执行击退/拉近/冲刺/传送/高度/范围模板等地图操作"
        >
          <input
            type="checkbox"
            :checked="Boolean(mapControl)"
            @change="emit('updateMapControl', ($event.target as HTMLInputElement).checked)"
          />
          <span>控制地图</span>
        </label>
        <label
          class="mcp-manual-toggle"
          title="开启后，每次需要掷骰时会暂停并给出菠萝骰娘公式（如 {1d20} / {2d20kh1}），由 DM 填回自然骰值后继续"
        >
          <input
            type="checkbox"
            :checked="Boolean(manualDice)"
            @change="emit('updateManualDice', ($event.target as HTMLInputElement).checked)"
          />
          <span>手动投骰</span>
        </label>
        <button type="button" class="mcp-close" title="取消（Esc）" @click="emit('cancel')">✕</button>
      </div>
    </header>

    <div v-if="(actionCostOptions && actionCostOptions.length > 0) || actionCostNote" class="mcp-action-mode">
      <span>动作消耗：</span>
      <template v-if="actionCostOptions && actionCostOptions.length > 0">
        <button
          v-for="opt in actionCostOptions"
          :key="opt.mode"
          type="button"
          class="mcp-btn mcp-btn-xs"
          :class="{ 'mcp-btn-active': actionCostMode === opt.mode || (actionCostMode === 'auto' && opt.mode === actionCostOptions[0].mode) }"
          @click="emit('updateActionCostMode', opt.mode)"
        >
          {{ opt.label }}
        </button>
      </template>
      <span v-else class="mcp-action-note">{{ actionCostNote }}</span>
    </div>

    <div v-if="(program.params ?? []).length > 0" class="mcp-params">
      <label v-for="p in program.params" :key="p.key" class="mcp-param">
        <span>{{ p.label || p.key }}</span>
        <input
          v-if="p.type == 'number'"
          type="number"
          class="mcp-input"
          :value="Number(paramValues[p.key] ?? p.default)"
          @input="emit('updateParam', p.key, Number(($event.target as HTMLInputElement).value) || 0)"
        />
        <input
          v-else-if="p.type == 'bool'"
          type="checkbox"
          :checked="Boolean(paramValues[p.key] ?? p.default)"
          @change="emit('updateParam', p.key, ($event.target as HTMLInputElement).checked)"
        />
        <input
          v-else
          type="text"
          class="mcp-input"
          :value="String(paramValues[p.key] ?? p.default)"
          @input="emit('updateParam', p.key, ($event.target as HTMLInputElement).value)"
        />
      </label>
    </div>

    <div class="mcp-body">
      <div
        v-if="manualDice && (plan?.pendingRoll || (manualRollHistory && manualRollHistory.length > 0))"
        class="mcp-manual-card"
      >
        <div v-if="plan?.pendingRoll" class="mcp-manual-row">
          <span class="mcp-manual-badge">第 {{ plan.pendingRoll.index + 1 }} 步</span>
          <strong class="mcp-manual-label">{{ plan.pendingRoll.label }}</strong>
        </div>
        <div v-if="plan?.pendingRoll" class="mcp-manual-row">
          <code class="mcp-manual-formula">{{ plan.pendingRoll.formula }}</code>
          <button
            type="button"
            class="mcp-btn mcp-btn-xs"
            @click="copyManualFormula(plan.pendingRoll.formula)"
          >
            复制公式
          </button>
          <span class="mcp-manual-detail">{{ plan.pendingRoll.detail }}</span>
        </div>
        <div v-if="plan?.pendingRoll" class="mcp-manual-row">
          <input
            v-model="manualRollInput"
            type="number"
            class="mcp-input mcp-manual-input"
            :min="plan.pendingRoll.min"
            :max="plan.pendingRoll.max"
            step="1"
            :placeholder="`输入数字 (${plan.pendingRoll.min}–${plan.pendingRoll.max})`"
            @keyup.enter="onSubmitManualRoll"
          />
          <button
            type="button"
            class="mcp-btn mcp-btn-primary mcp-btn-xs"
            :disabled="!hasManualRollInput"
            @click="onSubmitManualRoll"
          >
            确认并继续
          </button>
          <button
            type="button"
            class="mcp-btn mcp-btn-xs"
            title="临时随机代掷这一颗骰子"
            @click="emit('autoRollStep')"
          >
            代掷此骰
          </button>
          <button
            v-if="manualRollHistory && manualRollHistory.length > 0"
            type="button"
            class="mcp-btn mcp-btn-xs"
            @click="emit('rewindManualRoll')"
          >
            撤销上一步
          </button>
          <span v-if="manualNaturalPreview" class="mcp-manual-detail">{{ manualNaturalPreview }}</span>
        </div>
        <div v-if="manualRollHistory && manualRollHistory.length > 0" class="mcp-manual-history">
          <span class="mcp-manual-detail">已填：</span>
          <button
            v-for="(item, idx) in manualRollHistory"
            :key="idx"
            type="button"
            class="mcp-manual-chip"
            :title="`点击从第 ${idx + 1} 步重新填写`"
            @click="emit('rewindManualRoll', idx)"
          >
            #{{ idx + 1 }} {{ item.label }} = {{ item.value }}
          </button>
        </div>
      </div>
      <div
        v-if="!plan?.pendingRoll && groupedReactionOffers.length > 0"
        class="mcp-reaction-bar"
      >
        <span class="mcp-reaction-label">⚡ 可用反应</span>
        <div class="mcp-reaction-groups">
          <div
            v-for="group in groupedReactionOffers"
            :key="group.ownerCode"
            class="mcp-reaction-group"
          >
            <span class="mcp-reaction-owner">{{ group.ownerName }}</span>
            <button
              v-for="offer in group.offers"
              :key="`${offer.ownerCode}::${offer.moveName}`"
              type="button"
              class="mcp-btn mcp-btn-xs mcp-reaction-btn"
              :title="`让 ${offer.ownerName} 使用「${offer.moveName}」并重算\n${offer.reason}`"
              @click="emit('triggerReaction', offer)"
            >
              {{ offer.moveName }}
            </button>
          </div>
        </div>
      </div>
      <PlanView v-if="!plan?.pendingRoll" :plan="plan" />
      <div v-if="reportText && !plan?.pendingRoll" class="mcp-report">
        <div class="mcp-report-head">
          <span>战斗日志（可发给 PL）</span>
          <button type="button" class="mcp-btn mcp-btn-xs" @click="copyReport">
            {{ copyState == 'copied' ? '已复制' : copyState == 'failed' ? '复制失败' : '复制日志' }}
          </button>
        </div>
        <textarea class="mcp-report-text" :value="reportText" rows="4" readonly></textarea>
      </div>
    </div>

    <footer class="mcp-actions">
      <button
        type="button"
        class="mcp-btn mcp-btn-primary"
        :disabled="!plan?.ok || Boolean(plan?.pendingRoll)"
        @click="emit('confirm')"
      >
        确认执行
      </button>
      <button type="button" class="mcp-btn" @click="emit('reroll')">
        {{ manualDice ? '重新逐步投骰' : '重掷' }}
      </button>
      <button
        v-if="program.target.mode == 'manual' || program.target.mode == 'inRange'"
        type="button"
        class="mcp-btn"
        @click="emit('reaim')"
      >
        重选目标
      </button>
      <button type="button" class="mcp-btn" @click="emit('openFull')">高级面板</button>
      <button type="button" class="mcp-btn" @click="emit('cancel')">取消</button>
    </footer>
  </aside>
</template>

<style scoped>
.map-cast-preview {
  position: absolute;
  right: 14px;
  bottom: 14px;
  z-index: 60;
  width: min(420px, calc(100% - 28px));
  max-height: min(68vh, 520px);
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--theme-border, #d9dde5);
  border-radius: 10px;
  background: var(--theme-surface-raised, var(--theme-surface, #fff));
  color: var(--theme-text, #242936);
  box-shadow: 0 8px 28px var(--theme-shadow, rgba(0, 0, 0, 0.18));
  font-size: 12px;
}

.mcp-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.mcp-head-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.mcp-manual-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: var(--theme-text-muted, #687184);
  cursor: pointer;
  user-select: none;
}

.mcp-manual-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border: 1px solid var(--theme-accent, #6652be);
  border-radius: 8px;
  background: var(--theme-bg-soft, #f5f6f8);
}

.mcp-manual-row,
.mcp-manual-history {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
}

.mcp-manual-badge {
  font-size: 10px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--theme-accent, #6652be);
  color: #fff;
}

.mcp-manual-label {
  font-size: 12px;
  color: var(--theme-text, #242936);
}

.mcp-manual-formula {
  font-size: 12px;
  font-weight: 600;
  padding: 1px 7px;
  border-radius: 5px;
  border: 1px solid var(--theme-border, #d9dde5);
  background: var(--theme-surface, #fff);
  color: var(--theme-text, #242936);
}

.mcp-manual-detail {
  font-size: 11px;
  color: var(--theme-text-muted, #687184);
}

.mcp-manual-input {
  width: 118px;
}

.mcp-manual-chip {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 999px;
  border: 1px solid var(--theme-border, #d9dde5);
  background: var(--theme-surface, #fff);
  color: var(--theme-text, #242936);
  cursor: pointer;
}

.mcp-manual-chip:hover {
  border-color: var(--theme-accent, #6652be);
}

.mcp-title {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.mcp-title strong {
  font-size: 14px;
}

.mcp-sub {
  font-size: 11px;
  color: var(--theme-text-muted, #687184);
}

.mcp-close {
  border: 1px solid var(--theme-border, #d9dde5);
  border-radius: 6px;
  background: transparent;
  color: var(--theme-text-muted, #687184);
  width: 24px;
  height: 24px;
  cursor: pointer;
}

.mcp-close:hover {
  background: var(--theme-hover, #eef0f5);
  color: var(--theme-text, #242936);
}

.mcp-action-mode {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  font-size: 11px;
  border-radius: 6px;
  background: var(--theme-bg-soft, #f5f6f8);
}

.mcp-btn-active {
  background: var(--theme-accent, #2563eb);
  color: #fff;
  border-color: var(--theme-accent, #2563eb);
}

.mcp-params {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 10px;
  padding: 6px 8px;
  border-radius: 6px;
  background: var(--theme-bg-soft, #f5f6f8);
}

.mcp-param {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.mcp-input {
  width: 72px;
  padding: 2px 6px;
  border: 1px solid var(--theme-border, #d9dde5);
  border-radius: 5px;
  background: var(--theme-surface, #fff);
  color: var(--theme-text, #242936);
  font-size: 12px;
}

.mcp-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.mcp-report {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-top: 6px;
  border-top: 1px solid var(--theme-border, #d9dde5);
}

.mcp-report-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11px;
  color: var(--theme-text-muted, #687184);
}

.mcp-report-text {
  width: 100%;
  box-sizing: border-box;
  resize: vertical;
  border: 1px solid var(--theme-border, #d9dde5);
  border-radius: 6px;
  background: var(--theme-bg-soft, #f5f6f8);
  color: var(--theme-text, #242936);
  font-size: 12px;
  line-height: 1.45;
  padding: 5px 7px;
}

.mcp-btn-xs {
  padding: 2px 8px;
  font-size: 11px;
}

.mcp-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.mcp-btn {
  border: 1px solid var(--theme-border, #d9dde5);
  background: var(--theme-surface, #fff);
  color: var(--theme-text, #242936);
  border-radius: 6px;
  padding: 4px 10px;
  font-size: 12px;
  cursor: pointer;
}

.mcp-btn:hover:not(:disabled) {
  background: var(--theme-hover, #eef0f5);
}

.mcp-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.mcp-btn-primary {
  border-color: var(--theme-accent, #6652be);
  background: var(--theme-accent, #6652be);
  color: #fff;
}

.mcp-btn-primary:hover:not(:disabled) {
  filter: brightness(1.08);
  background: var(--theme-accent, #6652be);
}

.mcp-reaction-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  padding: 7px 10px;
  margin-bottom: 8px;
  border: 1px solid rgba(245, 158, 11, 0.45);
  border-radius: 8px;
  background: rgba(245, 158, 11, 0.1);
}

.mcp-reaction-label {
  font-size: 12px;
  font-weight: 700;
  color: #b45309;
  white-space: nowrap;
}

.mcp-reaction-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.mcp-reaction-groups {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.mcp-reaction-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
}

.mcp-reaction-owner {
  font-size: 12px;
  font-weight: 600;
  color: var(--theme-text);
  margin-right: 2px;
}

.mcp-reaction-btn {
  padding: 2px 9px;
  font-size: 12px;
  border-radius: 999px;
  border-color: rgba(217, 119, 6, 0.55);
  background: var(--theme-warning-bg);
  color: #92400e;
  font-weight: 600;
}

.mcp-reaction-btn:hover:not(:disabled) {
  background: var(--theme-warning-bg);
}
</style>
