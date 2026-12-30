<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  importSharedIntoProgram,
  sharedFunctions,
  upsertSharedFromCustomFn
} from '@renderer/automation/functionLibrary'
import type { CustomFn, MoveProgram, ParamDef, TargetSpec, VarDef } from '@renderer/automation/ir'
import ScriptCodeEditor from '@renderer/components/moveEditor/ScriptCodeEditor.vue'
import MetaEditor from '@renderer/components/moveEditor/MetaEditor.vue'
import StatusDefEditor from '@renderer/components/moveEditor/StatusDefEditor.vue'

const program = defineModel<MoveProgram>({ required: true })

const TARGET_MODES = [
  { value: 'manual', label: '手动选择目标' },
  { value: 'self', label: '自身' },
  { value: 'allEnemies', label: '全部敌方' },
  { value: 'allAllies', label: '己方全体（含自身）' },
  { value: 'all', label: '场上全部生物' },
  { value: 'inRange', label: '范围内（需开启地图控制）' }
]

const PARAM_TYPES = [
  { value: 'number', label: '数字' },
  { value: 'bool', label: '开关' },
  { value: 'string', label: '文本' }
]

const VAR_TYPES = [
  { value: 'number', label: '数字' },
  { value: 'bool', label: '开关' },
  { value: 'string', label: '文本' }
] as const

type VarValueType = (typeof VAR_TYPES)[number]['value']

function varTypeOf(v: VarDef): VarValueType {
  if (typeof v.initial == 'boolean') return 'bool'
  if (typeof v.initial == 'string') return 'string'
  return 'number'
}

function changeVarType(v: VarDef, type: VarValueType): void {
  if (type == 'number') {
    v.initial = 0
  } else if (type == 'bool') {
    v.initial = false
    delete v.min
    delete v.max
  } else {
    v.initial = ''
    delete v.min
    delete v.max
  }
}

const fnLibMsg = ref('')
const fnLibMsgKind = ref<'ok' | 'error'>('ok')
const selectedSharedFnId = ref('')

// 给自定义函数对象分配稳定 key：删除/重排后 CodeMirror 实例跟随函数而不是索引
const fnKeys = new WeakMap<object, number>()
let nextFnKey = 1
function keyOfFn(fn: object): number {
  let key = fnKeys.get(fn)
  if (key === undefined) {
    key = nextFnKey++
    fnKeys.set(fn, key)
  }
  return key
}

function saveFnToLibrary(fn: CustomFn): void {
  const res = upsertSharedFromCustomFn(fn)
  if (!res.ok) {
    fnLibMsgKind.value = 'error'
    fnLibMsg.value = `保存失败：${res.errors.join('；')}`
    return
  }
  fnLibMsgKind.value = 'ok'
  fnLibMsg.value = res.updated ? `已更新全局函数「${fn.name}」` : `已存入全局函数库「${fn.name}」`
}

function importSharedFn(): void {
  const shared = sharedFunctions.value.find((x) => x.id == selectedSharedFnId.value)
  if (!shared) return
  const mode = importSharedIntoProgram(program.value, shared)
  fnLibMsgKind.value = 'ok'
  fnLibMsg.value =
    mode == 'updated'
      ? `已用全局库覆盖更新本招式函数「${shared.name}」`
      : `已引入全局函数「${shared.name}」`
}

const VAR_SCOPES = [
  { value: 'caster', label: '施法者' },
  { value: 'target', label: '目标' },
  { value: 'battle', label: '战斗' },
  { value: 'move', label: '招式' }
]

const VAR_LIFETIMES = [
  { value: 'cast', label: '单次施放' },
  { value: 'turn', label: '本回合' },
  { value: 'round', label: '本轮' },
  { value: 'encounter', label: '本次遭遇' },
  { value: 'permanent', label: '永久' }
]

const target = computed<TargetSpec>(() => program.value.target)

function addParam(): void {
  const used = new Set(program.value.params.map((p) => p.key))
  let n = program.value.params.length + 1
  let key = `参数${n}`
  while (used.has(key)) {
    n += 1
    key = `参数${n}`
  }
  program.value.params.push({ key, label: key, type: 'number', default: 0 })
}

function removeParam(idx: number): void {
  program.value.params.splice(idx, 1)
}

