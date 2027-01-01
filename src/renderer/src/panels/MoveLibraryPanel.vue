<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue'
import Creatures from '@renderer/model/Creature'
import { BUILTIN_PROGRAMS } from '@renderer/automation/presets'
import { CATALOG_PROGRAMS } from '@renderer/automation/catalog/commonMoves'
import aiMovePromptText from '../../../../docs/ai-move-prompt.md?raw'
import {
  cloneProgram,
  deleteProgram,
  exportMovePackJson,
  exportProgramJson,
  importMovePackJson,
  importProgramJson,
  makeBlankProgram,
  makeProgramCopy,
  saveProgram,
  syncLibraryProgramsToCreatures,
  userPrograms
} from '@renderer/automation/library'
import type { MoveProgram } from '@renderer/automation/ir'
import { MOVE_TEMPLATES, type MoveTemplate } from '@renderer/automation/templates'
import {
  deleteSharedFunction,
  exportSharedFunctionsJson,
  importSharedFunctionsJson,
  makeBlankSharedFunction,
  saveSharedFunction,
  sharedFunctions,
  type SharedFnDef
} from '@renderer/automation/functionLibrary'
import ScriptCodeEditor from '@renderer/components/moveEditor/ScriptCodeEditor.vue'

type OpenPanelFn = (
  component: string,
  id: string,
  title: string,
  params?: Record<string, unknown>
) => void

const openPanel = inject<OpenPanelFn>('openPanel')
const activeTab = ref<'moves' | 'functions'>('moves')
const message = ref('')
const messageKind = ref<'ok' | 'error'>('ok')
const importInput = ref<HTMLInputElement | null>(null)
const packImportInput = ref<HTMLInputElement | null>(null)
const fnImportInput = ref<HTMLInputElement | null>(null)
const showTemplates = ref(false)
const editingFn = ref<SharedFnDef | null>(null)
const editingFnParamsText = ref('')

/** 给共享函数编辑器的 lint / 补全提供最小招式上下文（不引入任何招式参数或函数） */
const sharedLintProgram = computed<MoveProgram>(() => ({
  schema: 2,
  id: '__shared_fn_editor__',
  name: editingFn.value?.name || '共享函数',
  params: [],
  vars: [],
  target: { mode: 'manual' },
  handlers: [],
  functions: []
}))

function startNewSharedFn(): void {
  const fn = makeBlankSharedFunction(`共享函数${sharedFunctions.value.length + 1}`)
  editingFn.value = fn
  editingFnParamsText.value = fn.params.join(', ')
}

function editSharedFn(fn: SharedFnDef): void {
  editingFn.value = { ...fn, params: [...(fn.params ?? [])] }
  editingFnParamsText.value = editingFn.value.params.join(', ')
}

function cancelEditSharedFn(): void {
  editingFn.value = null
}

function saveEditingSharedFn(): void {
  if (!editingFn.value) return
  editingFn.value.params = editingFnParamsText.value
    .split(/[,，]/)
    .map((x) => x.trim())
    .filter(Boolean)
  const res = saveSharedFunction(editingFn.value)
  if (!res.ok) {
    setMessage(`保存共享函数失败：${res.errors.join('；')}`, 'error')
    return
  }
  setMessage(`已保存共享函数「${editingFn.value.name}」`, 'ok')
  editingFn.value = null
}

function removeSharedFn(fn: SharedFnDef): void {
  if (
    typeof window != 'undefined' &&
    !window.confirm(`确定删除共享函数「${fn.name}」吗？已引入到各招式中的副本不受影响。`)
  ) {
    return
  }
  if (deleteSharedFunction(fn.id)) setMessage(`已删除共享函数「${fn.name}」`, 'ok')
}

