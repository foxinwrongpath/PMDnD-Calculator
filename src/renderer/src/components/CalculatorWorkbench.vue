<script setup lang="ts">
import type { QuickSaveSlotInfo } from '../platform/types'
import { statusMemory } from '../model/GlobalMemory'

interface WorkbenchAction {
  label: string
  description: string
  action: string
  accent: string
  shortcut?: string
}

interface CustomLayoutSummary {
  id: string
  label: string
  updatedAt: number
}

withDefaults(
  defineProps<{
    characterCount: number
    hasMap: boolean
    quickSaves?: QuickSaveSlotInfo[]
    dirty?: boolean
    saveLabel?: string
    lastSavedText?: string
    activeLayout?: string
    customLayouts?: CustomLayoutSummary[]
    layoutLocked?: boolean
  }>(),
  {
    quickSaves: () => [],
    dirty: false,
    saveLabel: '新会话',
    lastSavedText: '尚未保存',
    activeLayout: '',
    customLayouts: () => [],
    layoutLocked: false
  }
)

defineEmits<{ select: [action: string] }>()

const layoutPresets = [
  { id: 'battle', label: '战斗布局', description: '左角色/先攻 + 施法 + 右后续效果', action: 'layout-battle' },
  { id: 'prep', label: '备团布局', description: '角色/先攻 + 规则/场景/招式库', action: 'layout-prep' },
  { id: 'map', label: '地图布局', description: '左角色/先攻 + 战术地图 + 后续/场景', action: 'layout-map' },
  { id: 'author', label: '招式编写', description: '招式库 + 招式编辑器', action: 'layout-author' }
]

function formatSaveTime(updatedAt?: number): string {
  if (!updatedAt) return ''
  const date = new Date(updatedAt)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024
    return `${kb >= 100 ? kb.toFixed(0) : kb.toFixed(1)} KB`
  }
  const mb = bytes / (1024 * 1024)
  return `${mb >= 100 ? mb.toFixed(0) : mb.toFixed(2)} MB`
}

const primaryActions: WorkbenchAction[] = [
  {
    label: '角色/先攻',
    description: '探索列表、筛选排序、先攻与回合推进',
    action: 'panel-initiative',
    accent: '#6652be',
    shortcut: 'Ctrl/⌘+3'
  },
  {
    label: '施法',
    description: '手动/自动攻击、治疗与状态结算',
    action: 'panel-multi',
    accent: '#6d5bd0',
    shortcut: 'Ctrl/⌘+1'
  },
  {
    label: '检定与豁免',
    description: '选择角色并完成批量检定',
    action: 'panel-survive',
    accent: '#2176ae',
    shortcut: 'Ctrl/⌘+2'
  },
  {
    label: '后续效果',
    description: '延迟效果、一次性提醒与计时卡片',
    action: 'panel-pending',
    accent: '#d97706'
  },
  {
    label: '状态管理',
    description: '查看并修改角色状态',
    action: 'panel-status',
    accent: '#7b5b8c'
  },
  {
    label: '战术地图',
    description: 'Token、迷雾、测距与右键快捷施法',
    action: 'workspace-map',
    accent: '#4c6ef5',
    shortcut: 'Ctrl/⌘+6'
  }
]

const ruleActions: WorkbenchAction[] = [
  { label: '单目标详算', description: '精细拆解单目标伤害、抗性与手调覆盖', action: 'panel-battle', accent: '#c85450' },
  { label: '迷宫编辑器', description: 'PMD 迷宫格子编辑与原版图标摆放', action: 'panel-dungeon-editor', accent: '#1d7a8a' },
  { label: '场景设置', description: '天气、场地、背景与资产', action: 'panel-scene-settings', accent: '#298267' },
  { label: '招式库', description: '浏览、绑定与导入自动招式', action: 'panel-move-library', accent: '#6d5bd0' },
  { label: '小工具', description: '休息、日历、擒抱、坠落、打造、种族值', action: 'panel-toolbox', accent: '#557a95' },
  { label: '规则查阅', description: '状态与规则图鉴速查', action: 'panel-reference', accent: '#2176ae' }
]
</script>

