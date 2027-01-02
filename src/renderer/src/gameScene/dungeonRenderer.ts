import type { DungeonMap, DungeonThemeId, DungeonTile } from './dungeonGenerator'
import { normalizeBlobMask, type LoadedPmdTilesetPack } from './dungeonTilesetPack'

export interface DungeonThemePalette {
  id: DungeonThemeId
  label: string
  wallTop: string
  wallSide: string
  wallBorder: string
  floorA: string
  floorB: string
  floorSpeck: string
  water: string
  waterHighlight: string
  lava: string
  lavaHighlight: string
  pit: string
  obstacle: string
  obstacleHighlight: string
  gridLine: string
  monsterHouseStroke: string
  monsterHouseFill: string
}

export const DUNGEON_THEMES: DungeonThemePalette[] = [
  {
    id: 'cave',
    label: '洞窟',
    wallTop: '#3e3a46',
    wallSide: '#25212c',
    wallBorder: '#575063',
    floorA: '#9f958d',
    floorB: '#978d85',
    floorSpeck: '#7e746d',
    water: '#3f7fb8',
    waterHighlight: '#73b2e6',
    lava: '#d9532f',
    lavaHighlight: '#ffb14a',
    pit: '#1c1821',
    obstacle: '#5d5666',
    obstacleHighlight: '#7e7688',
    gridLine: 'rgba(30, 26, 36, 0.22)',
    monsterHouseStroke: '#e53935',
    monsterHouseFill: 'rgba(229, 57, 53, 0.14)'
  },
  {
    id: 'forest',
    label: '森林',
    wallTop: '#2e5939',
    wallSide: '#1c3b24',
    wallBorder: '#43794e',
    floorA: '#9ec47c',
    floorB: '#93ba71',
    floorSpeck: '#749c54',
    water: '#3b95c4',
    waterHighlight: '#83cbe8',
    lava: '#d9532f',
    lavaHighlight: '#ffb14a',
    pit: '#1f2d1f',
    obstacle: '#5c4b3b',
    obstacleHighlight: '#826b55',
    gridLine: 'rgba(28, 59, 36, 0.2)',
    monsterHouseStroke: '#d84315',
    monsterHouseFill: 'rgba(216, 67, 21, 0.15)'
  },
  {
    id: 'ruins',
    label: '遗迹',
    wallTop: '#565c66',
    wallSide: '#323740',
    wallBorder: '#767e8c',
    floorA: '#c7c1b3',
    floorB: '#beb8aa',
    floorSpeck: '#9d9789',
    water: '#43819c',
    waterHighlight: '#7dbad1',
    lava: '#d9532f',
    lavaHighlight: '#ffb14a',
    pit: '#1e2126',
    obstacle: '#7c7b78',
    obstacleHighlight: '#a5a49f',
    gridLine: 'rgba(40, 44, 52, 0.22)',
    monsterHouseStroke: '#c62828',
    monsterHouseFill: 'rgba(198, 40, 40, 0.14)'
  },
  {
    id: 'snow',
    label: '雪原',
    wallTop: '#5f7791',
    wallSide: '#3b4e63',
    wallBorder: '#8ca6c2',
    floorA: '#dce8f2',
    floorB: '#d1e0ec',
    floorSpeck: '#adc4d9',
    water: '#4ea3d9',
    waterHighlight: '#a3daf7',
    lava: '#d9532f',
    lavaHighlight: '#ffb14a',
    pit: '#233240',
    obstacle: '#7e93a8',
    obstacleHighlight: '#abc0d4',
    gridLine: 'rgba(46, 70, 94, 0.18)',
    monsterHouseStroke: '#d32f2f',
    monsterHouseFill: 'rgba(211, 47, 47, 0.13)'
  },
  {
    id: 'volcano',
    label: '火山',
    wallTop: '#4a3130',
    wallSide: '#2b1a1a',
    wallBorder: '#6e4745',
    floorA: '#7a5952',
    floorB: '#705049',
    floorSpeck: '#573c37',
    water: '#3f7fb8',
    waterHighlight: '#73b2e6',
    lava: '#e0531f',
    lavaHighlight: '#ffc145',
    pit: '#190e0e',
    obstacle: '#3f2e2d',
    obstacleHighlight: '#634947',
    gridLine: 'rgba(255, 210, 180, 0.14)',
    monsterHouseStroke: '#ff9800',
    monsterHouseFill: 'rgba(255, 152, 0, 0.16)'
  },
  {
    id: 'coast',
    label: '海岸',
    wallTop: '#3f6e7a',
    wallSide: '#26464f',
    wallBorder: '#5f94a3',
    floorA: '#e5d4a6',
    floorB: '#dcc996',
    floorSpeck: '#b8a576',
    water: '#2f95c7',
    waterHighlight: '#7ed1f2',
    lava: '#d9532f',
    lavaHighlight: '#ffb14a',
    pit: '#1b3138',
    obstacle: '#8c7e68',
    obstacleHighlight: '#b3a388',
    gridLine: 'rgba(46, 79, 89, 0.18)',
    monsterHouseStroke: '#d84315',
    monsterHouseFill: 'rgba(216, 67, 21, 0.14)'
  },
  {
    id: 'sketch',
    label: '简洁草图',
    wallTop: '#4b5563',
    wallSide: '#2f3742',
    wallBorder: '#6b7280',
    floorA: '#f8f9fa',
    floorB: '#f1f3f5',
    floorSpeck: '#d7dce1',
    water: '#90caf9',
    waterHighlight: '#e3f2fd',
    lava: '#ffab91',
    lavaHighlight: '#fff3e0',
    pit: '#cfd8dc',
    obstacle: '#9aa5b1',
    obstacleHighlight: '#cbd2d9',
    gridLine: 'rgba(0, 0, 0, 0.18)',
    monsterHouseStroke: '#dc2626',
    monsterHouseFill: 'rgba(220, 38, 38, 0.08)'
  }
]

