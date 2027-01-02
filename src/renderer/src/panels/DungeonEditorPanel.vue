<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  createEmptyDungeon,
  type DungeonMap,
  type DungeonMarkerKind,
  type DungeonTile
} from '@renderer/gameScene/dungeonGenerator'
import { DUNGEON_THEMES, renderDungeonToCanvas } from '@renderer/gameScene/dungeonRenderer'
import { getTilesetDisplayName } from '@renderer/gameScene/dungeonTilesetPack'
import {
  applyDungeonAsBackground,
  cloneDungeonMap,
  dungeonApplyFog,
  dungeonAvailableTilesets,
  dungeonCellSize,
  dungeonMap,
  dungeonRevision,
  dungeonSelectedIconFile,
  dungeonSelectedTilesetId,
  dungeonShowGrid,
  dungeonShowMarkers,
  dungeonTheme,
  dungeonTilesetPack,
  ensureDungeonMap,
  exportDungeonPng,
  loadDungeonTilesetFolder,
  notifyDungeonChanged,
  restoreDungeonTilesetFolder
} from '@renderer/gameScene/dungeonSession'

type EditorTool = 'view' | 'brush' | 'rect'
type EditorBrush = DungeonTile | 'spawn' | 'stairs_down' | 'treasure' | 'trap' | 'item' | 'erase_marker'

const editorTool = ref<EditorTool>('brush')
const editorBrush = ref<EditorBrush>('floor')
const iconFilter = ref<'all' | 'item' | 'tile'>('all')
const showIconSidebar = ref(true)
const zoom = ref<'fit' | number>('fit')

const blankW = ref(30)
const blankH = ref(20)

const undoStack = ref<DungeonMap[]>([])
const redoStack = ref<DungeonMap[]>([])

const packInputRef = ref<HTMLInputElement | null>(null)
const canvasRef = ref<HTMLCanvasElement | null>(null)
const stageRef = ref<HTMLDivElement | null>(null)

const isSpaceDown = ref(false)
const isPanning = ref(false)
let panStartX = 0
let panStartY = 0
let panScrollLeft = 0
let panScrollTop = 0

let isPointerDown = false
let pointerMode: 'paint' | 'erase' | 'rect' = 'paint'
let rectStart: { x: number; y: number } | null = null
let rectEnd: { x: number; y: number } | null = null
let lastBrushCell = ''

const terrainBrushes: { id: DungeonTile; label: string }[] = [
  { id: 'wall', label: '墙' },
  { id: 'floor', label: '地' },
  { id: 'water', label: '水' },
  { id: 'lava', label: '熔岩' },
  { id: 'pit', label: '坑' }
]

const markerBrushes: { id: EditorBrush; label: string }[] = [
  { id: 'spawn', label: '起点' },
  { id: 'stairs_down', label: '楼梯' },
  { id: 'treasure', label: '宝箱' },
  { id: 'trap', label: '陷阱' },
  { id: 'item', label: '物品' },
  { id: 'erase_marker', label: '擦标记' }
]

const isTerrainBrush = (b: EditorBrush): b is DungeonTile =>
  b === 'wall' || b === 'floor' || b === 'water' || b === 'lava' || b === 'pit' || b === 'obstacle'

const filteredIcons = computed(() => {
  const list = dungeonTilesetPack.value?.allIcons ?? []
  if (iconFilter.value === 'all') return list
  return list.filter((it) => it.category === iconFilter.value)
})

const zoomLabel = computed(() => (zoom.value === 'fit' ? '适应' : `${Math.round(zoom.value * 100)}%`))

const canvasStyle = computed(() => {
  if (zoom.value === 'fit') return { maxWidth: '100%', height: 'auto' }
  const c = canvasRef.value
  if (!c || c.width <= 0) return { maxWidth: '100%', height: 'auto' }
  return {
    width: `${Math.round(c.width * zoom.value)}px`,
    height: `${Math.round(c.height * zoom.value)}px`,
    maxWidth: 'none'
  }
})

const mapStats = computed(() => {
  const m = dungeonMap.value
  if (!m) return ''
  return `${m.width}×${m.height} · 标记 ${m.markers.length} · ${dungeonCellSize.value}px/格`
})

function currentZoomNumeric(): number {
  if (typeof zoom.value === 'number') return zoom.value
  const c = canvasRef.value
  if (!c || c.width <= 0) return 1
  return c.getBoundingClientRect().width / c.width || 1
}

