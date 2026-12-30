<script setup lang="ts">
import { computed } from 'vue'
import { damageTypeList } from '@renderer/model/DataType'
import type { MoveMeta, MoveProgram } from '@renderer/automation/ir'

const program = defineModel<MoveProgram>({ required: true })
const meta = computed<MoveMeta>(() => program.value.meta ?? {})

function setMeta<K extends keyof MoveMeta>(key: K, value: MoveMeta[K] | undefined): void {
  if (!program.value.meta) program.value.meta = {}
  if (value === undefined) delete program.value.meta[key]
  else program.value.meta[key] = value
}

function setMetaNumber(
  key: 'power' | 'costPP' | 'ring' | 'cooldown' | 'maxCharge',
  raw: string
): void {
  const n = Number(raw)
  const v = isFinite(n) ? Math.max(0, n) : 0
  setMeta(
    key,
    key == 'ring'
      ? Math.max(0, Math.min(12, Math.floor(v)))
      : key == 'cooldown'
        ? Math.floor(v)
        : v
  )
}
</script>

<template>
  <section class="de-section">
    <h3 class="de-title">招式数值<span class="de-hint">挂载到角色时用于创建招式</span></h3>
    <div class="de-grid">
      <label class="de-field" title="招式基础环位：0 = 戏法（不能升环）；1–6 为常规环位；7–12 为高阶环位，可直接输入">
        <span>环位</span>
        <input
          type="number"
          min="0"
          max="12"
          class="me-input de-num"
          :value="meta.ring ?? 1"
          @input="setMetaNumber('ring', ($event.target as HTMLInputElement).value)"
        />
      </label>
      <label class="de-field">
        <span>威力</span>
        <input
          type="number"
          min="0"
          class="me-input de-num"
          :value="meta.power ?? 50"
          @input="setMetaNumber('power', ($event.target as HTMLInputElement).value)"
        />
      </label>
      <label class="de-field">
        <span>属性</span>
        <select
          class="me-select"
          :value="meta.elemType ?? '无属性'"
          @change="setMeta('elemType', ($event.target as HTMLSelectElement).value)"
        >
          <option v-for="t in damageTypeList" :key="t" :value="t">{{ t }}</option>
        </select>
      </label>
      <label class="de-field">
        <span>类型</span>
        <select
          class="me-select"
          :value="meta.psType ?? '物理'"
          @change="setMeta('psType', ($event.target as HTMLSelectElement).value)"
        >
          <option value="物理">物理</option>
          <option value="特殊">特殊</option>
        </select>
      </label>
      <label class="de-field">
        <span>PP 消耗</span>
        <input
          type="number"
          min="0"
          class="me-input de-num"
          :value="meta.costPP ?? 0"
          @input="setMetaNumber('costPP', ($event.target as HTMLInputElement).value)"
        />
      </label>
      <label class="de-field" title="结构化冷却回合数（0 = 无冷却）：使用后进入冷却，角色新回合递减，冷却中自动施放会被阻止；长休清零">
        <span>冷却回合</span>
        <input
          type="number"
          min="0"
          class="me-input de-num"
          :value="meta.cooldown ?? 0"
          @input="setMetaNumber('cooldown', ($event.target as HTMLInputElement).value)"
        />
      </label>
      <label class="de-field" title="最大使用次数（0 = 不限）：挂载到角色时写入 Move.maxCharge 并充满初始次数">
        <span>使用次数</span>
        <input
          type="number"
          min="0"
          class="me-input de-num"
          :value="meta.maxCharge ?? 0"
          @input="setMetaNumber('maxCharge', ($event.target as HTMLInputElement).value)"
        />
      </label>
      <label class="de-field" title="使用次数恢复时机（由休整面板结算短休/长休时自动恢复）">
        <span>恢复时机</span>
        <select
          class="me-select"
          :value="meta.chargeAt ?? ''"
          @change="setMeta('chargeAt', ($event.target as HTMLSelectElement).value || undefined)"
        >
          <option value="">不自动恢复</option>
          <option value="每短休">每短休</option>
          <option value="每长休">每长休</option>
        </select>
      </label>
    </div>
  </section>
</template>

<style scoped src="./declEditor.css"></style>
