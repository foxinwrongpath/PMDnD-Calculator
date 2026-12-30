<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { DockviewApi, DockviewPanelApi } from 'dockview-core'
import Creatures from '@renderer/model/Creature'
import DeclEditor from '@renderer/components/moveEditor/DeclEditor.vue'
import EditorTestBench from '@renderer/components/moveEditor/EditorTestBench.vue'
import HandlerEditor from '@renderer/components/moveEditor/HandlerEditor.vue'
import ScriptReference from '@renderer/components/moveEditor/ScriptReference.vue'
import { validateProgram } from '@renderer/automation/validate'
import {
  attachProgramToCreature,
  cloneProgram,
  exportProgramJson,
  findProgramById,
  isBuiltinProgram,
  isUserProgram,
  makeBlankProgram,
  makeProgramCopy,
  saveProgram
} from '@renderer/automation/library'
import { IR_SCHEMA, type MoveProgram } from '@renderer/automation/ir'

type MoveEditorParams = {
  programId?: string
  program?: MoveProgram
  creatureCode?: string
  moveName?: string
}

type DockviewPanelProps = MoveEditorParams & {
  params?: MoveEditorParams
  api?: DockviewPanelApi
  containerApi?: DockviewApi
}

type OpenPanelFn = (
  component: string,
  id: string,
  title: string,
  params?: Record<string, unknown>
) => void

const props = defineProps<{ params?: DockviewPanelProps }>()
const openPanel = inject<OpenPanelFn>('openPanel')

// ── 面板窗口能力（最大化 / 浮动窗口）──
const panelApi = computed<DockviewPanelApi | null>(() => props.params?.api ?? null)
const containerApi = computed<DockviewApi | null>(() => props.params?.containerApi ?? null)
const isMaximized = ref(false)
const isFloating = ref(false)
let windowOpsDisposables: { dispose(): void }[] = []

function syncWindowState(): void {
  const api = panelApi.value
  if (!api) {
    isMaximized.value = false
    isFloating.value = false
    return
  }
  isMaximized.value = api.isMaximized()
  isFloating.value = api.location?.type == 'floating'
}

function dockBack(): void {
  const container = containerApi.value
  const api = panelApi.value
  if (!container || !api) return
  const gridGroup = container.groups.find((g) => g.api.location.type == 'grid')
  if (!gridGroup) return
  api.moveTo({ group: gridGroup, position: 'center' })
  nextTick(syncWindowState)
}

function computeFloatingBox(): { x: number; y: number; width: number; height: number } {
  const el = rootRef.value
  const rect = el?.getBoundingClientRect()
  const hostEl = el?.closest('.dv-dockview')?.querySelector('.dv-floating-overlay-host') as
    | HTMLElement
    | null
    | undefined
  const hostRect = hostEl?.getBoundingClientRect()
  const vw = typeof window != 'undefined' ? window.innerWidth : 1280
  const vh = typeof window != 'undefined' ? window.innerHeight : 800
  const bounds = hostRect && hostRect.width > 0 && hostRect.height > 0
    ? { left: hostRect.left, top: hostRect.top, width: hostRect.width, height: hostRect.height }
    : { left: 0, top: 0, width: vw, height: vh }
  if (!rect) {
    const width = Math.min(1000, Math.max(360, bounds.width - 80))
    const height = Math.min(720, Math.max(320, bounds.height - 80))
    return {
      x: Math.max(8, Math.round((bounds.width - width) / 2)),
      y: Math.max(8, Math.round((bounds.height - height) / 2)),
      width,
      height
    }
  }
  const maxW = Math.max(360, bounds.width - 24)
  const maxH = Math.max(320, bounds.height - 24)
  const width = Math.min(maxW, Math.max(560, rect.width + 160), 1120)
  const height = Math.min(maxH, Math.max(440, rect.height - 16), 780)
  // 坐标相对于浮动层宿主（.dv-floating-overlay-host）
  const x = Math.min(
    Math.max(8, rect.left - bounds.left + 24),
    Math.max(8, bounds.width - width - 8)
  )
  const y = Math.min(Math.max(8, rect.top - bounds.top - 4), Math.max(8, bounds.height - height - 8))
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) }
}