function clampZoom(v: number): number {
  return Math.max(0.4, Math.min(4, Math.round(v * 100) / 100))
}

function stepZoom(dir: 1 | -1): void {
  const steps = [0.5, 0.75, 1, 1.5, 2, 2.5, 3, 4]
  const cur = currentZoomNumeric()
  const idx = steps.findIndex((s) => s >= cur - 0.02)
  if (dir > 0) zoom.value = steps[Math.min(steps.length - 1, (idx < 0 ? 2 : idx) + 1)]
  else zoom.value = steps[Math.max(0, (idx < 0 ? 2 : idx) - 1)]
}

function onStageWheel(e: WheelEvent): void {
  const stage = stageRef.value
  const c = canvasRef.value
  if (!stage || !c || c.width <= 0) return
  const oldZoom = currentZoomNumeric()
  // 按 deltaY 幅度平滑缩放，并钳制单次最大幅度（避免触控板/平滑滚轮一次跳到最大）
  const dy = Math.max(-100, Math.min(100, e.deltaY))
  if (dy === 0) return
  const factor = Math.pow(1.0015, -dy)
  const newZoom = clampZoom(oldZoom * factor)
  if (Math.abs(newZoom - oldZoom) < 0.005) return

  // 保持鼠标指向的画布坐标相对稳定
  const rect = c.getBoundingClientRect()
  const relX = (e.clientX - rect.left) / Math.max(1, rect.width)
  const relY = (e.clientY - rect.top) / Math.max(1, rect.height)

  zoom.value = newZoom
  nextTick(() => {
    const nr = c.getBoundingClientRect()
    const targetClientX = nr.left + relX * nr.width
    const targetClientY = nr.top + relY * nr.height
    stage.scrollLeft += targetClientX - e.clientX
    stage.scrollTop += targetClientY - e.clientY
  })
}

function pushUndo(): void {
  if (!dungeonMap.value) return
  undoStack.value.push(cloneDungeonMap(dungeonMap.value))
  if (undoStack.value.length > 40) undoStack.value.shift()
  redoStack.value = []
}

function undoEdit(): void {
  const prev = undoStack.value.pop()
  if (!prev || !dungeonMap.value) return
  redoStack.value.push(cloneDungeonMap(dungeonMap.value))
  dungeonMap.value = prev
  notifyDungeonChanged()
}

function redoEdit(): void {
  const next = redoStack.value.pop()
  if (!next || !dungeonMap.value) return
  undoStack.value.push(cloneDungeonMap(dungeonMap.value))
  dungeonMap.value = next
  notifyDungeonChanged()
}

function newBlankMap(): void {
  pushUndo()
  dungeonMap.value = createEmptyDungeon(blankW.value, blankH.value, 'CUSTOM', 'floor')
  editorTool.value = 'brush'
  notifyDungeonChanged()
}

function selectBrush(b: EditorBrush): void {
  editorBrush.value = b
  if (editorTool.value === 'view') editorTool.value = 'brush'
  if (b === 'item') {
    showIconSidebar.value = true
    if (!dungeonSelectedIconFile.value && filteredIcons.value.length > 0) {
      dungeonSelectedIconFile.value = filteredIcons.value[0].file
    }
  }
}

function pickIcon(file: string): void {
  dungeonSelectedIconFile.value = file
  editorBrush.value = 'item'
  editorTool.value = 'brush'
}

function renderCanvas(): void {
  const m = dungeonMap.value
  if (!canvasRef.value || !m) return
  const cs = dungeonSelectedTilesetId.value ? 24 : 28
  renderDungeonToCanvas(canvasRef.value, m, {
    theme: dungeonTheme.value,
    cellSize: cs,
    showMarkers: dungeonShowMarkers.value,
    showGrid: dungeonShowGrid.value,
    tilesetPack: dungeonTilesetPack.value,
    tilesetId: dungeonSelectedTilesetId.value || undefined
  })
  if (rectStart && rectEnd) {
    const ctx = canvasRef.value.getContext('2d')
    if (ctx) {
      const x1 = Math.min(rectStart.x, rectEnd.x) * cs
      const y1 = Math.min(rectStart.y, rectEnd.y) * cs
      const rw = (Math.abs(rectEnd.x - rectStart.x) + 1) * cs
      const rh = (Math.abs(rectEnd.y - rectStart.y) + 1) * cs
      ctx.save()
      ctx.fillStyle = 'rgba(56, 189, 248, 0.28)'
      ctx.strokeStyle = '#0284c7'
      ctx.lineWidth = 2
      ctx.fillRect(x1, y1, rw, rh)
      ctx.strokeRect(x1 + 1, y1 + 1, rw - 2, rh - 2)
      ctx.restore()
    }
  }
}

