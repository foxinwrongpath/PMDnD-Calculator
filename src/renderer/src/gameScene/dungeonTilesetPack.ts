/**
 * 本地 PMD 47-tile 自动拼接瓦片集包（pmd-autotile-pack-v1）加载与掩码查表。
 * 瓦片本身保存在用户本地目录，不随开源仓库分发。
 */

export interface PmdLegendEntry {
  row: number
  col: number
  mask: number
}

export interface PmdTilesetEntry {
  id: string
  name: string
  category: 'dungeons' | 'unused' | string
  file: string
  tileSize: number
  hasWater: boolean
}

export interface PmdTilesetIcons {
  stairs_down?: string
  stairs_up?: string
  trap?: string
  spawn?: string
  treasure?: string
}

export const PMD_TILESET_ZH_NAMES: Record<string, string> = {
  'amp-plains': '电击草原',
  'apple-woods': '苹果森林',
  'beach-cave': '海岸洞窟',
  'bottomless-sea': '无底之海',
  'brine-cave': '咸水洞窟',
  'chasm-cave-b01f-b04f': '深渊洞窟 B01F-B04F',
  'chasm-cave-b05f-b08f': '深渊洞窟 B05F-B08F',
  'concealed-ruins': '隐藏遗迹',
  'craggy-coast': '峭壁海岸',
  'crystal-cave-b01f-b05f': '水晶洞窟 B01F-B05F',
  'crystal-cave-b06f-b11f': '水晶洞窟 B06F-B11F',
  'crystal-crossing': '水晶交叉路',
  'dark-crater': '暗黑火山口',
  'dark-hill-01f-06f': '暗黑丘陵 01F-06F',
  'dark-hill-07f-15f': '暗黑丘陵 07F-15F',
  'deep-dark-crater': '暗黑火山口深处',
  'deep-dusk-forest-01f-06f': '黄昏森林深处 01F-06F',
  'deep-dusk-forest-07f-12f': '黄昏森林深处 07F-12F',
  'deep-sealed-ruin': '封印遗迹深处',
  'drenched-bluff': '湿漉断崖',
  'dusk-forest-01f-04f': '黄昏森林 01F-04F',
  'dusk-forest-05f-08f': '黄昏森林 05F-08F',
  'far-amp-plains': '电击草原深处',
  'final-maze-b23f': '最终迷宫 B23F',
  'foggy-forest': '迷雾森林',
  'forest-path': '森林小径',
  'golden-chamber': '黄金密室',
  'hidden-highland': '幻之高地',
  'hidden-land': '幻之大陆',
  'ice-aegis-cave': '神柱洞窟·冰',
  'lower-brine-cave': '咸水洞窟下层',
  'lush-prairie': '青翠草原',
  'miracle-sea': '奇迹之海',
  'mt-bristle': '鬃毛山',
  'mt-horn': '尖角山',
  'mt-travail': '修行山',
  'mystery-jungle-01f-15f': '神秘丛林 01F-15F',
  'mystery-jungle-16f-30f': '神秘丛林 16F-30F',
  'mystifying-forest': '幽暗森林',
  'northern-desert-01f-07f': '北方沙漠 01F-07F',
  'northern-desert-08f-15f': '北方沙漠 08F-15F',
  'quicksand-cave': '流沙洞窟',
  'quicksand-pit': '流沙地底',
  'rock-aegis-cave': '神柱洞窟·岩',
  'rock-path': '岩石小径',
  'sealed-ruin': '封印遗迹',
  'shimmer-desert': '灼热沙漠',
  'side-path': '岔路',
  'spacial-rift-b01f-b14f': '空间裂缝 B01F-B14F',
  'spacial-rift-b15f': '空间裂缝 B15F',
  'steam-cave': '蒸汽洞窟',
  'steel-aegis-cave': '神柱洞窟·钢',
  'surrounded-sea': '环绕之海',
  'temporal-spire': '时之尖塔',
  'temporal-tower': '时之塔',
  'test-dungeon': '测试迷宫',
  'the-nightmare': '噩梦',
  'tiny-meadow': '小小草原',
  'treeshroud-forest-01f-08f': '树荫森林 01F-08F',
  'treeshroud-forest-09f-21f': '树荫森林 09F-21F',
  'waterfall-cave': '瀑布洞窟',
  'world-abyss-b16f-b30f': '世界深渊 B16F-B30F',
  'zero-isle-east-b15f-b25f': '零之岛东部 B15F-B25F',
  'zero-isle-east-b26f-b40f': '零之岛东部 B26F-B40F',
  'zero-isle-south-b01f-b03f': '零之岛南部 B01F-B03F',
  'zero-isle-south-b04f-b07f': '零之岛南部 B04F-B07F',
  'unused-tileset-id-13': '未使用瓦片集 #13',
  'unused-tileset-id-21': '未使用瓦片集 #21',
  'unused-tileset-id-32': '未使用瓦片集 #32',
  'unused-tileset-id-41': '未使用瓦片集 #41',
  'unused-tileset-id-44': '未使用瓦片集 #44',
  'unused-tileset-id-47': '未使用瓦片集 #47',
  'unused-tileset-id-86': '未使用瓦片集 #86'
}

