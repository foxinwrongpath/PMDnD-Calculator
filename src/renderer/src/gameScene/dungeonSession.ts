import { computed, ref, shallowRef, watch } from 'vue'
import { mapMemory } from '@renderer/model/GlobalMemory'
import {
  applyAssetAsBackground,
  makeUniqueAssetKey,
  normalizeMapAssets,
  saveCurrentBackgroundSettingsToAsset,
  upsertMapAsset
} from '@renderer/model/MapAssets'
import {
  buildDungeonFogPolygons,
  generateDungeon,
  type DungeonMap,
  type DungeonThemeId
} from './dungeonGenerator'
import { renderDungeonToDataUrl } from './dungeonRenderer'
import {
  disposePmdTilesetPack,
  loadPmdTilesetPackFromFiles,
  type LoadedPmdTilesetPack
} from './dungeonTilesetPack'
import {
  clearTilesetPackCache,
  loadTilesetPackFromCache,
  saveTilesetPackToCache
} from './dungeonTilesetCache'
import { showToast } from '@renderer/toast'

const PREF_KEY = 'pmdnd-dungeon-prefs-v1'
interface DungeonPrefs {
  tilesetId?: string
  iconFile?: string
  theme?: DungeonThemeId
}

function readPrefs(): DungeonPrefs {
  try {
    const raw = localStorage.getItem(PREF_KEY)
    return raw ? (JSON.parse(raw) as DungeonPrefs) : {}
  } catch {
    return {}
  }
}

function savePrefs(prefs: DungeonPrefs): void {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(prefs))
  } catch {
    // ignore quota / storage errors
  }
}

const initialPrefs = readPrefs()

export const dungeonMap = ref<DungeonMap | null>(null)
export const dungeonTheme = ref<DungeonThemeId>(initialPrefs.theme || 'cave')
export const dungeonCellSize = ref(50)
export const dungeonShowMarkers = ref(true)
export const dungeonShowGrid = ref(true)
export const dungeonApplyFog = ref(false)

/** 使用 shallowRef 避免 Vue 深度代理 HTMLImageElement */
export const dungeonTilesetPack = shallowRef<LoadedPmdTilesetPack | null>(null)
export const dungeonSelectedTilesetId = ref(initialPrefs.tilesetId || '')
export const dungeonPackError = ref('')
export const dungeonSelectedIconFile = ref(initialPrefs.iconFile || '')

watch([dungeonSelectedTilesetId, dungeonSelectedIconFile, dungeonTheme], () => {
  savePrefs({
    tilesetId: dungeonSelectedTilesetId.value,
    iconFile: dungeonSelectedIconFile.value,
    theme: dungeonTheme.value
  })
})

let restorePromise: Promise<void> | null = null
export function restoreDungeonTilesetFolder(): Promise<void> {
  if (dungeonTilesetPack.value) return Promise.resolve()
  if (restorePromise) return restorePromise
  restorePromise = (async () => {
    const cached = await loadTilesetPackFromCache()
    if (!cached) return
    dungeonTilesetPack.value = cached
    const savedId = readPrefs().tilesetId
    const validSaved =
      savedId && cached.manifest.tilesets.some((t) => t.id === savedId && cached.images.has(t.file.replace(/\\/g, '/')))
    if (validSaved) {
      dungeonSelectedTilesetId.value = savedId!
    } else if (!dungeonSelectedTilesetId.value) {
      const first =
        cached.manifest.tilesets.find((t) => t.id === 'beach-cave') ?? cached.manifest.tilesets[0]
      dungeonSelectedTilesetId.value = first?.id ?? ''
    }
    if (!dungeonSelectedIconFile.value && cached.allIcons.length > 0) {
      dungeonSelectedIconFile.value = cached.allIcons[0].file
    }
    notifyDungeonChanged()
  })().finally(() => {
    restorePromise = null
  })
  return restorePromise
}

export const dungeonAvailableTilesets = computed(() => {
  const pack = dungeonTilesetPack.value
  if (!pack) return []
  return pack.manifest.tilesets.filter((t) => pack.images.has(t.file.replace(/\\/g, '/')))
})

export const dungeonRevision = ref(0)
export function notifyDungeonChanged(): void {
  dungeonRevision.value++
}

export function cloneDungeonMap(m: DungeonMap): DungeonMap {
  return {
    width: m.width,
    height: m.height,
    seed: m.seed,
    mode: m.mode,
    tiles: m.tiles.map((row) => [...row]),
    rooms: m.rooms.map((r) => ({ ...r })),
    corridors: m.corridors.map((c) => ({ ...c })),
    markers: m.markers.map((mk) => ({ ...mk }))
  }
}