function pointToCell(e: PointerEvent): { x: number; y: number } | null {
  const canvas = canvasRef.value
  const m = dungeonMap.value
  if (!canvas || !m) return null
  const r = canvas.getBoundingClientRect()
  if (r.width <= 0 || r.height <= 0) return null
  const gx = Math.floor(((e.clientX - r.left) / r.width) * m.width)
  const gy = Math.floor(((e.clientY - r.top) / r.height) * m.height)
  if (gx < 0 || gy < 0 || gx >= m.width || gy >= m.height) return null
  return { x: gx, y: gy }
}

function applyBrushAt(gx: number, gy: number): void {
  const m = dungeonMap.value
  if (!m) return
  const b = editorBrush.value
  if (isTerrainBrush(b)) {
    m.tiles[gy][gx] = b
    return
  }
  m.markers = m.markers.filter((mk) => !(mk.x === gx && mk.y === gy))
  if (b === 'erase_marker') return
  if (b === 'item') {
    m.markers.push({
      kind: 'item',
      x: gx,
      y: gy,
      iconFile: dungeonSelectedIconFile.value || undefined
    })
  } else {
    m.markers.push({ kind: b as DungeonMarkerKind, x: gx, y: gy })
  }
}

function eraseAt(gx: number, gy: number): void {
  const m = dungeonMap.value
  if (!m) return
  const before = m.markers.length
  m.markers = m.markers.filter((mk) => !(mk.x === gx && mk.y === gy))
  if (m.markers.length === before) {
    m.tiles[gy][gx] = 'floor'
  }
}

function startPan(e: PointerEvent): void {
  const stage = stageRef.value
  if (!stage) return
  isPanning.value = true
  panStartX = e.clientX
  panStartY = e.clientY
  panScrollLeft = stage.scrollLeft
  panScrollTop = stage.scrollTop
  e.preventDefault()
}

function onStagePointerDown(e: PointerEvent): void {
  // 中键、Space+左键、或浏览模式下左键 -> 平移动画布
  if (e.button === 1 || (e.button === 0 && (isSpaceDown.value || editorTool.value === 'view'))) {
    startPan(e)
    return
  }
}

function onPointerDown(e: PointerEvent): void {
  // 中键、Space+左键、或浏览模式下左键 -> 交给平移
  if (e.button === 1 || (e.button === 0 && (isSpaceDown.value || editorTool.value === 'view'))) {
    startPan(e)
    return
  }
  if (!dungeonMap.value) return
  const cell = pointToCell(e)
  if (!cell) return
  e.preventDefault()
  e.stopPropagation()
  isPointerDown = true
  lastBrushCell = `${cell.x},${cell.y}`
  pushUndo()

  if (e.button === 2) {
    pointerMode = 'erase'
    eraseAt(cell.x, cell.y)
    renderCanvas()
    return
  }

  if (editorTool.value === 'rect' && isTerrainBrush(editorBrush.value)) {
    pointerMode = 'rect'
    rectStart = cell
    rectEnd = cell
    renderCanvas()
  } else {
    pointerMode = 'paint'
    applyBrushAt(cell.x, cell.y)
    renderCanvas()
  }
}

function onPointerMove(e: PointerEvent): void {
  if (isPanning.value) {
    const stage = stageRef.value
    if (!stage) return
    stage.scrollLeft = panScrollLeft - (e.clientX - panStartX)
    stage.scrollTop = panScrollTop - (e.clientY - panStartY)
    return
  }
  if (!isPointerDown || !dungeonMap.value) return
  const cell = pointToCell(e)
  if (!cell) return
  if (pointerMode === 'rect' && rectStart) {
    rectEnd = cell
    renderCanvas()
    return
  }
  const key = `${cell.x},${cell.y}`
  if (key === lastBrushCell) return
  lastBrushCell = key
  if (pointerMode === 'erase') {
    eraseAt(cell.x, cell.y)
    renderCanvas()
  } else if (isTerrainBrush(editorBrush.value) || editorBrush.value === 'erase_marker') {
    applyBrushAt(cell.x, cell.y)
    renderCanvas()
  }
}