function toggleFloating(): void {
  const container = containerApi.value
  const api = panelApi.value
  if (!container || !api) return
  if (isFloating.value) {
    dockBack()
    return
  }
  if (api.isMaximized()) api.exitMaximized()
  const panel = container.getPanel(api.id)
  if (!panel) return
  const box = computeFloatingBox()
  container.addFloatingGroup(panel, box)
  nextTick(syncWindowState)
}

function toggleMaximize(): void {
  const api = panelApi.value
  if (!api) return
  if (api.isMaximized()) {
    api.exitMaximized()
    nextTick(syncWindowState)
    return
  }
  if (isFloating.value) {
    dockBack()
    window.setTimeout(() => {
      panelApi.value?.maximize()
      syncWindowState()
    }, 0)
    return
  }
  api.maximize()
  nextTick(syncWindowState)
}

function setupWindowOps(): void {
  for (const d of windowOpsDisposables) d.dispose()
  windowOpsDisposables = []
  const api = panelApi.value
  const container = containerApi.value
  if (api) {
    windowOpsDisposables.push(api.onDidLocationChange(() => syncWindowState()))
    windowOpsDisposables.push(api.onDidGroupChange(() => syncWindowState()))
  }
  if (container) {
    windowOpsDisposables.push(container.onDidLayoutChange(() => syncWindowState()))
  }
  syncWindowState()
}

// ── 窄面板折叠：编辑区与侧栏（声明/挂载/试算）分标签显示 ──
const rootRef = ref<HTMLElement | null>(null)
const narrow = ref(false)
const narrowTab = ref<'editor' | 'side'>('editor')
let resizeObserver: ResizeObserver | null = null
// 窄面板阈值：进入用 760、退出用 800（滞回），避免在阈值附近来回切换
const NARROW_ENTER = 760
const NARROW_EXIT = 800

function measureWidth(): void {
  const el = rootRef.value
  if (!el) return
  // 用父容器的边框盒宽度判断，避免滚动条出现/消失导致面板宽度来回抖动
  const parent = el.parentElement
  const width = parent ? parent.getBoundingClientRect().width : el.getBoundingClientRect().width
  if (width <= 0) return
  if (narrow.value) {
    if (width >= NARROW_EXIT) narrow.value = false
  } else if (width < NARROW_ENTER) {
    narrow.value = true
  }
}

onMounted(() => {
  measureWidth()
  if (typeof ResizeObserver != 'undefined' && rootRef.value) {
    resizeObserver = new ResizeObserver(() => measureWidth())
    resizeObserver.observe(rootRef.value)
  }
  setupWindowOps()
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
  for (const d of windowOpsDisposables) d.dispose()
  windowOpsDisposables = []
})

watch(
  () => props.params?.api,
  () => setupWindowOps()
)

const draft = ref<MoveProgram>(makeBlankProgram())
const savedSnapshot = ref('')
const message = ref('')
const messageKind = ref<'ok' | 'error'>('ok')
const attachCreatureCode = ref(Creatures.value[0]?.code() ?? '')

function snapshotOf(p: MoveProgram): string {
  return JSON.stringify({
    name: p.name,
    description: p.description ?? '',
    meta: p.meta ?? null,
    params: p.params,
    vars: p.vars,
    target: p.target,
    handlers: p.handlers,
    statuses: p.statuses ?? null,
    functions: p.functions ?? null
  })
}

const dirty = computed(() => snapshotOf(draft.value) !== savedSnapshot.value)

function normalize(p: MoveProgram): MoveProgram {
  const c = cloneProgram(p)
  c.schema = c.schema || 1
  c.params = c.params ?? []
  c.vars = c.vars ?? []
  c.handlers = c.handlers ?? []
  c.target = c.target ?? { mode: 'manual' }
  return c
}

function setMessage(text: string, kind: 'ok' | 'error' = 'ok'): void {
  message.value = text
  messageKind.value = kind
}