export function getTilesetDisplayName(entry: PmdTilesetEntry): string {
  return PMD_TILESET_ZH_NAMES[entry.id] ?? entry.name
}

export interface PmdTilesetManifest {
  format: 'pmd-autotile-pack-v1'
  tileSize: number
  colsPerLayer: number
  rows: number
  layers: string[]
  legend: PmdLegendEntry[]
  tilesets: PmdTilesetEntry[]
  icons?: PmdTilesetIcons
}

export interface PmdIconEntry {
  file: string
  name: string
  category: 'item' | 'tile'
  url: string
}

export interface LoadedPmdTilesetPack {
  manifest: PmdTilesetManifest
  /** key: entry.file (normalized with forward slash) -> HTMLImageElement */
  images: Map<string, HTMLImageElement>
  /** key: 'stairs_down' | 'spawn' | 'treasure' | 'trap' -> HTMLImageElement */
  iconImages: Map<string, HTMLImageElement>
  /** key: lowercase relative path (e.g. icons/items/item_001.png) -> HTMLImageElement */
  allIconImages: Map<string, HTMLImageElement>
  /** 已自动发现的全部地格/陷阱/宝箱/物品图标列表（用于编辑器图标选择器） */
  allIcons: PmdIconEntry[]
  /** 8-bit neighbor mask -> { row, col } (47-tile blob autotile) */
  maskToCoord: Map<number, { row: number; col: number }>
  /** Fallback full tile coordinate (usually mask 255) */
  fullCoord: { row: number; col: number }
}

/**
 * 归一化 8 邻接掩码（Blob 47-tile 规则）：
 * 只有当两个正交邻边同时存在时，对角位才参与拼接。
 * Bit 顺序与切片脚本一致：N=1, E=2, S=4, W=8, NE=16, SE=32, SW=64, NW=128
 */
export function normalizeBlobMask(rawMask: number): number {
  const n = (rawMask & 1) !== 0
  const e = (rawMask & 2) !== 0
  const s = (rawMask & 4) !== 0
  const w = (rawMask & 8) !== 0
  let m = rawMask & 15
  if (n && e && (rawMask & 16)) m |= 16
  if (s && e && (rawMask & 32)) m |= 32
  if (s && w && (rawMask & 64)) m |= 64
  if (n && w && (rawMask & 128)) m |= 128
  return m
}

export function buildMaskLookup(legend: PmdLegendEntry[]): {
  maskToCoord: Map<number, { row: number; col: number }>
  fullCoord: { row: number; col: number }
} {
  const map = new Map<number, { row: number; col: number }>()
  let fullCoord = { row: 1, col: 1 }
  for (const e of legend) {
    const nm = normalizeBlobMask(e.mask)
    map.set(nm, { row: e.row, col: e.col })
    if (nm === 255) fullCoord = { row: e.row, col: e.col }
  }
  return { maskToCoord: map, fullCoord }
}

