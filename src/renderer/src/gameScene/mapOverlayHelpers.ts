/**
 * 战术地图轻量辅助函数（纯函数，便于单测与 GameScene 复用）：
 * - 移动线段按剩余移动力精确切分（超出部分标红）
 * - 拖拽离开敌方 1.5m 触及范围的借机攻击提示检测
 * - 高度层与全局环境角标文本格式化
 * - 招式瞄准几何形状构建
 */
import type { AimSpec } from '../automation/ir'
import { circleDrawing, coneDrawing, lineDrawing, rectDrawing } from '../automation/geometry'
import { isEnemyOf } from '../automation/targeting'
import type { Creature } from '../model/Creature'
import { creatureTokenDistance } from '../model/CreatureDistance'
import type { EnvMemory, MapDrawing } from '../model/GlobalMemory'

export interface GridPoint {
  x: number
  y: number
}

export interface SplitSegmentResult {
  reachableEnd: GridPoint
  excessStart: GridPoint | null
  excessEnd: GridPoint | null
  dist: number
  exceeded: boolean
}

/** 按剩余移动力 maxDist 切分线段 start → end；超出部分返回 excessStart → excessEnd */
export function splitSegmentAtDistance(
  start: GridPoint,
  end: GridPoint,
  maxDist: number
): SplitSegmentResult {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const dist = Math.hypot(dx, dy)
  const allowed = Math.max(0, maxDist)
  if (dist <= allowed + 1e-6) {
    return {
      reachableEnd: { x: end.x, y: end.y },
      excessStart: null,
      excessEnd: null,
      dist,
      exceeded: false
    }
  }
  const t = dist > 0 ? Math.max(0, Math.min(1, allowed / dist)) : 0
  const mid = { x: start.x + dx * t, y: start.y + dy * t }
  return {
    reachableEnd: mid,
    excessStart: mid,
    excessEnd: { x: end.x, y: end.y },
    dist,
    exceeded: true
  }
}

export interface TokenWithElevation extends GridPoint {
  code: string
  elevation?: number
}

function tokenDistance3D(
  aPos: GridPoint,
  aElev: number,
  aCreature: Creature,
  bPos: GridPoint,
  bElev: number,
  bCreature: Creature
): number {
  const horiz = creatureTokenDistance(aPos, aCreature, bPos, bCreature)
  return Math.hypot(horiz, aElev - bElev)
}

/** 检测从 startPos 移动到 endPos 时，离开了哪些未消耗借机标记的存活敌方触及范围（默认 1.5m） */
export function findOpportunityLeavingCreatures(
  moverCode: string,
  mover: Creature,
  startPos: GridPoint,
  endPos: GridPoint,
  tokens: TokenWithElevation[],
  creatures: Creature[],
  reach = 1.5
): Creature[] {
  const moverToken = tokens.find((t) => t.code == moverCode)
  const moverElev = moverToken?.elevation ?? 0
  const result: Creature[] = []
  for (const t of tokens) {
    if (t.code == moverCode) continue
    const enemy = creatures.find((c) => c.code() == t.code)
    if (!enemy || enemy.currentHP <= 0) continue
    if (!isEnemyOf(mover, enemy)) continue
    if (enemy.opportunityMark) continue
    const eElev = t.elevation ?? 0
    const before = tokenDistance3D(startPos, moverElev, mover, t, eElev, enemy)
    const after = tokenDistance3D(endPos, moverElev, mover, t, eElev, enemy)
    if (before <= reach + 1e-6 && after > reach + 1e-6) {
      result.push(enemy)
    }
  }
  return result
}

/** 计算从 origin 指向 target 的方向角（度，0 = 向右，顺时针为正） */
export function calcAimAngleDeg(origin: GridPoint, target: GridPoint): number {
  let deg = (Math.atan2(target.y - origin.y, target.x - origin.x) * 180) / Math.PI
  if (deg < 0) deg += 360
  return Math.round(deg * 100) / 100
}

/** 根据 AimSpec 与鼠标/已确认位置生成统一的 MapDrawing 几何形状 */
export function buildAimDrawing(
  aim: AimSpec,
  casterPos: GridPoint,
  targetPos: GridPoint | null,
  explicitDirDeg?: number | null,
  explicitLength?: number | null
): MapDrawing | null {
  const dir =
    explicitDirDeg !== undefined && explicitDirDeg !== null
      ? explicitDirDeg
      : targetPos
        ? calcAimAngleDeg(casterPos, targetPos)
        : 0
  const distToTarget = targetPos
    ? Math.hypot(targetPos.x - casterPos.x, targetPos.y - casterPos.y)
    : 0
  const len =
    explicitLength !== undefined && explicitLength !== null && explicitLength > 0
      ? explicitLength
      : aim.range && aim.range > 0
        ? aim.range
        : Math.max(1, distToTarget)

  if (aim.shape == 'circle') {
    const center = aim.centered ? casterPos : (targetPos ?? casterPos)
    const r = aim.range && aim.range > 0 ? aim.range : 3
    return circleDrawing(center.x, center.y, r)
  }
  if (aim.shape == 'cone') {
    return coneDrawing(casterPos.x, casterPos.y, dir, len, aim.angle ?? 45)
  }
  if (aim.shape == 'line' || aim.shape == 'dash') {
    return lineDrawing(casterPos.x, casterPos.y, dir, len, aim.width ?? 1)
  }
  if (aim.shape == 'rect') {
    if (aim.centered) {
      const halfW = (aim.width ?? aim.range ?? 3) / 2
      const halfH = (aim.range ?? aim.width ?? 3) / 2
      return rectDrawing(casterPos.x - halfW, casterPos.y - halfH, casterPos.x + halfW, casterPos.y + halfH)
    }
    const end = targetPos ?? { x: casterPos.x + len, y: casterPos.y + (aim.width ?? 3) }
    return rectDrawing(casterPos.x, casterPos.y, end.x, end.y)
  }
  return null
}

/** 格式化高度角标（地面 0 返回空串） */
export function formatElevationBadge(elevation?: number): string {
  const e = Number(elevation ?? 0)
  if (!Number.isFinite(e) || Math.abs(e) < 0.01) return ''
  const rounded = Math.round(e * 10) / 10
  return rounded > 0 ? `H+${rounded}m` : `H${rounded}m`
}

/** 格式化全局环境状态（天气 / 场地 / 地表）供地图角标截图展示 */
export function formatEnvSummary(env: Pick<EnvMemory, 'weatherLayers' | 'fieldLayers' | 'surfaceLayers'>): string[] {
  const parts: string[] = []
  const pushLayers = (rec: Record<string, number> | undefined): void => {
    if (!rec) return
    for (const [k, v] of Object.entries(rec)) {
      if (v > 0) parts.push(`${k} ${v}`)
    }
  }
  pushLayers(env.weatherLayers)
  pushLayers(env.fieldLayers)
  pushLayers(env.surfaceLayers)
  return parts
}