/** 保存/导出/挂载校验失败时展示前几条错误，避免只看到第一条而漏改 */
function showValidationErrors(errors: string[]): void {
  const shown = errors.slice(0, 3).join('；')
  setMessage(errors.length > 3 ? `${shown}…（共 ${errors.length} 项问题）` : shown, 'error')
}

function loadInitial(): void {
  const raw = props.params?.params ?? props.params ?? {}
  let loaded: MoveProgram | null = null
  let inLibrary = false
  if (raw.program && typeof raw.program == 'object') {
    loaded = normalize(raw.program)
    inLibrary = isUserProgram(loaded.id)
  } else if (raw.programId) {
    const found = findProgramById(raw.programId)
    if (found) {
      if (isBuiltinProgram(found.id)) {
        loaded = normalize(makeProgramCopy(found, '（副本）'))
      } else {
        loaded = normalize(found)
        inLibrary = true
      }
    }
  }
  if (!loaded && raw.creatureCode && raw.moveName) {
    const creature = Creatures.value.find((c) => c.code() == raw.creatureCode)
    const move = creature?.getMove(raw.moveName ?? '')
    if (move?.auto) {
      loaded = normalize(move.auto)
      inLibrary = isUserProgram(loaded.id)
    }
  }
  message.value = ''
  messageKind.value = 'ok'
  if (loaded && loaded.schema !== IR_SCHEMA) {
    // 旧版（积木/DSL）招式已停止支持：保留名称/描述，从空白代码模板开始
    const legacy = loaded
    loaded = makeBlankProgram(legacy.name || '新招式')
    loaded.description = legacy.description ?? ''
    setMessage(
      '这是旧版（积木/DSL）招式程序，已停止支持。已为你保留名称与描述，请用 JS 代码重写后保存。',
      'error'
    )
    inLibrary = false
  }
  if (!loaded) loaded = makeBlankProgram()
  draft.value = loaded
  savedSnapshot.value = inLibrary ? snapshotOf(loaded) : ''
}

loadInitial()
watch(
  () => props.params,
  () => loadInitial()
)

watch(
  () => Creatures.value.length,
  () => {
    if (!attachCreatureCode.value || !Creatures.value.some((c) => c.code() == attachCreatureCode.value)) {
      attachCreatureCode.value = Creatures.value[0]?.code() ?? ''
    }
  }
)

function save(): void {
  if (!draft.value.name || !draft.value.name.trim()) {
    setMessage('请先填写招式名称', 'error')
    return
  }
  const errors = validateProgram(draft.value)
  if (errors.length > 0) {
    showValidationErrors(errors)
    return
  }
  const res = saveProgram(draft.value)
  if (!res.ok || !res.program) {
    setMessage(res.error ?? '保存失败', 'error')
    return
  }
  draft.value = cloneProgram(res.program)
  savedSnapshot.value = snapshotOf(draft.value)
  setMessage('已保存到招式库', 'ok')
}

