<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Creatures from '@renderer/model/Creature'
import { autoMemory } from '@renderer/model/GlobalMemory'
import { showHP } from '@renderer/model/Damage'
import { damageTypeList } from '@renderer/model/DataType'
import { factionColor } from '@renderer/gameScene/constants'
import { cloneProgram } from '@renderer/automation/library'
import { previewPlan, type Plan, type PlanRequest } from '@renderer/automation/plan'
import { testProgramFunction, type FunctionTestArg } from '@renderer/automation/runtime'
import type { MoveProgram } from '@renderer/automation/ir'
import PlanView from '@renderer/components/automation/PlanView.vue'

const props = defineProps<{ program: MoveProgram }>()

const casterCode = ref(Creatures.value[0]?.code() ?? '')
const targetCodes = ref<string[]>([])
const power = ref(Number(props.program.meta?.power ?? 50) || 0)
const elemType = ref(props.program.meta?.elemType ?? '无属性')
const psType = ref(props.program.meta?.psType ?? '物理')
const baseRing = ref(Number(props.program.meta?.ring ?? 1) || 0)
const castRing = ref(Math.max(baseRing.value, 1))
const paramValues = ref<Record<string, number | boolean | string>>({})
const plan = ref<Plan | null>(null)

// ── 函数测试：直接调用当前招式的自定义函数（不执行事件处理器） ──
type FnArgKind = 'auto' | 'number' | 'bool' | 'string' | 'creature'
const fnTestName = ref('')
const fnTestArgs = ref<string[]>([])
const fnTestKinds = ref<FnArgKind[]>([])
const fnTestResult = ref('')
const fnTestLogs = ref<string[]>([])
const fnTestOk = ref(true)

const testFn = computed(() => (props.program.functions ?? []).find((f) => f.name == fnTestName.value) ?? null)

watch(
  [() => props.program.functions, fnTestName],
  () => {
    const fns = props.program.functions ?? []
    if (!fns.some((f) => f.name == fnTestName.value)) fnTestName.value = fns[0]?.name ?? ''
    const fn = fns.find((f) => f.name == fnTestName.value)
    if (fn) {
      const next: string[] = []
      const nextKinds: FnArgKind[] = []
      for (let i = 0; i < fn.params.length; i++) {
        next.push(fnTestArgs.value[i] ?? '0')
        nextKinds.push(fnTestKinds.value[i] ?? 'auto')
      }
      fnTestArgs.value = next
      fnTestKinds.value = nextKinds
    } else {
      fnTestArgs.value = []
      fnTestKinds.value = []
    }
    fnTestResult.value = ''
    fnTestLogs.value = []
  },
  { immediate: true, deep: true }
)

function parseFnArg(raw: string, kind: FnArgKind = 'auto'): FunctionTestArg {
  if (kind == 'number') {
    const n = Number(raw)
    return isFinite(n) ? n : 0
  }
  if (kind == 'bool') return raw == 'true' || raw == '1'
  if (kind == 'string') return raw
  if (kind == 'creature') return { creature: raw || casterCode.value }
  const t = raw.trim()
  if (t == 'caster' || t == '施法者') return { creature: casterCode.value }
  if (t == 'target' || t == 't' || t == '目标') {
    return { creature: targetCodes.value[0] ?? casterCode.value }
  }
  const byCreature = Creatures.value.find((c) => c.code() == t || c.name() == t)
  if (byCreature) return { creature: byCreature.code() }
  if (t == 'true') return true
  if (t == 'false') return false
  if (t !== '' && isFinite(Number(t))) return Number(t)
  return raw
}

function setFnArgKind(idx: number, kind: FnArgKind): void {
  fnTestKinds.value[idx] = kind
  if (kind == 'bool') fnTestArgs.value[idx] = 'true'
  else if (kind == 'number') fnTestArgs.value[idx] = '0'
  else if (kind == 'creature') fnTestArgs.value[idx] = targetCodes.value[0] ?? casterCode.value
  else if (kind == 'string') fnTestArgs.value[idx] = ''
}

