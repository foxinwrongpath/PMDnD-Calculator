import { createHash } from 'crypto'
import * as fs from 'fs'
import * as path from 'path'

const ASSET_REF_PREFIX = 'asset-ref:'
const DATA_URL_IMAGE_RE = /^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/

export interface QuickSaveMetaEntry {
  mtimeMs: number
  size: number
  characterCount: number
}

const MIME_TO_EXT: Record<string, string> = {
  png: 'png',
  jpeg: 'jpg',
  jpg: 'jpg',
  webp: 'webp',
  gif: 'gif',
  'svg+xml': 'svg'
}

const EXT_TO_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml'
}

function getAssetsDir(saveDir: string): string {
  return path.join(saveDir, 'assets')
}

function getMetaFilePath(saveDir: string): string {
  return path.join(saveDir, 'quick-save-meta.json')
}

export function readQuickSaveMeta(saveDir: string): Record<string, QuickSaveMetaEntry> {
  try {
    const filePath = getMetaFilePath(saveDir)
    if (!fs.existsSync(filePath)) return {}
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8'))
    return raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, QuickSaveMetaEntry>)
      : {}
  } catch {
    return {}
  }
}

export function writeQuickSaveMeta(
  saveDir: string,
  meta: Record<string, QuickSaveMetaEntry>
): void {
  try {
    fs.mkdirSync(saveDir, { recursive: true })
    fs.writeFileSync(getMetaFilePath(saveDir), JSON.stringify(meta, null, 2))
  } catch {
    // 元数据缓存写入失败不影响主存档
  }
}

export function updateQuickSaveMetaEntry(
  saveDir: string,
  fileName: string,
  entry: QuickSaveMetaEntry
): void {
  const meta = readQuickSaveMeta(saveDir)
  meta[fileName] = entry
  writeQuickSaveMeta(saveDir, meta)
}

export function deleteQuickSaveMetaEntry(saveDir: string, fileName: string): void {
  const meta = readQuickSaveMeta(saveDir)
  if (!(fileName in meta)) return
  delete meta[fileName]
  writeQuickSaveMeta(saveDir, meta)
}

/**
 * 将快速存档 JSON 中的 map.assets[].dataUrl (base64 图片) 按内容哈希外置到 saveDir/assets/，
 * 避免多个快速存档槽位重复存储同一批大图。
 */
export function externalizeQuickSaveAssets(
  json: string,
  saveDir: string
): { json: string; characterCount: number } {
  try {
    const parsed = JSON.parse(json) as {
      creatures?: unknown[]
      map?: { assets?: Array<{ dataUrl?: unknown }> }
    }
    const characterCount = Array.isArray(parsed.creatures) ? parsed.creatures.length : 0
    const assets = parsed.map?.assets
    if (!Array.isArray(assets) || assets.length === 0) {
      return { json, characterCount }
    }

    const assetsDir = getAssetsDir(saveDir)
    let changed = false
    for (const asset of assets) {
      if (!asset || typeof asset.dataUrl !== 'string') continue
      const match = DATA_URL_IMAGE_RE.exec(asset.dataUrl)
      if (!match) continue
      const subtype = match[1].toLowerCase()
      const ext = MIME_TO_EXT[subtype]
      if (!ext) continue
      const bytes = Buffer.from(match[2], 'base64')
      const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 24)
      const fileName = `${hash}.${ext}`
      const targetPath = path.join(assetsDir, fileName)
      if (!fs.existsSync(targetPath)) {
        fs.mkdirSync(assetsDir, { recursive: true })
        fs.writeFileSync(targetPath, bytes)
      }
      asset.dataUrl = `${ASSET_REF_PREFIX}${fileName}`
      changed = true
    }

    return { json: changed ? JSON.stringify(parsed) : json, characterCount }
  } catch {
    return { json, characterCount: 0 }
  }
}

/**
 * 读取快速存档时将 asset-ref:<hash>.<ext> 还原为 data:image/...;base64,...。
 * 对不含引用的旧存档直接原样返回，保持 100% 向后兼容。
 */
export function hydrateQuickSaveAssets(json: string, saveDir: string): string {
  if (!json.includes(ASSET_REF_PREFIX)) return json
  try {
    const parsed = JSON.parse(json) as {
      map?: { assets?: Array<{ dataUrl?: unknown }> }
    }
    const assets = parsed.map?.assets
    if (!Array.isArray(assets) || assets.length === 0) return json

    const assetsDir = getAssetsDir(saveDir)
    let changed = false
    for (const asset of assets) {
      if (!asset || typeof asset.dataUrl !== 'string') continue
      if (!asset.dataUrl.startsWith(ASSET_REF_PREFIX)) continue
      const fileName = path.basename(asset.dataUrl.slice(ASSET_REF_PREFIX.length))
      const targetPath = path.join(assetsDir, fileName)
      if (!fs.existsSync(targetPath)) continue
      const ext = path.extname(fileName).slice(1).toLowerCase()
      const mime = EXT_TO_MIME[ext]
      if (!mime) continue
      const bytes = fs.readFileSync(targetPath)
      asset.dataUrl = `data:${mime};base64,${bytes.toString('base64')}`
      changed = true
    }

    return changed ? JSON.stringify(parsed) : json
  } catch {
    return json
  }
}
