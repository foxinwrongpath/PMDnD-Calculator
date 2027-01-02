export type DungeonTile = 'wall' | 'floor' | 'water' | 'lava' | 'pit' | 'obstacle'

export type DungeonMode = 'pmd' | 'large' | 'cave'

export type DungeonThemeId =
  | 'cave'
  | 'forest'
  | 'ruins'
  | 'snow'
  | 'volcano'
  | 'coast'
  | 'sketch'

export type DungeonMarkerKind = 'stairs_down' | 'spawn' | 'treasure' | 'trap' | 'item'

export interface DungeonMarker {
  kind: DungeonMarkerKind
  x: number
  y: number
  label?: string
  /** 可选：自定义图标路径（相对于本地 sliced 目录，如 icons/items/item_012.png） */
  iconFile?: string
}

export interface DungeonRoom {
  id: number
  x: number
  y: number
  w: number
  h: number
  isStart?: boolean
  isExit?: boolean
  isMonsterHouse?: boolean
}

export interface DungeonCorridorTile {
  x: number
  y: number
}

export interface DungeonOptions {
  mode: DungeonMode
  width: number
  height: number
  seed: string | number
  /** 仅 pmd 模式使用：水平/垂直扇区数（0 表示自动按宽高推断） */
  sectorsX?: number
  sectorsY?: number
  /** 走廊宽度：1 或 2 */
  corridorWidth?: 1 | 2
  /** 额外环路连接数（0–6） */
  extraLoops?: number
  /** 特殊地形（水域/熔岩/深坑）密度 0–1 */
  hazardDensity?: number
  /** 特殊地形类型 */
  hazardTile?: 'water' | 'lava' | 'pit'
  /** 房间内随机障碍/柱子密度 0–1 */
  obstacleDensity?: number
  /** 是否允许生成怪物房标记 */
  monsterHouse?: boolean
  /** 宝箱数量上限 */
  treasureCount?: number
  /** 陷阱数量上限 */
  trapCount?: number
  /** 是否放置出生点与楼梯 */
  placeStairsAndSpawn?: boolean
  /** 主题（仅用于渲染，保存在元数据里方便参考） */
  theme?: DungeonThemeId
  /** 每格像素大小（用于烘焙背景与网格同步） */
  cellSize?: number
}

export interface DungeonMap {
  width: number
  height: number
  seed: string
  mode: DungeonMode
  tiles: DungeonTile[][]
  rooms: DungeonRoom[]
  corridors: DungeonCorridorTile[]
  markers: DungeonMarker[]
}

export interface DungeonPreset {
  id: string
  label: string
  width: number
  height: number
  sectorsX: number
  sectorsY: number
  cellSize: number
}

export const DUNGEON_PRESETS: DungeonPreset[] = [
  { id: 'small', label: '小型遭遇 (20×14)', width: 20, height: 14, sectorsX: 2, sectorsY: 2, cellSize: 50 },
  { id: 'standard', label: '标准迷宫层 (30×20)', width: 30, height: 20, sectorsX: 3, sectorsY: 2, cellSize: 50 },
  { id: 'large', label: '大型探索层 (44×30)', width: 44, height: 30, sectorsX: 4, sectorsY: 3, cellSize: 40 }
]

export const DUNGEON_MODE_OPTIONS: { value: DungeonMode; label: string; desc: string }[] = [
  { value: 'pmd', label: '经典 PMD 分房+走廊', desc: '扇区划分矩形房间 + 最小生成树与环路走廊' },
  { value: 'large', label: '大房间', desc: '单个超大房间（怪物房/Boss 战/大型遭遇）' },
  { value: 'cave', label: '自然洞窟', desc: '元胞自动机生成的有机洞穴（保证单连通）' }
]