function runFnTest(): void {
  const fn = testFn.value
  if (!fn) return
  const args = fn.params.map((_, i) => parseFnArg(fnTestArgs.value[i] ?? '', fnTestKinds.value[i] ?? 'auto'))
  const res = testProgramFunction(props.program, fn.name, args, Creatures.value, casterCode.value)
  fnTestLogs.value = res.logs ?? []
  if (!res.ok) {
    fnTestOk.value = false
    fnTestResult.value = res.error ?? '执行失败'
    return
  }
  fnTestOk.value = true
  const diffCount = res.diffs?.length ?? 0
  const suffix = diffCount > 0 ? `（推演模式：未改动真实角色，产生 ${diffCount} 条变更）` : ''
  fnTestResult.value = `${fn.name}(${fnTestArgs.value.join(', ')}) = ${String(res.value)}${suffix}`
}

const mapControl = computed({
  get: () => autoMemory.value.mapControl,
  set: (v: boolean) => {
    autoMemory.value.mapControl = v
  }
})

const targetList = computed(() => Creatures.value)
const selectedTargets = computed(() => targetCodes.value.slice())

function resetParams(): void {
  const values: Record<string, number | boolean | string> = {}
  for (const p of props.program.params ?? []) values[p.key] = p.default
  paramValues.value = values
  plan.value = null
}

watch(
  () => props.program.params,
  () => resetParams(),
  { deep: true, immediate: true }
)

watch(
  () => props.program.meta,
  (meta) => {
    if (meta?.power !== undefined) power.value = Number(meta.power) || 0
    if (meta?.elemType !== undefined) elemType.value = meta.elemType
    if (meta?.psType !== undefined) psType.value = meta.psType
    if (meta?.ring !== undefined) {
      baseRing.value = Number(meta.ring) || 0
      if (castRing.value < baseRing.value) castRing.value = baseRing.value
    }
    plan.value = null
  },
  { deep: true }
)

function setBaseRing(raw: string): void {
  baseRing.value = Math.max(0, Math.min(12, Math.floor(Number(raw) || 0)))
  if (castRing.value < baseRing.value) castRing.value = baseRing.value
  plan.value = null
}

function setCastRing(raw: string): void {
  castRing.value = Math.max(baseRing.value, Math.min(12, Math.floor(Number(raw) || 0)))
  plan.value = null
}

watch(
  () => Creatures.value.length,
  () => {
    if (!casterCode.value || !Creatures.value.some((c) => c.code() == casterCode.value)) {
      casterCode.value = Creatures.value[0]?.code() ?? ''
    }
  }
)

function isSelected(code: string): boolean {
  return targetCodes.value.includes(code)
}

function toggleTarget(code: string): void {
  const idx = targetCodes.value.indexOf(code)
  if (idx >= 0) targetCodes.value.splice(idx, 1)
  else targetCodes.value.push(code)
  plan.value = null
}

function run(): void {
  const caster = Creatures.value.find((c) => c.code() == casterCode.value)
  if (!caster) {
    plan.value = {
      ok: false,
      error: '请先选择施法者（需要场上至少有一个角色）',
      seed: 0,
      diffs: [],
      logs: [],
      trace: [],
      rolls: [],
      warnings: []
    }
    return
  }
  const req: PlanRequest = {
    program: cloneProgram(props.program),
    casterCode: caster.code(),
    targetCodes: selectedTargets.value,
    params: { ...paramValues.value },
    moveName: '',
    powerIdx: 0,
    powerOverride: {
      power: power.value,
      elemType: elemType.value,
      psType: psType.value
    },
    mapControl: autoMemory.value.mapControl,
    baseRing: baseRing.value,
    ring: castRing.value
  }
  plan.value = previewPlan(req)
}
</script>

