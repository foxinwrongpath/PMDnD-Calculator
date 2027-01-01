<script setup lang="ts">
import { computed, ref } from 'vue'
import type { MoveProgram } from '@renderer/automation/ir'
import { formatPlanReport, type Plan } from '@renderer/automation/plan'
import PlanView from '@renderer/components/automation/PlanView.vue'

const props = defineProps<{
  casterName: string
  moveName: string
  targetNames?: string[]
  program: MoveProgram
  plan: Plan | null
  paramValues: Record<string, number | boolean | string>
  rangeNote?: string
}>()

const reportText = computed(() =>
  props.plan?.ok
    ? formatPlanReport(props.plan, {
        casterName: props.casterName,
        moveName: props.moveName,
        targetNames: props.targetNames ?? []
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
}>()
</script>

<template>
  <aside class="map-cast-preview" role="dialog" aria-label="施法结算预览" @click.stop @mousedown.stop @pointerdown.stop>
    <header class="mcp-head">
      <div class="mcp-title">
        <strong>⚡ {{ moveName }}</strong>
        <span class="mcp-sub">{{ casterName }}{{ rangeNote ? ` · ${rangeNote}` : '' }}</span>
      </div>
      <button type="button" class="mcp-close" title="取消（Esc）" @click="emit('cancel')">✕</button>
    </header>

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
      <PlanView :plan="plan" />
      <div v-if="reportText" class="mcp-report">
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
        :disabled="!plan?.ok"
        @click="emit('confirm')"
      >
        确认执行
      </button>
      <button type="button" class="mcp-btn" @click="emit('reroll')">重掷</button>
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
</style>