export function ensureDungeonMap(): DungeonMap {
  if (!dungeonMap.value) {
    dungeonMap.value = generateDungeon({
      mode: 'pmd',
      width: 30,
      height: 20,
      seed: 'PMD-START',
      sectorsX: 3,
      sectorsY: 2,
      corridorWidth: 1,
      extraLoops: 2,
      hazardTile: 'water',
      hazardDensity: 0.35,
      obstacleDensity: 0,
      monsterHouse: true,
      placeStairsAndSpawn: true,
      treasureCount: 2,
      trapCount: 3,
      theme: dungeonTheme.value,
      cellSize: dungeonCellSize.value
    })
  }
  return dungeonMap.value
}

export async function loadDungeonTilesetFolder(files: FileList | File[]): Promise<boolean> {
  dungeonPackError.value = ''
  if (!files || files.length === 0) return false
  try {
    const loaded = await loadPmdTilesetPackFromFiles(files)
    disposePmdTilesetPack(dungeonTilesetPack.value)
    dungeonTilesetPack.value = loaded
    const first =
      loaded.manifest.tilesets.find((t) => t.id === 'beach-cave') ?? loaded.manifest.tilesets[0]
    dungeonSelectedTilesetId.value = first?.id ?? ''
    if (!dungeonSelectedIconFile.value && loaded.allIcons.length > 0) {
      dungeonSelectedIconFile.value = loaded.allIcons[0].file
    }
    notifyDungeonChanged()
    // 异步持久化到 IndexedDB，下次打开计算器自动恢复，无需重复导入
    saveTilesetPackToCache(loaded.manifest, files)
      .then(() => {
        showToast(`已加载并缓存 ${loaded.images.size} 套瓦片集、${loaded.allIcons.length} 个图标`, 'success')
      })
      .catch(() => {
        showToast(`已加载 ${loaded.images.size} 套瓦片集（浏览器存储受限，未写入缓存）`, 'info')
      })
    return true
  } catch (err) {
    dungeonPackError.value = err instanceof Error ? err.message : String(err)
    showToast(dungeonPackError.value, 'error')
    return false
  }
}

export function clearDungeonTilesetFolder(): void {
  disposePmdTilesetPack(dungeonTilesetPack.value)
  dungeonTilesetPack.value = null
  dungeonSelectedTilesetId.value = ''
  clearTilesetPackCache().catch(() => {})
  notifyDungeonChanged()
}

export function applyDungeonAsBackground(): string {
  const m = ensureDungeonMap()
  const mm = mapMemory.value
  normalizeMapAssets(mm)
  const cs = Math.max(16, Math.floor(dungeonCellSize.value || 50))
  const dataUrl = renderDungeonToDataUrl(m, {
    theme: dungeonTheme.value,
    cellSize: cs,
    showMarkers: dungeonShowMarkers.value,
    showGrid: dungeonShowGrid.value,
    tilesetPack: dungeonTilesetPack.value,
    tilesetId: dungeonSelectedTilesetId.value || undefined
  })
  const w = m.width * cs
  const h = m.height * cs
  const modeTag = m.mode === 'pmd' ? 'pmd' : m.mode === 'large' ? 'room' : 'cave'
  const key = makeUniqueAssetKey(mm, `dungeon-${modeTag}-${m.seed}`)
  const asset = upsertMapAsset(mm, key, dataUrl, 'background', w, h)
  applyAssetAsBackground(mm, asset)
  mm.cellSize = cs
  mm.offsetX = 0
  mm.offsetY = 0
  mm.bgWorldW = w
  mm.bgWorldH = h
  saveCurrentBackgroundSettingsToAsset(mm, asset)

  if (dungeonApplyFog.value) {
    mm.fogPolygons = buildDungeonFogPolygons(m)
    mm.fogVisible = true
  }

  const msg = dungeonApplyFog.value
    ? `已应用迷宫背景「${key}」并覆盖 ${mm.fogPolygons.length} 块战争迷雾`
    : `已应用迷宫背景「${key}」（${w}×${h} px，每格 ${cs} px）`
  showToast(msg, 'success')
  return msg
}

export function exportDungeonPng(withMarkers: boolean): void {
  const m = ensureDungeonMap()
  const cs = Math.max(16, Math.floor(dungeonCellSize.value || 50))
  const dataUrl = renderDungeonToDataUrl(m, {
    theme: dungeonTheme.value,
    cellSize: cs,
    showMarkers: withMarkers,
    showGrid: dungeonShowGrid.value,
    tilesetPack: dungeonTilesetPack.value,
    tilesetId: dungeonSelectedTilesetId.value || undefined
  })
  const a = document.createElement('a')
  a.href = dataUrl
  a.download = `dungeon-${m.mode}-${m.seed}-${withMarkers ? 'dm' : 'pl'}.png`
  a.click()
}
