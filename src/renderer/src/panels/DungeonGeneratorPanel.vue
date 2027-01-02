<script setup lang="ts">
import { computed, inject, nextTick, onMounted, ref, watch } from 'vue'
import {
  DUNGEON_MODE_OPTIONS,
  DUNGEON_PRESETS,
  generateDungeon,
  randomSeedString,
  type DungeonMode
} from '@renderer/gameScene/dungeonGenerator'
import { DUNGEON_THEMES, renderDungeonToCanvas } from '@renderer/gameScene/dungeonRenderer'
import { getTilesetDisplayName } from '@renderer/gameScene/dungeonTilesetPack'
import {
  applyDungeonAsBackground,
  clearDungeonTilesetFolder,
  dungeonApplyFog,
  dungeonAvailableTilesets,
  dungeonCellSize,
  dungeonMap,
  dungeonPackError,
  dungeonRevision,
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

const openPanel = inject<
  (component: string, id: string, title: string, params?: Record<string, unknown>) => void
>('openPanel', () => {})

const mode = ref<DungeonMode>('pmd')
const width = ref(30)
const height = ref(20)
const sectorsX = ref(3)
const sectorsY = ref(2)
const corridorWidth = ref<1 | 2>(1)
const extraLoops = ref(2)
const hazardTile = ref<'water' | 'lava' | 'pit'>('water')
const hazardDensity = ref(0.35)
const monsterHouse = ref(true)
const placeStairsAndSpawn = ref(true)
const treasureCount = ref(2)
const trapCount = ref(3)
const seed = ref(randomSeedString())
const statusText = ref('')

const packInputRef = ref<HTMLInputElement | null>(null)
const previewCanvas = ref<HTMLCanvasElement | null>(null)

function applyPreset(presetId: string): void {
  const preset = DUNGEON_PRESETS.find((p) => p.id === presetId)
  if (!preset) return
  width.value = preset.width
  height.value = preset.height
  sectorsX.value = preset.sectorsX
  sectorsY.value = preset.sectorsY
  dungeonCellSize.value = preset.cellSize
  regenerate()
}

function regenerate(newSeed?: boolean): void {
  if (newSeed) seed.value = randomSeedString()
  dungeonMap.value = generateDungeon({
    mode: mode.value,
    width: width.value,
    height: height.value,
    seed: seed.value,
    sectorsX: sectorsX.value,
    sectorsY: sectorsY.value,
    corridorWidth: corridorWidth.value,
    extraLoops: extraLoops.value,
    hazardTile: hazardTile.value,
    hazardDensity: hazardDensity.value,
    obstacleDensity: 0,
    monsterHouse: monsterHouse.value,
    placeStairsAndSpawn: placeStairsAndSpawn.value,
    treasureCount: treasureCount.value,
    trapCount: trapCount.value,
    theme: dungeonTheme.value,
    cellSize: dungeonCellSize.value
  })
  statusText.value = ''
  notifyDungeonChanged()
  renderPreview()
}

function renderPreview(): void {
  const m = dungeonMap.value
  if (!previewCanvas.value || !m) return
  const previewCell = dungeonSelectedTilesetId.value
    ? 24
    : Math.max(10, Math.min(24, Math.floor(640 / Math.max(m.width, m.height))))
  renderDungeonToCanvas(previewCanvas.value, m, {
    theme: dungeonTheme.value,
    cellSize: previewCell,
    showMarkers: dungeonShowMarkers.value,
    showGrid: dungeonShowGrid.value,
    tilesetPack: dungeonTilesetPack.value,
    tilesetId: dungeonSelectedTilesetId.value || undefined
  })
}

async function onTilesetFolderPicked(event: Event): Promise<void> {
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
  () => renderPreview()
)

const mapStats = computed(() => {
  const m = dungeonMap.value
  if (!m) return ''
  const mhCount = m.rooms.filter((r) => r.isMonsterHouse).length
  const parts = [`${m.width}×${m.height}`, `种子 ${m.seed}`]
  if (m.rooms.length > 0) parts.push(`房间 ${m.rooms.length}`)
  if (mhCount > 0) parts.push(`怪物房 ${mhCount}`)
  if (m.markers.length > 0) parts.push(`标记 ${m.markers.length}`)
  return parts.join(' · ')
})

function onApply(): void {
  statusText.value = applyDungeonAsBackground()
}

function openEditor(): void {
  ensureDungeonMap()
  openPanel('DungeonEditorPanel', 'panel-dungeon-editor', '迷宫编辑器', {})
}

onMounted(() => {
  nextTick(() => {
    const m = ensureDungeonMap()
    seed.value = m.seed
    renderPreview()
    restoreDungeonTilesetFolder()
  })
})
</script>

<template>
  <div class="dungeon-panel">
    <div class="dg-header">
      <div class="dg-presets">
        <span class="dg-muted">尺寸预设：</span>
        <button
          v-for="p in DUNGEON_PRESETS"
          :key="p.id"
          type="button"
          class="dg-btn"
          @click="applyPreset(p.id)"
        >
          {{ p.label }}
        </button>
      </div>
      <div class="dg-seed-row">
        <label class="dg-inline-label">
          种子
          <input v-model="seed" type="text" class="dg-input dg-seed-input" placeholder="随机种子" />
        </label>
        <button type="button" class="dg-btn" @click="regenerate(true)">随机重抽</button>
        <button type="button" class="dg-btn dg-btn-primary" @click="regenerate(false)">按参数生成</button>
      </div>
    </div>

    <div class="dg-layout">
      <div class="dg-controls">
        <div class="dg-grid">
          <label>
            生成模式
            <select v-model="mode" class="dg-input" @change="regenerate(false)">
              <option v-for="opt in DUNGEON_MODE_OPTIONS" :key="opt.value" :value="opt.value">
                {{ opt.label }}
              </option>
            </select>
          </label>
          <label>
            视觉主题
            <select v-model="dungeonTheme" class="dg-input" :disabled="!!dungeonSelectedTilesetId">
              <option v-for="t in DUNGEON_THEMES" :key="t.id" :value="t.id">{{ t.label }}</option>
            </select>
          </label>
          <label class="dg-span-2">
            本地 PMD 原版瓦片集（可选，选择 sliced 目录）
            <div class="dg-pack-row">
              <select v-model="dungeonSelectedTilesetId" class="dg-input" :disabled="!dungeonTilesetPack">
                <option value="">（使用内置配色主题）</option>
                <option v-for="ts in dungeonAvailableTilesets" :key="ts.id" :value="ts.id">
                  {{ getTilesetDisplayName(ts) }}{{ ts.category === 'unused' ? ' [废案]' : '' }}
                </option>
              </select>
              <button type="button" class="dg-btn" @click="packInputRef?.click()">
                {{ dungeonTilesetPack ? `已载入 ${dungeonAvailableTilesets.length}` : '导入瓦片集' }}
              </button>
              <button v-if="dungeonTilesetPack" type="button" class="dg-btn" @click="clearDungeonTilesetFolder">
                卸载
              </button>
              <input
                ref="packInputRef"
                type="file"
                webkitdirectory
                multiple
                style="display: none"
                @change="onTilesetFolderPicked"
              />
            </div>
            <span v-if="dungeonPackError" class="dg-error">{{ dungeonPackError }}</span>
          </label>
          <label>
            宽度（格）
            <input v-model.number="width" type="number" min="12" max="80" class="dg-input" />
          </label>
          <label>
            高度（格）
            <input v-model.number="height" type="number" min="10" max="60" class="dg-input" />
          </label>
          <label>
            每格像素 px
            <input v-model.number="dungeonCellSize" type="number" min="16" max="120" step="2" class="dg-input" />
          </label>
          <template v-if="mode === 'pmd'">
            <label>
              横向扇区
              <input v-model.number="sectorsX" type="number" min="2" max="6" class="dg-input" />
            </label>
            <label>
              纵向扇区
              <input v-model.number="sectorsY" type="number" min="2" max="5" class="dg-input" />
            </label>
            <label>
              走廊宽度
              <select v-model.number="corridorWidth" class="dg-input">
                <option :value="1">1 格</option>
                <option :value="2">2 格</option>
              </select>
            </label>
            <label>
              额外环路
              <input v-model.number="extraLoops" type="number" min="0" max="6" class="dg-input" />
            </label>
          </template>
          <label>
            特殊地形
            <select v-model="hazardTile" class="dg-input">
              <option value="water">水域</option>
              <option value="lava">熔岩</option>
              <option value="pit">深坑</option>
            </select>
          </label>
          <label>
            地形密度 ({{ Math.round(hazardDensity * 100) }}%)
            <input v-model.number="hazardDensity" type="range" min="0" max="1" step="0.05" />
          </label>
          <label>
            宝箱数
            <input v-model.number="treasureCount" type="number" min="0" max="12" class="dg-input" />
          </label>
          <label>
            陷阱数
            <input v-model.number="trapCount" type="number" min="0" max="16" class="dg-input" />
          </label>
        </div>

        <div class="dg-checks">
          <label><input v-model="placeStairsAndSpawn" type="checkbox" /> 放置起点与楼梯</label>
          <label v-if="mode !== 'cave'"><input v-model="monsterHouse" type="checkbox" /> 标记怪物房</label>
          <label><input v-model="dungeonShowMarkers" type="checkbox" /> 显示 DM 标记</label>
          <label><input v-model="dungeonShowGrid" type="checkbox" /> 烘焙网格线</label>
          <label><input v-model="dungeonApplyFog" type="checkbox" /> 应用时自动覆盖战争迷雾</label>
        </div>

        <div class="dg-actions">
          <button type="button" class="dg-btn dg-btn-primary" @click="openEditor">
            编辑迷宫
          </button>
          <button type="button" class="dg-btn dg-btn-success" @click="onApply">
            应用为当前背景
          </button>
          <button type="button" class="dg-btn" @click="exportDungeonPng(true)">导出 DM 版 PNG</button>
          <button type="button" class="dg-btn" @click="exportDungeonPng(false)">导出纯净版 PNG</button>
        </div>
        <div v-if="statusText" class="dg-status">{{ statusText }}</div>
        <div class="dg-hint">
          提示：需要手动涂改房间、水池或摆放 250 个原版物品图标时，点「编辑迷宫」打开独立大面板。
        </div>
      </div>

      <div class="dg-preview-box">
        <div class="dg-preview-meta">
          <strong>预览</strong>
          <span class="dg-muted">{{ mapStats }}</span>
        </div>
        <div class="dg-canvas-wrap">
          <canvas ref="previewCanvas" class="dg-canvas" />
        </div>
        <div class="dg-legend">
          <span><i class="lg-dot lg-spawn" /> 起点</span>
          <span><i class="lg-dot lg-stairs" /> 楼梯</span>
          <span><i class="lg-dot lg-treasure" /> 宝箱</span>
          <span><i class="lg-dot lg-trap" /> 陷阱</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.dungeon-panel {
  height: 100%;
  overflow: auto;
  box-sizing: border-box;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  color: var(--theme-text);
  container-type: inline-size;
}

.dg-header {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--theme-border);
}

