<script setup lang="ts">
import { computed, ref } from 'vue'
import { damageTypeList } from '@renderer/model/DataType'
import { defaultStatusDef, isBuiltinStatusName } from '@renderer/automation/customStatus'
import {
  importSharedIntoProgram,
  sharedFunctions,
  upsertSharedFromCustomFn
} from '@renderer/automation/functionLibrary'
import type { CustomFn, MoveMeta, MoveProgram, ParamDef, StatusDef, TargetSpec, VarDef } from '@renderer/automation/ir'
import ScriptCodeEditor from '@renderer/components/moveEditor/ScriptCodeEditor.vue'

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

const ABILITY_NAMES = ['力量', '敏捷', '体质', '智力', '感知', '魅力'] as const

const meta = computed<MoveMeta>(() => program.value.meta ?? {})
const target = computed<TargetSpec>(() => program.value.target)

function setMeta<K extends keyof MoveMeta>(key: K, value: MoveMeta[K] | undefined): void {
  if (!program.value.meta) program.value.meta = {}
  if (value === undefined) delete program.value.meta[key]
  else program.value.meta[key] = value
}

function setMetaNumber(key: 'power' | 'costPP' | 'ring' | 'cooldown' | 'maxCharge', raw: string): void {
  const n = Number(raw)
  const v = isFinite(n) ? Math.max(0, n) : 0
  setMeta(
    key,
    key == 'ring' ? Math.max(0, Math.min(12, Math.floor(v))) : key == 'cooldown' ? Math.floor(v) : v
  )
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

function addStatus(): void {
  if (!program.value.statuses) program.value.statuses = []
  const used = new Set(program.value.statuses.map((s) => s.name))
  let name = '新状态'
  let n = 2
  while (used.has(name) || isBuiltinStatusName(name)) {
    name = `新状态${n}`
    n += 1
  }
  program.value.statuses.push(defaultStatusDef(name))
}

function removeStatus(idx: number): void {
  if (!program.value.statuses) return
  program.value.statuses.splice(idx, 1)
  if (program.value.statuses.length == 0) delete program.value.statuses
}

function setStatusDamage(s: StatusDef, raw: string): void {
  const power = Math.max(0, Math.floor(Number(raw) || 0))
  if (power <= 0) {
    delete s.damageOnTurn
    return
  }
  s.damageOnTurn = { power, elemType: s.damageOnTurn?.elemType ?? '无属性' }
}

function setStatusDamageElem(s: StatusDef, elem: string): void {
  if (!s.damageOnTurn) return
  s.damageOnTurn.elemType = elem
}

function setStatusHeal(s: StatusDef, raw: string): void {
  const n = Math.max(0, Math.floor(Number(raw) || 0))
  if (n <= 0) delete s.healOnTurn
  else s.healOnTurn = n
}

const STATUS_ATTR_ITEMS: { key: 'hp' | 'patk' | 'pdef' | 'satk' | 'sdef' | 'spd' | 'pp'; label: string }[] = [
  { key: 'hp', label: 'HP' },
  { key: 'patk', label: '物攻' },
  { key: 'pdef', label: '物防' },
  { key: 'satk', label: '特攻' },
  { key: 'sdef', label: '特防' },
  { key: 'spd', label: '速度' },
  { key: 'pp', label: 'PP' }
]

function setStatusAttr(
  s: StatusDef,
  key: 'hp' | 'patk' | 'pdef' | 'satk' | 'sdef' | 'spd' | 'pp',
  raw: string
): void {
  const text = raw.trim()
  if (text === '') {
    if (s.attributeMdf) {
      delete s.attributeMdf[key]
      if (Object.keys(s.attributeMdf).length == 0) delete s.attributeMdf
    }
    return
  }
  const n = Number(text)
  if (!isFinite(n)) return
  if (!s.attributeMdf) s.attributeMdf = {}
  s.attributeMdf[key] = n
}

function setStatusActionField(
  s: StatusDef,
  key: 'actionMdf' | 'bonusActionMdf' | 'reactionMdf' | 'movMdf',
  raw: string
): void {
  const n = Number(raw)
  if (isFinite(n)) s[key] = n
}

function setStatusMaxStack(s: StatusDef, raw: string): void {
  const text = raw.trim()
  if (text === '') {
    delete s.maxStack
    return
  }
  const n = Math.max(0, Math.floor(Number(text)))
  if (isFinite(n)) s.maxStack = n
}

function setStatusLockDefense(s: StatusDef, on: boolean): void {
  if (on) s.lockDefense = true
  else delete s.lockDefense
}

function setStatusOpposite(s: StatusDef, raw: string): void {
  const text = raw.trim()
  if (text === '') delete s.opposite
  else s.opposite = text
}

function mapToText(map: Record<string, number> | undefined): string {
  if (!map) return ''
  return Object.keys(map)
    .map((k) => `${k}=${map[k]}`)
    .join(', ')
}

function parseMapText(raw: string): Record<string, number> | undefined {
  const out: Record<string, number> = {}
  for (const part of raw.split(/[,，;；]+/)) {
    const m = /^\s*([^=:：]+?)\s*[=:：]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(part)
    if (m && m[1]) out[m[1].trim()] = Number(m[2])
  }
  return Object.keys(out).length > 0 ? out : undefined
}

function setStatusTypeMdf(s: StatusDef, raw: string): void {
  const parsed = parseMapText(raw)
  if (parsed) s.typeMdf = parsed
  else delete s.typeMdf
}

function setStatusAbilityMap(s: StatusDef, field: 'abilitySaveMdf' | 'abilityCheckMdf', raw: string): void {
  const parsed = parseMapText(raw)
  const valid: Record<string, number> = {}
  for (const name of ABILITY_NAMES) {
    if (parsed && parsed[name] !== undefined) valid[name] = parsed[name]
  }
  if (Object.keys(valid).length > 0) s[field] = valid
  else delete s[field]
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
            @change="setMeta('chargeAt', ($event.target as HTMLSelectElement).value)"
          >
            <option value="">不自动恢复</option>
            <option value="每短休">每短休</option>
            <option value="每长休">每长休</option>
          </select>
        </label>
      </div>
    </section>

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

    <section class="de-section">
      <h3 class="de-title">自定义状态<span class="de-hint">保存/施放时注册；不可与内置状态同名</span></h3>
      <div v-for="(s, i) in program.statuses ?? []" :key="i" class="de-status">
        <div class="de-row">
          <input v-model="s.name" class="me-input de-key" placeholder="状态名" />
          <label class="de-check">
            <input v-model="s.accumulate" type="checkbox" />
            累积型
          </label>
          <label class="de-inline">
            默认层数
            <input
              type="number"
              min="0"
              class="me-input de-num"
              :value="s.stack"
              @input="s.stack = Math.max(0, Number(($event.target as HTMLInputElement).value) || 0)"
            />
          </label>
          <label class="de-inline">
            每回合衰减
            <input
              type="number"
              min="0"
              class="me-input de-num"
              :value="s.lossOnTurn"
              @input="s.lossOnTurn = Math.max(0, Number(($event.target as HTMLInputElement).value) || 0)"
            />
          </label>
          <button type="button" class="de-del" title="删除状态" @click="removeStatus(i)">✕</button>
        </div>
        <div class="de-row">
          <label class="de-inline">
            每回合伤害
            <input
              type="number"
              min="0"
              class="me-input de-num"
              :value="s.damageOnTurn?.power ?? 0"
              @input="setStatusDamage(s, ($event.target as HTMLInputElement).value)"
            />
          </label>
          <select
            class="me-select"
            :value="s.damageOnTurn?.elemType ?? '无属性'"
            :disabled="!s.damageOnTurn"
            title="每回合伤害属性"
            @change="setStatusDamageElem(s, ($event.target as HTMLSelectElement).value)"
          >
            <option v-for="t in damageTypeList" :key="t" :value="t">{{ t }}</option>
          </select>
          <label class="de-inline" title="状态面板「结算已选」时每回合作为治疗条目回复的 HP（0 = 无）">
            每回合治疗
            <input
              type="number"
              min="0"
              class="me-input de-num"
              :value="s.healOnTurn ?? 0"
              @input="setStatusHeal(s, ($event.target as HTMLInputElement).value)"
            />
          </label>
          <label class="de-inline">
            减伤
            <input
              type="number"
              class="me-input de-num"
              :value="s.grandMdf"
              @input="s.grandMdf = Number(($event.target as HTMLInputElement).value) || 0"
            />
          </label>
          <label class="de-inline">
            攻击修正
            <input
              type="number"
              class="me-input de-num"
              :value="s.onAttackMdf"
              @input="s.onAttackMdf = Number(($event.target as HTMLInputElement).value) || 0"
            />
          </label>
          <label class="de-inline">
            受击修正
            <input
              type="number"
              class="me-input de-num"
              :value="s.underAttackMdf"
              @input="s.underAttackMdf = Number(($event.target as HTMLInputElement).value) || 0"
            />
          </label>
        </div>
        <p v-if="isBuiltinStatusName(s.name)" class="de-warn">与内置状态同名，不会生效（请改名）</p>
        <details class="de-status-more">
          <summary>更多修正（属性%、抗性、豁免/检定优劣势、行动、层数上限、互斥、防御锁定）</summary>
          <div class="de-row">
            <label v-for="it in STATUS_ATTR_ITEMS" :key="it.key" class="de-inline" :title="`状态带来的${it.label}百分比修正（如 -20 = -20%）`">
              {{ it.label }}
              <input
                type="number"
                class="me-input de-num de-num--xs"
                :value="s.attributeMdf?.[it.key] ?? ''"
                placeholder="0"
                @input="setStatusAttr(s, it.key, ($event.target as HTMLInputElement).value)"
              />
            </label>
          </div>
          <div class="de-row">
            <label class="de-inline de-grow" title="属性/性相抗性修正，格式：火=-0.5, 冰=0.5（负=抗性，正=易伤）">
              属性抗性
              <input
                type="text"
                class="me-input de-str de-grow"
                :value="mapToText(s.typeMdf)"
                placeholder="火=-0.5, 冰=0.5"
                @change="setStatusTypeMdf(s, ($event.target as HTMLInputElement).value)"
              />
            </label>
          </div>
          <div class="de-row">
            <label class="de-inline de-grow" title="各属性豁免的优劣势层数（正=优势，负=劣势），格式：体质=-1, 敏捷=2">
              豁免优劣势
              <input
                type="text"
                class="me-input de-str de-grow"
                :value="mapToText(s.abilitySaveMdf)"
                placeholder="体质=-1, 敏捷=2"
                @change="setStatusAbilityMap(s, 'abilitySaveMdf', ($event.target as HTMLInputElement).value)"
              />
            </label>
            <label class="de-inline de-grow" title="各属性检定的优劣势层数（正=优势，负=劣势），格式：力量=1">
              检定优劣势
              <input
                type="text"
                class="me-input de-str de-grow"
                :value="mapToText(s.abilityCheckMdf)"
                placeholder="力量=1"
                @change="setStatusAbilityMap(s, 'abilityCheckMdf', ($event.target as HTMLInputElement).value)"
              />
            </label>
          </div>
          <div class="de-row">
            <label class="de-inline">动作
              <input type="number" class="me-input de-num de-num--xs" :value="s.actionMdf ?? 0" @input="setStatusActionField(s, 'actionMdf', ($event.target as HTMLInputElement).value)" />
            </label>
            <label class="de-inline">附赠
              <input type="number" class="me-input de-num de-num--xs" :value="s.bonusActionMdf ?? 0" @input="setStatusActionField(s, 'bonusActionMdf', ($event.target as HTMLInputElement).value)" />
            </label>
            <label class="de-inline">反应
              <input type="number" class="me-input de-num de-num--xs" :value="s.reactionMdf ?? 0" @input="setStatusActionField(s, 'reactionMdf', ($event.target as HTMLInputElement).value)" />
            </label>
            <label class="de-inline">移动力
              <input type="number" class="me-input de-num de-num--xs" :value="s.movMdf ?? 0" @input="setStatusActionField(s, 'movMdf', ($event.target as HTMLInputElement).value)" />
            </label>
          </div>
          <div class="de-row">
            <label class="de-inline">层数上限
              <input type="number" min="0" class="me-input de-num de-num--xs" :value="s.maxStack ?? ''" placeholder="无" @input="setStatusMaxStack(s, ($event.target as HTMLInputElement).value)" />
            </label>
            <label class="de-inline">互斥状态
              <input type="text" class="me-input de-str" :value="s.opposite ?? ''" placeholder="无" title="获得本状态时按层数 1:1 抵消该状态的层数" @change="setStatusOpposite(s, ($event.target as HTMLInputElement).value)" />
            </label>
          </div>
          <div class="de-row">
            <label class="de-inline" title="状态生效期间，物防与特防无法被降低（负向 levelMod 与负向属性修正会被拦截/忽略；正向仍生效）">
              <input
                type="checkbox"
                :checked="Boolean(s.lockDefense)"
                @change="setStatusLockDefense(s, ($event.target as HTMLInputElement).checked)"
              />
              防御锁定（物防/特防无法被降低）
            </label>
          </div>
        </details>
      </div>
      <button type="button" class="de-add" @click="addStatus">+ 添加自定义状态</button>
    </section>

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
