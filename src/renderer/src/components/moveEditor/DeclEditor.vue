<script setup lang="ts">
import { computed } from 'vue'
import type { MoveProgram, TargetSpec } from '@renderer/automation/ir'
import MetaEditor from '@renderer/components/moveEditor/MetaEditor.vue'
import ParamsVarsEditor from '@renderer/components/moveEditor/ParamsVarsEditor.vue'
import StatusDefEditor from '@renderer/components/moveEditor/StatusDefEditor.vue'
import CustomFnEditor from '@renderer/components/moveEditor/CustomFnEditor.vue'

const program = defineModel<MoveProgram>({ required: true })

const TARGET_MODES = [
  { value: 'manual', label: '手动选择目标' },
  { value: 'self', label: '自身' },
  { value: 'allEnemies', label: '全部敌方' },
  { value: 'allAllies', label: '己方全体（含自身）' },
  { value: 'all', label: '场上全部生物' },
  { value: 'inRange', label: '范围内（需开启地图控制）' }
]

const target = computed<TargetSpec>(() => program.value.target)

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
</script>

<template>
  <div class="decl-editor">
    <MetaEditor v-model="program" />
    <ParamsVarsEditor v-model="program" />
    <StatusDefEditor v-model="program" />
    <CustomFnEditor v-model="program" />

    <section class="de-section">
      <h3 class="de-title">目标规则<span class="de-hint">自动模式预选目标</span></h3>
      <div class="de-row">
        <select
          class="me-select de-grow"
          :value="target.mode"
          @change="setTargetMode(($event.target as HTMLSelectElement).value)"
        >
          <option v-for="m in TARGET_MODES" :key="m.value" :value="m.value">{{ m.label }}</option>
        </select>
      </div>
      <div v-if="target.mode == 'inRange'" class="de-row">
        <select
          class="me-select"
          :value="target.side"
          @change="setInRange('side', ($event.target as HTMLSelectElement).value)"
        >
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

<style scoped src="./declEditor.css"></style>