<template>
  <section class="test-bench">
    <h3 class="tb-title">试算台<span class="tb-hint">只推演，不改动存档</span></h3>

    <label class="tb-row">
      <span class="tb-label">施法者</span>
      <select v-model="casterCode" class="tb-select">
        <option value="">未选择</option>
        <option v-for="c in targetList" :key="c.code()" :value="c.code()">
          {{ c.name() }} {{ c.code() }}
        </option>
      </select>
    </label>

    <div class="tb-targets">
      <span class="tb-label">目标</span>
      <div class="tb-chips">
        <button
          v-for="c in targetList"
          :key="c.code()"
          type="button"
          class="tb-chip"
          :class="{ active: isSelected(c.code()) }"
          :title="`${c.name()}（${c.code()}）`"
          @click="toggleTarget(c.code())"
        >
          <span class="tb-dot" :style="{ backgroundColor: factionColor[c.faction] ?? '#888' }"></span>
          {{ c.name() }}
          <span class="tb-hp">{{ showHP([c.currentHP, c.tempHP]) }}/{{ c.maxHP() }}</span>
        </button>
      </div>
    </div>

    <div class="tb-row tb-row-wrap">
      <label class="tb-inline">
        威力
        <input v-model.number="power" type="number" min="0" class="tb-input tb-num" />
      </label>
      <label class="tb-inline">
        属性
        <select v-model="elemType" class="tb-select">
          <option v-for="t in damageTypeList" :key="t" :value="t">{{ t }}</option>
        </select>
      </label>
      <label class="tb-inline">
        类型
        <select v-model="psType" class="tb-select">
          <option value="物理">物理</option>
          <option value="特殊">特殊</option>
        </select>
      </label>
    </div>

    <div class="tb-row tb-row-wrap">
      <label class="tb-inline" title="招式基础环位（0 = 戏法，戏法不能升环）">
        基础环位
        <input
          type="number"
          min="0"
          max="12"
          class="tb-input tb-num"
          :value="baseRing"
          @input="setBaseRing(($event.target as HTMLInputElement).value)"
        />
      </label>
      <label class="tb-inline" title="本次施放环位（大于基础环位即临时升环，首次伤害默认威力 +10）">
        施放环位
        <input
          type="number"
          :min="baseRing"
          max="12"
          class="tb-input tb-num"
          :value="castRing"
          @input="setCastRing(($event.target as HTMLInputElement).value)"
        />
      </label>
      <span class="tb-inline">
        {{
          baseRing == 0
            ? '戏法不能升环'
            : castRing > baseRing
              ? `临时升环 +${castRing - baseRing}`
              : '按基础环位施放'
        }}
      </span>
    </div>

    <div v-if="(program.params ?? []).length > 0" class="tb-row tb-row-wrap">
      <label v-for="p in program.params" :key="p.key" class="tb-inline">
        {{ p.label || p.key }}
        <input
          v-if="p.type == 'number'"
          v-model.number="paramValues[p.key]"
          type="number"
          class="tb-input tb-num"
        />
        <input v-else-if="p.type == 'bool'" v-model="paramValues[p.key]" type="checkbox" />
        <input v-else v-model="paramValues[p.key]" type="text" class="tb-input" />
      </label>
    </div>

    <div class="tb-row">
      <label class="tb-inline">
        <input v-model="mapControl" type="checkbox" />
        控制地图
      </label>
      <button type="button" class="tb-run" @click="run">试算</button>
    </div>

    <div v-if="(program.functions ?? []).length > 0" class="tb-fn-test">
      <div class="tb-row tb-row-wrap">
        <span class="tb-label">函数测试</span>
        <select v-model="fnTestName" class="tb-select tb-fn-select">
          <option v-for="fn in program.functions" :key="fn.name" :value="fn.name">
            {{ fn.name }}({{ fn.params.join(', ') }})
          </option>
        </select>
        <div v-for="(p, i) in testFn?.params ?? []" :key="i" class="tb-inline">
          <select
            class="tb-select"
            :value="fnTestKinds[i] ?? 'auto'"
            :aria-label="`参数 ${p} 类型`"
            @change="setFnArgKind(i, ($event.target as HTMLSelectElement).value as FnArgKind)"
          >
            <option value="auto">自动</option>
            <option value="number">数字</option>
            <option value="bool">开关</option>
            <option value="string">文本</option>
            <option value="creature">生物</option>
          </select>
          <select
            v-if="fnTestKinds[i] == 'creature'"
            v-model="fnTestArgs[i]"
            class="tb-select"
            :aria-label="`参数 ${p} 生物`"
          >
            <option v-for="c in targetList" :key="c.code()" :value="c.code()">
              {{ c.name() }}（{{ c.code() }}）
            </option>
          </select>
          <label v-else-if="fnTestKinds[i] == 'bool'" class="tb-inline">
            <input
              type="checkbox"
              :checked="fnTestArgs[i] == 'true' || fnTestArgs[i] == '1'"
              @change="fnTestArgs[i] = ($event.target as HTMLInputElement).checked ? 'true' : 'false'"
            />
            {{ fnTestArgs[i] == 'true' || fnTestArgs[i] == '1' ? 'true' : 'false' }}
          </label>
          <input
            v-else
            v-model="fnTestArgs[i]"
            :type="fnTestKinds[i] == 'number' ? 'number' : 'text'"
            class="tb-input tb-fn-arg"
            :placeholder="p"
            :title="`参数 ${p}：数字 / true / false / caster / t / 角色代码或名字`"
          />
        </div>
        <button type="button" class="tb-run" @click="runFnTest">调用</button>
      </div>
      <p v-if="fnTestResult" class="tb-fn-result" :class="{ 'tb-fn-result--error': !fnTestOk }">
        {{ fnTestResult }}
      </p>
      <p v-if="fnTestLogs.length > 0" class="tb-hint">
        日志：{{ fnTestLogs.join(' | ') }}
      </p>
      <p v-if="!fnTestResult" class="tb-hint">参数可填数字、true/false、caster、t（首个已选目标）或角色代码/名字。</p>
    </div>

    <PlanView :plan="plan" />
  </section>
