<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { autoMemory, statusMemory, type MapMemory } from '../model/GlobalMemory'
import {
  drawModeLabels,
  drawModes,
  drawModeTitles,
  factionColor,
  factionShortLabel,
  factions,
  type DrawMode
} from '../gameScene/constants'

const props = defineProps<{
  mm: MapMemory
  drawMode: DrawMode
  drawColor: string
  snapEnabled: boolean
  moveCostMode: boolean
}>()

const emit = defineEmits<{
  'draw-color-change': [value: string]
  'snap-enabled-change': [value: boolean]
  'move-cost-mode-change': [value: boolean]
  'enter-draw-mode': [mode: DrawMode]
  'toggle-fog-visible': []
  'set-hp-display-level': [faction: string, level: number]
  'fit-canvas': []
}>()

const shapeModes = drawModes.filter((m): m is Exclude<DrawMode, 'none' | 'ruler'> => m != 'ruler')
const menuShapeLabel = (mode: Exclude<DrawMode, 'none'>): string =>
  mode == 'fog' ? '迷雾遮罩' : drawModeTitles[mode]
const shortShapeLabel = (mode: Exclude<DrawMode, 'none'>): string =>
  mode == 'fog' ? '迷雾遮罩' : drawModeLabels[mode]

const isShapeActive = computed(() => props.drawMode != 'none' && props.drawMode != 'ruler')
const shapeButtonLabel = computed(() => {
  if (isShapeActive.value) return shortShapeLabel(props.drawMode as Exclude<DrawMode, 'none'>)
  return '形状'
})

function emitColor(event: Event): void {
  emit('draw-color-change', (event.target as HTMLInputElement).value)
}

function emitHPDisplayLevel(faction: string, event: Event): void {
  emit('set-hp-display-level', faction, Number((event.target as HTMLSelectElement).value))
}

const shapeMenuOpen = ref(false)
const shapeTriggerRef = ref<HTMLButtonElement | null>(null)
const shapePanelStyle = ref<{ left: string; top: string }>({ left: '8px', top: '48px' })

const factionMenuOpen = ref(false)
const factionTriggerRef = ref<HTMLButtonElement | null>(null)
const factionPanelStyle = ref<{ left: string; top: string }>({ left: '8px', top: '48px' })

function positionPanel(btn: HTMLButtonElement | null, panelW: number): { left: string; top: string } {
  if (!btn) return { left: '8px', top: '48px' }
  const r = btn.getBoundingClientRect()
  const left = Math.max(8, Math.min(r.left, window.innerWidth - panelW - 8))
  const top = Math.min(r.bottom + 8, window.innerHeight - 240)
  return { left: `${left}px`, top: `${top}px` }
}

function toggleShapeMenu(): void {
  factionMenuOpen.value = false
  if (shapeMenuOpen.value) {
    shapeMenuOpen.value = false
    return
  }
  shapePanelStyle.value = positionPanel(shapeTriggerRef.value, 168)
  shapeMenuOpen.value = true
}

function selectShapeMode(mode: DrawMode): void {
  shapeMenuOpen.value = false
  emit('enter-draw-mode', mode)
}

function toggleFactionMenu(): void {
  shapeMenuOpen.value = false
  if (factionMenuOpen.value) {
    factionMenuOpen.value = false
    return
  }
  const btn = factionTriggerRef.value
  if (btn) {
    const r = btn.getBoundingClientRect()
    const panelW = 210
    const left = Math.max(8, Math.min(r.right - panelW, window.innerWidth - panelW - 8))
    const top = Math.min(r.bottom + 8, window.innerHeight - 200)
    factionPanelStyle.value = { left: `${left}px`, top: `${top}px` }
  }
  factionMenuOpen.value = true
}

function onDocKeydown(e: KeyboardEvent): void {
  if (e.key != 'Escape') return
  if (shapeMenuOpen.value || factionMenuOpen.value) {
    shapeMenuOpen.value = false
    factionMenuOpen.value = false
    return
  }
  if (props.drawMode != 'none') {
    emit('enter-draw-mode', 'none')
  }
}

onMounted(() => window.addEventListener('keydown', onDocKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onDocKeydown))
</script>

