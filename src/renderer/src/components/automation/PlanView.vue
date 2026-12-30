<script setup lang="ts">
import type { Plan } from '@renderer/automation/plan'

defineProps<{ plan: Plan | null }>()
</script>

<template>
  <div v-if="plan" class="plan-view">
    <div v-if="!plan.ok" class="plan-error">推演失败：{{ plan.error }}</div>
    <template v-else>
      <div class="plan-meta">
        <span>随机种子 {{ plan.seed }}</span>
        <span v-if="plan.diffs.length == 0">没有任何状态变化</span>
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
      <details v-if="plan.trace.length > 0" class="plan-trace">
        <summary>计算溯源（{{ plan.trace.length }} 条）</summary>
        <pre>{{ plan.trace.join('\n') }}</pre>
      </details>
    </template>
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
  gap: 0.9em;
  font-size: 12px;
  color: var(--theme-text-muted);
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

.plan-trace {
  font-size: 12px;
  color: var(--theme-text-muted);
}

.plan-trace pre {
  margin: 6px 0 0;
  padding: 8px;
  border-radius: 8px;
  background: var(--theme-bg-soft);
  border: 1px solid var(--theme-border);
  white-space: pre-wrap;
  word-break: break-word;
  font-size: 12px;
  max-height: 14em;
  overflow: auto;
}
</style>
