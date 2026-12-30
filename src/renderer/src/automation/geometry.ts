/**
 * 范围几何：把「圆 / 锥 / 直线 / 矩形」转成与地图绘制一致的形状，
 * 并判断生物棋子占地是否与形状相交（复用 MapFields 的 areaDrawingIntersectsBounds）。
 */
import type { Creature } from '../model/Creature'
import type { MapDrawing } from '../model/GlobalMemory'
import { areaDrawingIntersectsBounds } from '../model/MapFields'

interface Bounds {
  left: number
  right: number
  top: number
  bottom: number
}

function footprintSize(creature: Creature): number {
  const size = creature.sizeAbility.size
  return size < 1 ? 0.5 : Math.max(1, Math.floor(size))
}

export function creatureTokenBounds(
  token: { x: number; y: number },
  creature: Creature
): Bounds {
  const half = footprintSize(creature) / 2
  return {
    left: token.x - half,
    right: token.x + half,
    top: token.y - half,
    bottom: token.y + half
  }
}

export function creatureInDrawing(
  token: { x: number; y: number },
  creature: Creature,
  drawing: MapDrawing
): boolean {
  return areaDrawingIntersectsBounds(drawing, creatureTokenBounds(token, creature))
}

function baseDrawing(type: MapDrawing['type'], points: { x: number; y: number }[], angle = 0): MapDrawing {
  return { type, color: '#ff7043', alpha: 0.3, points, width: 0, angle }
}

/** 圆形：中心 (x, y)，半径 r */
export function circleDrawing(x: number, y: number, radius: number): MapDrawing {
  const r = Math.max(0, radius)
  return baseDrawing('circle', [
    { x, y },
    { x: x + r, y }
  ])
}

/** 锥形：顶点 (x, y)，方向 dirDeg（度，0 = 向右，顺时针为正），长 length，总夹角 angleDeg（1–179，默认 45） */
export function coneDrawing(
  x: number,
  y: number,
  dirDeg: number,
  length: number,
  angleDeg = 45
): MapDrawing {
  const rad = (dirDeg * Math.PI) / 180
  const len = Math.max(0, length)
  const apex = { x, y }
  const baseCenter = { x: x + Math.cos(rad) * len, y: y + Math.sin(rad) * len }
  const angle = Number.isFinite(angleDeg) && angleDeg > 0 && angleDeg < 180 ? angleDeg : 45
  return baseDrawing('cone', [apex, baseCenter], angle)
}

/** 直线（矩形带）：起点 (x, y)，方向 dirDeg，长 length，宽 width（默认 1m，以中线对称） */
export function lineDrawing(
  x: number,
  y: number,
  dirDeg: number,
  length: number,
  width = 1
): MapDrawing {
  const rad = (dirDeg * Math.PI) / 180
  const dx = Math.cos(rad)
  const dy = Math.sin(rad)
  const nx = -dy
  const ny = dx
  const len = Math.max(0, length)
  const hw = Math.max(0, width) / 2
  const p0 = { x, y }
  const p1 = { x: x + dx * len, y: y + dy * len }
  return baseDrawing('polygon', [
    { x: p0.x + nx * hw, y: p0.y + ny * hw },
    { x: p1.x + nx * hw, y: p1.y + ny * hw },
    { x: p1.x - nx * hw, y: p1.y - ny * hw },
    { x: p0.x - nx * hw, y: p0.y - ny * hw }
  ])
}

/** 轴对齐矩形：对角坐标 (x1, y1) 与 (x2, y2) */
export function rectDrawing(x1: number, y1: number, x2: number, y2: number): MapDrawing {
  return baseDrawing('rectangle', [
    { x: x1, y: y1 },
    { x: x2, y: y2 }
  ])
}