function onPointerUp(): void {
  if (isPanning.value) {
    isPanning.value = false
    return
  }
  if (!isPointerDown) return
  isPointerDown = false
  if (pointerMode === 'rect' && rectStart && rectEnd && dungeonMap.value && isTerrainBrush(editorBrush.value)) {
    const x1 = Math.min(rectStart.x, rectEnd.x)
    const x2 = Math.max(rectStart.x, rectEnd.x)
    const y1 = Math.min(rectStart.y, rectEnd.y)
    const y2 = Math.max(rectStart.y, rectEnd.y)
    for (let y = y1; y <= y2; y++) {
      for (let x = x1; x <= x2; x++) {
        dungeonMap.value.tiles[y][x] = editorBrush.value
      }
    }
  }
  rectStart = null
  rectEnd = null
  lastBrushCell = ''
  notifyDungeonChanged()
}

function onKeyDown(e: KeyboardEvent): void {
  const target = e.target as HTMLElement | null
  const inInput = target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')
  if (inInput) return
  if (e.code === 'Space') {
    isSpaceDown.value = true
    return
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault()
    if (e.shiftKey) redoEdit()
    else undoEdit()
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
    e.preventDefault()
    redoEdit()
  }
}

function onKeyUp(e: KeyboardEvent): void {
  if (e.code === 'Space') {
    isSpaceDown.value = false
  }
}

async function onTilesetPicked(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  try {
    if (input.files && input.files.length > 0) {
      await loadDungeonTilesetFolder(input.files)
    }
  } finally {
    input.value = ''
  }
}

watch(
  [dungeonTheme, dungeonShowMarkers, dungeonShowGrid, dungeonSelectedTilesetId, dungeonRevision],
  () => renderCanvas()
)

onMounted(() => {
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  nextTick(() => {
    const m = ensureDungeonMap()
    blankW.value = m.width
    blankH.value = m.height
    renderCanvas()
    restoreDungeonTilesetFolder()
  })
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('keyup', onKeyUp)
})
</script>