.dg-presets,
.dg-seed-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.dg-inline-label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: var(--theme-text-muted);
}

.dg-layout {
  display: grid;
  grid-template-columns: minmax(260px, 340px) minmax(240px, 1fr);
  gap: 14px;
  align-items: start;
}

@container (max-width: 720px) {
  .dg-layout {
    grid-template-columns: minmax(0, 1fr);
  }

  .dg-preview-box {
    order: -1;
  }
}

.dg-controls {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.dg-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 10px;
}

@container (max-width: 380px) {
  .dg-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .dg-span-2 {
    grid-column: span 1;
  }
}

.dg-grid label {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 12px;
  color: var(--theme-text-muted);
}

.dg-input {
  box-sizing: border-box;
  width: 100%;
  padding: 4px 7px;
  border-radius: 5px;
  border: 1px solid var(--theme-border);
  background: var(--theme-surface);
  color: var(--theme-text);
  font-size: 12px;
}

.dg-seed-input {
  width: 96px;
}

.dg-span-2 {
  grid-column: span 2;
}

.dg-pack-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.dg-pack-row .dg-input {
  flex: 1 1 auto;
  min-width: 0;
}

.dg-pack-row .dg-btn {
  flex: none;
  white-space: nowrap;
}

.dg-error {
  color: #dc2626;
  font-size: 11px;
}