<template>
  <main class="workbench">
    <header class="workbench-header">
      <div>
        <p class="eyebrow">PMDnD · DM TOOLKIT</p>
        <h1>计算器工作台</h1>
        <p class="intro">选择一个功能开始结算，所有面板均可在工作区内拖动、停靠或分屏。</p>
      </div>
      <div class="session-summary" aria-label="当前存档摘要">
        <button
          type="button"
          class="summary-mode-btn"
          :class="statusMemory.inCombat ? 'summary-mode-btn--combat' : 'summary-mode-btn--explore'"
          :title="
            statusMemory.inCombat
              ? '当前处于战斗模式（地图耗移/借机/拖拽自动攻击已启用），点击打开「角色/先攻」'
              : '当前处于探索模式（拖动 Token 自由移动不扣移动力），点击打开「角色/先攻」'
          "
          @click="$emit('select', 'panel-initiative')"
        >
          <strong>{{ statusMemory.inCombat ? '战斗中' : '探索中' }}</strong>
          <span>当前模式</span>
        </button>
        <div><strong>{{ characterCount }}</strong><span>角色</span></div>
        <div><strong>{{ hasMap ? '已就绪' : '空白' }}</strong><span>地图数据</span></div>
        <div>
          <strong :class="{ 'summary-dirty': dirty }">{{ saveLabel }}</strong>
          <span>{{ lastSavedText }}</span>
        </div>
      </div>
    </header>

    <div class="quick-actions">
      <button type="button" class="search-launch" @click="$emit('select', 'command-palette')">
        <span class="search-launch-icon" aria-hidden="true">⌕</span>
        <span class="search-launch-text">搜索面板、角色、工具或操作…</span>
        <kbd>Ctrl/⌘+K</kbd>
      </button>
      <div class="quick-action-buttons">
        <button type="button" @click="$emit('select', 'import-xlsx')">导入角色</button>
        <button type="button" @click="$emit('select', 'quick-save-current')">
          快速存档 <kbd>F5</kbd>
        </button>
        <button type="button" @click="$emit('select', 'save-manager-modal')">存档管理</button>
      </div>
    </div>

    <section v-if="characterCount == 0" class="empty-guide" aria-label="快速开团引导">
      <div>
        <strong>还没有导入参战角色</strong>
        <p>导入 Excel 角色卡（.xlsx）即可开始角色管理、施法、先攻和状态结算；也可以先去招式库编写或体验自动招式。</p>
      </div>
      <div class="empty-guide-actions">
        <button type="button" class="empty-guide-primary" @click="$emit('select', 'import-xlsx')">
          导入角色 (.xlsx)
        </button>
        <button type="button" @click="$emit('select', 'panel-move-library')">
          打开招式库
        </button>
      </div>
    </section>

    <section class="workspace-strip" aria-label="布局预设与最近存档">
      <div class="strip-panel">
        <div class="strip-heading">
          <h2>布局预设</h2>
          <div class="strip-heading-actions">
            <button
              type="button"
              class="strip-mini-btn"
              :class="{ active: layoutLocked }"
              :aria-pressed="layoutLocked"
              title="锁定后禁止拖拽移动面板标签（仍可切换标签与调整分隔条）"
              @click="$emit('select', 'layout-toggle-lock')"
            >
              {{ layoutLocked ? '已锁定布局' : '锁定布局' }}
            </button>
            <button
              type="button"
              class="strip-mini-btn"
              title="把当前面板布局保存为自定义预设"
              @click="$emit('select', 'layout-save-custom')"
            >
              保存当前布局
            </button>
          </div>
        </div>
        <div class="layout-grid">
          <button
            v-for="preset in layoutPresets"
            :key="preset.id"
            type="button"
            class="layout-card"
            :class="{ active: activeLayout == preset.id }"
            :aria-pressed="activeLayout == preset.id"
            @click="$emit('select', preset.action)"
          >
            <strong>{{ preset.label }}</strong>
            <span>{{ preset.description }}</span>
          </button>
          <div
            v-for="custom in customLayouts"
            :key="custom.id"
            class="layout-card layout-card--custom"
            :class="{ active: activeLayout == custom.id }"
          >
            <button
              type="button"
              class="layout-card-main"
              :aria-pressed="activeLayout == custom.id"
              @click="$emit('select', `layout-custom-apply:${custom.id}`)"
            >
              <strong>{{ custom.label }}</strong>
              <span>自定义 · {{ formatSaveTime(custom.updatedAt) }}</span>
            </button>
            <button
              type="button"
              class="layout-card-delete"
              :title="`删除自定义布局「${custom.label}」`"
              :aria-label="`删除自定义布局 ${custom.label}`"
              @click.stop="$emit('select', `layout-custom-delete:${custom.id}`)"
            >
              ×
            </button>
          </div>
        </div>
      </div>
      <div class="strip-panel">
        <div class="strip-heading">
          <h2>最近存档</h2>
          <span>快速存档槽位</span>
        </div>
        <div v-if="quickSaves.length > 0" class="recent-saves">
          <button
            v-for="slot in quickSaves"
            :key="slot.slot"
            type="button"
            class="recent-save"
            :title="`读取槽位 ${slot.slot} 的快速存档`"
            @click="$emit('select', `quick-load-slot-${slot.slot}`)"
          >
            <span class="recent-save-slot">槽位 {{ slot.slot }}</span>
            <span class="recent-save-time">{{ formatSaveTime(slot.updatedAt) }}</span>
            <span class="recent-save-meta">
              {{ slot.characterCount ?? 0 }} 角色 · {{ formatFileSize(slot.fileSizeBytes ?? 0) }}
            </span>
          </button>
        </div>
        <p v-else class="recent-empty">
          暂无快速存档。按 <kbd>F5</kbd> 或点击「快速存档」保存当前进度。
        </p>
      </div>
    </section>

    <section aria-labelledby="core-tools-title">
      <div class="section-heading">
        <div>
          <p class="section-kicker">常用结算</p>
          <h2 id="core-tools-title">核心计算器</h2>
        </div>
        <span>面板可拖动、停靠或最小化</span>
      </div>
      <div class="primary-grid">
        <button
          v-for="item in primaryActions"
          :key="item.action"
          type="button"
          class="tool-card"
          :style="{ '--card-accent': item.accent }"
          @click="$emit('select', item.action)"
        >
          <span class="tool-card-mark" aria-hidden="true" />
          <span class="tool-card-content">
            <span class="tool-card-title">{{ item.label }}</span>
            <span class="tool-card-description">{{ item.description }}</span>
          </span>
          <span v-if="item.shortcut" class="shortcut">{{ item.shortcut }}</span>
          <span class="tool-card-arrow" aria-hidden="true">→</span>
        </button>
      </div>
    </section>

    <section aria-labelledby="rule-tools-title">
      <div class="section-heading section-heading--compact">
        <div>
          <p class="section-kicker">更多功能</p>
          <h2 id="rule-tools-title">辅助与工具</h2>
        </div>
      </div>
      <div class="utility-grid">
        <button
          v-for="item in ruleActions"
          :key="item.action"
          type="button"
          class="utility-card"
          :style="{ '--card-accent': item.accent }"
          @click="$emit('select', item.action)"
        >
          <span class="utility-title">{{ item.label }}</span>
          <span>{{ item.description }}</span>
        </button>
      </div>
    </section>
  </main>
