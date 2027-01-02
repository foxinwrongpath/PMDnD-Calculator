import {
  buildMaskLookup,
  type LoadedPmdTilesetPack,
  type PmdIconEntry,
  type PmdTilesetManifest
} from './dungeonTilesetPack'

const DB_NAME = 'pmdnd-dungeon-tileset-pack'
const DB_VERSION = 1
const STORE_NAME = 'pack'
const KEY_META = 'meta'
const KEY_FILES = 'files'

interface StoredPackFile {
  rel: string
  blob: Blob
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME)
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('无法打开本地缓存数据库'))
  })
}

function idbGet<T>(db: IDBDatabase, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly')
    const store = tx.objectStore(STORE_NAME)
    const req = store.get(key)
    req.onsuccess = () => resolve(req.result as T | undefined)
    req.onerror = () => reject(req.error)
  })
}

function idbPut(db: IDBDatabase, key: string, value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    tx.objectStore(STORE_NAME).put(value, key)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

function idbClear(db: IDBDatabase): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    tx.objectStore(STORE_NAME).clear()
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

function loadImageFromBlob(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob)
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('缓存图片读取失败'))
    }
    img.src = url
  })
}

function normalizeRelPath(webkitRelativePath: string, name: string): string {
  const raw = (webkitRelativePath || name).replace(/\\/g, '/')
  const parts = raw.split('/')
  return parts.length > 1 ? parts.slice(1).join('/') : parts[0]
}

export async function saveTilesetPackToCache(
  manifest: PmdTilesetManifest,
  fileList: FileList | File[]
): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  const files: StoredPackFile[] = []
  for (const f of Array.from(fileList)) {
    const rel = normalizeRelPath(f.webkitRelativePath, f.name).toLowerCase()
    if (rel.endsWith('.png')) {
      files.push({ rel, blob: f })
    }
  }
  const db = await openDb()
  try {
    await idbPut(db, KEY_META, manifest)
    await idbPut(db, KEY_FILES, files)
  } finally {
    db.close()
  }
}

export async function clearTilesetPackCache(): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  const db = await openDb()
  try {
    await idbClear(db)
  } finally {
    db.close()
  }
}

export async function loadTilesetPackFromCache(): Promise<LoadedPmdTilesetPack | null> {
  if (typeof indexedDB === 'undefined') return null
  let db: IDBDatabase | null = null
  try {
    db = await openDb()
    const manifest = await idbGet<PmdTilesetManifest>(db, KEY_META)
    const files = await idbGet<StoredPackFile[]>(db, KEY_FILES)
    if (!manifest || manifest.format !== 'pmd-autotile-pack-v1' || !Array.isArray(files)) {
      return null
    }

    const blobMap = new Map<string, Blob>()
    for (const item of files) blobMap.set(item.rel, item.blob)

    const images = new Map<string, HTMLImageElement>()
    for (const entry of manifest.tilesets) {
      const key = entry.file.replace(/\\/g, '/')
      const blob = blobMap.get(key.toLowerCase())
      if (!blob) continue
      try {
        images.set(key, await loadImageFromBlob(blob))
      } catch {
        // skip broken entry
      }
    }

    const allIconImages = new Map<string, HTMLImageElement>()
    const allIcons: PmdIconEntry[] = []
    const iconEntries = Array.from(blobMap.entries())
      .filter(([rel]) => rel.endsWith('.png') && (rel.startsWith('icons/items/') || rel.startsWith('icons/tiles/')))
      .sort(([a], [b]) => a.localeCompare(b))

    for (const [rel, blob] of iconEntries) {
      try {
        const img = await loadImageFromBlob(blob)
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
        // skip broken icon
      }
    }

    const iconImages = new Map<string, HTMLImageElement>()
    if (manifest.icons) {
      for (const [iconKey, relFile] of Object.entries(manifest.icons)) {
        if (!relFile) continue
        const norm = String(relFile).replace(/\\/g, '/').toLowerCase()
        const existing = allIconImages.get(norm)
        if (existing) {
          iconImages.set(iconKey, existing)
          continue
        }
        const blob = blobMap.get(norm)
        if (!blob) continue
        try {
          iconImages.set(iconKey, await loadImageFromBlob(blob))
        } catch {
          // skip
        }
      }
    }

    const { maskToCoord, fullCoord } = buildMaskLookup(manifest.legend ?? [])
    return { manifest, images, iconImages, allIconImages, allIcons, maskToCoord, fullCoord }
  } catch {
    return null
  } finally {
    db?.close()
  }
}
