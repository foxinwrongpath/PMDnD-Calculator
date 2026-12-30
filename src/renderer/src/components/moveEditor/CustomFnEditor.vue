<script setup lang="ts">
import { ref } from 'vue'
import {
  importSharedIntoProgram,
  sharedFunctions,
  upsertSharedFromCustomFn
} from '@renderer/automation/functionLibrary'
import type { CustomFn, MoveProgram } from '@renderer/automation/ir'
import ScriptCodeEditor from '@renderer/components/moveEditor/ScriptCodeEditor.vue'

const program = defineModel<MoveProgram>({ required: true })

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
    <p
      v-if="fnLibMsg"
      class="de-hint"
      :style="{ color: fnLibMsgKind == 'error' ? 'var(--theme-error-text, #d33)' : 'var(--theme-success-text, #1c6b2e)' }"
    >
      {{ fnLibMsg }}
    </p>
    <p class="de-hint">
      示例：<code>function 生命比例(target) { return target.hp / Math.max(1, target.maxHp) }</code> 在代码里可直接写
      <code>生命比例(t)</code>；函数同样可以使用 <code>api</code>、<code>caster</code>、<code>vars</code> 等全部上下文变量。
    </p>
  </section>
</template>

<style scoped src="./declEditor.css"></style>