function hashSeed(seed: string | number): number {
  const s = String(seed ?? '')
  let h = 2166136261 >>> 0
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function createRng(seed: string | number): () => number {
  let state = hashSeed(seed) || 0x9e3779b9
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function randInt(rng: () => number, min: number, max: number): number {
  if (max <= min) return min
  return min + Math.floor(rng() * (max - min + 1))
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

export function randomSeedString(): string {
  return Math.random().toString(36).slice(2, 8).toUpperCase()
}

function createGrid(width: number, height: number, fill: DungeonTile): DungeonTile[][] {
  return Array.from({ length: height }, () => Array.from({ length: width }, () => fill))
}

function inBounds(x: number, y: number, w: number, h: number): boolean {
  return x >= 0 && y >= 0 && x < w && y < h
}

function roomCenter(r: DungeonRoom): { x: number; y: number } {
  return {
    x: r.x + Math.floor(r.w / 2),
    y: r.y + Math.floor(r.h / 2)
  }
}

function carveRect(tiles: DungeonTile[][], x: number, y: number, w: number, h: number, tile: DungeonTile = 'floor'): void {
  const height = tiles.length
  const width = tiles[0]?.length ?? 0
  for (let gy = y; gy < y + h; gy++) {
    for (let gx = x; gx < x + w; gx++) {
      if (gx > 0 && gy > 0 && gx < width - 1 && gy < height - 1) {
        tiles[gy][gx] = tile
      }
    }
  }
}

function carveCorridor(
  tiles: DungeonTile[][],
  ax: number,
  ay: number,
  bx: number,
  by: number,
  width: 1 | 2,
  horizontalFirst: boolean,
  rng: () => number,
  corridorSet: Set<string>
): void {
  const h = tiles.length
  const w = tiles[0]?.length ?? 0

  const paint = (x: number, y: number): void => {
    for (let dy = 0; dy < width; dy++) {
      for (let dx = 0; dx < width; dx++) {
        const px = x + dx
        const py = y + dy
        if (px > 0 && py > 0 && px < w - 1 && py < h - 1) {
          if (tiles[py][px] === 'wall') {
            tiles[py][px] = 'floor'
            corridorSet.add(`${px},${py}`)
          }
        }
      }
    }
  }

  const walkX = (fromX: number, toX: number, y: number): void => {
    const step = toX >= fromX ? 1 : -1
    for (let x = fromX; x !== toX + step; x += step) paint(x, y)
  }
  const walkY = (fromY: number, toY: number, x: number): void => {
    const step = toY >= fromY ? 1 : -1
    for (let y = fromY; y !== toY + step; y += step) paint(x, y)
  }

  // Z 型拐点让走廊更像 PMD
  if (horizontalFirst) {
    const midX = clamp(Math.floor((ax + bx) / 2) + randInt(rng, -1, 1), 1, w - 2)
    walkX(ax, midX, ay)
    walkY(ay, by, midX)
    walkX(midX, bx, by)
  } else {
    const midY = clamp(Math.floor((ay + by) / 2) + randInt(rng, -1, 1), 1, h - 2)
    walkY(ay, midY, ax)
    walkX(ax, bx, midY)
    walkY(midY, by, bx)
  }
}

function generatePmdMode(opts: DungeonOptions, rng: () => number): {
  tiles: DungeonTile[][]
  rooms: DungeonRoom[]
  corridors: DungeonCorridorTile[]
} {
  const width = opts.width
  const height = opts.height
  const tiles = createGrid(width, height, 'wall')

  const sx = clamp(opts.sectorsX || Math.round(width / 10) || 2, 2, 6)
  const sy = clamp(opts.sectorsY || Math.round(height / 10) || 2, 2, 5)
  const cellW = Math.floor((width - 2) / sx)
  const cellH = Math.floor((height - 2) / sy)
  const corridorWidth: 1 | 2 = opts.corridorWidth === 2 ? 2 : 1

  interface SectorNode {
    gx: number
    gy: number
    room: DungeonRoom | null
    anchorX: number
    anchorY: number
  }

  const grid: SectorNode[][] = []
  const nodes: SectorNode[] = []
  const rooms: DungeonRoom[] = []
  let nextRoomId = 1

  for (let gy = 0; gy < sy; gy++) {
    const row: SectorNode[] = []
    for (let gx = 0; gx < sx; gx++) {
      const startX = 1 + gx * cellW
      const startY = 1 + gy * cellH
      const endX = gx === sx - 1 ? width - 2 : startX + cellW - 1
      const endY = gy === sy - 1 ? height - 2 : startY + cellH - 1
      const availW = endX - startX + 1
      const availH = endY - startY + 1

      // 允许极少数扇区变成“走廊拐点”（类似 PMD dummy room）
      const minRoom = 4
      const canPlaceRoom = availW >= minRoom + 1 && availH >= minRoom + 1
      const isDummy = !canPlaceRoom || (sx * sy >= 6 && rooms.length >= 2 && rng() < 0.14)

      if (isDummy) {
        const ax = clamp(startX + Math.floor(availW / 2), 2, width - 3)
        const ay = clamp(startY + Math.floor(availH / 2), 2, height - 3)
        const node: SectorNode = { gx, gy, room: null, anchorX: ax, anchorY: ay }
        row.push(node)
        nodes.push(node)
      } else {
        const maxRw = Math.max(minRoom, availW - 2)
        const maxRh = Math.max(minRoom, availH - 2)
        const rw = randInt(rng, minRoom, maxRw)
        const rh = randInt(rng, minRoom, maxRh)
        const rx = randInt(rng, startX + 1, Math.max(startX + 1, endX - rw))
        const ry = randInt(rng, startY + 1, Math.max(startY + 1, endY - rh))
        const room: DungeonRoom = { id: nextRoomId++, x: rx, y: ry, w: rw, h: rh }
        carveRect(tiles, rx, ry, rw, rh, 'floor')
        rooms.push(room)
        const c = roomCenter(room)
        const node: SectorNode = { gx, gy, room, anchorX: c.x, anchorY: c.y }
        row.push(node)
        nodes.push(node)
      }
    }
    grid.push(row)
  }

  // 随机尝试将 1 组相邻扇区的房间融合为 2×1 或 1×2 大房（PMD 经典变体）
  if (sx * sy >= 4 && rng() < 0.65) {
    const mergeCandidates: [SectorNode, SectorNode][] = []
    for (let gy = 0; gy < sy; gy++) {
      for (let gx = 0; gx < sx; gx++) {
        const a = grid[gy][gx]
        if (!a.room) continue
        if (gx + 1 < sx && grid[gy][gx + 1].room) mergeCandidates.push([a, grid[gy][gx + 1]])
        if (gy + 1 < sy && grid[gy + 1][gx].room) mergeCandidates.push([a, grid[gy + 1][gx]])
      }
    }
    if (mergeCandidates.length > 0) {
      const [a, b] = mergeCandidates[randInt(rng, 0, mergeCandidates.length - 1)]
      const ra = a.room!
      const rb = b.room!
      const x1 = Math.min(ra.x, rb.x)
      const y1 = Math.min(ra.y, rb.y)
      const x2 = Math.max(ra.x + ra.w, rb.x + rb.w)
      const y2 = Math.max(ra.y + ra.h, rb.y + rb.h)
      ra.x = x1
      ra.y = y1
      ra.w = x2 - x1
      ra.h = y2 - y1
      carveRect(tiles, ra.x, ra.y, ra.w, ra.h, 'floor')
      const idx = rooms.findIndex((r) => r.id === rb.id)
      if (idx >= 0) rooms.splice(idx, 1)
      b.room = ra
      const c = roomCenter(ra)
      a.anchorX = c.x
      a.anchorY = c.y
      b.anchorX = c.x
      b.anchorY = c.y
    }
  }

  // 兜底：至少保证有 2 个房间（若地图够大）
  if (rooms.length === 0) {
    const rw = clamp(Math.floor(width * 0.5), 4, width - 4)
    const rh = clamp(Math.floor(height * 0.5), 4, height - 4)
    const rx = Math.floor((width - rw) / 2)
    const ry = Math.floor((height - rh) / 2)
    const r: DungeonRoom = { id: nextRoomId++, x: rx, y: ry, w: rw, h: rh }
    carveRect(tiles, rx, ry, rw, rh, 'floor')
    rooms.push(r)
  }

  // 计算从房间边缘朝向目标扇区的门洞起点（避开房间四角，位置更自然）
  const doorwayToward = (
    node: SectorNode,
    target: SectorNode,
    cw: 1 | 2
  ): { x: number; y: number } => {
    const r = node.room
    if (!r) return { x: node.anchorX, y: node.anchorY }
    const maxOffsetX = Math.max(1, r.w - 2 - (cw - 1))
    const maxOffsetY = Math.max(1, r.h - 2 - (cw - 1))
    if (target.gx > node.gx) {
      return {
        x: r.x + r.w - 1,
        y: clamp(randInt(rng, r.y + 1, r.y + maxOffsetY), r.y + 1, r.y + r.h - 2)
      }
    }
    if (target.gx < node.gx) {
      return {
        x: r.x,
        y: clamp(randInt(rng, r.y + 1, r.y + maxOffsetY), r.y + 1, r.y + r.h - 2)
      }
    }
    if (target.gy > node.gy) {
      return {
        x: clamp(randInt(rng, r.x + 1, r.x + maxOffsetX), r.x + 1, r.x + r.w - 2),
        y: r.y + r.h - 1
      }
    }
    return {
      x: clamp(randInt(rng, r.x + 1, r.x + maxOffsetX), r.x + 1, r.x + r.w - 2),
      y: r.y
    }
  }

  // 连接相邻扇区：Prim 随机最小生成树
  const edgeKey = (a: SectorNode, b: SectorNode): string => {
    const ka = `${a.gx},${a.gy}`
    const kb = `${b.gx},${b.gy}`
    return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`
  }

  const visited = new Set<string>()
  const usedEdges = new Set<string>()
  const corridorSet = new Set<string>()

  const startNode = nodes[randInt(rng, 0, nodes.length - 1)]
  visited.add(`${startNode.gx},${startNode.gy}`)

  const neighborsOf = (n: SectorNode): SectorNode[] => {
    const list: SectorNode[] = []
    if (n.gx > 0) list.push(grid[n.gy][n.gx - 1])
    if (n.gx < sx - 1) list.push(grid[n.gy][n.gx + 1])
    if (n.gy > 0) list.push(grid[n.gy - 1][n.gx])
    if (n.gy < sy - 1) list.push(grid[n.gy + 1][n.gx])
    return list
  }

  while (visited.size < nodes.length) {
    const frontier: [SectorNode, SectorNode][] = []
    for (const n of nodes) {
      if (!visited.has(`${n.gx},${n.gy}`)) continue
      for (const nb of neighborsOf(n)) {
        if (!visited.has(`${nb.gx},${nb.gy}`)) frontier.push([n, nb])
      }
    }
    if (frontier.length === 0) break
    const [a, b] = frontier[randInt(rng, 0, frontier.length - 1)]
    usedEdges.add(edgeKey(a, b))
    visited.add(`${b.gx},${b.gy}`)
    // 若两个扇区已经融合为同一个房间，无需再挖走廊
    if (a.room && b.room && a.room.id === b.room.id) continue
    const da = doorwayToward(a, b, corridorWidth)
    const db = doorwayToward(b, a, corridorWidth)
    carveCorridor(tiles, da.x, da.y, db.x, db.y, corridorWidth, a.gy === b.gy, rng, corridorSet)
  }

  // 额外环路
  const allAdj: [SectorNode, SectorNode][] = []
  for (let gy = 0; gy < sy; gy++) {
    for (let gx = 0; gx < sx; gx++) {
      const a = grid[gy][gx]
      if (gx + 1 < sx) allAdj.push([a, grid[gy][gx + 1]])
      if (gy + 1 < sy) allAdj.push([a, grid[gy + 1][gx]])
    }
  }
  const extraCandidates = allAdj.filter(
    ([a, b]) => !usedEdges.has(edgeKey(a, b)) && !(a.room && b.room && a.room.id === b.room.id)
  )
  const loops = clamp(opts.extraLoops ?? 2, 0, extraCandidates.length)
  for (let i = 0; i < loops; i++) {
    const idx = randInt(rng, 0, extraCandidates.length - 1)
    const [a, b] = extraCandidates.splice(idx, 1)[0]
    usedEdges.add(edgeKey(a, b))
    const da = doorwayToward(a, b, corridorWidth)
    const db = doorwayToward(b, a, corridorWidth)
    carveCorridor(tiles, da.x, da.y, db.x, db.y, corridorWidth, a.gy === b.gy, rng, corridorSet)
  }

  // 若开启怪物房，挑一个面积最大的非起始房标记
  if (opts.monsterHouse && rooms.length >= 2) {
    const sorted = [...rooms].sort((a, b) => b.w * b.h - a.w * a.h)
    sorted[0].isMonsterHouse = true
  }

  const corridors: DungeonCorridorTile[] = Array.from(corridorSet).map((key) => {
    const [x, y] = key.split(',').map(Number)
    return { x, y }
  })

  return { tiles, rooms, corridors }
}

function generateLargeRoomMode(opts: DungeonOptions, rng: () => number): {
  tiles: DungeonTile[][]
  rooms: DungeonRoom[]
  corridors: DungeonCorridorTile[]
} {
  const width = opts.width
  const height = opts.height
  const tiles = createGrid(width, height, 'wall')
  const padX = randInt(rng, 2, Math.max(2, Math.floor(width * 0.12)))
  const padY = randInt(rng, 2, Math.max(2, Math.floor(height * 0.12)))
  const rx = padX
  const ry = padY
  const rw = Math.max(6, width - padX * 2)
  const rh = Math.max(6, height - padY * 2)
  carveRect(tiles, rx, ry, rw, rh, 'floor')
  const room: DungeonRoom = {
    id: 1,
    x: rx,
    y: ry,
    w: rw,
    h: rh,
    isMonsterHouse: Boolean(opts.monsterHouse)
  }
  return { tiles, rooms: [room], corridors: [] }
}

function keepLargestFloorComponent(tiles: DungeonTile[][]): void {
  const h = tiles.length
  const w = tiles[0]?.length ?? 0
  const visited = Array.from({ length: h }, () => Array<boolean>(w).fill(false))
  const components: { x: number; y: number }[][] = []

  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1]
  ]

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      if (tiles[y][x] !== 'floor' || visited[y][x]) continue
      const comp: { x: number; y: number }[] = []
      const queue: { x: number; y: number }[] = [{ x, y }]
      visited[y][x] = true
      while (queue.length > 0) {
        const cur = queue.shift()!
        comp.push(cur)
        for (const [dx, dy] of dirs) {
          const nx = cur.x + dx
          const ny = cur.y + dy
          if (inBounds(nx, ny, w, h) && !visited[ny][nx] && tiles[ny][nx] === 'floor') {
            visited[ny][nx] = true
            queue.push({ x: nx, y: ny })
          }
        }
      }
      components.push(comp)
    }
  }

  if (components.length <= 1) return
  components.sort((a, b) => b.length - a.length)
  for (let i = 1; i < components.length; i++) {
    for (const p of components[i]) tiles[p.y][p.x] = 'wall'
  }
}

function generateCaveMode(opts: DungeonOptions, rng: () => number): {
  tiles: DungeonTile[][]
  rooms: DungeonRoom[]
  corridors: DungeonCorridorTile[]
} {
  const width = opts.width
  const height = opts.height
  let tiles = createGrid(width, height, 'wall')

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      tiles[y][x] = rng() < 0.46 ? 'wall' : 'floor'
    }
  }

  for (let step = 0; step < 4; step++) {
    const next = createGrid(width, height, 'wall')
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        let walls = 0
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue
            if (tiles[y + dy][x + dx] === 'wall') walls++
          }
        }
        next[y][x] = walls >= 5 || (step < 2 && walls <= 0) ? 'wall' : walls >= 4 && tiles[y][x] === 'wall' ? 'wall' : 'floor'
      }
    }
    tiles = next
  }

  keepLargestFloorComponent(tiles)

  // 兜底：若太小则中间挖出一块可用空地
  let floorCount = 0
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      if (tiles[y][x] === 'floor') floorCount++
    }
  }
  if (floorCount < Math.floor(width * height * 0.2)) {
    const rw = Math.max(6, Math.floor(width * 0.55))
    const rh = Math.max(6, Math.floor(height * 0.55))
    carveRect(tiles, Math.floor((width - rw) / 2), Math.floor((height - rh) / 2), rw, rh, 'floor')
  }

  return { tiles, rooms: [], corridors: [] }
}

function collectFloorCells(tiles: DungeonTile[][]): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = []
  for (let y = 1; y < tiles.length - 1; y++) {
    for (let x = 1; x < (tiles[0]?.length ?? 0) - 1; x++) {
      if (tiles[y][x] === 'floor') out.push({ x, y })
    }
  }
  return out
}

function applyHazards(
  tiles: DungeonTile[][],
  rooms: DungeonRoom[],
  opts: DungeonOptions,
  rng: () => number
): void {
  const density = clamp(opts.hazardDensity ?? 0, 0, 1)
  if (density <= 0) return
  const hazardTile = opts.hazardTile ?? 'water'

  if (opts.mode === 'pmd' && rooms.length > 0) {
    for (const room of rooms) {
      if (room.w < 5 || room.h < 5) continue
      if (rng() > Math.min(0.85, density * 1.4)) continue

      // 大房间有概率生成 PMD 经典“环形水域/熔岩 + 中央隔离岛 + 桥梁”
      if (room.w >= 7 && room.h >= 7 && rng() < 0.45) {
        const mx1 = room.x + 1
        const my1 = room.y + 1
        const mx2 = room.x + room.w - 2
        const my2 = room.y + room.h - 2
        for (let y = my1; y <= my2; y++) {
          for (let x = mx1; x <= mx2; x++) {
            if (tiles[y][x] === 'floor') tiles[y][x] = hazardTile
          }
        }
        // 中央陆地小岛
        const ix1 = room.x + 2
        const iy1 = room.y + 2
        const ix2 = room.x + room.w - 3
        const iy2 = room.y + room.h - 3
        for (let y = iy1; y <= iy2; y++) {
          for (let x = ix1; x <= ix2; x++) {
            tiles[y][x] = 'floor'
          }
        }
        // 搭 2 座 1 格宽陆地桥梁（确保非水系/非飞行宝可梦可通行）
        const midX = room.x + Math.floor(room.w / 2)
        const midY = room.y + Math.floor(room.h / 2)
        tiles[my1][midX] = 'floor'
        tiles[my2][midX] = 'floor'
        if (rng() < 0.5) {
          tiles[midY][mx1] = 'floor'
          tiles[midY][mx2] = 'floor'
        }
        continue
      }

      // 普通房间：放一个小水池/熔岩池，留出边缘走道保证不断路
      const pw = randInt(rng, 2, Math.max(2, Math.min(4, room.w - 3)))
      const ph = randInt(rng, 2, Math.max(2, Math.min(3, room.h - 3)))
      const px = randInt(rng, room.x + 1, room.x + room.w - pw - 1)
      const py = randInt(rng, room.y + 1, room.y + room.h - ph - 1)
      for (let y = py; y < py + ph; y++) {
        for (let x = px; x < px + pw; x++) {
          if (tiles[y][x] === 'floor') tiles[y][x] = hazardTile
        }
      }
    }
    return
  }

  // large / cave 模式：用几团小斑块散落
  const cells = collectFloorCells(tiles)
  const patchCount = Math.max(1, Math.round((cells.length / 70) * density * 2.5))
  const h = tiles.length
  const w = tiles[0]?.length ?? 0
  for (let i = 0; i < patchCount; i++) {
    const seed = cells[randInt(rng, 0, cells.length - 1)]
    if (!seed) continue
    const size = randInt(rng, 3, Math.max(4, Math.round(6 + density * 6)))
    const frontier = [{ ...seed }]
    let placed = 0
    while (frontier.length > 0 && placed < size) {
      const idx = randInt(rng, 0, frontier.length - 1)
      const cur = frontier.splice(idx, 1)[0]
      if (!inBounds(cur.x, cur.y, w, h) || tiles[cur.y][cur.x] !== 'floor') continue
      // 保留至少 1 格缓冲边界，避免彻底堵死入口
      if (cur.x <= 2 || cur.y <= 2 || cur.x >= w - 3 || cur.y >= h - 3) continue
      tiles[cur.y][cur.x] = hazardTile
      placed++
      frontier.push({ x: cur.x + 1, y: cur.y }, { x: cur.x - 1, y: cur.y }, { x: cur.x, y: cur.y + 1 }, { x: cur.x, y: cur.y - 1 })
    }
  }
}

function applyObstacles(
  tiles: DungeonTile[][],
  rooms: DungeonRoom[],
  opts: DungeonOptions,
  rng: () => number
): void {
  const density = clamp(opts.obstacleDensity ?? 0, 0, 1)
  if (density <= 0) return

  const tryPlace = (x: number, y: number): void => {
    if (tiles[y]?.[x] !== 'floor') return
    // 避开贴门/窄道（至少 4 个正交邻居里 3 个是 floor）
    let floorNeighbors = 0
    if (tiles[y - 1]?.[x] === 'floor') floorNeighbors++
    if (tiles[y + 1]?.[x] === 'floor') floorNeighbors++
    if (tiles[y]?.[x - 1] === 'floor') floorNeighbors++
    if (tiles[y]?.[x + 1] === 'floor') floorNeighbors++
    if (floorNeighbors >= 4 && rng() < density * 0.25) {
      tiles[y][x] = 'obstacle'
    }
  }

  if (rooms.length > 0) {
    for (const room of rooms) {
      for (let y = room.y + 1; y < room.y + room.h - 1; y++) {
        for (let x = room.x + 1; x < room.x + room.w - 1; x++) {
          tryPlace(x, y)
        }
      }
    }
  } else {
    for (let y = 2; y < tiles.length - 2; y++) {
      for (let x = 2; x < (tiles[0]?.length ?? 0) - 2; x++) {
        tryPlace(x, y)
      }
    }
  }
}

function placeMarkers(
  tiles: DungeonTile[][],
  rooms: DungeonRoom[],
  opts: DungeonOptions,
  rng: () => number
): DungeonMarker[] {
  const markers: DungeonMarker[] = []
  const used = new Set<string>()

  const pickFreeInRoom = (r: DungeonRoom): { x: number; y: number } | null => {
    const candidates: { x: number; y: number }[] = []
    for (let y = r.y + 1; y < r.y + r.h - 1; y++) {
      for (let x = r.x + 1; x < r.x + r.w - 1; x++) {
        if (tiles[y]?.[x] === 'floor' && !used.has(`${x},${y}`)) candidates.push({ x, y })
      }
    }
    if (candidates.length === 0) {
      for (let y = r.y; y < r.y + r.h; y++) {
        for (let x = r.x; x < r.x + r.w; x++) {
          if (tiles[y]?.[x] === 'floor' && !used.has(`${x},${y}`)) candidates.push({ x, y })
        }
      }
    }
    return candidates.length > 0 ? candidates[randInt(rng, 0, candidates.length - 1)] : null
  }

  const allFloors = collectFloorCells(tiles)
  const pickFreeAny = (): { x: number; y: number } | null => {
    const candidates = allFloors.filter((c) => !used.has(`${c.x},${c.y}`))
    return candidates.length > 0 ? candidates[randInt(rng, 0, candidates.length - 1)] : null
  }

  /**
   * 判断一个地面格是否处于窄走廊、夹缝或贴墙边缘（不适合放陷阱/宝箱的必经喉道）。
   * 只有上下左右 4 个正交邻居均为可通行非墙格（且不紧贴 1 格宽开口）时才视为安全开阔位。
   */
  const isOpenInteriorCell = (x: number, y: number): boolean => {
    if (tiles[y]?.[x] !== 'floor') return false
    const isWalkable = (tx: number, ty: number): boolean => {
      const t = tiles[ty]?.[tx]
      return t === 'floor' || t === 'water' || t === 'lava'
    }
    const n = isWalkable(x, y - 1)
    const s = isWalkable(x, y + 1)
    const w = isWalkable(x - 1, y)
    const e = isWalkable(x + 1, y)
    if (!(n && s && w && e)) return false
    // 检查四角，避免恰好刷在房间门洞正内侧（某一角紧邻走廊两侧墙体）
    const nw = tiles[y - 1]?.[x - 1] !== 'wall'
    const ne = tiles[y - 1]?.[x + 1] !== 'wall'
    const sw = tiles[y + 1]?.[x - 1] !== 'wall'
    const se = tiles[y + 1]?.[x + 1] !== 'wall'
    const openCorners = (nw ? 1 : 0) + (ne ? 1 : 0) + (sw ? 1 : 0) + (se ? 1 : 0)
    return openCorners >= 3
  }

  let spawnPos: { x: number; y: number } | null = null
  let exitPos: { x: number; y: number } | null = null

  if (opts.placeStairsAndSpawn !== false && allFloors.length > 0) {
    let startPt: { x: number; y: number } | null = null
    let exitPt: { x: number; y: number } | null = null

    if (rooms.length >= 2) {
      const startRoom = rooms[randInt(rng, 0, rooms.length - 1)]
      startRoom.isStart = true
      const sc = roomCenter(startRoom)
      // 选距起始房最远的房间作为楼梯房
      const exitRoom = [...rooms]
        .filter((r) => r.id !== startRoom.id)
        .sort((a, b) => {
          const ca = roomCenter(a)
          const cb = roomCenter(b)
          return Math.hypot(cb.x - sc.x, cb.y - sc.y) - Math.hypot(ca.x - sc.x, ca.y - sc.y)
        })[0]
      if (exitRoom) {
        exitRoom.isExit = true
        exitRoom.isMonsterHouse = exitRoom.isMonsterHouse ?? false
        exitPt = pickFreeInRoom(exitRoom)
      }
      startPt = pickFreeInRoom(startRoom)
    } else if (rooms.length === 1) {
      rooms[0].isStart = true
      rooms[0].isExit = true
      startPt = pickFreeInRoom(rooms[0])
      if (startPt) used.add(`${startPt.x},${startPt.y}`)
      // 挑尽量远的出口点
      const candidates = allFloors.filter((c) => !used.has(`${c.x},${c.y}`))
      if (candidates.length > 0) {
        candidates.sort(
          (a, b) =>
            Math.hypot(b.x - startPt!.x, b.y - startPt!.y) -
            Math.hypot(a.x - startPt!.x, a.y - startPt!.y)
        )
        exitPt = candidates[Math.min(randInt(rng, 0, 5), candidates.length - 1)]
      }
    } else {
      startPt = pickFreeAny()
      if (startPt) {
        used.add(`${startPt.x},${startPt.y}`)
        const candidates = allFloors.filter((c) => !used.has(`${c.x},${c.y}`))
        candidates.sort(
          (a, b) =>
            Math.hypot(b.x - startPt!.x, b.y - startPt!.y) -
            Math.hypot(a.x - startPt!.x, a.y - startPt!.y)
        )
        exitPt = candidates[Math.min(randInt(rng, 0, 8), Math.max(0, candidates.length - 1))] ?? null
      }
    }

    if (startPt) {
      spawnPos = startPt
      used.add(`${startPt.x},${startPt.y}`)
      markers.push({ kind: 'spawn', x: startPt.x, y: startPt.y, label: '起点' })
    }
    if (exitPt) {
      exitPos = exitPt
      used.add(`${exitPt.x},${exitPt.y}`)
      markers.push({ kind: 'stairs_down', x: exitPt.x, y: exitPt.y, label: '楼梯' })
    }
  }

  const treasureCount = clamp(opts.treasureCount ?? 0, 0, 12)
  for (let i = 0; i < treasureCount; i++) {
    const targetRoom =
      rooms.length > 0 ? rooms[randInt(rng, 0, rooms.length - 1)] : null
    const p = targetRoom ? pickFreeInRoom(targetRoom) : pickFreeAny()
    if (!p) break
    used.add(`${p.x},${p.y}`)
    markers.push({ kind: 'treasure', x: p.x, y: p.y, label: '宝箱' })
  }

  // 陷阱放置规则（贴近 PMD 原作）：
  // 1. 仅放在开阔的房间内部格（避开 1 格宽走廊与门洞喉道）
  // 2. 远离起点（曼哈顿距离 > 2）与楼梯（曼哈顿距离 > 1）
  // 3. 陷阱之间尽量不贴脸（曼哈顿距离 > 1）
  const placedTraps: { x: number; y: number }[] = []
  const trapCandidates: { x: number; y: number }[] = []
  if (rooms.length > 0) {
    for (const r of rooms) {
      for (let y = r.y + 1; y < r.y + r.h - 1; y++) {
        for (let x = r.x + 1; x < r.x + r.w - 1; x++) {
          if (isOpenInteriorCell(x, y)) trapCandidates.push({ x, y })
        }
      }
    }
  } else {
    for (const c of allFloors) {
      if (isOpenInteriorCell(c.x, c.y)) trapCandidates.push(c)
    }
  }

  const trapCount = clamp(opts.trapCount ?? 0, 0, 16)
  for (let i = 0; i < trapCount; i++) {
    const safePool = trapCandidates.filter((c) => {
      if (used.has(`${c.x},${c.y}`)) return false
      if (spawnPos && Math.abs(c.x - spawnPos.x) + Math.abs(c.y - spawnPos.y) <= 2) return false
      if (exitPos && Math.abs(c.x - exitPos.x) + Math.abs(c.y - exitPos.y) <= 1) return false
      if (placedTraps.some((t) => Math.abs(c.x - t.x) + Math.abs(c.y - t.y) <= 1)) return false
      return true
    })
    if (safePool.length === 0) break
    const p = safePool[randInt(rng, 0, safePool.length - 1)]
    used.add(`${p.x},${p.y}`)
    placedTraps.push(p)
    markers.push({ kind: 'trap', x: p.x, y: p.y, label: '陷阱' })
  }

  return markers
}

export function createEmptyDungeon(
  width: number,
  height: number,
  seed: string = 'CUSTOM',
  fillTile: DungeonTile = 'floor'
): DungeonMap {
  const w = clamp(Math.floor(width) || 24, 12, 80)
  const h = clamp(Math.floor(height) || 16, 10, 60)
  const tiles = createGrid(w, h, fillTile)
  // 四周默认围一圈墙，方便直接画图
  for (let x = 0; x < w; x++) {
    tiles[0][x] = 'wall'
    tiles[h - 1][x] = 'wall'
  }
  for (let y = 0; y < h; y++) {
    tiles[y][0] = 'wall'
    tiles[y][w - 1] = 'wall'
  }
  return {
    width: w,
    height: h,
    seed: seed.trim() || 'CUSTOM',
    mode: 'large',
    tiles,
    rooms: [{ id: 1, x: 1, y: 1, w: w - 2, h: h - 2, isStart: true }],
    corridors: [],
    markers: []
  }
}

export function generateDungeon(options: DungeonOptions): DungeonMap {
  const width = clamp(Math.floor(options.width) || 30, 12, 80)
  const height = clamp(Math.floor(options.height) || 20, 10, 60)
  const seed = String(options.seed ?? '').trim() || randomSeedString()
  const rng = createRng(seed)

  const normalized: DungeonOptions = {
    ...options,
    width,
    height,
    seed
  }

  const base =
    normalized.mode === 'large'
      ? generateLargeRoomMode(normalized, rng)
      : normalized.mode === 'cave'
        ? generateCaveMode(normalized, rng)
        : generatePmdMode(normalized, rng)

  applyHazards(base.tiles, base.rooms, normalized, rng)
  applyObstacles(base.tiles, base.rooms, normalized, rng)
  const markers = placeMarkers(base.tiles, base.rooms, normalized, rng)

  return {
    width,
    height,
    seed,
    mode: normalized.mode,
    tiles: base.tiles,
    rooms: base.rooms,
    corridors: base.corridors,
    markers
  }
}

/**
 * 为生成的迷宫构建初始战争迷雾多边形（格子坐标，与 MapMemory.fogPolygons 一致）。
 * - 分房模式：每个非起始房间生成一块独立矩形迷雾，DM 可右键单块删除揭开。
 * - 大房间/洞窟模式：生成一个整图矩形迷雾（避开出生点所在 3×3 区域时仍留整图简洁块）。
 */
export function buildDungeonFogPolygons(map: DungeonMap): { x: number; y: number }[][] {
  if (map.mode === 'pmd' && map.rooms.length > 0) {
    const polys: { x: number; y: number }[][] = []
    for (const r of map.rooms) {
      if (r.isStart) continue
      // 外扩 0.5 格覆盖房间边缘墙口，视觉更整洁
      const x1 = Math.max(0, r.x - 0.5)
      const y1 = Math.max(0, r.y - 0.5)
      const x2 = Math.min(map.width, r.x + r.w + 0.5)
      const y2 = Math.min(map.height, r.y + r.h + 0.5)
      polys.push([
        { x: x1, y: y1 },
        { x: x2, y: y1 },
        { x: x2, y: y2 },
        { x: x1, y: y2 }
      ])
    }
    return polys
  }

  return [
    [
      { x: 0, y: 0 },
      { x: map.width, y: 0 },
      { x: map.width, y: map.height },
      { x: 0, y: map.height }
    ]
  ]
}
