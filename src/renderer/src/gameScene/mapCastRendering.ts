/**
 * 战术地图施法瞄准/范围预览 Canvas 绘制层。
 * 复用 automation/geometry.ts 与 mapOverlayHelpers.ts 支持圆/锥/直线/矩形/冲刺方向预览。
 */
import type { Creature } from '../model/Creature'
import type { MapDrawing, MapToken } from '../model/GlobalMemory'
import type { ZoneRecord } from '../model/memory/autoMemory'
import { coneTrianglePoints } from '../model/DrawingGeometry'
import { creatureInDrawing } from '../automation/geometry'
import { isAllyOf } from '../automation/targeting'
import type { MoveProgram } from '../automation/ir'
import { buildAimDrawing, calcAimAngleDeg } from './mapOverlayHelpers'

export interface MapZonesOverlayOptions {
  ctx: CanvasRenderingContext2D
  ox: number
  oy: number
  cs: number
  rs: number
  viewScale: number
  tokens: MapToken[]
  zones: ZoneRecord[]
}

/** 在战术地图上绘制活跃的持久区域 / 光环实体（半透明圆圈 + 名称/剩余回合标签） */
export function drawMapZones(opts: MapZonesOverlayOptions): void {
  const { ctx, ox, oy, cs, rs, viewScale, tokens, zones } = opts
  if (!zones || zones.length == 0) return
  const lw = Math.max(1.2, (2 * rs) / viewScale)
  const dash = [(6 * rs) / viewScale, (5 * rs) / viewScale]
  const fontSize = Math.max(10, Math.min(20, (12 * rs) / viewScale))
  for (const z of zones) {
    let gx = z.x ?? 0
    let gy = z.y ?? 0
    if (z.followCode) {
      const fTok = tokens.find((t) => t.code == z.followCode)
      if (!fTok) continue
      gx = fTok.x
      gy = fTok.y
    }
    const cx = ox + gx * cs
    const cy = oy + gy * cs
    const r = Math.max(0.35, Number(z.radius) || 0.5) * cs
    ctx.save()
    ctx.fillStyle = z.followCode ? 'rgba(56, 189, 248, 0.13)' : 'rgba(245, 158, 11, 0.15)'
    ctx.strokeStyle = z.followCode ? 'rgba(14, 165, 233, 0.85)' : 'rgba(245, 158, 11, 0.85)'
    ctx.lineWidth = lw
    ctx.setLineDash(dash)
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.setLineDash([])

    const parts = [z.name]
    if (z.remaining !== undefined && z.remaining > 0) parts.push(`${z.remaining}轮`)
    const label = parts.join(' · ')
    ctx.font = `600 ${fontSize}px sans-serif`
    const tw = ctx.measureText(label).width
    const padX = fontSize * 0.45
    const padY = fontSize * 0.25
    const lx = cx
    const ly = r >= cs * 0.8 ? cy - r + fontSize * 0.8 : cy
    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)'
    ctx.beginPath()
    ctx.roundRect(lx - tw / 2 - padX, ly - fontSize / 2 - padY, tw + padX * 2, fontSize + padY * 2, 4)
    ctx.fill()
    ctx.fillStyle = z.followCode ? '#bae6fd' : '#fde68a'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(label, lx, ly)
    ctx.restore()
  }
}

export interface MapCastOverlayOptions {
  ctx: CanvasRenderingContext2D
  ox: number
  oy: number
  cs: number
  rs: number
  viewScale: number
  tokens: MapToken[]
  creatures?: Creature[]
  casterCode: string
  moveRange?: string
  program: MoveProgram | null
  selectedTargetCodes: string[]
  hoverTokenCode: string | null
  hoverWorldPos: { x: number; y: number } | null
  aimDir?: number | null
  aimPoint?: { x: number; y: number } | null
  aimLength?: number | null
  state: 'idle' | 'aiming' | 'preview'
}