function changeParamType(p: ParamDef, type: ParamDef['type']): void {
  p.type = type
  p.default = type == 'number' ? 0 : type == 'bool' ? false : ''
}

function addVar(): void {
  const used = new Set(program.value.vars.map((v) => v.key))
  let n = program.value.vars.length + 1
  let key = `变量${n}`
  while (used.has(key)) {
    n += 1
    key = `变量${n}`
  }
  program.value.vars.push({ key, label: key, scope: 'caster', initial: 0, lifetime: 'encounter' })
}

function removeVar(idx: number): void {
  program.value.vars.splice(idx, 1)
}

function setVarBound(v: VarDef, key: 'min' | 'max', raw: string): void {
  const s = raw.trim()
  if (s === '') {
    delete v[key]
    return
  }
  const n = Number(s)
  if (isFinite(n)) v[key] = n
}

function setTargetMode(mode: string): void {
  if (mode == 'inRange') program.value.target = { mode: 'inRange', side: 'enemy', range: 3 }
  else program.value.target = { mode } as TargetSpec
}

function setInRange(field: 'side' | 'range', raw: string): void {
  const t = program.value.target
  if (t.mode != 'inRange') return
  if (field == 'side') t.side = raw as 'enemy' | 'ally' | 'any'
  else t.range = Math.max(0, Number(raw) || 0)
}

function addFn(): void {
  if (!program.value.functions) program.value.functions = []
  const used = new Set(program.value.functions.map((f) => f.name))
  let name = '新函数'
  let n = 2
  while (used.has(name)) {
    name = `新函数${n}`
    n += 1
  }
  program.value.functions.push({ name, params: [], code: 'return 0' })
}

function removeFn(idx: number): void {
  if (!program.value.functions) return
  program.value.functions.splice(idx, 1)
  if (program.value.functions.length == 0) delete program.value.functions
}

function setFnParams(fn: { params: string[] }, raw: string): void {
  const names = raw
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
  fn.params = Array.from(new Set(names))
}
</script>