</template>

<style scoped>
.test-bench {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px;
  border: 1px solid var(--theme-border);
  border-radius: 8px;
  background: var(--theme-bg-soft);
}

.tb-title {
  margin: 0;
  font-size: 13px;
  font-weight: 500;
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.tb-hint {
  font-size: 11px;
  font-weight: 400;
  color: var(--theme-text-muted);
}

.tb-fn-test {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px;
  border: 1px dashed var(--theme-border);
  border-radius: 6px;
}

.tb-fn-select {
  flex: 0 1 auto;
  max-width: 14em;
}

.tb-fn-arg {
  width: 4.5em;
}

.tb-fn-result {
  margin: 0;
  font-size: 12px;
  font-family: var(--theme-mono, ui-monospace, SFMono-Regular, Consolas, monospace);
  color: var(--theme-text);
  word-break: break-all;
}

.tb-fn-result--error {
  color: var(--theme-error-text, #c62828);
}

.tb-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.tb-row-wrap {
  flex-wrap: wrap;
}

.tb-label {
  font-size: 12px;
  color: var(--theme-text-muted);
  white-space: nowrap;
}

.tb-inline {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: var(--theme-text-muted);
  white-space: nowrap;
}

.tb-select,
.tb-input {
  padding: 2px 6px;
  border: 1px solid var(--theme-border);
  border-radius: 5px;
  background: var(--theme-surface);
  color: var(--theme-text);
  font-size: 12px;
  line-height: 1.5;
  max-width: 100%;
}

.tb-row > .tb-select {
  flex: 1;
  min-width: 0;
}

.tb-num {
  width: 5em;
}

.tb-targets {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.tb-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.tb-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border: 1px solid var(--theme-border);
  border-radius: 999px;
  background: var(--theme-surface);
  color: var(--theme-text);
  font-size: 12px;
  cursor: pointer;
}

.tb-chip:hover {
  background: var(--theme-hover);
}

.tb-chip.active {
  border-color: var(--theme-accent);
  background: var(--theme-accent-soft);
}

.tb-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex: none;
}

.tb-hp {
  color: var(--theme-text-muted);
}

.tb-run {
  border: 1px solid var(--theme-accent);
  background: var(--theme-accent);
  color: #fff;
  border-radius: 6px;
  padding: 4px 14px;
  font-size: 13px;
  cursor: pointer;
}

.tb-run:hover {
  filter: brightness(1.08);
}
</style>
