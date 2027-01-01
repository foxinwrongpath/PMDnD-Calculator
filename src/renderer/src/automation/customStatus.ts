/**
 * 自定义状态：把招式包（MoveProgram.statuses）里的状态定义注册进全局状态目录（StatusList），
 * 使 kernelStatus / StatusManager.refreshList / grandStatus 等现有逻辑可以直接使用。
 * 不能覆盖内置状态（同名则跳过）。
 */
import { ref } from 'vue'
import { Ability, Attribute, BattleAbility, ElemType, MovePower, Status } from '../model/DataType'
import { StatusList } from '../model/Status'
import type { Creature } from '../model/Creature'
import type { MoveProgram, StatusDef } from './ir'

/** 每注册一个新状态就自增，供 UI 的 computed 刷新状态下拉列表 */
export const statusRegistryVersion = ref(0)

/** 模块加载时的状态名快照 = 规则内置状态（自定义状态在之后才注册） */
const BUILTIN_STATUS_NAMES = new Set(StatusList.map((s) => s.name))

export function isBuiltinStatusName(name: string): boolean {
  return BUILTIN_STATUS_NAMES.has(name)
}

export function defaultStatusDef(name = '新状态'): StatusDef {
  return {
    name,
    accumulate: true,
    stack: 20,
    lossOnTurn: 1,
    lossOnHit: 0,
    lossOnHeal: 0,
    grandMdf: 0,
    onAttackMdf: 0,
    underAttackMdf: 0
  }
}

const ABILITY_KEYS: (keyof Ability)[] = ['str', 'dex', 'con', 'int', 'wis', 'cha']
const ABILITY_NAMES = ['力量', '敏捷', '体质', '智力', '感知', '魅力']

function setAbilityValue(ability: Ability, name: string, value: number): void {
  const idx = ABILITY_NAMES.indexOf(name)
  if (idx < 0) return
  const v = Number(value) || 0
  ;(ability as unknown as Record<string, number>)[ABILITY_KEYS[idx]] = v
}

export function buildStatusFromDef(def: StatusDef): Status {
  const power = def.damageOnTurn ? Math.max(0, Math.floor(Number(def.damageOnTurn.power) || 0)) : 0
  const heal = Math.max(0, Math.floor(Number(def.healOnTurn) || 0))
  const damageOnTurn: MovePower[] = []
  if (power > 0) {
    damageOnTurn.push(
      new MovePower(
        0,
        power,
        def.damageOnTurn?.elemType || '无属性',
        '特殊',
        '无性相',
        true,
        `（${def.name}）`
      )
    )
  }
  if (heal > 0) {
    damageOnTurn.push(new MovePower(damageOnTurn.length, heal, '治疗', '', '', true, `（${def.name}）`))
  }
  const attrMap = def.attributeMdf ?? {}
  const attributeMdf = new Attribute(
    Number(attrMap.hp) || 0,
    Number(attrMap.patk) || 0,
    Number(attrMap.pdef) || 0,
    Number(attrMap.satk) || 0,
    Number(attrMap.sdef) || 0,
    Number(attrMap.spd) || 0,
    Number(attrMap.pp) || 0
  )
  const typeMdf = new ElemType()
  for (const key of Object.keys(def.typeMdf ?? {})) {
    const idx = ElemType.nameList.indexOf(key)
    if (idx >= 0) typeMdf.value[idx] = Number(def.typeMdf?.[key]) || 0
  }
  const abilityCheckMdf = new Ability()
  for (const key of Object.keys(def.abilityCheckMdf ?? {})) {
    setAbilityValue(abilityCheckMdf, key, Number(def.abilityCheckMdf?.[key]) || 0)
  }
  const abilitySaveMdf = new Ability()
  for (const key of Object.keys(def.abilitySaveMdf ?? {})) {
    setAbilityValue(abilitySaveMdf, key, Number(def.abilitySaveMdf?.[key]) || 0)
  }
  const built = new Status(
    Boolean(def.accumulate),
    String(def.name),
    Math.max(0, Math.floor(Number(def.stack) || 0)),
    '',
    '',
    0,
    '',
    '',
    Number(def.grandMdf) || 0,
    typeMdf,
    Math.max(0, Math.floor(Number(def.lossOnTurn) || 0)),
    Math.max(0, Math.floor(Number(def.lossOnHit) || 0)),
    Math.max(0, Math.floor(Number(def.lossOnHeal) || 0)),
    attributeMdf,
    new Ability(),
    new BattleAbility(),
    new Ability(),
    abilityCheckMdf,
    abilitySaveMdf,
    Number(def.onAttackMdf) || 0,
    Number(def.underAttackMdf) || 0,
    Number(def.actionMdf) || 0,
    Number(def.bonusActionMdf) || 0,
    Number(def.reactionMdf) || 0,
    Number(def.movMdf) || 0,
    false,
    damageOnTurn,
    0,
    Boolean(def.cannotMove),
    Boolean(def.autoCrit),
    Boolean(def.lockDefense)
  )
  if (Array.isArray(def.tags) && def.tags.length > 0) {
    built.tags = def.tags.map((t) => String(t).trim()).filter(Boolean)
  }
  if (def.noOpportunity) built.noOpportunity = true
  if (Array.isArray(def.lockStats) && def.lockStats.length > 0) {
    built.lockStats = def.lockStats.map((s) => String(s).trim()).filter(Boolean)
  }
  if (def.cannotConcentrate) built.cannotConcentrate = true
  if (def.noHeal) built.noHeal = true
  if (def.incomingDamageMod !== undefined && isFinite(Number(def.incomingDamageMod))) {
    built.incomingDamageMod = Number(def.incomingDamageMod)
  }
  if (def.movMdfPerStack !== undefined && isFinite(Number(def.movMdfPerStack))) {
    built.movMdfPerStack = Number(def.movMdfPerStack)
  }
  return built
}

export function isStatusNameTaken(name: string): boolean {
  return StatusList.some((s) => s.name == name)
}

/** 注册单个自定义状态；已存在同名（内置或已注册）时返回 false */
export function registerCustomStatus(def: StatusDef): boolean {
  if (!def || typeof def.name != 'string' || def.name.length == 0) return false
  if (isStatusNameTaken(def.name)) return false
  try {
    StatusList.push(buildStatusFromDef(def))
    statusRegistryVersion.value += 1
    return true
  } catch {
    return false
  }
}

export function registerProgramStatuses(program: MoveProgram | null | undefined): void {
  if (!program) return
  for (const def of program.statuses ?? []) registerCustomStatus(def)
}

export function registerStatusesFromCreatures(creatures: Creature[]): void {
  for (const c of creatures) {
    for (const move of c.moves ?? []) {
      registerProgramStatuses(move.auto)
    }
  }
}
