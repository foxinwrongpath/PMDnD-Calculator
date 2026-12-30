/**
 * 战术地图施法瞄准/范围预览 Canvas 绘制层。
 */
import type { MapToken } from '../model/GlobalMemory'
import type { MoveProgram } from '../automation/ir'

export interface MapCastOverlayOptions {
  ctx: CanvasRenderingContext2D
  ox: number
  oy: number
  cs: number
  rs: number
  viewScale: number
  tokens: MapToken[]
  casterCode: string
  program: MoveProgram | null
  selectedTargetCodes: string[]
  hoverTokenCode: string | null
  hoverWorldPos: { x: number; y: number } | null
  state: 'idle' | 'aiming' | 'preview'
}

export function drawMapCastOverlay(opts: MapCastOverlayOptions): void {
  if (opts.state == 'idle') return
  const { ctx, ox, oy, cs, rs, viewScale, tokens } = opts
  const casterToken = tokens.find((t) => t.code == opts.casterCode)
  if (!casterToken) return

  const cx = ox + casterToken.x * cs
  const cy = oy + casterToken.y * cs
  const lw = Math.max(1.5, (2.5 * rs) / viewScale)

  ctx.save()

  // 施法者紫色光环
  ctx.strokeStyle = '#7c5ce6'
  ctx.lineWidth = lw
  ctx.beginPath()
  ctx.arc(cx, cy, cs * 0.62, 0, Math.PI * 2)
  ctx.stroke()

  // inRange 招式范围圆
  const spec = opts.program?.target
  if (spec?.mode == 'inRange' && spec.range > 0) {
    const r = spec.range * cs
    ctx.fillStyle = 'rgba(124, 92, 230, 0.12)'
    ctx.strokeStyle = 'rgba(124, 92, 230, 0.72)'
    ctx.lineWidth = lw * 0.85
    ctx.setLineDash([(8 * rs) / viewScale, (6 * rs) / viewScale])
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.setLineDash([])
  }

  // 瞄准态连线
  if (opts.state == 'aiming') {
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
      ctx.strokeStyle = 'rgba(229, 72, 77, 0.85)'
      ctx.lineWidth = lw * 0.9
      ctx.setLineDash([(10 * rs) / viewScale, (6 * rs) / viewScale])
      ctx.beginPath()
      ctx.moveTo(cx, cy)
      ctx.lineTo(tx, ty)
      ctx.stroke()
      ctx.setLineDash([])
    }
  }

  // 悬停/已选中目标高亮环
  const highlightCodes = new Set<string>(opts.selectedTargetCodes)
  if (opts.state == 'aiming' && opts.hoverTokenCode) highlightCodes.add(opts.hoverTokenCode)
  for (const code of highlightCodes) {
    const t = tokens.find((x) => x.code == code)
    if (!t) continue
    const tx = ox + t.x * cs
    const ty = oy + t.y * cs
    ctx.strokeStyle = '#e5484d'
    ctx.fillStyle = 'rgba(229, 72, 77, 0.14)'
    ctx.lineWidth = lw * 1.1
    ctx.beginPath()
    ctx.arc(tx, ty, cs * 0.62, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
  }

  ctx.restore()
}