function exportSharedFns(): void {
  const blob = new Blob([exportSharedFunctionsJson()], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'shared-functions.pfn.json'
  a.click()
  URL.revokeObjectURL(url)
  setMessage(`已导出 ${sharedFunctions.value.length} 个共享函数`, 'ok')
}

function triggerFnImport(): void {
  fnImportInput.value?.click()
}

function onFnImportFile(e: Event): void {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  const reader = new FileReader()
  reader.onload = () => {
    const res = importSharedFunctionsJson(String(reader.result ?? ''))
    if (res.ok) {
      const errNote = res.errors.length > 0 ? `（另有 ${res.errors.length} 项失败）` : ''
      setMessage(`共享函数导入完成：新增 ${res.added} 个，更新 ${res.updated} 个${errNote}`, 'ok')
    } else {
      setMessage(res.errors.join('；') || '导入失败', 'error')
    }
    input.value = ''
  }
  reader.readAsText(file)
}

interface Row {
  program: MoveProgram
  kind: 'user' | 'builtin' | 'catalog'
  builtin: boolean
}

const rows = computed<Row[]>(() => [
  ...userPrograms.value.map((program) => ({ program, kind: 'user' as const, builtin: false })),
  ...BUILTIN_PROGRAMS.map((program) => ({ program, kind: 'builtin' as const, builtin: true })),
  ...CATALOG_PROGRAMS.map((program) => ({ program, kind: 'catalog' as const, builtin: true }))
])

type CategoryFilter = 'all' | 'move' | 'spell' | 'ability' | 'class' | 'other'
const PAGE_SIZE = 40
const searchQuery = ref('')
const categoryFilter = ref<CategoryFilter>('all')
const currentPage = ref(1)

function categoryOf(row: Row): CategoryFilter {
  const id = row.program.id || ''
  if (id.startsWith('official.spell.')) return 'spell'
  if (id.startsWith('official.ability.')) return 'ability'
  if (id.startsWith('official.class.')) return 'class'
  if (id.startsWith('official.')) return 'move'
  return 'other'
}

const filteredRows = computed<Row[]>(() => {
  const q = searchQuery.value.trim().toLowerCase()
  const cat = categoryFilter.value
  return rows.value.filter((r) => {
    if (cat !== 'all' && categoryOf(r) !== cat) return false
    if (!q) return true
    return (
      r.program.name.toLowerCase().includes(q) ||
      r.program.id.toLowerCase().includes(q) ||
      (r.program.description ?? '').toLowerCase().includes(q)
    )
  })
})

const totalPages = computed(() => Math.max(1, Math.ceil(filteredRows.value.length / PAGE_SIZE)))
const pagedRows = computed<Row[]>(() => {
  const page = Math.min(currentPage.value, totalPages.value)
  const start = (page - 1) * PAGE_SIZE
  return filteredRows.value.slice(start, start + PAGE_SIZE)
})

const categoryCounts = computed(() => {
  const c = { all: rows.value.length, move: 0, spell: 0, ability: 0, class: 0, other: 0 }
  for (const r of rows.value) c[categoryOf(r)]++
  return c
})

watch([searchQuery, categoryFilter], () => {
  currentPage.value = 1
})

watch(totalPages, (tp) => {
  if (currentPage.value > tp) currentPage.value = tp
})

async function copyAiPrompt(): Promise<void> {
  try {
    await navigator.clipboard.writeText(aiMovePromptText)
    setMessage('已复制 AI 编写手册！直接粘贴给任意 AI 并附上你的招式描述即可生成 .pmove.json', 'ok')
  } catch {
    setMessage('剪贴板不可用，请手动打开 docs/ai-move-prompt.md 复制', 'error')
  }
}

function setMessage(text: string, kind: 'ok' | 'error' = 'ok'): void {
  message.value = text
  messageKind.value = kind
}

function openEditor(program: MoveProgram): void {
  openPanel?.('MoveEditorPanel', `move-editor-${program.id}`, `招式编辑 · ${program.name}`, {
    programId: program.id,
    program: cloneProgram(program)
  })
}

function saveCopy(program: MoveProgram, suffix = '（副本）'): MoveProgram | null {
  const copy = makeProgramCopy(program, suffix)
  const res = saveProgram(copy)
  if (!res.ok || !res.program) {
    setMessage(res.error ?? '复制失败', 'error')
    return null
  }
  return res.program
}

function editProgram(row: Row): void {
  if (row.builtin) {
    const copy = saveCopy(row.program)
    if (copy) openEditor(copy)
    return
  }
  openEditor(row.program)
}

function newProgram(): void {
  const p = makeBlankProgram()
  showTemplates.value = false
  openPanel?.('MoveEditorPanel', `move-editor-${p.id}`, '招式编辑 · 新招式', { program: p })
}

function newFromTemplate(t: MoveTemplate): void {
  const p = makeProgramCopy(t.build(), '')
  p.description = t.description
  showTemplates.value = false
  openPanel?.('MoveEditorPanel', `move-editor-${p.id}`, `招式编辑 · ${p.name}`, { program: p })
}

function duplicate(program: MoveProgram): void {
  const copy = saveCopy(program)
  if (copy) setMessage(`已创建「${copy.name}」，可在下方编辑或导出`, 'ok')
}

function remove(program: MoveProgram): void {
  if (
    typeof window != 'undefined' &&
    !window.confirm(`确定删除自定义招式「${program.name}」吗？已挂载到角色上的招式程序不受影响。`)
  ) {
    return
  }
  if (deleteProgram(program.id)) setMessage(`已删除「${program.name}」`, 'ok')
}

function exportOne(program: MoveProgram): void {
  const blob = new Blob([exportProgramJson(program)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${program.name || 'move'}.pmove.json`
  a.click()
  URL.revokeObjectURL(url)
  setMessage(`已导出「${program.name}」`, 'ok')
}

function exportUserPack(): void {
  if (userPrograms.value.length == 0) {
    setMessage('当前没有自定义招式可导出', 'error')
    return
  }
  const text = exportMovePackJson(userPrograms.value, {
    packName: '我的自定义招式包',
    packVersion: '1.0.0'
  })
  const blob = new Blob([text], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'custom-moves.pmove-pack.json'
  a.click()
  URL.revokeObjectURL(url)
  setMessage(`已导出招式包（${userPrograms.value.length} 个自定义招式）`, 'ok')
}

function triggerPackImport(): void {
  packImportInput.value?.click()
}

function onPackImportFile(e: Event): void {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  const reader = new FileReader()
  reader.onload = () => {
    const text = String(reader.result ?? '')
    let res = importMovePackJson(text)
    if (res.needsScriptConfirm) {
      if (!window.confirm(`${res.error}\n\n确定继续导入吗？`)) return
      res = importMovePackJson(text, { allowScript: true })
    }
    if (res.ok) {
      const syncRes = syncLibraryProgramsToCreatures(Creatures.value)
      const syncParts: string[] = []
      if (syncRes.updated > 0) syncParts.push(`更新 ${syncRes.updated}`)
      if (syncRes.bound > 0) syncParts.push(`新绑定 ${syncRes.bound}`)
      const syncNote = syncParts.length > 0 ? `；已同步角色招式（${syncParts.join('，')}）` : ''
      const failNote = res.failed.length > 0 ? `，校验失败 ${res.failed.length} 个（${res.failed.slice(0, 3).join('、')}）` : ''
      const verNote = res.packVersion ? ` v${res.packVersion}` : ''
      setMessage(
        `招式包「${res.packName ?? '招式包'}${verNote}」导入完成：新增 ${res.added}，更新 ${res.updated}，跳过 ${res.skipped}${failNote}${syncNote}`,
        'ok'
      )
    } else {
      setMessage(res.error ?? '招式包导入失败', 'error')
    }
  }
  reader.readAsText(file)
}

function syncToLoadedCreatures(): void {
  if (Creatures.value.length == 0) {
    setMessage('当前没有已加载的角色', 'error')
    return
  }
  const res = syncLibraryProgramsToCreatures(Creatures.value)
  if (res.updated == 0 && res.bound == 0) {
    setMessage('所有角色招式均已是最新版本', 'ok')
    return
  }
  const parts: string[] = []
  if (res.updated > 0) parts.push(`更新 ${res.updated} 项`)
  if (res.bound > 0) parts.push(`新绑定 ${res.bound} 项`)
  setMessage(`已同步到当前角色：${parts.join('，')}`, 'ok')
}

function triggerImport(): void {
  importInput.value?.click()
}

function onImportFile(e: Event): void {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  const reader = new FileReader()
  reader.onload = () => {
    const text = String(reader.result ?? '')
    let res = importProgramJson(text)
    if (res.needsScriptConfirm) {
      const ok =
        typeof window != 'undefined' &&
        window.confirm(`${res.error ?? '该招式包含脚本代码'}\n\n确定要导入吗？`)
      if (!ok) {
        setMessage('已取消导入', 'error')
        input.value = ''
        return
      }
      res = importProgramJson(text, { allowScript: true })
    }
    if (res.ok && res.program) setMessage(`已导入「${res.program.name}」`, 'ok')
    else setMessage(res.error ?? '导入失败', 'error')
    input.value = ''
  }
  reader.readAsText(file)
}
</script>

<template>
  <div class="move-library panel-page">
    <header class="ml-header">
      <div class="ml-header-main">
        <h2 class="ml-title">{{ activeTab == 'moves' ? '招式库' : '全局共享函数库' }}</h2>
        <span class="ml-sub">
          {{
            activeTab == 'moves'
              ? '内置示例与自定义招式；编辑后可在编辑器里挂载到角色'
              : '跨招式复用的自定义函数；在招式编辑器中可一键引入副本'
          }}
        </span>
      </div>
      <div class="ml-header-actions">
        <template v-if="activeTab == 'moves'">
          <button type="button" class="ml-btn ml-btn-primary" @click="showTemplates = !showTemplates">
            {{ showTemplates ? '收起模板' : '+ 新建招式' }}
          </button>
          <button
            type="button"
            class="ml-btn"
            title="导入单个招式（.pmove.json）"
            @click="triggerImport"
          >
            导入单招
          </button>
          <button
            type="button"
            class="ml-btn"
            title="导入整包招式（.pmove-pack.json，按 id 自动新增/更新）"
            @click="triggerPackImport"
          >
            导入招式包
          </button>
          <button
            type="button"
            class="ml-btn"
            title="按 id 将招式库最新版同步覆盖到当前所有已加载角色（同时自动绑定尚未绑定的招式）"
            @click="syncToLoadedCreatures"
          >
            同步全部角色
          </button>
          <button
            type="button"
            class="ml-btn"
            :disabled="userPrograms.length == 0"
            title="将当前所有自定义招式导出为 .pmove-pack.json 整包"
            @click="exportUserPack"
          >
            导出招式包
          </button>
          <button
            type="button"
            class="ml-btn"
            title="复制 docs/ai-move-prompt.md，直接粘贴给 AI 生成自创招式"
            @click="copyAiPrompt"
          >
            复制 AI 提示词
          </button>
          <input
            ref="importInput"
            type="file"
            accept=".json,application/json"
            class="ml-file"
            @change="onImportFile"
          />
          <input
            ref="packImportInput"
            type="file"
            accept=".json,application/json"
            class="ml-file"
            @change="onPackImportFile"
          />
        </template>
        <template v-else>
          <button type="button" class="ml-btn ml-btn-primary" @click="startNewSharedFn">
            + 新建共享函数
          </button>
          <button type="button" class="ml-btn" @click="triggerFnImport">导入 .pfn.json</button>
          <button
            type="button"
            class="ml-btn"
            :disabled="sharedFunctions.length == 0"
            @click="exportSharedFns"
          >
            导出全部
          </button>
          <input
            ref="fnImportInput"
            type="file"
            accept=".json,application/json"
            class="ml-file"
            @change="onFnImportFile"
          />
        </template>
      </div>
    </header>

    <div class="ml-tabs" role="tablist">
      <button
        type="button"
        class="ml-tab"
        :class="{ active: activeTab == 'moves' }"
        @click="activeTab = 'moves'"
      >
        招式（{{ rows.length }}）
      </button>
      <button
        type="button"
        class="ml-tab"
        :class="{ active: activeTab == 'functions' }"
        @click="activeTab = 'functions'"
      >
        共享函数（{{ sharedFunctions.length }}）
      </button>
    </div>

    <p v-if="message" class="ml-msg" :class="'ml-msg--' + messageKind">{{ message }}</p>

    <template v-if="activeTab == 'moves'">

    <section v-if="showTemplates" class="ml-templates">
      <div class="ml-templates-head">
        <strong>从模板新建</strong>
        <span>选一个接近的模板打开编辑器，再改代码/数值；保存后才会进入招式库</span>
      </div>
      <div class="ml-template-grid">
        <button type="button" class="ml-template-card ml-template-blank" @click="newProgram">
          <strong>空白招式</strong>
          <span>默认：对选中目标造成一次标准伤害（最小起点）</span>
        </button>
        <button
          v-for="t in MOVE_TEMPLATES"
          :key="t.id"
          type="button"
          class="ml-template-card"
          :title="t.description"
          @click="newFromTemplate(t)"
        >
          <strong>{{ t.name }}</strong>
          <span>{{ t.description }}</span>
        </button>
      </div>
    </section>

    <div class="ml-toolbar">
      <input
        v-model="searchQuery"
        type="search"
        class="ml-input ml-input-grow"
        placeholder="搜索招式名、ID 或描述…"
      />
      <div class="ml-filter-chips">
        <button
          v-for="item in [
            { key: 'all', label: '全部' },
            { key: 'move', label: '招式' },
            { key: 'spell', label: '法术' },
            { key: 'ability', label: '特性' },
            { key: 'class', label: '职业动作' },
            { key: 'other', label: '内置/其他' }
          ]"
          :key="item.key"
          type="button"
          class="ml-chip"
          :class="{ active: categoryFilter == item.key }"
          @click="categoryFilter = item.key as CategoryFilter"
        >
          {{ item.label }}（{{ categoryCounts[item.key as CategoryFilter] }}）
        </button>
      </div>
    </div>

    <ul v-if="pagedRows.length > 0" class="ml-list">
      <li v-for="row in pagedRows" :key="row.program.id" class="ml-item">
        <div class="ml-item-main">
          <div class="ml-item-title">
            <strong>{{ row.program.name }}</strong>
            <span class="ml-badge" :class="{ 'ml-badge--builtin': row.builtin }">
              {{ row.kind == 'catalog' ? '官方包' : row.builtin ? '示例' : '自定义' }}
            </span>
            <span class="ml-id">{{ row.program.id }}</span>
          </div>
          <p v-if="row.program.description" class="ml-desc">{{ row.program.description }}</p>
        </div>
        <div class="ml-item-actions">
          <button type="button" class="ml-btn" @click="editProgram(row)">
            {{ row.builtin ? '复制并编辑' : '编辑' }}
          </button>
          <button type="button" class="ml-btn" @click="duplicate(row.program)">复制</button>
          <button type="button" class="ml-btn" @click="exportOne(row.program)">导出</button>
          <button
            v-if="!row.builtin"
            type="button"
            class="ml-btn ml-btn-danger"
            @click="remove(row.program)"
          >
            删除
          </button>
        </div>
      </li>
    </ul>
    <p v-else class="ml-tip">没有匹配的招式。</p>

    <div v-if="filteredRows.length > PAGE_SIZE" class="ml-pager">
      <button
        type="button"
        class="ml-btn"
        :disabled="currentPage <= 1"
        @click="currentPage--"
      >
        上一页
      </button>
      <span class="ml-pager-info">
        第 {{ currentPage }} / {{ totalPages }} 页（共 {{ filteredRows.length }} 条，每页 {{ PAGE_SIZE }} 条）
      </span>
      <button
        type="button"
        class="ml-btn"
        :disabled="currentPage >= totalPages"
        @click="currentPage++"
      >
        下一页
      </button>
    </div>

    <p class="ml-tip">
      挂载方式：打开招式编辑器 → 在右侧「挂载到角色」选择角色并点击「挂载」。挂载后招式会设为已预备，
      在施法面板的自动结算中即可直接选用。
    </p>
    </template>

    <template v-else>
      <section v-if="editingFn" class="ml-fn-editor">
        <div class="ml-fn-row">
          <input v-model="editingFn.name" class="ml-input" placeholder="函数名（合法标识符）" />
          <span class="ml-paren">(</span>
          <input
            v-model="editingFnParamsText"
            class="ml-input ml-input-grow"
            placeholder="参数名，逗号分隔，如 target, k"
          />
          <span class="ml-paren">)</span>
        </div>
        <input v-model="editingFn.description" class="ml-input" placeholder="说明（可选）" />
        <ScriptCodeEditor
          v-model="editingFn.code"
          :program="sharedLintProgram"
          :fn-params="editingFnParamsText.split(/[,，]/).map((x) => x.trim()).filter(Boolean)"
          min-height="120px"
          placeholder="函数体，如：return target.hp / Math.max(1, target.maxHp)"
          :aria-label="`共享函数 ${editingFn.name} 代码`"
        />
        <div class="ml-item-actions">
          <button type="button" class="ml-btn ml-btn-primary" @click="saveEditingSharedFn">保存函数</button>
          <button type="button" class="ml-btn" @click="cancelEditSharedFn">取消</button>
        </div>
      </section>

      <p v-if="sharedFunctions.length == 0 && !editingFn" class="ml-tip">
        还没有共享函数。你可以点击右上角「+ 新建共享函数」，或在招式编辑器的「自定义函数」里点击「存为全局」。
      </p>

      <ul v-else class="ml-list">
        <li v-for="fn in sharedFunctions" :key="fn.id" class="ml-item">
          <div class="ml-item-main">
            <div class="ml-item-title">
              <strong>{{ fn.name }}({{ fn.params.join(', ') }})</strong>
              <span class="ml-badge">共享</span>
            </div>
            <p v-if="fn.description" class="ml-desc">{{ fn.description }}</p>
          </div>
          <div class="ml-item-actions">
            <button type="button" class="ml-btn" @click="editSharedFn(fn)">编辑</button>
            <button type="button" class="ml-btn ml-btn-danger" @click="removeSharedFn(fn)">删除</button>
          </div>
        </li>
      </ul>

      <p class="ml-tip">
        引入方式：打开招式编辑器 → 右侧「自定义函数」→ 选择共享函数并点击「引入副本」。引入后该函数会内联保存到招式包中，导出的
        <code>.pmove.json</code> 可直接独立分享。
      </p>
    </template>
  </div>
</template>

<style scoped>
.move-library {
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: 13px;
}

.ml-header {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}

.ml-title {
  margin: 0;
  font-size: 15px;
  font-weight: 500;
}

.ml-sub {
  font-size: 12px;
  color: var(--theme-text-muted);
}

.ml-header-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.ml-file {
  display: none;
}

.ml-btn {
  border: 1px solid var(--theme-border);
  background: var(--theme-surface);
  color: var(--theme-text);
  border-radius: 6px;
  padding: 4px 11px;
  font-size: 12px;
  cursor: pointer;
}

.ml-btn:hover {
  background: var(--theme-hover);
}

.ml-btn-primary {
  border-color: var(--theme-accent);
  background: var(--theme-accent);
  color: #fff;
}

.ml-btn-primary:hover {
  background: var(--theme-accent);
  filter: brightness(1.08);
}

.ml-btn-danger:hover {
  color: var(--theme-error-text, #d33);
}

.ml-msg {
  margin: 0;
  padding: 6px 10px;
  border-radius: 8px;
  font-size: 12px;
}

.ml-msg--ok {
  background: var(--theme-success-bg, #e7f6ea);
  color: var(--theme-success-text, #1c6b2e);
}

.ml-msg--error {
  background: var(--theme-error-bg, #fdecec);
  color: var(--theme-error-text, #a12020);
}

.ml-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ml-item {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 9px 11px;
  border: 1px solid var(--theme-border);
  border-radius: 8px;
  background: var(--theme-bg-soft);
}

.ml-item-main {
  flex: 1 1 260px;
  min-width: 0;
}

.ml-item-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.ml-badge {
  font-size: 11px;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--theme-accent-soft);
  color: var(--theme-accent);
}

.ml-badge--builtin {
  background: var(--theme-bg-muted);
  color: var(--theme-text-muted);
}

.ml-id {
  font-size: 11px;
  color: var(--theme-text-muted);
}

.ml-desc {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--theme-text-muted);
}

.ml-item-actions {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
}

.ml-tip {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--theme-text-muted);
}

.ml-templates {
  border: 1px solid var(--theme-border);
  border-radius: 8px;
  background: var(--theme-bg-soft);
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ml-templates-head {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 8px;
  font-size: 12px;
}

.ml-templates-head span {
  color: var(--theme-text-muted);
  font-size: 11px;
}

.ml-template-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
  gap: 6px;
}

.ml-template-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  text-align: left;
  padding: 7px 9px;
  border: 1px solid var(--theme-border);
  border-radius: 7px;
  background: var(--theme-surface);
  color: var(--theme-text);
  cursor: pointer;
}

.ml-template-card:hover {
  border-color: var(--theme-accent);
  background: var(--theme-hover);
}

.ml-template-card strong {
  font-size: 12px;
  font-weight: 600;
}

.ml-template-card span {
  font-size: 11px;
  line-height: 1.45;
  color: var(--theme-text-muted);
}

.ml-template-blank {
  border-style: dashed;
}

.ml-tabs {
  display: inline-flex;
  gap: 6px;
  border-bottom: 1px solid var(--theme-border);
  padding-bottom: 6px;
}

.ml-tab {
  border: 1px solid var(--theme-border);
  background: var(--theme-surface);
  color: var(--theme-text-muted);
  border-radius: 6px;
  padding: 4px 12px;
  font-size: 12px;
  cursor: pointer;
}

.ml-tab.active {
  border-color: var(--theme-accent);
  background: var(--theme-accent-soft);
  color: var(--theme-accent);
  font-weight: 500;
}

.ml-fn-editor {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border: 1px solid var(--theme-border);
  border-radius: 8px;
  background: var(--theme-bg-soft);
}

.ml-fn-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}

.ml-input {
  border: 1px solid var(--theme-border);
  background: var(--theme-surface);
  color: var(--theme-text);
  border-radius: 6px;
  padding: 4px 8px;
  font-size: 12px;
}

.ml-input-grow {
  flex: 1 1 160px;
  min-width: 0;
}

.ml-paren {
  color: var(--theme-text-muted);
  font-size: 12px;
}

.ml-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.ml-filter-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.ml-chip {
  border: 1px solid var(--theme-border);
  background: var(--theme-surface);
  color: var(--theme-text-muted);
  border-radius: 999px;
  padding: 2px 9px;
  font-size: 11px;
  cursor: pointer;
}

.ml-chip.active {
  border-color: var(--theme-accent);
  background: var(--theme-accent-soft);
  color: var(--theme-accent);
  font-weight: 500;
}

.ml-pager {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 4px 0;
}

.ml-pager-info {
  font-size: 12px;
  color: var(--theme-text-muted);
}
</style>