function normalizeRelPath(webkitRelativePath: string): string {
  const parts = webkitRelativePath.replace(/\\/g, '/').split('/')
  // 去掉顶层文件夹名（如 sliced/dungeons/beach-cave.png -> dungeons/beach-cave.png）
  return parts.length > 1 ? parts.slice(1).join('/') : parts[0]
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error(`图片加载失败: ${file.name}`))
    }
    img.src = url
  })
}

export function disposePmdTilesetPack(pack: LoadedPmdTilesetPack | null): void {
  if (!pack) return
  for (const img of pack.images.values()) {
    if (img.src.startsWith('blob:')) URL.revokeObjectURL(img.src)
  }
  for (const img of pack.iconImages.values()) {
    if (img.src.startsWith('blob:')) URL.revokeObjectURL(img.src)
  }
  for (const img of pack.allIconImages.values()) {
    if (img.src.startsWith('blob:')) URL.revokeObjectURL(img.src)
  }
  pack.images.clear()
  pack.iconImages.clear()
  pack.allIconImages.clear()
  pack.allIcons.length = 0
}

export async function loadPmdTilesetPackFromFiles(
  fileList: FileList | File[]
): Promise<LoadedPmdTilesetPack> {
  const files = Array.from(fileList)
  const fileMap = new Map<string, File>()
  let manifestFile: File | null = null

  for (const f of files) {
    const rel = f.webkitRelativePath ? normalizeRelPath(f.webkitRelativePath) : f.name
    fileMap.set(rel.toLowerCase(), f)
    if (rel.toLowerCase() === 'manifest.json' || f.name.toLowerCase() === 'manifest.json') {
      manifestFile = f
    }
  }

  if (!manifestFile) {
    throw new Error('所选文件夹中未找到 manifest.json，请选择 sliced 目录')
  }

  const manifest = JSON.parse(await manifestFile.text()) as PmdTilesetManifest
  if (manifest.format !== 'pmd-autotile-pack-v1' || !Array.isArray(manifest.tilesets)) {
    throw new Error('manifest.json 格式不受支持')
  }

  const images = new Map<string, HTMLImageElement>()
  for (const entry of manifest.tilesets) {
    const key = entry.file.replace(/\\/g, '/')
    const f = fileMap.get(key.toLowerCase())
    if (!f) continue
    try {
      const img = await loadImageFromFile(f)
      images.set(key, img)
    } catch {
      // 跳过损坏的单张图片，不影响整体加载
    }
  }

  const allIconImages = new Map<string, HTMLImageElement>()
  const allIcons: PmdIconEntry[] = []
  const iconEntries = Array.from(fileMap.entries())
    .filter(([rel]) => rel.endsWith('.png') && (rel.startsWith('icons/items/') || rel.startsWith('icons/tiles/')))
    .sort(([a], [b]) => a.localeCompare(b))

  for (const [rel, f] of iconEntries) {
    try {
      const img = await loadImageFromFile(f)
      allIconImages.set(rel, img)
      const isTile = rel.startsWith('icons/tiles/')
      const baseName = rel.split('/').pop()?.replace(/\.png$/i, '') ?? rel
      allIcons.push({
        file: rel,
        name: baseName,
        category: isTile ? 'tile' : 'item',
        url: img.src
      })
    } catch {
      // 跳过单个损坏图标
    }
  }

  const iconImages = new Map<string, HTMLImageElement>()
  if (manifest.icons) {
    for (const [iconKey, relFile] of Object.entries(manifest.icons)) {
      if (!relFile) continue
      const normalized = String(relFile).replace(/\\/g, '/').toLowerCase()
      const existing = allIconImages.get(normalized)
      if (existing) {
        iconImages.set(iconKey, existing)
        continue
      }
      const f = fileMap.get(normalized)
      if (!f) continue
      try {
        iconImages.set(iconKey, await loadImageFromFile(f))
      } catch {
        // 忽略单个损坏图标
      }
    }
  }

  const { maskToCoord, fullCoord } = buildMaskLookup(manifest.legend ?? [])
  return { manifest, images, iconImages, allIconImages, allIcons, maskToCoord, fullCoord }
}
