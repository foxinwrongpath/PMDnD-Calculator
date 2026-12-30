/**
 * 阵营判定与目标规则自动选择（从 runtime.ts 拆分出来的纯函数模块）。
 */
import type { Creature } from '../model/Creature'
import { creatureTokenDistance } from '../model/CreatureDistance'
import type { TargetSpec } from './ir'

const PLAYER_SIDE = new Set(['玩家', '友方'])

export function isAllyOf(a: Creature, b: Creature): boolean {
  if (a.faction == '敌方' && b.faction == '敌方') return true
  return PLAYER_SIDE.has(a.faction) && PLAYER_SIDE.has(b.faction)
}

export function isEnemyOf(a: Creature, b: Creature): boolean {
  return (
    (a.faction == '敌方' && PLAYER_SIDE.has(b.faction)) ||
    (PLAYER_SIDE.has(a.faction) && b.faction == '敌方')
  )
}

export interface ResolvedTargets {
  codes: string[]
  note: string
}

/**
 * 按招式声明的目标规则自动选目标。
 * - manual：返回 null（不改动当前选择）
 * - inRange：需要地图控制开启且双方都有棋子；否则退化为按阵营选择，并在 note 中说明
 */
export function resolveAutoTargets(
  spec: TargetSpec,
  caster: Creature,
  creatures: Creature[],
  tokens: { code: string; x: number; y: number }[],
  mapControl: boolean
): ResolvedTargets | null {
  if (spec.mode == 'manual') return null
  if (spec.mode == 'self') return { codes: [caster.code()], note: '目标：自身' }
  if (spec.mode == 'allEnemies') {
    return {
      codes: creatures.filter((c) => isEnemyOf(caster, c)).map((c) => c.code()),
      note: '目标：施法者的全部敌方'
    }
  }
  if (spec.mode == 'allAllies') {
    return {
      codes: creatures.filter((c) => isAllyOf(caster, c)).map((c) => c.code()),
      note: '目标：施法者一侧全体（含自身）'
    }
  }
  if (spec.mode == 'all') {
    return { codes: creatures.map((c) => c.code()), note: '目标：场上全部生物' }
  }
  // inRange
  const fallback = (why: string): ResolvedTargets => {
    let list: Creature[]
    if (spec.side == 'enemy') list = creatures.filter((c) => isEnemyOf(caster, c))
    else if (spec.side == 'ally') list = creatures.filter((c) => isAllyOf(caster, c))
    else list = creatures.filter((c) => c.code() != caster.code())
    return { codes: list.map((c) => c.code()), note: `${why}，已按阵营选择` }
  }
  if (!mapControl) return fallback('未开启地图控制')
  const casterToken = tokens.find((t) => t.code == caster.code())
  if (!casterToken) return fallback('施法者不在地图上')
  const inRange = creatures.filter((c) => {
    if (c.code() == caster.code()) return spec.side == 'ally'
    if (spec.side == 'enemy' && !isEnemyOf(caster, c)) return false
    if (spec.side == 'ally' && !isAllyOf(caster, c)) return false
    const t = tokens.find((x) => x.code == c.code())
    if (!t) return false
    return creatureTokenDistance(casterToken, caster, t, c) <= spec.range + 1e-6
  })
  const sideText = spec.side == 'enemy' ? '敌方' : spec.side == 'ally' ? '友方' : '任意'
  return {
    codes: inRange.map((c) => c.code()),
    note: `目标：${spec.range}m 内的${sideText}（${inRange.length} 个）`
  }
}
