<script setup lang="ts">
import { EVENT_LABELS, type EventName, type MoveProgram } from '@renderer/automation/ir'
import { EVENT_HINTS } from '@renderer/automation/scriptScope'
import ScriptCodeEditor from '@renderer/components/moveEditor/ScriptCodeEditor.vue'

const program = defineModel<MoveProgram>({ required: true })

const EVENT_ORDER: EventName[] = [
  'cast',
  'afterDamage',
  'onHit',
  'onCrit',
  'onMiss',
  'onTurnStart',
  'onTurnEnd',
  'onRoundStart',
  'onRoundEnd',
  'onBeforeAttack',
  'onDealtCrit',
  'onAttacked',
  'onDamageIncoming',
  'onDamaged',
  'onEnemyCast',
  'onEnterReach',
  'onLeaveReach',
  'onStatusExpire',
  'onDeath',
  'onRevive'
]

const DEFAULT_CODE: Partial<Record<EventName, string>> = {
  cast: 'for (const t of targets) {\n  damage(t, power)\n}',
  onHit: 'log(target.name + " 被命中")',
  onCrit: 'log(target.name + " 被暴击")',
  onMiss: 'log(target.name + " 闪开了")'
}

// 给处理器对象分配稳定的本地 key：上下移动/删除后 CodeMirror 实例跟随处理器而不是索引
const handlerKeys = new WeakMap<object, number>()
let nextHandlerKey = 1
function keyOf(h: object): number {
  let key = handlerKeys.get(h)
  if (key === undefined) {
    key = nextHandlerKey++
    handlerKeys.set(h, key)
  }
  return key
}

function addHandler(): void {
  if (!program.value.handlers) program.value.handlers = []
  const used = new Set(program.value.handlers.map((h) => h.on))
  const picked = EVENT_ORDER.find((e) => !used.has(e)) ?? 'cast'
  program.value.handlers.push({ on: picked, code: DEFAULT_CODE[picked] ?? '// 在此编写逻辑' })
}

function removeHandler(idx: number): void {
  program.value.handlers.splice(idx, 1)
}

function moveHandler(idx: number, delta: number): void {
  const list = program.value.handlers
  const to = idx + delta
  if (to < 0 || to >= list.length) return
  const [item] = list.splice(idx, 1)
  list.splice(to, 0, item)
}
</script>

<template>
  <section class="handler-editor">
    <div class="he-head">
      <h3 class="he-title">事件处理器</h3>
      <span class="he-sub">每段代码是一个 JS 函数体；可用顶层内置函数、上下文变量与自定义函数</span>
      <button type="button" class="he-add" @click="addHandler">+ 添加处理器</button>
    </div>

    <p v-if="(program.handlers ?? []).length == 0" class="he-empty">
      还没有处理器：点击「+ 添加处理器」并选择触发事件（例如「施放时」）。
    </p>

    <div v-for="(h, i) in program.handlers ?? []" :key="keyOf(h)" class="he-card">
      <div class="he-card-head">
        <select v-model="h.on" class="he-event" :aria-label="`第 ${i + 1} 个处理器的事件`">
          <option v-for="e in EVENT_ORDER" :key="e" :value="e">{{ EVENT_LABELS[e] }}（{{ e }}）</option>
        </select>
        <span class="he-hint">{{ EVENT_HINTS[h.on] }}</span>
        <button
          type="button"
          class="he-icon"
          title="上移"
          :disabled="i == 0"
          @click="moveHandler(i, -1)"
        >
          ↑
        </button>
        <button
          type="button"
          class="he-icon"
          title="下移"
          :disabled="i == (program.handlers ?? []).length - 1"
          @click="moveHandler(i, 1)"
        >
          ↓
        </button>
        <button type="button" class="he-del" title="删除处理器" @click="removeHandler(i)">✕</button>
      </div>
      <ScriptCodeEditor
        v-model="h.code"
        :program="program"
        :event="h.on"
        min-height="140px"
        :aria-label="`${EVENT_LABELS[h.on]} 处理器代码`"
      />
    </div>
  </section>
</template>

<style scoped>
.handler-editor {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.he-head {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 8px;
}

.he-title {
  margin: 0;
  font-size: 13px;
  font-weight: 500;
}

.he-sub {
  flex: 1 1 12em;
  min-width: 0;
  font-size: 11px;
  color: var(--theme-text-muted);
}

.he-add {
  flex: none;
  border: 1px solid var(--theme-border);
  background: var(--theme-surface);
  color: var(--theme-text);
  border-radius: 6px;
  padding: 3px 10px;
  font-size: 12px;
  cursor: pointer;
}

.he-add:hover {
  background: var(--theme-hover);
}

.he-empty {
  margin: 0;
  padding: 10px;
  border: 1px dashed var(--theme-border);
  border-radius: 8px;
  font-size: 12px;
  color: var(--theme-text-muted);
}

.he-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border: 1px solid var(--theme-border);
  border-radius: 8px;
  background: var(--theme-bg-soft);
  min-width: 0;
}

.he-card-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 6px;
}

.he-event {
  flex: none;
  padding: 3px 6px;
  border: 1px solid var(--theme-border);
  border-radius: 5px;
  background: var(--theme-surface);
  color: var(--theme-text);
  font-size: 12px;
}

.he-hint {
  flex: 1 1 14em;
  min-width: 0;
  font-size: 11px;
  line-height: 1.5;
  color: var(--theme-text-muted);
}

.he-icon,
.he-del {
  flex: none;
  border: 1px solid var(--theme-border);
  background: var(--theme-surface);
  color: var(--theme-text-muted);
  border-radius: 5px;
  width: 24px;
  height: 24px;
  line-height: 1;
  font-size: 12px;
  cursor: pointer;
}

.he-icon:disabled {
  opacity: 0.4;
  cursor: default;
}

.he-icon:hover:not(:disabled),
.he-del:hover {
  background: var(--theme-hover);
  color: var(--theme-text);
}
</style>
