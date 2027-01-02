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

<style scoped src="./CalculatorWorkbench.css"></style>