function parseMoveRangeMeters(text?: string): number | undefined {
  const raw = String(text ?? '').trim()
  if (!raw) return undefined
  const m = raw.match(/(\d+(?:\.\d+)?)\s*(?:m|米)/i)
  if (m) {
    const val = Number(m[1])
    if (isFinite(val) && val > 0) return val
  }
  if (raw.includes('触及') || raw.includes('近战')) return 1.5
  return undefined
}

function drawPreviewShape(
  ctx: CanvasRenderingContext2D,
  drawing: MapDrawing,
  ox: number,
  oy: number,
  cs: number,
  lw: number,
  dash: number[]
): void {
  ctx.save()
  ctx.fillStyle = 'rgba(124, 92, 230, 0.16)'
  ctx.strokeStyle = 'rgba(124, 92, 230, 0.85)'
  ctx.lineWidth = lw
  ctx.setLineDash(dash)
  ctx.beginPath()
  if (drawing.type == 'circle' && drawing.points.length >= 2) {
    const cx = ox + drawing.points[0].x * cs
    const cy = oy + drawing.points[0].y * cs
    const r =
      Math.hypot(drawing.points[1].x - drawing.points[0].x, drawing.points[1].y - drawing.points[0].y) * cs
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
  } else if (drawing.type == 'cone') {
    const tri = coneTrianglePoints(drawing)
    if (tri) {
      ctx.moveTo(ox + tri[0].x * cs, oy + tri[0].y * cs)
      ctx.lineTo(ox + tri[1].x * cs, oy + tri[1].y * cs)
      ctx.lineTo(ox + tri[2].x * cs, oy + tri[2].y * cs)
      ctx.closePath()
    }
  } else if (drawing.type == 'rectangle' && drawing.points.length >= 2) {
    const [p1, p2] = drawing.points
    const x = Math.min(p1.x, p2.x)
    const y = Math.min(p1.y, p2.y)
    ctx.rect(ox + x * cs, oy + y * cs, Math.abs(p2.x - p1.x) * cs, Math.abs(p2.y - p1.y) * cs)
  } else if (drawing.type == 'polygon' && drawing.points.length >= 3) {
    ctx.moveTo(ox + drawing.points[0].x * cs, oy + drawing.points[0].y * cs)
    for (let i = 1; i < drawing.points.length; i++) {
      ctx.lineTo(ox + drawing.points[i].x * cs, oy + drawing.points[i].y * cs)
    }
    ctx.closePath()
  }
  ctx.fill()
  ctx.stroke()
  ctx.setLineDash([])
  ctx.restore()
}