</template>

<style scoped>
.workbench {
  position: absolute;
  inset: 0;
  z-index: 1;
  overflow: auto;
  padding: clamp(20px, 3vw, 38px) clamp(20px, 4vw, 48px);
  color: var(--theme-text, #172033);
  background: var(--theme-bg, #f4f6fa);
  user-select: text;
}

.workbench::before {
  position: absolute;
  inset: 0;
  content: '';
  pointer-events: none;
  opacity: 0.24;
  background-image:
    linear-gradient(var(--theme-border, rgba(37, 54, 78, 0.08)) 1px, transparent 1px),
    linear-gradient(90deg, var(--theme-border, rgba(37, 54, 78, 0.08)) 1px, transparent 1px);
  background-size: 32px 32px;
}

.workbench > * {
  position: relative;
  max-width: 1180px;
  margin-right: auto;
  margin-left: auto;
}

.workbench-header {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 20px;
  margin-bottom: 20px;
}

.eyebrow {
  margin: 0 0 4px;
  color: var(--theme-accent, #6652be);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.16em;
  text-transform: uppercase;
}

.empty-guide {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px 16px;
  margin-bottom: 18px;
  padding: 12px 16px;
  border: 1px dashed var(--theme-accent, #6652be);
  border-radius: 12px;
  background: var(--theme-accent-soft, rgba(102, 82, 190, 0.1));
}

.empty-guide strong {
  display: block;
  font-size: 14px;
  color: var(--theme-text, #172033);
}

.empty-guide p {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--theme-text-muted, #647086);
}

.empty-guide-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.empty-guide-actions button {
  border: 1px solid var(--theme-border, #d9dde5);
  border-radius: 8px;
  padding: 6px 13px;
  background: var(--theme-surface, #fff);
  color: var(--theme-text, #172033);
  font-size: 12px;
  cursor: pointer;
}

.empty-guide-actions .empty-guide-primary {
  border-color: var(--theme-accent, #6652be);
  background: var(--theme-accent, #6652be);
  color: #fff;
}

.section-kicker {
  margin: 0 0 4px;
  color: var(--theme-accent, #6652be);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.14em;
  text-transform: uppercase;
}

h1,
h2,
p {
  margin-top: 0;
}

h1 {
  margin-bottom: 6px;
  font-size: clamp(26px, 3vw, 38px);
  font-weight: 720;
  letter-spacing: -0.03em;
  line-height: 1.08;
}

.intro {
  max-width: 620px;
  margin-bottom: 0;
  color: var(--theme-text-muted, #647086);
  font-size: 13px;
}

.session-summary {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  gap: 1px;
  overflow: hidden;
  border: 1px solid var(--theme-border, #d9dde5);
  border-radius: 12px;
  background: var(--theme-surface, #fff);
  box-shadow: 0 6px 20px var(--theme-shadow, rgba(29, 42, 62, 0.06));
}

.session-summary div,
.summary-mode-btn {
  display: grid;
  min-width: 90px;
  padding: 10px 14px;
}

.session-summary div + div,
.summary-mode-btn + div {
  border-left: 1px solid var(--theme-border, #e5e7eb);
}

.summary-mode-btn {
  border: none;
  background: transparent;
  text-align: left;
  font: inherit;
  cursor: pointer;
}

.summary-mode-btn:hover {
  background: rgba(102, 82, 190, 0.05);
}

.summary-mode-btn--explore strong {
  color: #059669;
}

.summary-mode-btn--combat strong {
  color: var(--theme-accent, #6652be);
}

.session-summary strong {
  font-size: 16px;
  font-weight: 700;
}

.session-summary span {
  color: var(--theme-text-muted, #798397);
  font-size: 11px;
}

.summary-dirty {
  color: var(--theme-warning-text, #b45309);
}

.quick-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 18px;
  flex-wrap: wrap;
}

.search-launch {
  display: flex;
  min-width: min(100%, 300px);
  flex: 1 1 300px;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border: 1px solid var(--theme-border, #d9dde5);
  border-radius: 10px;
  background: var(--theme-surface, #fff);
  color: var(--theme-text-muted, #5b6577);
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.search-launch:hover {
  border-color: var(--theme-accent, #6652be);
}

.search-launch-icon {
  color: var(--theme-accent, #6652be);
  font-size: 17px;
  line-height: 1;
}

.search-launch-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

kbd {
  padding: 1px 6px;
  border: 1px solid var(--theme-border, #d9dde5);
  border-bottom-width: 2px;
  border-radius: 5px;
  background: var(--theme-bg-soft, #f7f8fa);
  color: var(--theme-text-muted, #6b7486);
  font-family: inherit;
  font-size: 10px;
  white-space: nowrap;
}

.quick-action-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.quick-action-buttons button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 34px;
  padding: 0 12px;
  border: 1px solid var(--theme-border, #d9dde5);
  border-radius: 9px;
  background: var(--theme-surface, #fff);
  color: var(--theme-text, #313b50);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.quick-action-buttons button:hover {
  border-color: var(--theme-accent, #6652be);
  color: var(--theme-accent, #6652be);
}

.workspace-strip {
  display: grid;
  grid-template-columns: minmax(0, 1.3fr) minmax(0, 0.7fr);
  gap: 12px;
  margin-bottom: 22px;
}

.strip-panel {
  min-width: 0;
  padding: 14px;
  border: 1px solid var(--theme-border, #d9dde5);
  border-radius: 12px;
  background: var(--theme-surface, #fff);
}

.strip-heading {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 10px;
}

.strip-heading h2 {
  margin: 0;
  font-size: 14px;
  font-weight: 680;
}

.strip-heading span {
  color: var(--theme-text-muted, #8992a3);
  font-size: 11px;
}

.strip-heading-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.strip-mini-btn {
  padding: 2px 8px;
  border: 1px solid var(--theme-border, #d9dde5);
  border-radius: 6px;
  background: var(--theme-bg-soft, #f7f8fa);
  color: var(--theme-text-muted, #556070);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}

.strip-mini-btn:hover {
  border-color: var(--theme-accent, #6652be);
  color: var(--theme-accent, #6652be);
}

.strip-mini-btn.active {
  border-color: var(--theme-accent, #6652be);
  background: var(--theme-accent-soft, #f1eefb);
  color: var(--theme-accent, #493c88);
  font-weight: 600;
}

.layout-card--custom {
  position: relative;
  padding: 0;
  gap: 0;
  overflow: hidden;
}

.layout-card-main {
  display: grid;
  width: 100%;
  gap: 3px;
  padding: 9px 26px 9px 11px;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.layout-card-delete {
  position: absolute;
  top: 4px;
  right: 4px;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--theme-text-muted, #8992a3);
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
}

.layout-card-delete:hover {
  background: rgba(217, 67, 67, 0.14);
  color: #c62828;
}

.layout-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(145px, 1fr));
  gap: 8px;
}

.layout-card {
  display: grid;
  min-width: 0;
  gap: 3px;
  padding: 9px 11px;
  border: 1px solid var(--theme-border, #d9dde5);
  border-radius: 9px;
  background: var(--theme-bg-soft, #f7f8fa);
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.layout-card:hover {
  border-color: var(--theme-accent, #6652be);
}

.layout-card.active {
  border-color: var(--theme-accent, #6652be);
  background: var(--theme-accent-soft, #f1eefb);
  box-shadow: inset 3px 0 var(--theme-accent, #6652be);
}

.layout-card strong {
  font-size: 13px;
  font-weight: 680;
}

.layout-card span {
  color: var(--theme-text-muted, #707b8f);
  font-size: 11px;
  line-height: 1.4;
}

.recent-saves {
  display: grid;
  gap: 6px;
}

.recent-save {
  display: grid;
  grid-template-columns: auto auto minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border: 1px solid var(--theme-border, #d9dde5);
  border-radius: 8px;
  background: var(--theme-bg-soft, #f7f8fa);
  color: inherit;
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.recent-save:hover {
  border-color: var(--theme-accent, #6652be);
}

.recent-save-slot {
  padding: 1px 7px;
  border-radius: 5px;
  background: var(--theme-accent-soft, #ece9f8);
  color: var(--theme-accent, #493c88);
  font-weight: 650;
}

.recent-save-time {
  color: var(--theme-text, #313b50);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.recent-save-meta {
  overflow: hidden;
  color: var(--theme-text-muted, #798397);
  font-size: 11px;
  text-align: right;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.recent-empty {
  margin: 0;
  color: var(--theme-text-muted, #707b8f);
  font-size: 12px;
  line-height: 1.65;
}

.section-heading {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 12px;
}

.section-heading--compact {
  margin-top: 22px;
}

.section-heading h2 {
  margin-bottom: 0;
  font-size: 18px;
  font-weight: 680;
  letter-spacing: -0.02em;
}

.section-heading > span {
  color: var(--theme-text-muted, #8992a3);
  font-size: 12px;
}

.primary-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}

.tool-card {
  position: relative;
  display: flex;
  min-width: 0;
  min-height: 94px;
  align-items: flex-start;
  gap: 12px;
  padding: 16px;
  overflow: hidden;
  text-align: left;
  border: 1px solid var(--theme-border, #d9dde5);
  border-radius: 12px;
  background: var(--theme-surface, #fff);
  color: inherit;
  cursor: pointer;
  box-shadow: 0 5px 18px var(--theme-shadow, rgba(33, 46, 68, 0.045));
  transition: transform 150ms ease, border-color 150ms ease, box-shadow 150ms ease;
}

.tool-card:hover {
  transform: translateY(-2px);
  border-color: color-mix(in srgb, var(--card-accent) 55%, transparent);
  box-shadow: 0 10px 24px var(--theme-shadow, rgba(33, 46, 68, 0.1));
}

.tool-card-mark {
  width: 8px;
  height: 30px;
  flex: 0 0 auto;
  border-radius: 4px;
  background: var(--card-accent);
}

.tool-card-content {
  display: grid;
  min-width: 0;
  gap: 5px;
}

.tool-card-title,
.utility-title {
  font-size: 15px;
  font-weight: 680;
}

.tool-card-description,
.utility-card > span:last-child {
  color: var(--theme-text-muted, #707b8f);
  font-size: 12px;
  line-height: 1.45;
}

.shortcut {
  position: absolute;
  top: 10px;
  right: 10px;
  padding: 1px 6px;
  border: 1px solid var(--theme-border, #d9dde5);
  border-radius: 5px;
  color: var(--theme-text-muted, #8b94a4);
  background: var(--theme-bg-soft, #f7f8fa);
  font-size: 9px;
}

.tool-card-arrow {
  position: absolute;
  right: 14px;
  bottom: 9px;
  color: var(--card-accent);
  font-size: 16px;
  transition: transform 150ms ease;
}

.tool-card:hover .tool-card-arrow {
  transform: translateX(3px);
}

.utility-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
  gap: 8px;
}

.utility-card {
  display: grid;
  min-height: 68px;
  align-content: center;
  gap: 3px;
  padding: 11px 12px;
  text-align: left;
  border: 1px solid var(--theme-border, #d9dde5);
  border-radius: 10px;
  background: var(--theme-surface, #fff);
  color: inherit;
  cursor: pointer;
}

.utility-card:hover {
  border-color: var(--card-accent, var(--theme-accent, #6652be));
}

.utility-title {
  font-size: 13px;
}

@media (max-width: 960px) {
  .workspace-strip {
    grid-template-columns: 1fr;
  }

  .primary-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 600px) {
  .primary-grid {
    grid-template-columns: 1fr;
  }
}
</style>