function exportJson(): void {
  const errors = validateProgram(draft.value)
  if (errors.length > 0) {
    showValidationErrors(errors)
    return
  }
  const text = exportProgramJson(draft.value)
  const blob = new Blob([text], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${draft.value.name || 'move'}.pmove.json`
  a.click()
  URL.revokeObjectURL(url)
  setMessage('已导出招式文件', 'ok')
}

function attach(): void {
  const creature = Creatures.value.find((c) => c.code() == attachCreatureCode.value)
  if (!creature) {
    setMessage('请先选择要挂载的角色', 'error')
    return
  }
  const errors = validateProgram(draft.value)
  if (errors.length > 0) {
    showValidationErrors(errors)
    return
  }
  const res = attachProgramToCreature(draft.value, creature)
  setMessage(res.message, res.ok ? 'ok' : 'error')
}

function openCasting(): void {
  openPanel?.('MultiTargetPanel', 'panel-multi', '施法', {})
}
</script>

<template>
  <div ref="rootRef" class="move-editor panel-page" :class="{ 'move-editor--narrow': narrow }">
    <header class="me-header">
      <div class="me-title">
        <input v-model="draft.name" class="me-name" placeholder="招式名称" aria-label="招式名称" />
        <span v-if="dirty" class="me-dirty" title="有尚未保存到招式库的修改">未保存</span>
      </div>
      <div class="me-actions">
        <button type="button" class="me-btn me-btn-primary" title="保存到招式库" @click="save">
          保存
        </button>
        <button type="button" class="me-btn" title="导出为 .pmove.json 招式包" @click="exportJson">
          导出
        </button>
        <template v-if="panelApi">
          <span class="me-sep" aria-hidden="true"></span>
          <button
            type="button"
            class="me-btn"
            :title="isMaximized ? '还原面板大小' : '最大化面板，占满工作区编辑'"
            @click="toggleMaximize"
          >
            {{ isMaximized ? '还原' : '展开' }}
          </button>
          <button
            type="button"
            class="me-btn"
            :title="isFloating ? '停靠回工作区面板' : '变为可拖动、可缩放的浮动窗口'"
            @click="toggleFloating"
          >
            {{ isFloating ? '停靠' : '浮动' }}
          </button>
        </template>
        <span class="me-sep" aria-hidden="true"></span>
        <button type="button" class="me-btn" title="打开施法面板" @click="openCasting">
          施法面板
        </button>
      </div>
    </header>

    <p v-if="message" class="me-msg" :class="'me-msg--' + messageKind">{{ message }}</p>

    <div class="me-toolbar">
      <div v-if="narrow" class="me-seg" role="tablist" aria-label="面板区域">
        <button
          type="button"
          role="tab"
          class="me-seg-btn"
          :class="{ active: narrowTab == 'editor' }"
          :aria-selected="narrowTab == 'editor'"
          @click="narrowTab = 'editor'"
        >
          编辑区
        </button>
        <button
          type="button"
          role="tab"
          class="me-seg-btn"
          :class="{ active: narrowTab == 'side' }"
          :aria-selected="narrowTab == 'side'"
          @click="narrowTab = 'side'"
        >
          声明与试算
        </button>
      </div>
      <span class="me-toolbar-tip">
        招式逻辑全部用 JS 代码编写：每个事件处理器是一段函数体，可调用内置函数（damage / heal / status / save …）并使用 caster、targets、power、ring、vars 等上下文变量。
      </span>
    </div>

    <div class="me-body">
      <main v-show="!narrow || narrowTab == 'editor'" class="me-main">
        <input
          v-model="draft.description"
          class="me-desc"
          placeholder="招式说明（可选）"
          aria-label="招式说明"
        />
        <HandlerEditor v-model="draft" />
        <ScriptReference />
      </main>

      <aside v-show="!narrow || narrowTab == 'side'" class="me-side">
        <DeclEditor v-model="draft" />

        <section class="me-card">
          <h3 class="me-side-title">挂载到角色</h3>
          <div class="me-attach-row">
            <select v-model="attachCreatureCode" class="me-select me-attach-select">
              <option value="">选择角色…</option>
              <option v-for="c in Creatures" :key="c.code()" :value="c.code()">
                {{ c.name() }} {{ c.code() }}
              </option>
            </select>
            <button type="button" class="me-btn me-btn-primary" @click="attach">挂载</button>
          </div>
          <p class="me-attach-tip">
            角色已有同名招式时只替换其自动程序并设为已预备（保留原威力/PP 等战斗数值；程序里显式写的冷却 / 使用次数 / 恢复时机将同步到该招式）；否则按「招式数值」新建一条已预备招式。
          </p>
        </section>

        <EditorTestBench :program="draft" />
      </aside>
    </div>
  </div>
</template>

<style scoped>
.move-editor {
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 13px;
  min-width: 0;
}

.me-header {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 10px;
}

.me-title {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1 1 11em;
  min-width: 0;
}

.me-name {
  flex: 1 1 auto;
  min-width: 6em;
  max-width: 24em;
  padding: 4px 8px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--theme-text);
  font-size: 15px;
  font-weight: 500;
  line-height: 1.4;
}

.me-name:hover {
  border-color: var(--theme-border);
}

.me-name:focus {
  outline: none;
  border-color: var(--theme-accent);
  background: var(--theme-surface);
}

.me-name::placeholder {
  color: var(--theme-text-muted);
  font-weight: 400;
}

.me-dirty {
  flex: none;
  font-size: 11px;
  color: var(--theme-warning-text, #b26a00);
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--theme-warning-bg, #fff4d6);
}

.me-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  margin-left: auto;
}

.me-sep {
  width: 1px;
  height: 16px;
  margin: 0 2px;
  background: var(--theme-border);
  flex: none;
}

.me-btn {
  border: 1px solid var(--theme-border);
  background: var(--theme-surface);
  color: var(--theme-text);
  border-radius: 6px;
  padding: 3px 10px;
  font-size: 12px;
  line-height: 1.5;
  cursor: pointer;
  white-space: nowrap;
}

.me-btn:hover {
  background: var(--theme-hover);
}

.me-btn-primary {
  border-color: var(--theme-accent);
  background: var(--theme-accent);
  color: #fff;
}

.me-btn-primary:hover {
  background: var(--theme-accent);
  filter: brightness(1.08);
}

.me-msg {
  margin: 0;
  padding: 5px 10px;
  border-radius: 8px;
  font-size: 12px;
}

.me-msg--ok {
  background: var(--theme-success-bg, #e7f6ea);
  color: var(--theme-success-text, #1c6b2e);
}

.me-msg--error {
  background: var(--theme-error-bg, #fdecec);
  color: var(--theme-error-text, #a12020);
}

.me-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 10px;
}

.me-seg {
  display: inline-flex;
  flex: none;
  border: 1px solid var(--theme-border);
  border-radius: 7px;
  overflow: hidden;
  background: var(--theme-surface);
}

.me-seg-btn {
  border: none;
  background: transparent;
  color: var(--theme-text);
  padding: 4px 12px;
  font-size: 12px;
  line-height: 1.5;
  cursor: pointer;
  white-space: nowrap;
}

.me-seg-btn + .me-seg-btn {
  border-left: 1px solid var(--theme-border);
}

.me-seg-btn:hover {
  background: var(--theme-hover);
}

.me-seg-btn.active {
  background: var(--theme-accent-soft);
  color: var(--theme-accent);
  font-weight: 500;
}

.me-toolbar-tip {
  flex: 1 1 10em;
  min-width: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--theme-text-muted);
}

.move-editor--narrow .me-toolbar-tip {
  display: none;
}

.me-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(280px, 340px);
  gap: 12px;
  align-items: start;
}

.move-editor--narrow .me-body {
  grid-template-columns: minmax(0, 1fr);
}

.me-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.me-desc {
  width: 100%;
  box-sizing: border-box;
  padding: 5px 8px;
  border: 1px solid var(--theme-border);
  border-radius: 6px;
  background: var(--theme-surface);
  color: var(--theme-text);
  font-size: 12px;
}

.me-desc:focus {
  outline: none;
  border-color: var(--theme-accent);
}

.me-side {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.me-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border: 1px solid var(--theme-border);
  border-radius: 8px;
  background: var(--theme-bg-soft);
}

.me-side-title {
  margin: 0;
  font-size: 13px;
  font-weight: 500;
}

.me-attach-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.me-attach-select {
  flex: 1;
  min-width: 0;
  padding: 3px 6px;
  border: 1px solid var(--theme-border);
  border-radius: 5px;
  background: var(--theme-surface);
  color: var(--theme-text);
  font-size: 12px;
}

.me-attach-tip {
  margin: 0;
  font-size: 11px;
  line-height: 1.5;
  color: var(--theme-text-muted);
}

.me-select {
  padding: 2px 5px;
  border: 1px solid var(--theme-border);
  border-radius: 5px;
  background: var(--theme-surface);
  color: var(--theme-text);
  font-size: 12px;
}
</style>
