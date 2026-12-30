import type { Creature } from '../../model/Creature'
import type { AssignOp, VarValue } from '../ir'
import type { DiffEntry, KernelEnv } from './types'
import { toBool, toNumber, toText } from '../values'

function clampNumber(v: number, lo: number | undefined, hi: number | undefined): number {
  let x = v
  if (lo !== undefined && isFinite(lo)) x = Math.max(lo, x)
  if (hi !== undefined && isFinite(hi)) x = Math.min(hi, x)
  return x
}

function ensureVars(creature: Creature): Record<string, VarValue> {
  if (!creature.vars || typeof creature.vars != 'object') creature.vars = {}
  return creature.vars
}

function varDefOf(env: KernelEnv, key: string) {
  return env.program.vars.find((v) => v.key == key)
}

function varStorage(env: KernelEnv, creature: Creature, key: string): Record<string, VarValue> {
  const def = varDefOf(env, key)
  const scope = def?.scope ?? 'caster'
  if (scope == 'battle') return env.world.battleVars
  if (scope == 'move') {
    if (!env.world.moveVars[env.moveKey]) env.world.moveVars[env.moveKey] = {}
    return env.world.moveVars[env.moveKey]
  }
  return ensureVars(creature)
}

/** 变量类型由声明里的 initial 推断：数字 / 开关 / 文本；读写都按该类型强制转换 */
type VarKind = 'number' | 'bool' | 'string'

function varKindOf(def: { initial?: VarValue } | undefined): VarKind {
  const init = def?.initial
  if (typeof init == 'boolean') return 'bool'
  if (typeof init == 'string') return 'string'
  return 'number'
}

function clampVarNumber(n: number, def?: { min?: number; max?: number }): number {
  return clampNumber(isFinite(n) ? n : 0, def?.min, def?.max)
}

function coerceVarValue(value: unknown, def: { initial?: VarValue; min?: number; max?: number } | undefined): VarValue {
  const kind = varKindOf(def)
  if (kind == 'bool') return toBool(value)
  if (kind == 'string') return toText(value)
  return clampVarNumber(toNumber(value), def)
}

export function getVarValue(env: KernelEnv, creature: Creature, key: string): VarValue {
  const def = varDefOf(env, key)
  const storage = varStorage(env, creature, key)
  const raw = storage[key]
  const value: VarValue = raw === undefined ? (def?.initial ?? 0) : raw
  return coerceVarValue(value, def)
}

export function setVarValue(
  env: KernelEnv,
  creature: Creature,
  key: string,
  op: AssignOp,
  value: unknown
): { before: VarValue; after: VarValue } {
  const def = varDefOf(env, key)
  const storage = varStorage(env, creature, key)
  const before = getVarValue(env, creature, key)
  const kind = varKindOf(def)
  let next: VarValue = before
  if (op == '=') {
    next = coerceVarValue(value, def)
  } else if (kind == 'string' && op == '+=') {
    next = toText(before) + toText(value)
  } else if (kind == 'bool') {
    const bn = toBool(before) ? 1 : 0
    const vn = toBool(value) ? 1 : 0
    let n = bn
    if (op == '+=') n = bn + vn
    else if (op == '-=') n = bn - vn
    else if (op == '*=') n = bn * vn
    next = n !== 0
  } else {
    const b = toNumber(before)
    const v = toNumber(value)
    let n = b
    if (op == '+=') n = b + v
    else if (op == '-=') n = b - v
    else if (op == '*=') n = b * v
    next = clampVarNumber(n, def)
  }
  if (next === before && storage[key] !== undefined) {
    return { before, after: next }
  }
  storage[key] = next
  if (next !== before) {
    const scope = def?.scope ?? 'caster'
    const kind: DiffEntry['kind'] = scope == 'battle' ? 'battleVar' : scope == 'move' ? 'moveVar' : 'var'
    env.hooks.diff({
      kind,
      code: scope == 'battle' || scope == 'move' ? undefined : creature.code(),
      owner: scope == 'battle' ? '战斗' : scope == 'move' ? '招式' : creature.name(),
      label: def?.label || key,
      before: String(before),
      after: String(next),
      reason: '变量变化'
    })
  }
  return { before, after: next }
}