<template>
  <div class="decl-editor">
    <MetaEditor v-model="program" />

    <section class="de-section">
      <h3 class="de-title">参数<span class="de-hint">施放时填写；代码里直接当变量用（如 治疗量）</span></h3>
      <div v-for="(p, i) in program.params" :key="i" class="de-row">
        <input
          v-model="p.key"
          class="me-input de-key"
          placeholder="参数名"
          title="参数名：合法标识符，不能与内置函数/上下文变量重名（修改后请同步修改代码里的引用）"
        />
        <select
          class="me-select"
          :value="p.type"
          @change="changeParamType(p, ($event.target as HTMLSelectElement).value as ParamDef['type'])"
        >
          <option v-for="t in PARAM_TYPES" :key="t.value" :value="t.value">{{ t.label }}</option>
        </select>
        <template v-if="p.type == 'number'">
          <input
            type="number"
            class="me-input de-num"
            :value="Number(p.default)"
            title="默认值"
            @input="p.default = Number(($event.target as HTMLInputElement).value) || 0"
          />
        </template>
        <template v-else-if="p.type == 'bool'">
          <label class="de-check">
            <input
              type="checkbox"
              :checked="Boolean(p.default)"
              @change="p.default = ($event.target as HTMLInputElement).checked"
            />
            默认开
          </label>
        </template>
        <template v-else>
          <input
            type="text"
            class="me-input de-str"
            :value="String(p.default)"
            title="默认值"
            @input="p.default = ($event.target as HTMLInputElement).value"
          />
        </template>
        <button type="button" class="de-del" title="删除参数" @click="removeParam(i)">✕</button>
      </div>
      <button type="button" class="de-add" @click="addParam">+ 添加参数</button>
    </section>

    <section class="de-section">
      <h3 class="de-title">变量<span class="de-hint">跨回合保存的状态；代码里用 vars.变量名 读写</span></h3>
      <div v-for="(v, i) in program.vars" :key="i" class="de-row de-row-wrap">
        <input v-model="v.key" class="me-input de-key" placeholder="变量名" title="变量名（修改后请同步修改代码里的 vars.变量名）" />
        <select
          class="me-select"
          :value="varTypeOf(v)"
          title="变量类型"
          @change="changeVarType(v, ($event.target as HTMLSelectElement).value as VarValueType)"
        >
          <option v-for="t in VAR_TYPES" :key="t.value" :value="t.value">{{ t.label }}</option>
        </select>
        <select v-model="v.scope" class="me-select" title="归属">
          <option v-for="s in VAR_SCOPES" :key="s.value" :value="s.value">{{ s.label }}</option>
        </select>
        <template v-if="varTypeOf(v) == 'number'">
          <label class="de-inline">
            初始
            <input
              type="number"
              class="me-input de-num"
              :value="Number(v.initial)"
              @input="v.initial = Number(($event.target as HTMLInputElement).value) || 0"
            />
          </label>
          <label class="de-inline">
            最小
            <input
              type="number"
              class="me-input de-num"
              :value="v.min ?? ''"
              placeholder="无"
              @input="setVarBound(v, 'min', ($event.target as HTMLInputElement).value)"
            />
          </label>
          <label class="de-inline">
            最大
            <input
              type="number"
              class="me-input de-num"
              :value="v.max ?? ''"
              placeholder="无"
              @input="setVarBound(v, 'max', ($event.target as HTMLInputElement).value)"
            />
          </label>
        </template>
        <label v-else-if="varTypeOf(v) == 'bool'" class="de-check">
          <input
            type="checkbox"
            :checked="Boolean(v.initial)"
            @change="v.initial = ($event.target as HTMLInputElement).checked"
          />
          初始{{ v.initial ? '开' : '关' }}
        </label>
        <label v-else class="de-inline">
          初始
          <input
            type="text"
            class="me-input de-str"
            :value="String(v.initial)"
            @input="v.initial = ($event.target as HTMLInputElement).value"
          />
        </label>
        <select v-model="v.lifetime" class="me-select" title="生命周期">
          <option v-for="l in VAR_LIFETIMES" :key="l.value" :value="l.value">{{ l.label }}</option>
        </select>
        <button type="button" class="de-del" title="删除变量" @click="removeVar(i)">✕</button>
      </div>
      <button type="button" class="de-add" @click="addVar">+ 添加变量</button>
    </section>

    <StatusDefEditor v-model="program" />

    <section class="de-section">
      <h3 class="de-title">
        自定义函数
        <span class="de-hint">代码里直接按函数名调用；可用 api、上下文变量与自身参数</span>
      </h3>
      <div v-for="(fn, i) in program.functions ?? []" :key="keyOfFn(fn)" class="de-status">
        <div class="de-row">
          <input v-model="fn.name" class="me-input de-key" placeholder="函数名" />
          <span class="de-inline">(</span>
          <input
            :value="fn.params.join(', ')"
            class="me-input de-str"
            placeholder="参数，如 target, k"
            title="参数名，逗号分隔"
            @change="setFnParams(fn, ($event.target as HTMLInputElement).value)"
          />
          <span class="de-inline">)</span>
          <button
            type="button"
            class="de-add"
            title="保存到全局共享函数库，供其他招式一键引入"
            @click="saveFnToLibrary(fn)"
          >
            存为全局
          </button>
          <button type="button" class="de-del" title="删除函数" @click="removeFn(i)">✕</button>
        </div>
        <ScriptCodeEditor
          v-model="fn.code"
          :program="program"
          :fn-params="fn.params"
          min-height="90px"
          placeholder="函数体，如：return target.hp / Math.max(1, target.maxHp)"
          :aria-label="`自定义函数 ${fn.name} 代码`"
        />
      </div>
      <div class="de-row de-row-wrap">
        <button type="button" class="de-add" @click="addFn">+ 添加自定义函数</button>
        <template v-if="sharedFunctions.length > 0">
          <select v-model="selectedSharedFnId" class="me-select de-grow" aria-label="选择全局共享函数">
            <option value="">从全局函数库选择…</option>
            <option v-for="sf in sharedFunctions" :key="sf.id" :value="sf.id">
              {{ sf.name }}({{ sf.params.join(', ') }})
            </option>
          </select>
          <button
            type="button"
            class="de-add"
            :disabled="!selectedSharedFnId"
            @click="importSharedFn"
          >
            引入副本
          </button>
        </template>
      </div>
      <p v-if="fnLibMsg" class="de-hint" :style="{ color: fnLibMsgKind == 'error' ? 'var(--theme-error-text, #d33)' : 'var(--theme-success-text, #1c6b2e)' }">
        {{ fnLibMsg }}
      </p>
      <p class="de-hint">
        示例：<code>function 生命比例(target) { return target.hp / Math.max(1, target.maxHp) }</code> 在代码里可直接写
        <code>生命比例(t)</code>；函数同样可以使用 <code>api</code>、<code>caster</code>、<code>vars</code> 等全部上下文变量。
      </p>
    </section>

    <section class="de-section">
      <h3 class="de-title">目标规则<span class="de-hint">自动模式预选目标</span></h3>
      <div class="de-row">
        <select class="me-select de-grow" :value="target.mode" @change="setTargetMode(($event.target as HTMLSelectElement).value)">
          <option v-for="m in TARGET_MODES" :key="m.value" :value="m.value">{{ m.label }}</option>
        </select>
      </div>
      <div v-if="target.mode == 'inRange'" class="de-row">
        <select class="me-select" :value="target.side" @change="setInRange('side', ($event.target as HTMLSelectElement).value)">
          <option value="enemy">敌方</option>
          <option value="ally">友方</option>
          <option value="any">任意</option>
        </select>
        <label class="de-inline">
          范围
          <input
            type="number"
            min="0"
            class="me-input de-num"
            :value="target.range"
            @input="setInRange('range', ($event.target as HTMLInputElement).value)"
          />
          m
        </label>
      </div>
    </section>
  </div>
