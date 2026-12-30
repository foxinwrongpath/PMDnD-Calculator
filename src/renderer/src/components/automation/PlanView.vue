<script setup lang="ts">
import { ref } from 'vue'
import type { Plan } from '@renderer/automation/plan'
import { showToast } from '@renderer/toast'

const props = defineProps<{ plan: Plan | null }>()
const traceOpen = ref(false)

function copyTrace(): void {
  const text = props.plan?.trace.join('\n') ?? ''
  if (!text) return
  if (typeof navigator != 'undefined' && navigator.clipboard?.writeText) {
    navigator.clipboard
      .writeText(text)
      .then(() => showToast('已复制计算溯源', 'success'))
      .catch(() => showToast('复制失败，请手动选中复制', 'error'))
  }
}
</script>

<template>
  <div v-if="plan" class="plan-view">
    <div v-if="!plan.ok" class="plan-error">推演失败：{{ plan.error }}</div>
    <template v-else>
      <div class="plan-meta">
        <span>随机种子 {{ plan.seed }}</span>
        <span v-if="plan.diffs.length == 0">没有任何状态变化</span>
        <button
          v-if="plan.trace.length > 0"
          type="button"
          class="plan-trace-btn"
          @click="traceOpen = true"
        >
          查看溯源（{{ plan.trace.length }}）
        </button>
      </div>
      <div v-if="plan.warnings.length > 0" class="plan-warnings">
        <p v-for="(w, i) in plan.warnings" :key="i">{{ w }}</p>
      </div>
      <div v-if="plan.diffs.length > 0" class="plan-table-wrap">
        <table class="plan-table">
          <thead>
            <tr>
              <th>对象</th>
              <th>属性</th>
              <th>变化</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(d, i) in plan.diffs" :key="i">
              <td>{{ d.owner }}</td>
              <td>{{ d.label }}</td>
              <td>
                <span class="plan-before">{{ d.before }}</span>
                →
                <strong>{{ d.after }}</strong>
              </td>
              <td>{{ d.reason }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="plan.rolls.length > 0" class="plan-rolls">
        <span class="plan-section-title">掷骰</span>
        <ul>
          <li v-for="(r, i) in plan.rolls" :key="i">{{ r.label }}：{{ r.detail }}</li>
        </ul>
      </div>
      <textarea
        v-if="plan.logs.length > 0"
        class="plan-log"
        readonly
        rows="3"
        :value="plan.logs.join('\n')"
      ></textarea>
    </template>

    <Teleport to="body">
      <div v-if="traceOpen && plan" class="trace-backdrop" @click="traceOpen = false">
        <div
          class="trace-dialog"
          role="dialog"
          aria-modal="true"
          aria-label="计算溯源"
          @click.stop
        >
          <header class="trace-head">
            <h3>计算溯源（{{ plan.trace.length }} 条）</h3>
            <div class="trace-actions">
              <button type="button" class="trace-btn" @click="copyTrace">复制</button>
              <button type="button" class="trace-btn" aria-label="关闭" @click="traceOpen = false">
                ✕
              </button>
            </div>
          </header>
          <pre class="trace-pre">{{ plan.trace.join('\n') }}</pre>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.plan-view {
  display: flex;
  flex-direction: column;
  gap: 0.5em;
}

.plan-error {
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--theme-error-bg, #3d1115);
  color: var(--theme-error-text, #f08a82);
  font-size: 13px;
}

.plan-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.6em 0.9em;
  font-size: 12px;
  color: var(--theme-text-muted);
}

.plan-trace-btn {
  margin-left: auto;
  border: 1px solid var(--theme-border);
  background: var(--theme-surface);
  color: var(--theme-text);
  border-radius: 999px;
  padding: 2px 9px;
  font-size: 11px;
  cursor: pointer;
}

.plan-trace-btn:hover {
  background: var(--theme-hover);
  border-color: var(--theme-accent);
  color: var(--theme-accent);
}

.plan-warnings {
  font-size: 12px;
  color: var(--theme-text-muted);
}

.plan-warnings p {
  margin: 0;
}

.plan-table-wrap {
  overflow-x: auto;
  border: 1px solid var(--theme-border);
  border-radius: 8px;
}

.plan-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
  white-space: nowrap;
}

.plan-table th,
.plan-table td {
  padding: 5px 10px;
  text-align: left;
  border-bottom: 1px solid var(--theme-border);
}

.plan-table th {
  font-weight: 500;
  color: var(--theme-text-muted);
  font-size: 12px;
  background: var(--theme-bg-soft);
}

.plan-table tr:last-child td {
  border-bottom: none;
}

.plan-before {
  color: var(--theme-text-muted);
  text-decoration: line-through;
}

.plan-rolls {
  font-size: 12px;
  color: var(--theme-text-muted);
}

.plan-section-title {
  font-weight: 500;
}

.plan-rolls ul {
  margin: 4px 0 0;
  padding-left: 1.2em;
}

.plan-log {
  width: 100%;
  box-sizing: border-box;
  resize: vertical;
  border: 1px solid var(--theme-border);
  border-radius: 8px;
  background: var(--theme-surface);
  color: var(--theme-text);
  font-size: 12px;
  padding: 6px 8px;
}

.trace-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2100;
  background: rgba(0, 0, 0, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

.trace-dialog {
  width: min(100%, 640px);
  max-height: 82vh;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  border-radius: 10px;
  border: 1px solid var(--theme-border, #d9dde5);
  background: var(--theme-surface, #fff);
  color: var(--theme-text, #242936);
  box-shadow: 0 12px 32px var(--theme-shadow, rgba(0, 0, 0, 0.25));
}

.trace-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  border-bottom: 1px solid var(--theme-border, #d9dde5);
  padding-bottom: 8px;
}

.trace-head h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}

.trace-actions {
  display: inline-flex;
  gap: 6px;
}

.trace-btn {
  border: 1px solid var(--theme-border, #d9dde5);
  background: var(--theme-bg-soft, #f5f6f8);
  color: var(--theme-text, #242936);
  border-radius: 6px;
  padding: 3px 9px;
  font-size: 12px;
  cursor: pointer;
}

.trace-btn:hover {
  background: var(--theme-hover, #eef0f5);
}

.trace-pre {
  margin: 0;
  padding: 10px;
  border-radius: 8px;
  border: 1px solid var(--theme-border, #d9dde5);
  background: var(--theme-bg-soft, #f5f6f8);
  color: var(--theme-text, #242936);
  white-space: pre-wrap;
  word-break: break-word;
  font-size: 12px;
  line-height: 1.5;
  overflow: auto;
  flex: 1 1 auto;
  min-height: 120px;
}
</style>
