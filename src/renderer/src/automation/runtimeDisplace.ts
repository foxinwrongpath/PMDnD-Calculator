/**
 * 位移与棋子网格纯计算助手（从 runtime.ts 抽离）。
 */
import type { Creature } from '../model/Creature'
import { creatureTokenDistance } from '../model/CreatureDistance'

export interface TokenPos {
  code: string
  x: number
  y: number
  elevation?: number
}

export function getTokenElevation(token: { elevation?: number } | undefined): number {
  return Number(token?.elevation) || 0
}

/** 触及距离（米）：水平距离与高度差合成的 3D 距离 */
export function calcReachDistance(
  aToken: { x: number; y: number; elevation?: number },
  a: Creature,
  bToken: { x: number; y: number; elevation?: number },
  b: Creature
): number {
  const horizontal = creatureTokenDistance(aToken, a, bToken, b)
  const dz = getTokenElevation(aToken) - getTokenElevation(bToken)
  return Math.hypot(horizontal, dz)
}

export function getCreatureFootprint(c: Creature): number {
  const size = c.sizeAbility.size
  return size < 1 ? 0.5 : Math.max(1, Math.floor(size))
}

/** 与地图拖拽一致的网格吸附：1m 生物落在半格中心，2m 生物落在整数中心 */
export function snapCoordToGrid(fp: number, val: number): number {
  if (fp < 1) return Math.round((val - 0.25) * 2) / 2 + 0.25
  if (fp % 2 == 1) return Math.round(val - 0.5) + 0.5
  return Math.round(val)
}

/** 目标位置是否可站立：不与任何存活的其他生物棋子占地重叠 */
export function isPositionFree(
  creatures: Creature[],
  tokens: TokenPos[],
  x: number,
  y: number,
  fp: number,
  ignoreCode: string
): boolean {
  for (const c of creatures) {
    if (c.code() == ignoreCode || c.currentHP <= 0) continue
    const t = tokens.find((tok) => tok.code == c.code())
    if (!t) continue
    const ofp = getCreatureFootprint(c)
    if (Math.abs(x - t.x) < (fp + ofp) / 2 - 1e-6 && Math.abs(y - t.y) < (fp + ofp) / 2 - 1e-6) {
      return false
    }
  }
  return true
}