</template>

<style scoped>
.decl-editor {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.de-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border: 1px solid var(--theme-border);
  border-radius: 8px;
  background: var(--theme-bg-soft);
}

.de-title {
  margin: 0;
  font-size: 13px;
  font-weight: 500;
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px;
}

.de-hint {
  font-size: 11px;
  font-weight: 400;
  line-height: 1.5;
  color: var(--theme-text-muted);
}

.de-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px 10px;
}

.de-field {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--theme-text-muted);
}

.de-field > span {
  flex: none;
}

.de-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
}

.de-row-wrap {
  row-gap: 4px;
}

.de-inline {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: var(--theme-text-muted);
  white-space: nowrap;
}

.de-check {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: var(--theme-text-muted);
}

.de-grow {
  flex: 1 1 8em;
  min-width: 0;
}

.me-input,
.me-select {
  padding: 3px 6px;
  border: 1px solid var(--theme-border);
  border-radius: 5px;
  background: var(--theme-surface);
  color: var(--theme-text);
  font-size: 12px;
  box-sizing: border-box;
}

.de-key {
  width: 6.5em;
}

.de-num {
  width: 4.6em;
}

.de-num--xs {
  width: 3.6em;
}

.de-str {
  width: 8em;
}

.de-del {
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

.de-del:hover {
  background: var(--theme-hover);
  color: var(--theme-text);
}

.de-add {
  align-self: flex-start;
  border: 1px dashed var(--theme-border);
  background: transparent;
  color: var(--theme-text-muted);
  border-radius: 6px;
  padding: 3px 10px;
  font-size: 12px;
  cursor: pointer;
}

.de-add:hover {
  background: var(--theme-hover);
  color: var(--theme-text);
}

.de-status {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 6px;
  border: 1px solid var(--theme-border);
  border-radius: 6px;
  background: var(--theme-surface);
}

.de-warn {
  margin: 0;
  font-size: 11px;
  color: var(--theme-warning-text, #b26a00);
}

.de-status-more {
  font-size: 11px;
  color: var(--theme-text-muted);
}

.de-status-more summary {
  cursor: pointer;
  margin-bottom: 4px;
}

.de-status-more .de-row {
  margin-bottom: 4px;
}

.de-fn-text {
  width: 100%;
  box-sizing: border-box;
  resize: vertical;
  padding: 6px 8px;
  border: 1px solid var(--theme-border);
  border-radius: 5px;
  background: var(--theme-bg-soft);
  color: var(--theme-text);
  font-family: var(--theme-mono, ui-monospace, SFMono-Regular, Consolas, monospace);
  font-size: 12px;
  line-height: 1.55;
  tab-size: 2;
}

.de-fn-text:focus {
  outline: none;
  border-color: var(--theme-accent);
}

.de-hint code {
  font-family: var(--theme-mono, ui-monospace, SFMono-Regular, Consolas, monospace);
}
</style>