<template>
  <div class="toolbar" role="toolbar" aria-label="地图工具栏">
    <div class="tool-section">
      <div class="tool-buttons">
        <input
          type="color"
          :value="drawColor"
          class="toolbar-color"
          title="绘制颜色"
          aria-label="绘制颜色"
          @input="emitColor"
        />
        <button
          type="button"
          :class="{ active: drawMode == 'ruler' }"
          :aria-pressed="drawMode == 'ruler'"
          title="标尺测距（快捷键 1）"
          @click="emit('enter-draw-mode', 'ruler')"
        >
          测距
        </button>
        <button
          ref="shapeTriggerRef"
          type="button"
          class="tool-popover-trigger"
          :class="{ active: shapeMenuOpen || isShapeActive }"
          :aria-expanded="shapeMenuOpen"
          title="选择绘制形状或迷雾遮罩（快捷键 2–9）"
          @click="toggleShapeMenu"
        >
          {{ shapeButtonLabel }} ▾
        </button>
        <button
          v-if="drawMode != 'none'"
          type="button"
          class="tool-exit-btn"
          title="退出当前绘制工具（Esc）"
          @click="emit('enter-draw-mode', 'none')"
        >
          退出
        </button>
        <Teleport to="body">
          <div
            v-if="shapeMenuOpen"
            class="tool-popover-backdrop"
            @click="shapeMenuOpen = false"
            @contextmenu.prevent="shapeMenuOpen = false"
          />
          <div
            v-if="shapeMenuOpen"
            class="tool-popover-panel tool-shape-menu"
            :style="shapePanelStyle"
            @click.stop
          >
            <button
              v-for="m in shapeModes"
              :key="m"
              type="button"
              class="shape-menu-item"
              :class="{ active: drawMode == m }"
              @click="selectShapeMode(m)"
            >
              <span>{{ menuShapeLabel(m) }}</span>
              <span class="shape-menu-key">{{ drawModes.indexOf(m) + 1 }}</span>
            </button>
          </div>
        </Teleport>
      </div>
    </div>

    <div class="tool-divider" aria-hidden="true"></div>

    <div class="tool-section">
      <div class="tool-buttons">
        <button
          type="button"
          :class="{ active: mm.fogVisible }"
          :aria-pressed="mm.fogVisible"
          title="显示或隐藏战争迷雾层（快捷键 0）"
          @click="emit('toggle-fog-visible')"
        >
          迷雾{{ mm.fogVisible ? '：开' : '：关' }}
        </button>
        <button
          type="button"
          :class="{ active: snapEnabled }"
          :aria-pressed="snapEnabled"
          title="对齐到半格（Ctrl/Command 临时反转；Ctrl/Command + 左键拖动 Token 消耗移动力）"
          @click="emit('snap-enabled-change', !snapEnabled)"
        >
          对齐{{ snapEnabled ? '：开' : '：关' }}
        </button>
        <button
          type="button"
          :class="{ active: moveCostMode && statusMemory.inCombat }"
          :aria-pressed="moveCostMode"
          :title="
            moveCostMode
              ? statusMemory.inCombat
                ? '移动力消耗模式（战斗中已生效）：拖动 Token 会扣除移动力并在超出时标红'
                : '移动力消耗模式（探索中暂免）：当前处于探索模式，拖动 Token 自由移动不扣移动力；点击「开始战斗」后自动生效，或按住 Ctrl/Command + 左键临时触发'
              : '移动力消耗模式（已关闭）：拖动 Token 不扣除移动力（按住 Ctrl/Command + 左键可临时触发）'
          "
          @click="emit('move-cost-mode-change', !moveCostMode)"
        >
          {{ moveCostMode ? (statusMemory.inCombat ? '耗移：开' : '耗移：待战') : '耗移：关' }}
        </button>
        <button
          type="button"
          :class="{ active: autoMemory.mapControl }"
          :aria-pressed="autoMemory.mapControl"
          title="开启后允许自动招式执行击退/拉近/冲刺/传送/高度/范围模板等地图操作"
          @click="autoMemory.mapControl = !autoMemory.mapControl"
        >
          控图{{ autoMemory.mapControl ? '：开' : '：关' }}
        </button>
        <button
          type="button"
          title="缩放并居中显示整张地图"
          @click="emit('fit-canvas')"
        >
          适配视图
        </button>
      </div>
    </div>

    <div class="tool-divider" aria-hidden="true"></div>

    <div class="tool-section">
      <div class="tool-buttons">
        <button
          ref="factionTriggerRef"
          type="button"
          class="tool-popover-trigger"
          :class="{ active: factionMenuOpen }"
          :aria-expanded="factionMenuOpen"
          title="设置各阵营 Token 上显示的数值"
          @click="toggleFactionMenu"
        >
          阵营数值 ▾
        </button>
        <Teleport to="body">
          <div
            v-if="factionMenuOpen"
            class="tool-popover-backdrop"
            @click="factionMenuOpen = false"
            @contextmenu.prevent="factionMenuOpen = false"
          />
          <div
            v-if="factionMenuOpen"
            class="tool-popover-panel"
            :style="factionPanelStyle"
            @click.stop
          >
            <div v-for="f in factions" :key="f" class="hp-display-row">
              <span class="hp-display-faction" :style="{ color: factionColor[f] }">
                {{ factionShortLabel[f] }}
              </span>
              <select :value="mm.hpDisplayLevels[f] ?? 2" @change="emitHPDisplayLevel(f, $event)">
                <option :value="0">不显示</option>
                <option :value="1">血条</option>
                <option :value="2">HP 值</option>
                <option :value="3">PP 值</option>
              </select>
            </div>
          </div>
        </Teleport>
      </div>
    </div>
  </div>
