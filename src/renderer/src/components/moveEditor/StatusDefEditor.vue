<script setup lang="ts">
import { damageTypeList } from '@renderer/model/DataType'
import { defaultStatusDef, isBuiltinStatusName } from '@renderer/automation/customStatus'
import type { MoveProgram, StatusDef } from '@renderer/automation/ir'

const program = defineModel<MoveProgram>({ required: true })

const ABILITY_NAMES = ['力量', '敏捷', '体质', '智力', '感知', '魅力'] as const

const STATUS_ATTR_ITEMS: { key: 'hp' | 'patk' | 'pdef' | 'satk' | 'sdef' | 'spd' | 'pp'; label: string }[] = [
  { key: 'hp', label: 'HP' },
  { key: 'patk', label: '物攻' },
  { key: 'pdef', label: '物防' },
  { key: 'satk', label: '特攻' },
  { key: 'sdef', label: '特防' },
  { key: 'spd', label: '速度' },
  { key: 'pp', label: 'PP' }
]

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

function setStatusBoolFlag(
  s: StatusDef,
  key: 'cannotMove' | 'autoCrit' | 'noOpportunity' | 'cannotConcentrate' | 'noHeal',
  on: boolean
): void {
  if (on) s[key] = true
  else delete s[key]
}

function listToText(list: string[] | undefined): string {
  return Array.isArray(list) ? list.join(', ') : ''
}

function setStatusListField(s: StatusDef, key: 'tags' | 'lockStats', raw: string): void {
  const items = raw
    .split(/[,，;；]+/)
    .map((x) => x.trim())
    .filter(Boolean)
  if (items.length > 0) s[key] = [...new Set(items)]
  else delete s[key]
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
</script>

<template>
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
        <summary>更多修正（属性%、抗性、优劣势、行动、上限、互斥、标签与状态标志）</summary>
        <div class="de-row">
          <label
            v-for="it in STATUS_ATTR_ITEMS"
            :key="it.key"
            class="de-inline"
            :title="`状态带来的${it.label}百分比修正（如 -20 = -20%）`"
          >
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
            防御锁定
          </label>
          <label class="de-inline" title="状态生效期间无法主动移动">
            <input
              type="checkbox"
              :checked="Boolean(s.cannotMove)"
              @change="setStatusBoolFlag(s, 'cannotMove', ($event.target as HTMLInputElement).checked)"
            />
            无法移动
          </label>
          <label class="de-inline" title="状态生效期间受击自动暴击">
            <input
              type="checkbox"
              :checked="Boolean(s.autoCrit)"
              @change="setStatusBoolFlag(s, 'autoCrit', ($event.target as HTMLInputElement).checked)"
            />
            受击自动暴击
          </label>
          <label class="de-inline" title="状态生效期间移动不招致借机攻击">
            <input
              type="checkbox"
              :checked="Boolean(s.noOpportunity)"
              @change="setStatusBoolFlag(s, 'noOpportunity', ($event.target as HTMLInputElement).checked)"
            />
            免借机
          </label>
          <label class="de-inline" title="状态生效期间无法进入专注">
            <input
              type="checkbox"
              :checked="Boolean(s.cannotConcentrate)"
              @change="setStatusBoolFlag(s, 'cannotConcentrate', ($event.target as HTMLInputElement).checked)"
            />
            无法专注
          </label>
          <label class="de-inline" title="状态生效期间禁止回复 HP">
            <input
              type="checkbox"
              :checked="Boolean(s.noHeal)"
              @change="setStatusBoolFlag(s, 'noHeal', ($event.target as HTMLInputElement).checked)"
            />
            禁疗
          </label>
        </div>
        <div class="de-row">
          <label class="de-inline de-grow" title="状态标签，逗号分隔，如：诅咒, 负面">
            状态标签
            <input
              type="text"
              class="me-input de-str de-grow"
              :value="listToText(s.tags)"
              placeholder="诅咒, 负面"
              @change="setStatusListField(s, 'tags', ($event.target as HTMLInputElement).value)"
            />
          </label>
          <label class="de-inline de-grow" title="锁定不可被降低的能力变化等级，逗号分隔，如：物攻, 物防">
            锁定属性
            <input
              type="text"
              class="me-input de-str de-grow"
              :value="listToText(s.lockStats)"
              placeholder="物攻, 物防"
              @change="setStatusListField(s, 'lockStats', ($event.target as HTMLInputElement).value)"
            />
          </label>
        </div>
      </details>
    </div>
    <button type="button" class="de-add" @click="addStatus">+ 添加自定义状态</button>
  </section>
</template>

<style scoped src="./declEditor.css"></style>