function drawDashArrow(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  lw: number
): void {
  const angle = Math.atan2(y2 - y1, x2 - x1)
  const head = Math.max(8, lw * 4.2)
  ctx.save()
  ctx.strokeStyle = '#7c5ce6'
  ctx.fillStyle = '#7c5ce6'
  ctx.lineWidth = lw * 1.15
  ctx.beginPath()
  ctx.moveTo(x1, y1)
  ctx.lineTo(x2, y2)
  ctx.stroke()

  ctx.beginPath()
  ctx.moveTo(x2, y2)
  ctx.lineTo(x2 - head * Math.cos(angle - Math.PI / 6), y2 - head * Math.sin(angle - Math.PI / 6))
  ctx.lineTo(x2 - head * Math.cos(angle + Math.PI / 6), y2 - head * Math.sin(angle + Math.PI / 6))
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

export function drawMapCastOverlay(opts: MapCastOverlayOptions): void {
  if (opts.state == 'idle') return
  const { ctx, ox, oy, cs, rs, viewScale, tokens } = opts
  const casterToken = tokens.find((t) => t.code == opts.casterCode)
  if (!casterToken) return

  const cx = ox + casterToken.x * cs
  const cy = oy + casterToken.y * cs
  const lw = Math.max(1.5, (2.5 * rs) / viewScale)
  const dash = [(8 * rs) / viewScale, (6 * rs) / viewScale]

  ctx.save()

  // 施法者紫色光环
  ctx.strokeStyle = '#7c5ce6'
  ctx.lineWidth = lw
  ctx.beginPath()
  ctx.arc(cx, cy, cs * 0.62, 0, Math.PI * 2)
  ctx.stroke()

  const aim = opts.program?.aim
  const spec = opts.program?.target
  const hoverGrid = opts.hoverWorldPos
    ? { x: (opts.hoverWorldPos.x - ox) / cs, y: (opts.hoverWorldPos.y - oy) / cs }
    : null
  const activeTargetGrid = opts.state == 'preview' && opts.aimPoint ? opts.aimPoint : hoverGrid

  // inRange 招式范围圆
  if (spec?.mode == 'inRange' && spec.range > 0) {
    const r = spec.range * cs
    ctx.fillStyle = 'rgba(124, 92, 230, 0.12)'
    ctx.strokeStyle = 'rgba(124, 92, 230, 0.72)'
    ctx.lineWidth = lw * 0.85
    ctx.setLineDash(dash)
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.setLineDash([])
  }

  // 声明式 AoE / 方向 / 冲刺预览形状（瞄准态与预览态都保留，方便截图）
  let previewDrawing: MapDrawing | null = null
  if (aim) {
    const dir =
      opts.state == 'preview' && opts.aimDir !== undefined && opts.aimDir !== null
        ? opts.aimDir
        : activeTargetGrid
          ? calcAimAngleDeg(casterToken, activeTargetGrid)
          : 0
    previewDrawing = buildAimDrawing(aim, casterToken, activeTargetGrid, dir, opts.aimLength)
    if (previewDrawing) {
      if (aim.shape == 'circle' && !aim.centered && aim.castRange && aim.castRange > 0) {
        ctx.save()
        ctx.strokeStyle = 'rgba(14, 165, 233, 0.5)'
        ctx.lineWidth = lw * 0.75
        ctx.setLineDash(dash)
        ctx.beginPath()
        ctx.arc(cx, cy, aim.castRange * cs, 0, Math.PI * 2)
        ctx.stroke()
        ctx.setLineDash([])
        ctx.restore()
      }
      drawPreviewShape(ctx, previewDrawing, ox, oy, cs, lw * 0.95, dash)
      if (aim.shape == 'circle' && !aim.centered && activeTargetGrid) {
        const tx = ox + activeTargetGrid.x * cs
        const ty = oy + activeTargetGrid.y * cs
        const distM = Math.hypot(activeTargetGrid.x - casterToken.x, activeTargetGrid.y - casterToken.y)
        const castRange =
          aim.castRange && aim.castRange > 0
            ? aim.castRange
            : parseMoveRangeMeters(opts.moveRange)
        const outOfRange = Boolean(castRange && castRange > 0 && distM > castRange + 1e-6)
        drawArrowWithLabel(
          ctx,
          cx,
          cy,
          tx,
          ty,
          outOfRange ? 'rgba(239, 68, 68, 0.92)' : 'rgba(14, 165, 233, 0.85)',
          lw * 0.85,
          rs,
          viewScale,
          outOfRange ? `${Math.round(distM * 10) / 10}m（超出）` : `${Math.round(distM * 10) / 10}m`,
          true
        )
      }
      if (aim.shape == 'dash') {
        const len = opts.aimLength && opts.aimLength > 0 ? opts.aimLength : aim.range ?? 6
        const rad = (dir * Math.PI) / 180
        const ex = ox + (casterToken.x + Math.cos(rad) * len) * cs
        const ey = oy + (casterToken.y + Math.sin(rad) * len) * cs
        drawDashArrow(ctx, cx, cy, ex, ey, lw)
      }
    }
  }

function drawArrowWithLabel(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  lw: number,
  rs: number,
  viewScale: number,
  label: string,
  dashed = true
): void {
  const distPx = Math.hypot(x2 - x1, y2 - y1)
  if (distPx < 4) return
  const angle = Math.atan2(y2 - y1, x2 - x1)
  const head = Math.max(8, lw * 4)
  ctx.save()
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = lw
  if (dashed) ctx.setLineDash([(9 * rs) / viewScale, (6 * rs) / viewScale])
  ctx.beginPath()
  ctx.moveTo(x1, y1)
  ctx.lineTo(x2, y2)
  ctx.stroke()
  ctx.setLineDash([])

  ctx.beginPath()
  ctx.moveTo(x2, y2)
  ctx.lineTo(x2 - head * Math.cos(angle - Math.PI / 6), y2 - head * Math.sin(angle - Math.PI / 6))
  ctx.lineTo(x2 - head * Math.cos(angle + Math.PI / 6), y2 - head * Math.sin(angle + Math.PI / 6))
  ctx.closePath()
  ctx.fill()

  if (label) {
    const fontSize = Math.max(10, Math.min(18, (12 * rs) / viewScale))
    const mx = (x1 + x2) / 2
    const my = (y1 + y2) / 2
    ctx.font = `600 ${fontSize}px sans-serif`
    const tw = ctx.measureText(label).width
    const padX = fontSize * 0.4
    const padY = fontSize * 0.2
    ctx.fillStyle = 'rgba(15, 23, 42, 0.82)'
    ctx.beginPath()
    ctx.roundRect(mx - tw / 2 - padX, my - fontSize / 2 - padY, tw + padX * 2, fontSize + padY * 2, 4)
    ctx.fill()
    ctx.fillStyle = '#f8fafc'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(label, mx, my)
  }
  ctx.restore()
}

  // 无 aim 声明时的普通瞄准箭头 + 距离标签
  if (opts.state == 'aiming' && !aim) {
    let tx: number | null = null
    let ty: number | null = null
    if (opts.hoverTokenCode) {
      const ht = tokens.find((t) => t.code == opts.hoverTokenCode)
      if (ht) {
        tx = ox + ht.x * cs
        ty = oy + ht.y * cs
      }
    } else if (opts.hoverWorldPos) {
      tx = opts.hoverWorldPos.x
      ty = opts.hoverWorldPos.y
    }
    if (tx !== null && ty !== null) {
      const distM = Math.hypot((tx - ox) / cs - casterToken.x, (ty - oy) / cs - casterToken.y)
      const distLabel = `${Math.round(distM * 10) / 10}m`
      const maxRange =
        spec?.mode == 'inRange' && spec.range > 0
          ? spec.range
          : parseMoveRangeMeters(opts.moveRange)
      const outOfRange = maxRange !== undefined && distM > maxRange + 1e-6
      const color = outOfRange ? 'rgba(239, 68, 68, 0.92)' : 'rgba(56, 189, 248, 0.9)'
      drawArrowWithLabel(
        ctx,
        cx,
        cy,
        tx,
        ty,
        color,
        lw * 0.95,
        rs,
        viewScale,
        outOfRange ? `${distLabel}（超出）` : distLabel,
        true
      )
    }
  }

  // 悬停/已选中/范围内目标高亮环（区分敌我）
  const highlightCodes = new Set<string>(opts.selectedTargetCodes)
  if (opts.state == 'aiming' && opts.hoverTokenCode && !aim) highlightCodes.add(opts.hoverTokenCode)
  const casterCreature = opts.creatures?.find((c) => c.code() == opts.casterCode) ?? null
  if (previewDrawing && opts.creatures) {
    for (const t of tokens) {
      if (t.code == opts.casterCode) continue
      const c = opts.creatures.find((x) => x.code() == t.code)
      if (!c || c.currentHP <= 0) continue
      if (creatureInDrawing(t, c, previewDrawing)) {
        highlightCodes.add(t.code)
      }
    }
  }

  for (const code of highlightCodes) {
    const t = tokens.find((x) => x.code == code)
    if (!t) continue
    const c = opts.creatures?.find((x) => x.code() == code) ?? null
    const isAlly = Boolean(casterCreature && c && isAllyOf(casterCreature, c))
    const tx = ox + t.x * cs
    const ty = oy + t.y * cs
    ctx.strokeStyle = isAlly ? '#2ea043' : '#e5484d'
    ctx.fillStyle = isAlly ? 'rgba(46, 160, 67, 0.14)' : 'rgba(229, 72, 77, 0.14)'
    ctx.lineWidth = lw * 1.1
    ctx.beginPath()
    ctx.arc(tx, ty, cs * 0.62, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
  }

  ctx.restore()
}