</template>

<style scoped>
.toolbar {
  position: absolute;
  top: 8px;
  left: 50%;
  z-index: 30;
  display: flex;
  max-width: calc(100% - 16px);
  align-items: center;
  flex-wrap: nowrap;
  overflow-x: auto;
  gap: 6px 8px;
  padding: 5px 8px;
  border: 1px solid var(--theme-border);
  border-radius: 10px;
  background: var(--theme-surface);
  box-shadow: 0 2px 10px var(--theme-shadow);
  transform: translateX(-50%);
}

.tool-section {
  display: flex;
  align-items: center;
  gap: 6px;
}

.tool-buttons {
  display: flex;
  align-items: center;
  gap: 3px;
}

.tool-divider {
  width: 1px;
  height: 22px;
  background: rgba(0, 0, 0, 0.1);
}

.toolbar-color {
  width: 30px;
  height: 28px;
  padding: 0;
  border: 1px solid rgba(0, 0, 0, 0.12);
  border-radius: 6px;
  background: transparent;
  cursor: pointer;
}

.toolbar button,
.tool-popover-trigger {
  display: inline-flex;
  min-height: 30px;
  align-items: center;
  justify-content: center;
  padding: 0 9px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--theme-text);
  font: inherit;
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
}

.toolbar button:hover,
.tool-popover-trigger:hover {
  background: var(--theme-hover);
  color: var(--theme-text);
}

.toolbar button.active,
.tool-popover-trigger.active {
  border-color: #a8c7fa;
  background: var(--theme-accent-soft);
  color: #1a5fb4;
}

.tool-exit-btn {
  color: #b42318 !important;
  border-color: rgba(180, 35, 24, 0.22) !important;
}

.tool-exit-btn:hover {
  background: rgba(217, 45, 32, 0.08) !important;
}

.tool-popover-backdrop {
  position: fixed;
  inset: 0;
  z-index: 999;
}

.tool-popover-panel {
  position: fixed;
  z-index: 1000;
  display: grid;
  min-width: 210px;
  gap: 6px;
  padding: 10px;
  border: 1px solid var(--theme-border);
  border-radius: 8px;
  background: var(--theme-surface-raised, var(--theme-surface));
  color: var(--theme-text);
  box-shadow: 0 6px 20px var(--theme-shadow);
}

.tool-shape-menu {
  min-width: 156px;
  gap: 2px;
  padding: 5px;
}

.shape-menu-item {
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 6px 9px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--theme-text);
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.shape-menu-item:hover {
  background: var(--theme-hover);
}

.shape-menu-item.active {
  border-color: #a8c7fa;
  background: var(--theme-accent-soft);
  color: #1a5fb4;
  font-weight: 600;
}

.shape-menu-key {
  color: var(--theme-text-muted, #8a91a0);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.hp-display-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 12px;
}

.hp-display-faction {
  font-weight: 700;
}

.tool-popover-panel select {
  min-width: 110px;
  padding: 3px 6px;
  border: 1px solid var(--theme-border, rgba(0, 0, 0, 0.14));
  border-radius: 5px;
  background: var(--theme-surface, #ffffff);
  color: var(--theme-text, #444);
  font-size: 12px;
}

@media (pointer: coarse) and (orientation: landscape) {
  .toolbar {
    top: max(8px, env(safe-area-inset-top));
    max-width: calc(100% - 16px);
    padding: 6px 8px;
  }

  .toolbar button,
  .tool-popover-trigger {
    min-height: 38px;
    padding: 0 11px;
    font-size: 13px;
  }

  .toolbar-color {
    width: 44px;
    height: 36px;
  }
}
</style>