<template>
  <div class="de-panel">
    <header class="de-topbar">
      <div class="de-row">
        <div class="de-seg-group" role="group" aria-label="编辑工具">
          <button
            type="button"
            class="de-seg-btn"
            :class="{ active: editorTool === 'view' }"
            @click="editorTool = 'view'"
          >
            浏览
          </button>
          <button
            type="button"
            class="de-seg-btn"
            :class="{ active: editorTool === 'brush' }"
            @click="editorTool = 'brush'"
          >
            画笔
          </button>
          <button
            type="button"
            class="de-seg-btn"
            :class="{ active: editorTool === 'rect' }"
            @click="editorTool = 'rect'; if (!isTerrainBrush(editorBrush)) editorBrush = 'floor'"
          >
            矩形
          </button>
        </div>

        <div class="de-seg-group" role="group" aria-label="地形笔刷">
          <button
            v-for="tb in terrainBrushes"
            :key="tb.id"
            type="button"
            class="de-seg-btn"
            :class="{ active: editorTool !== 'view' && editorBrush === tb.id }"
            @click="selectBrush(tb.id)"
          >
            {{ tb.label }}
          </button>
        </div>

        <div class="de-seg-group" role="group" aria-label="标记笔刷">
          <button
            v-for="mb in markerBrushes"
            :key="mb.id"
            type="button"
            class="de-seg-btn"
            :class="{ active: editorTool !== 'view' && editorBrush === mb.id }"
            @click="selectBrush(mb.id)"
          >
            {{ mb.label }}
          </button>
        </div>
      </div>

      <div class="de-row de-row-meta">
        <div class="de-inline-group">
          <select v-model="dungeonSelectedTilesetId" class="de-select" :disabled="!dungeonTilesetPack">
            <option value="">内置主题：{{ DUNGEON_THEMES.find((t) => t.id === dungeonTheme)?.label }}</option>
            <option v-for="ts in dungeonAvailableTilesets" :key="ts.id" :value="ts.id">
              {{ getTilesetDisplayName(ts) }}{{ ts.category === 'unused' ? ' [废案]' : '' }}
            </option>
          </select>
          <select v-if="!dungeonSelectedTilesetId" v-model="dungeonTheme" class="de-select">
            <option v-for="t in DUNGEON_THEMES" :key="t.id" :value="t.id">{{ t.label }}</option>
          </select>
          <button type="button" class="de-chip" @click="packInputRef?.click()">
            {{ dungeonTilesetPack ? `重导 (${dungeonAvailableTilesets.length})` : '导入瓦片集' }}
          </button>
          <input
            ref="packInputRef"
            type="file"
            webkitdirectory
            multiple
            style="display: none"
            @change="onTilesetPicked"
          />
        </div>

        <div class="de-inline-group">
          <button type="button" class="de-chip" :disabled="undoStack.length === 0" @click="undoEdit">撤销</button>
          <button type="button" class="de-chip" :disabled="redoStack.length === 0" @click="redoEdit">重做</button>
          <button type="button" class="de-chip" @click="newBlankMap">新建空白</button>
          <button type="button" class="de-chip" @click="stepZoom(-1)">-</button>
          <button type="button" class="de-chip" @click="zoom = zoom === 'fit' ? 1 : 'fit'">{{ zoomLabel }}</button>
          <button type="button" class="de-chip" @click="stepZoom(1)">+</button>
          <button
            type="button"
            class="de-chip"
            :class="{ active: showIconSidebar }"
            @click="showIconSidebar = !showIconSidebar"
          >
            图标库
          </button>
        </div>

        <div class="de-inline-group">
          <label class="de-check"><input v-model="dungeonShowGrid" type="checkbox" /> 网格</label>
          <label class="de-check"><input v-model="dungeonShowMarkers" type="checkbox" /> 标记</label>
          <label class="de-check"><input v-model="dungeonApplyFog" type="checkbox" /> 盖迷雾</label>
          <button type="button" class="de-chip de-chip-success" @click="applyDungeonAsBackground">
            应用为背景
          </button>
          <button type="button" class="de-chip" @click="exportDungeonPng(true)">导出 DM</button>
          <button type="button" class="de-chip" @click="exportDungeonPng(false)">导出纯净</button>
        </div>
      </div>
    </header>

    <div class="de-body" :class="{ 'no-sidebar': !showIconSidebar }">
      <div
        ref="stageRef"
        class="de-canvas-stage"
        :class="{ 'is-pan': isSpaceDown || editorTool === 'view', 'is-panning': isPanning }"
        @wheel.prevent="onStageWheel"
        @pointerdown="onStagePointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointerleave="onPointerUp"
        @pointercancel="onPointerUp"
        @contextmenu.prevent
      >
        <canvas
          ref="canvasRef"
          class="de-canvas"
          :class="{
            'is-editing': editorTool !== 'view' && !isSpaceDown && !isPanning,
            'is-pan': isSpaceDown || editorTool === 'view',
            'is-panning': isPanning
          }"
          :style="canvasStyle"
          @pointerdown="onPointerDown"
          @contextmenu.prevent
        />
      </div>

      <aside v-if="showIconSidebar" class="de-sidebar">
        <div class="de-sidebar-head">
          <strong>物品与地格图标</strong>
          <div class="de-seg-group">
            <button
              type="button"
              class="de-seg-btn"
              :class="{ active: iconFilter === 'all' }"
              @click="iconFilter = 'all'"
            >
              全部
            </button>
            <button
              type="button"
              class="de-seg-btn"
              :class="{ active: iconFilter === 'item' }"
              @click="iconFilter = 'item'"
            >
              物品
            </button>
            <button
              type="button"
              class="de-seg-btn"
              :class="{ active: iconFilter === 'tile' }"
              @click="iconFilter = 'tile'"
            >
              地格
            </button>
          </div>
        </div>
        <div v-if="!dungeonTilesetPack" class="de-empty-icons">
          点击顶部「导入瓦片集」选择 <code>sliced</code> 目录即可浏览全部 250 个原版图标并摆放到地图上。
        </div>
        <div v-else class="de-icon-grid">
          <button
            v-for="ic in filteredIcons"
            :key="ic.file"
            type="button"
            class="de-icon-cell"
            :class="{ active: editorBrush === 'item' && dungeonSelectedIconFile === ic.file }"
            :title="ic.name"
            @click="pickIcon(ic.file)"
          >
            <img :src="ic.url" :alt="ic.name" />
          </button>
        </div>
      </aside>
    </div>

    <footer class="de-footer">
      <span>{{ mapStats }}</span>
      <span class="de-muted">滚轮缩放 · 中键/Space+拖平移 · 右键擦除 · Ctrl+Z/Y 撤销重做</span>
    </footer>
  </div>
