<script setup lang="ts">
import type { MoveProgram, ParamDef, VarDef } from '@renderer/automation/ir'

const program = defineModel<MoveProgram>({ required: true })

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
</script>

<template>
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
      <input
        v-model="v.key"
        class="me-input de-key"
        placeholder="变量名"
        title="变量名（修改后请同步修改代码里的 vars.变量名）"
      />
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
</template>

<style scoped src="./declEditor.css"></style>