export function getDungeonTheme(id: DungeonThemeId): DungeonThemePalette {
  return DUNGEON_THEMES.find((t) => t.id === id) ?? DUNGEON_THEMES[0]
}

export interface DungeonRenderOptions {
  theme: DungeonThemeId
  cellSize: number
  showMarkers: boolean
  showGrid: boolean
  /** 可选：已加载的本地 PMD 47-tile 瓦片集包 */
  tilesetPack?: LoadedPmdTilesetPack | null
  /** 可选：启用的瓦片集 id（位于 tilesetPack.manifest.tilesets 中） */
  tilesetId?: string
}

function tileMaskAt(
  map: DungeonMap,
  x: number,
  y: number,
  match: (t: DungeonTile) => boolean
): number {
  const isSame = (nx: number, ny: number): boolean => {
    // 越界视为同类（使外墙边缘干净闭合）
    if (nx < 0 || ny < 0 || nx >= map.width || ny >= map.height) return match(map.tiles[y][x])
    return match(map.tiles[ny][nx])
  }
  let m = 0
  if (isSame(x, y - 1)) m |= 1 // N
  if (isSame(x + 1, y)) m |= 2 // E
  if (isSame(x, y + 1)) m |= 4 // S
  if (isSame(x - 1, y)) m |= 8 // W
  if (isSame(x + 1, y - 1)) m |= 16 // NE
  if (isSame(x + 1, y + 1)) m |= 32 // SE
  if (isSame(x - 1, y + 1)) m |= 64 // SW
  if (isSame(x - 1, y - 1)) m |= 128 // NW
  return normalizeBlobMask(m)
}

function drawAutotile(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  pack: LoadedPmdTilesetPack,
  layerOffsetX: number,
  mask: number,
  dx: number,
  dy: number,
  size: number
): void {
  const coord = pack.maskToCoord.get(mask) ?? pack.fullCoord
  const ts = pack.manifest.tileSize || 24
  ctx.drawImage(img, layerOffsetX + coord.col * ts, coord.row * ts, ts, ts, dx, dy, size, size)
}

function cellNoise(x: number, y: number, salt: number): number {
  let n = Math.imul(x + 17, 374761393) + Math.imul(y + 31, 668265263) + Math.imul(salt, 1442695041)
  n = (n ^ (n >>> 13)) >>> 0
  n = Math.imul(n, 1274126177) >>> 0
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}