.dg-checks {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 12px;
  font-size: 12px;
}

.dg-checks label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
}

.dg-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.dg-btn {
  padding: 5px 10px;
  border-radius: 6px;
  border: 1px solid var(--theme-border);
  background: var(--theme-bg-soft);
  color: var(--theme-text);
  font-size: 12px;
  cursor: pointer;
}

.dg-btn:hover {
  background: var(--theme-hover);
}

.dg-btn-primary {
  border-color: var(--theme-accent);
  background: var(--theme-accent-soft);
  color: var(--theme-accent);
  font-weight: 600;
}

.dg-btn-success {
  border-color: #16a34a;
  background: rgba(22, 163, 74, 0.14);
  color: #15803d;
  font-weight: 600;
}

.dg-status {
  font-size: 12px;
  color: #15803d;
}

.dg-hint,
.dg-muted {
  font-size: 12px;
  color: var(--theme-text-muted);
}

.dg-preview-box {
  border: 1px solid var(--theme-border);
  border-radius: 8px;
  background: var(--theme-bg-soft);
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dg-preview-meta {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}

.dg-canvas-wrap {
  display: flex;
  justify-content: center;
  align-items: center;
  background: rgba(0, 0, 0, 0.08);
  border-radius: 6px;
  padding: 8px;
  overflow: auto;
}

.dg-canvas {
  max-width: 100%;
  height: auto;
  image-rendering: pixelated;
  border-radius: 4px;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.18);
}

.dg-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  font-size: 11px;
  color: var(--theme-text-muted);
}

.dg-legend span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.lg-dot {
  display: inline-block;
  width: 9px;
  height: 9px;
  border-radius: 2px;
}

.lg-spawn {
  background: #16a34a;
  border-radius: 50%;
}

.lg-stairs {
  background: #1e293b;
  border: 1px solid #93c5fd;
}

.lg-treasure {
  background: #f59e0b;
}

.lg-trap {
  background: #dc2626;
}
</style>