</template>

<style scoped>
.de-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--theme-surface);
  color: var(--theme-text);
  container-type: inline-size;
}

.de-topbar {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--theme-border);
  background: var(--theme-bg-soft);
}

.de-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.de-row-meta {
  justify-content: space-between;
}

.de-inline-group {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}

.de-seg-group {
  display: inline-flex;
  border: 1px solid var(--theme-border);
  border-radius: 6px;
  overflow: hidden;
  background: var(--theme-surface);
}

.de-seg-btn {
  padding: 3px 9px;
  border: none;
  border-right: 1px solid var(--theme-border);
  background: transparent;
  color: var(--theme-text);
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}

.de-seg-btn:last-child {
  border-right: none;
}

.de-seg-btn:hover {
  background: var(--theme-hover);
}

.de-seg-btn.active {
  background: var(--theme-accent);
  color: #fff;
  font-weight: 600;
}

.de-select {
  padding: 3px 7px;
  border-radius: 5px;
  border: 1px solid var(--theme-border);
  background: var(--theme-surface);
  color: var(--theme-text);
  font-size: 12px;
  max-width: 210px;
}

.de-chip {
  padding: 3px 8px;
  border-radius: 5px;
  border: 1px solid var(--theme-border);
  background: var(--theme-surface);
  color: var(--theme-text);
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}

.de-chip:hover:not(:disabled) {
  background: var(--theme-hover);
}

.de-chip:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.de-chip.active {
  border-color: var(--theme-accent);
  background: var(--theme-accent-soft);
  color: var(--theme-accent);
  font-weight: 600;
}

.de-chip-success {
  border-color: #16a34a;
  background: rgba(22, 163, 74, 0.14);
  color: #15803d;
  font-weight: 600;
}

.de-check {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 12px;
  color: var(--theme-text-muted);
  cursor: pointer;
  margin-right: 4px;
}

.de-body {
  flex: 1 1 auto;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 220px;
}

.de-body.no-sidebar {
  grid-template-columns: minmax(0, 1fr);
}

@container (max-width: 680px) {
  .de-body {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr) 180px;
  }

  .de-sidebar {
    border-left: none;
    border-top: 1px solid var(--theme-border);
  }
}

.de-canvas-stage {
  overflow: auto;
  padding: 12px;
  background: rgba(0, 0, 0, 0.1);
  display: flex;
  justify-content: flex-start;
  align-items: flex-start;
}

.de-canvas-stage.is-pan {
  cursor: grab;
}

.de-canvas-stage.is-panning {
  cursor: grabbing;
}

.de-canvas {
  image-rendering: pixelated;
  border-radius: 4px;
  box-shadow: 0 3px 16px rgba(0, 0, 0, 0.28);
  flex: none;
}

.de-canvas.is-editing {
  cursor: crosshair;
  touch-action: none;
}

.de-canvas.is-pan {
  cursor: grab;
}

.de-canvas.is-panning {
  cursor: grabbing;
}

.de-sidebar {
  border-left: 1px solid var(--theme-border);
  background: var(--theme-bg-soft);
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 8px;
  gap: 8px;
}

.de-sidebar-head {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
}

.de-icon-grid {
  flex: 1 1 auto;
  overflow: auto;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(30px, 1fr));
  gap: 4px;
  align-content: start;
}

.de-icon-cell {
  width: 30px;
  height: 30px;
  padding: 2px;
  border-radius: 4px;
  border: 1px solid transparent;
  background: rgba(0, 0, 0, 0.08);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.de-icon-cell:hover {
  background: var(--theme-hover);
}

.de-icon-cell.active {
  border-color: var(--theme-accent);
  background: var(--theme-accent-soft);
}

.de-icon-cell img {
  max-width: 24px;
  max-height: 24px;
  image-rendering: pixelated;
}

.de-empty-icons {
  font-size: 12px;
  color: var(--theme-text-muted);
  line-height: 1.5;
}

.de-footer {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 10px;
  border-top: 1px solid var(--theme-border);
  background: var(--theme-bg-soft);
  font-size: 11px;
  color: var(--theme-text-muted);
}

.de-muted {
  color: var(--theme-text-muted);
}
</style>