export function renderDungeonToCanvas(
  canvas: HTMLCanvasElement,
  map: DungeonMap,
  options: DungeonRenderOptions
): void {
  const cs = Math.max(8, Math.floor(options.cellSize || 40))
  const w = map.width * cs
  const h = map.height * cs
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const theme = getDungeonTheme(options.theme)
  const wallFaceH = Math.max(3, Math.round(cs * 0.26))

  ctx.clearRect(0, 0, w, h)

  const pack = options.tilesetPack ?? null
  const entry =
    pack && options.tilesetId
      ? pack.manifest.tilesets.find((t) => t.id === options.tilesetId) ?? null
      : null
  const atlasImg = pack && entry ? pack.images.get(entry.file.replace(/\\/g, '/')) ?? null : null

  if (pack && entry && atlasImg) {
    ctx.imageSmoothingEnabled = false
    const ts = pack.manifest.tileSize || 24
    const wallOffsetX = 0
    const groundOffsetX = ts * 3
    const waterOffsetX = ts * 6
    const isWall = (t: DungeonTile): boolean => t === 'wall'
    const isHazardLiquid = (t: DungeonTile): boolean => t === 'water' || t === 'lava'

    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const tile = map.tiles[y][x]
        const px = x * cs
        const py = y * cs

        // 先铺一层底层地面（防止墙角透明或水面边角露空）
        const gMask = tileMaskAt(map, x, y, (t) => t !== 'wall')
        drawAutotile(ctx, atlasImg, pack, groundOffsetX, tile === 'wall' ? 255 : gMask, px, py, cs)

        if (tile === 'wall') {
          const wMask = tileMaskAt(map, x, y, isWall)
          drawAutotile(ctx, atlasImg, pack, wallOffsetX, wMask, px, py, cs)
        } else if (isHazardLiquid(tile)) {
          if (entry.hasWater) {
            const hMask = tileMaskAt(map, x, y, isHazardLiquid)
            drawAutotile(ctx, atlasImg, pack, waterOffsetX, hMask, px, py, cs)
          } else {
            ctx.fillStyle = tile === 'lava' ? theme.lava : theme.water
            ctx.fillRect(px, py, cs, cs)
          }
        } else if (tile === 'pit') {
          ctx.fillStyle = theme.pit
          ctx.fillRect(px, py, cs, cs)
          ctx.strokeStyle = theme.wallSide
          ctx.lineWidth = Math.max(1, cs * 0.06)
          ctx.strokeRect(px + 2, py + 2, cs - 4, cs - 4)
        } else if (tile === 'obstacle') {
          const pad = Math.max(2, cs * 0.16)
          ctx.fillStyle = 'rgba(0,0,0,0.28)'
          ctx.beginPath()
          ctx.ellipse(px + cs / 2, py + cs * 0.7, cs * 0.32, cs * 0.17, 0, 0, Math.PI * 2)
          ctx.fill()
          ctx.fillStyle = theme.obstacle
          ctx.fillRect(px + pad, py + pad * 0.8, cs - pad * 2, cs - pad * 1.9)
          ctx.fillStyle = theme.obstacleHighlight
          ctx.fillRect(px + pad + 2, py + pad * 0.8 + 2, Math.max(2, (cs - pad * 2) * 0.45), Math.max(2, cs * 0.16))
        }
      }
    }
  } else {
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const tile = map.tiles[y][x]
        const px = x * cs
        const py = y * cs

        if (tile === 'wall') {
          ctx.fillStyle = theme.wallTop
          ctx.fillRect(px, py, cs, cs)

          // 若南侧不是墙，画一层墙立面增强 PMD 立体感
          const southIsOpen = y + 1 < map.height && map.tiles[y + 1][x] !== 'wall'
          if (southIsOpen) {
            ctx.fillStyle = theme.wallSide
            ctx.fillRect(px, py + cs - wallFaceH, cs, wallFaceH)
          }

          // 外缘轻微亮边
          ctx.strokeStyle = theme.wallBorder
          ctx.lineWidth = 1
          if (y > 0 && map.tiles[y - 1][x] !== 'wall') {
            ctx.beginPath()
            ctx.moveTo(px, py + 0.5)
            ctx.lineTo(px + cs, py + 0.5)
            ctx.stroke()
          }
          if (x > 0 && map.tiles[y][x - 1] !== 'wall') {
            ctx.beginPath()
            ctx.moveTo(px + 0.5, py)
            ctx.lineTo(px + 0.5, py + cs)
            ctx.stroke()
          }
          if (x + 1 < map.width && map.tiles[y][x + 1] !== 'wall') {
            ctx.beginPath()
            ctx.moveTo(px + cs - 0.5, py)
            ctx.lineTo(px + cs - 0.5, py + cs)
            ctx.stroke()
          }
          continue
        }

        // 基础地面（即使障碍物也在地面上绘制）
        ctx.fillStyle = (x + y) % 2 === 0 ? theme.floorA : theme.floorB
        ctx.fillRect(px, py, cs, cs)

        if (tile === 'floor') {
          const n = cellNoise(x, y, 7)
          if (n > 0.62 && cs >= 16) {
            ctx.fillStyle = theme.floorSpeck
            const r = Math.max(1.2, cs * 0.05)
            ctx.beginPath()
            ctx.arc(px + cs * (0.25 + 0.5 * cellNoise(x, y, 13)), py + cs * (0.25 + 0.5 * cellNoise(x, y, 29)), r, 0, Math.PI * 2)
            ctx.fill()
          }
        } else if (tile === 'water') {
          ctx.fillStyle = theme.water
          ctx.fillRect(px, py, cs, cs)
          if (cs >= 16) {
            ctx.strokeStyle = theme.waterHighlight
            ctx.lineWidth = Math.max(1, cs * 0.05)
            ctx.beginPath()
            ctx.moveTo(px + cs * 0.2, py + cs * 0.35)
            ctx.quadraticCurveTo(px + cs * 0.4, py + cs * 0.25, px + cs * 0.6, py + cs * 0.35)
            ctx.moveTo(px + cs * 0.35, py + cs * 0.68)
            ctx.quadraticCurveTo(px + cs * 0.58, py + cs * 0.58, px + cs * 0.8, py + cs * 0.68)
            ctx.stroke()
          }
        } else if (tile === 'lava') {
          ctx.fillStyle = theme.lava
          ctx.fillRect(px, py, cs, cs)
          if (cs >= 16) {
            ctx.fillStyle = theme.lavaHighlight
            ctx.beginPath()
            ctx.ellipse(px + cs * 0.35, py + cs * 0.38, cs * 0.16, cs * 0.09, 0.2, 0, Math.PI * 2)
            ctx.ellipse(px + cs * 0.68, py + cs * 0.68, cs * 0.14, cs * 0.08, -0.3, 0, Math.PI * 2)
            ctx.fill()
          }
        } else if (tile === 'pit') {
          ctx.fillStyle = theme.pit
          ctx.fillRect(px, py, cs, cs)
          ctx.strokeStyle = theme.wallSide
          ctx.lineWidth = Math.max(1, cs * 0.06)
          ctx.strokeRect(px + 2, py + 2, cs - 4, cs - 4)
        } else if (tile === 'obstacle') {
          const pad = Math.max(2, cs * 0.16)
          ctx.fillStyle = 'rgba(0,0,0,0.22)'
          ctx.beginPath()
          ctx.ellipse(px + cs / 2, py + cs * 0.68, cs * 0.32, cs * 0.18, 0, 0, Math.PI * 2)
          ctx.fill()
          ctx.fillStyle = theme.obstacle
          ctx.fillRect(px + pad, py + pad * 0.8, cs - pad * 2, cs - pad * 1.9)
          ctx.fillStyle = theme.obstacleHighlight
          ctx.fillRect(px + pad + 2, py + pad * 0.8 + 2, Math.max(2, (cs - pad * 2) * 0.45), Math.max(2, cs * 0.16))
        }
      }
    }
  }

  // 可选：网格线（只画在非墙区域，保持干净）
  if (options.showGrid && cs >= 14) {
    ctx.strokeStyle = theme.gridLine
    ctx.lineWidth = 1
    ctx.beginPath()
    for (let x = 0; x <= map.width; x++) {
      const px = x * cs + 0.5
      ctx.moveTo(px, 0)
      ctx.lineTo(px, h)
    }
    for (let y = 0; y <= map.height; y++) {
      const py = y * cs + 0.5
      ctx.moveTo(0, py)
      ctx.lineTo(w, py)
    }
    ctx.stroke()
  }

  // 可选：DM 标记层
  if (options.showMarkers) {
    // 怪物房高亮框
    for (const room of map.rooms) {
      if (!room.isMonsterHouse) continue
      const rx = room.x * cs
      const ry = room.y * cs
      const rw = room.w * cs
      const rh = room.h * cs
      ctx.save()
      ctx.fillStyle = theme.monsterHouseFill
      ctx.fillRect(rx, ry, rw, rh)
      ctx.strokeStyle = theme.monsterHouseStroke
      ctx.lineWidth = Math.max(2, cs * 0.06)
      ctx.setLineDash([Math.max(5, cs * 0.18), Math.max(4, cs * 0.12)])
      ctx.strokeRect(rx + 2, ry + 2, rw - 4, rh - 4)
      ctx.setLineDash([])
      if (cs >= 24) {
        ctx.fillStyle = theme.monsterHouseStroke
        ctx.font = `bold ${Math.max(11, Math.round(cs * 0.34))}px sans-serif`
        ctx.textAlign = 'left'
        ctx.textBaseline = 'top'
        ctx.fillText('怪物房', rx + 6, ry + 5)
      }
      ctx.restore()
    }

    for (const m of map.markers) {
      const cx = (m.x + 0.5) * cs
      const cy = (m.y + 0.5) * cs
      const customIcon =
        m.iconFile && pack ? pack.allIconImages.get(m.iconFile.replace(/\\/g, '/').toLowerCase()) ?? null : null
      const iconImg = customIcon ?? pack?.iconImages.get(m.kind) ?? null
      if (iconImg) {
        const isTileIcon = Boolean(m.iconFile?.toLowerCase().startsWith('icons/tiles/'))
        const isItem = (m.kind === 'treasure' || m.kind === 'item') && !isTileIcon
        const size = isItem ? cs * 0.72 : cs * 0.92
        const dx = cx - size / 2
        const dy = cy - size / 2
        ctx.save()
        ctx.imageSmoothingEnabled = false
        ctx.drawImage(iconImg, dx, dy, size, size)
        ctx.restore()
        continue
      }
      if (m.kind === 'item') {
        ctx.fillStyle = '#38bdf8'
        ctx.strokeStyle = '#0369a1'
        ctx.lineWidth = Math.max(1.5, cs * 0.05)
        ctx.beginPath()
        ctx.arc(cx, cy, cs * 0.24, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
        continue
      }
      if (m.kind === 'stairs_down') {
        const s = cs * 0.36
        ctx.fillStyle = '#1e293b'
        ctx.fillRect(cx - s, cy - s, s * 2, s * 2)
        ctx.strokeStyle = '#93c5fd'
        ctx.lineWidth = Math.max(1.5, cs * 0.05)
        ctx.strokeRect(cx - s, cy - s, s * 2, s * 2)
        ctx.fillStyle = '#e2e8f0'
        for (let i = 0; i < 3; i++) {
          const stepY = cy - s + (i + 0.7) * (s * 0.62)
          ctx.fillRect(cx - s * 0.65, stepY, s * 1.3 - i * (s * 0.25), Math.max(2, cs * 0.07))
        }
      } else if (m.kind === 'spawn') {
        ctx.fillStyle = 'rgba(34, 197, 94, 0.28)'
        ctx.strokeStyle = '#16a34a'
        ctx.lineWidth = Math.max(2, cs * 0.06)
        ctx.beginPath()
        ctx.arc(cx, cy, cs * 0.34, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
        if (cs >= 20) {
          ctx.fillStyle = '#14532d'
          ctx.font = `bold ${Math.max(10, Math.round(cs * 0.32))}px sans-serif`
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText('起', cx, cy + 0.5)
        }
      } else if (m.kind === 'treasure') {
        const s = cs * 0.3
        ctx.fillStyle = '#f59e0b'
        ctx.strokeStyle = '#78350f'
        ctx.lineWidth = Math.max(1.5, cs * 0.05)
        ctx.fillRect(cx - s, cy - s * 0.75, s * 2, s * 1.5)
        ctx.strokeRect(cx - s, cy - s * 0.75, s * 2, s * 1.5)
        ctx.fillStyle = '#fef3c7'
        ctx.fillRect(cx - s * 0.2, cy - s * 0.12, s * 0.4, s * 0.35)
      } else if (m.kind === 'trap') {
        ctx.strokeStyle = '#dc2626'
        ctx.lineWidth = Math.max(2, cs * 0.06)
        const s = cs * 0.26
        ctx.beginPath()
        ctx.moveTo(cx - s, cy - s)
        ctx.lineTo(cx + s, cy + s)
        ctx.moveTo(cx + s, cy - s)
        ctx.lineTo(cx - s, cy + s)
        ctx.stroke()
      }
    }
  }
}

export function renderDungeonToDataUrl(
  map: DungeonMap,
  options: DungeonRenderOptions
): string {
  const canvas = document.createElement('canvas')
  renderDungeonToCanvas(canvas, map, options)
  return canvas.toDataURL('image/png')
}
