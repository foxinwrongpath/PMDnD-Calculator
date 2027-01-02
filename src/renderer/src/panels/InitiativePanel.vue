<script lang="ts">
import { createTurnLedger } from '@renderer/automation/turnLedger'

/** 模块级单例：避免切换布局预设或重开先攻面板时丢失本轮回合去重记录 */
const sharedTurnLedger = createTurnLedger()
</script>

<script setup lang="ts">
import { ref, computed, inject, onBeforeUnmount, onMounted, watch } from 'vue'
import ContextMenu, { type ContextMenuAction } from '@renderer/components/ContextMenu.vue'
import Creatures, { Creature } from '@renderer/model/Creature'
import { autoMemory, mapMemory, statusMemory, StatusMemory } from '@renderer/model/GlobalMemory'
import { advanceFieldRounds } from '@renderer/model/MapFields'
import { assetUsesToken } from '@renderer/model/MapAssets'
import { d10 } from '@renderer/utils'
import { EVENT_LABELS } from '@renderer/automation/ir'
import {
  cleanupEncounterVars,
  fireTurnEvent,
  settleCreatureNewRound,
  type TurnEvent
} from '@renderer/automation/triggers'
import {
  claimTurnEnd,
  claimTurnStart,
  nextAliveGroupIndex,
  resetTurnLedger,
  turnGroupKey
} from '@renderer/automation/turnLedger'
import { showToast } from '@renderer/toast'
import { setNextHistoryLabel } from '@renderer/automation/historyLabel'
import ConfirmDialog, { type ConfirmDialogOption } from '@renderer/components/ConfirmDialog.vue'
import {
  FACTION_BG,
  FACTION_COLOR,
  groupInitiativeCreatures,
  sortCreaturesByInitiative
} from '@renderer/composables/initiativeHelpers'

const thisCreatures = computed<Creature[]>(() => Creatures.value)
const memory = ref<StatusMemory>(statusMemory.value)
const mm = mapMemory.value
/** 本轮回合事件去重记录（行动组开始/结束是否已触发） */
const turnLedger = sharedTurnLedger
const requestSceneDraw = inject<() => void>('requestSceneDraw', () => {})
const requestHistoryUndo = inject<() => void>('historyUndo', () => {})
const openPanel = inject<
  ((component: string, id: string, title: string, params: Record<string, unknown>) => void) | undefined
>('openPanel', undefined)
const centerOnToken = inject<((code: string) => void) | undefined>('centerOnToken', undefined)
const openStatusPanel = inject<((code: string) => void) | undefined>('openStatusPanel', undefined)

const cardMenu = ref<{ x: number; y: number; code: string } | null>(null)
const cardMenuActions = computed<ContextMenuAction[]>(() => {
  const actions: ContextMenuAction[] = []
  if (memory.value.inCombat) {
    actions.push({ label: '设为当前行动组', action: 'select' })
  }
  actions.push(
    { label: '定位到地图', action: 'center' },
    { label: '打开角色详情', action: 'detail' },
    { label: '状态管理', action: 'status' },
    { label: '', action: '', separator: true },
    { label: '删除角色', action: 'delete', danger: true }
  )
  return actions
})

const factionOrder: Record<string, number> = { 玩家: 0, 友方: 1, 中立: 2, 敌方: 3 }
const factionHpBg: Record<string, string> = {
  玩家: '#b3d9ff',
  友方: '#b3ffb3',
  中立: '#ffe0b3',
  敌方: '#ffb3b3'
}

const draggedCode = ref('')
const dragOverCode = ref('')
const dropPosition = ref<'before' | 'after'>('before')

const canDragReorder = computed(
  () => !memory.value.inCombat && memory.value.rosterSort === 'custom'
)

/** 面板实际展示的角色列表（战斗模式始终按先攻排序，探索模式按筛选与排序规则） */
const displayList = computed<Creature[]>(() => {
  let list = memory.value.inCombat ? [...initiativeList.value] : [...thisCreatures.value]
  if (memory.value.rosterFilterFaction && memory.value.rosterFilterFaction !== '全部') {
    list = list.filter((c) => c.faction == memory.value.rosterFilterFaction)
  }
  if (!memory.value.inCombat) {
    const sortBy = memory.value.rosterSort
    if (sortBy == 'name') {
      list.sort((a, b) => a.name().localeCompare(b.name(), 'zh-CN'))
    } else if (sortBy == 'code') {
      list.sort((a, b) => a.code().localeCompare(b.code(), 'en-US'))
    } else if (sortBy == 'initiative') {
      list.sort((a, b) => {
        const diff = b.initiative() + b.tempInitiative - (a.initiative() + a.tempInitiative)
        if (diff != 0) return diff
        return (factionOrder[a.faction] ?? 4) - (factionOrder[b.faction] ?? 4)
      })
    } else if (sortBy == 'faction') {
      list.sort((a, b) => (factionOrder[a.faction] ?? 4) - (factionOrder[b.faction] ?? 4))
    }
  }
  return list
})

function startRowDrag(c: Creature, event: DragEvent): void {
  if (!canDragReorder.value) return
  draggedCode.value = c.code()
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', c.code())
  }
}

function updateRowDragTarget(c: Creature, event: DragEvent): void {
  if (!draggedCode.value || draggedCode.value == c.code()) {
    dragOverCode.value = ''
    return
  }
  const row = event.currentTarget as HTMLElement
  dragOverCode.value = c.code()
  dropPosition.value =
    event.clientY < row.getBoundingClientRect().top + row.offsetHeight / 2 ? 'before' : 'after'
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
}

function dropRowCharacter(c: Creature): void {
  const sourceIndex = Creatures.value.findIndex((item) => item.code() == draggedCode.value)
  if (sourceIndex < 0 || draggedCode.value == c.code()) {
    finishRowDrag()
    return
  }
  const [dragged] = Creatures.value.splice(sourceIndex, 1)
  const targetIndex = Creatures.value.findIndex((item) => item.code() == c.code())
  Creatures.value.splice(targetIndex + (dropPosition.value == 'after' ? 1 : 0), 0, dragged)
  finishRowDrag()
}

function finishRowDrag(): void {
  draggedCode.value = ''
  dragOverCode.value = ''
}

function confirmDeleteCharacter(c: Creature): void {
  openConfirm({
    title: `删除角色「${c.name()}」`,
    description: `确定删除角色“${c.name()}”（${c.code()}）吗？此操作可通过撤销恢复。`,
    confirmText: '删除',
    danger: true,
    onConfirm: () => {
      const index = Creatures.value.findIndex((creature) => creature.code() == c.code())
      if (index >= 0) Creatures.value.splice(index, 1)
    }
  })
}

function handleItemClick(code: string): void {
  if (memory.value.inCombat) {
    selectCreature(code)
  } else {
    openCharacter(code)
  }
}

function hpTextColor(c: Creature): string {
  const pct = c.hpRatio()
  if (c.currentHP <= 0) return 'hsl(0, 100%, 50%)'
  return `hsl(${Math.max(0, Math.min(120, 120 * pct))}, 70%, 40%)`
}

function hpListText(c: Creature): string {
  const hp = Math.round(c.currentHP)
  const sh = Math.round(c.tempHP)
  const max = Math.round(c.maxHP())
  return sh > 0 ? `${hp}+${sh}/${max}` : `${hp}/${max}`
}

function startCombat(): void {
  if (thisCreatures.value.length == 0) return
  openConfirm({
    title: '开始战斗',
    description: '进入战斗模式后，角色将按先攻排序，战术地图将启用移动力消耗、借机提醒与拖拽自动攻击。',
    confirmText: '开始战斗',
    options: [
      {
        key: 'reroll',
        label: '同时重掷所有角色先攻（d10）',
        hint: '会覆盖当前先攻加值（含手动调整值）并复制结果到剪贴板。',
        checked: true
      }
    ],
    onConfirm: async (values) => {
      memory.value.inCombat = true
      if (values.reroll) {
        await executeMakeInitiative()
      } else {
        startNewRound()
      }
      showToast('已进入战斗模式', 'info', 2500)
    }
  })
}

function openCharacter(code: string): void {
  const c = thisCreatures.value.find((x) => x.code() == code)
  if (!c) return
  centerOnToken?.(code)
  openPanel?.('CharacterFullPanel', `char-${c.code()}`, c.name(), { code: c.code() })
}

function openCardMenu(c: Creature, event: MouseEvent): void {
  cardMenu.value = { x: event.clientX, y: event.clientY, code: c.code() }
}

function handleCardMenuSelect(action: string): void {
  const code = cardMenu.value?.code
  cardMenu.value = null
  if (!code) return
  if (action == 'select') {
    selectCreature(code)
  } else if (action == 'center') {
    centerOnToken?.(code)
  } else if (action == 'detail') {
    openCharacter(code)
  } else if (action == 'status') {
    openStatusPanel?.(code)
  } else if (action == 'delete') {
    const c = thisCreatures.value.find((x) => x.code() == code)
    if (!c) return
    openConfirm({
      title: `删除角色「${c.name()}」`,
      description: `确定删除角色“${c.name()}”（${c.code()}）吗？此操作可通过撤销恢复。`,
      confirmText: '删除',
      danger: true,
      onConfirm: () => {
        const index = Creatures.value.findIndex((creature) => creature.code() == c.code())
        if (index >= 0) Creatures.value.splice(index, 1)
      }
    })
  }
}

const confirmDialog = ref<{
  open: boolean
  title: string
  description: string
  confirmText: string
  danger: boolean
  options: ConfirmDialogOption[]
  onConfirm: ((values: Record<string, boolean>) => void) | null
}>({
  open: false,
  title: '',
  description: '',
  confirmText: '确定',
  danger: false,
  options: [],
  onConfirm: null
})

function openConfirm(cfg: {
  title: string
  description?: string
  confirmText?: string
  danger?: boolean
  options?: ConfirmDialogOption[]
  onConfirm: (values: Record<string, boolean>) => void
}): void {
  confirmDialog.value = {
    open: true,
    title: cfg.title,
    description: cfg.description ?? '',
    confirmText: cfg.confirmText ?? '确定',
    danger: cfg.danger ?? false,
    options: cfg.options ?? [],
    onConfirm: cfg.onConfirm
  }
}

function handleConfirmSubmit(values: Record<string, boolean>): void {
  const fn = confirmDialog.value.onConfirm
  confirmDialog.value.open = false
  confirmDialog.value.onConfirm = null
  fn?.(values)
}

function handleConfirmCancel(): void {
  confirmDialog.value.open = false
  confirmDialog.value.onConfirm = null
}

const pendingReadyCount = computed(
  () =>
    (autoMemory.value.pendingEffects ?? []).filter(
      (r) => r.state == 'ready' || r.state == 'expired'
    ).length
)

function openPendingPanel(): void {
  openPanel?.('PendingEffectsPanel', 'panel-pending', '后续效果', {})
}

function endEncounter(): void {
  openConfirm({
    title: '结束当前战斗',
    description: '将回收所有 encounter 生命周期的招式变量，并重置本轮回合计数。',
    confirmText: '结束战斗',
    options: [
      {
        key: 'clearConcentration',
        label: '同时结束所有角色的专注',
        hint: '清空专注中状态（适用于战斗结束后无需继续维持的短时专注）。',
        checked: true
      },
      {
        key: 'clearStatuses',
        label: '同时清除所有角色的状态',
        hint: '勾选后将清空全体角色身上全部状态（包括中毒、灼伤等持久状态）。',
        checked: false
      },
      {
        key: 'clearPending',
        label: '同时清空后续效果 / 计时板',
        hint: '勾选后将移除所有延迟触发效果与提醒卡片。',
        checked: false
      }
    ],
    onConfirm: (values) => {
      setNextHistoryLabel('先攻：结束战斗')
      const clearedVars = cleanupEncounterVars()
      resetTurnLedger(turnLedger)
      let clearedConcentrate = 0
      let clearedStatusCount = 0
      let clearedPendingCount = 0
      for (const c of thisCreatures.value) {
        c.endTurnMarked = false
        c.inRound = false
        if (values.clearConcentration && c.concentrating) {
          c.concentrating = false
          clearedConcentrate++
        }
        if (values.clearStatuses && c.status?.status?.length > 0) {
          let active = 0
          for (const s of c.status.status) {
            if (s.stack > 0) {
              s.stack = 0
              active++
            }
          }
          if (active > 0) {
            clearedStatusCount += active
            c.status.refreshList()
          }
        }
      }
      if (values.clearPending && (autoMemory.value.pendingEffects?.length ?? 0) > 0) {
        clearedPendingCount = autoMemory.value.pendingEffects!.length
        autoMemory.value.pendingEffects = []
      }
      memory.value.inCombat = false
      const parts = [`已回收 ${clearedVars} 个 encounter 变量`]
      if (values.clearConcentration) parts.push(`结束 ${clearedConcentrate} 名角色专注`)
      if (values.clearStatuses) parts.push(`清除 ${clearedStatusCount} 个状态`)
      if (values.clearPending) parts.push(`清空 ${clearedPendingCount} 条后续效果`)
      showToast(`战斗已结束：${parts.join('，')}`, 'info', 4000)
    }
  })
}

watch(pendingReadyCount, (next, prev) => {
  if (next <= prev) return
  const ready = (autoMemory.value.pendingEffects ?? []).filter(
    (r) => r.state == 'ready' || r.state == 'expired'
  )
  const names = ready
    .slice(0, 3)
    .map((r) => r.label)
    .join('、')
  const suffix = ready.length > 3 ? ` 等 ${ready.length} 条` : ''
  showToast(`有 ${ready.length} 条后续效果待处理：${names}${suffix}`, 'info', 4500)
})
const activeCodes = ref<Set<string>>(new Set())
const initiativeRollText = ref('')
const initiativeCopyState = ref<'idle' | 'copied' | 'failed'>('idle')
const minCardScale = 0.5
const maxCardScale = 2
const controlsExpanded = computed({
  get: () => memory.value.initiativeControlsExpanded,
  set: (value: boolean) => {
    memory.value.initiativeControlsExpanded = value
  }
})
const panelRef = ref<HTMLElement | null>(null)
const cardsRef = ref<HTMLElement | null>(null)
const panelWidth = ref(0)
const panelHeight = ref(0)
const cardAreaHeight = ref(0)
let panelResizeObserver: ResizeObserver | null = null
let cardsResizeObserver: ResizeObserver | null = null

const factionColor = FACTION_COLOR
const factionBg = FACTION_BG

const initiativeSignature = computed(() =>
  thisCreatures.value
    .map((c) => `${c.code()}:${c.faction}:${c.initiative()}:${c.tempInitiative}:${c.inRound}`)
    .join('|')
)

const initiativeList = computed<Creature[]>(() => {
  initiativeSignature.value
  return sortCreaturesByInitiative(thisCreatures.value)
})

/** 按当前分组模式（按角色 / 同阵营合并）划分的行动组 */
const initiativeGroups = computed<Creature[][]>(() =>
  groupInitiativeCreatures(initiativeList.value, memory.value.initMode)
)

/** 当前选中角色所在的行动组序号（从 1 开始） */
const currentGroupNumber = computed(() => {
  const cur = initiativeList.value[memory.value.currentInitiativeIdx]
  if (!cur) return 0
  const idx = initiativeGroups.value.findIndex((g) => g.some((m) => m.code() == cur.code()))
  return idx >= 0 ? idx + 1 : 0
})

/** 当前行动组是否有成员被招式标记「本回合立即结束」 */
const currentEndTurnMarked = computed(() => {
  const cur = initiativeList.value[memory.value.currentInitiativeIdx]
  if (!cur) return false
  return getGroup(cur).some((m) => m.endTurnMarked)
})

function restoreActiveTurn(): void {
  const active = initiativeList.value.filter((c) => c.inRound)
  activeCodes.value = new Set(active.map((c) => c.code()))
  if (active.length > 0) {
    const idx = initiativeList.value.indexOf(active[0])
    if (idx >= 0) memory.value.currentInitiativeIdx = idx
  } else if (memory.value.currentInitiativeIdx >= initiativeList.value.length) {
    memory.value.currentInitiativeIdx = Math.max(0, initiativeList.value.length - 1)
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function updatePanelSize(): void {
  panelWidth.value = panelRef.value?.clientWidth ?? 0
  panelHeight.value = panelRef.value?.clientHeight ?? 0
}

function updateCardAreaHeight(): void {
  cardAreaHeight.value = cardsRef.value?.clientHeight ?? 0
}

function observePanel(el: HTMLElement | null): void {
  panelResizeObserver?.disconnect()
  panelResizeObserver = null
  if (!el) return
  panelResizeObserver = new ResizeObserver(updatePanelSize)
  panelResizeObserver.observe(el)
  updatePanelSize()
}

function observeCards(el: HTMLElement | null): void {
  cardsResizeObserver?.disconnect()
  cardsResizeObserver = null
  if (!el) {
    cardAreaHeight.value = 0
    return
  }
  cardsResizeObserver = new ResizeObserver(updateCardAreaHeight)
  cardsResizeObserver.observe(el)
  updateCardAreaHeight()
}

const isVertical = computed(
  () =>
    panelWidth.value > 0 &&
    (panelWidth.value < 280 || panelHeight.value > panelWidth.value * 1.15)
)

const measuredCardAreaHeight = computed(() => {
  if (cardAreaHeight.value > 0) return cardAreaHeight.value
  return Math.max(40, panelHeight.value)
})

const densityClass = computed(() => {
  const h = measuredCardAreaHeight.value
  if (isVertical.value) {
    return {
      'initiative-panel--vertical': true
    }
  }
  return {
    'initiative-panel--tiny': h < 54,
    'initiative-panel--compact': h >= 54 && h < 92,
    'initiative-panel--roomy': h >= 150
  }
})

const layoutVars = computed<Record<string, string>>(() => {
  const h = measuredCardAreaHeight.value
  const cardScale = clamp(Number(memory.value.initiativeCardScale) || 1, minCardScale, maxCardScale)
  const scaled = (value: number): number => Math.round(value * cardScale)
  const baseActiveHeight = clamp(h - 2, 34, 220)
  const compactCards = baseActiveHeight < 72
  const baseActiveWidth = clamp(baseActiveHeight * 0.72, 38, 150)
  const activeHeight = scaled(baseActiveHeight)
  const inactiveHeight = scaled(baseActiveHeight * (compactCards ? 0.9 : 0.76))
  const activeWidth = scaled(baseActiveWidth)
  const inactiveWidth = scaled(clamp(baseActiveWidth * (compactCards ? 0.88 : 0.75), 34, 112))
  const headerHeight = scaled(clamp(baseActiveHeight * 0.18, 12, 24))
  const nameSize = scaled(clamp(baseActiveHeight * 0.12, 10, 17))
  const headerFontSize = scaled(clamp(baseActiveHeight * 0.095, 9, 13))
  return {
    '--init-card-height': `${inactiveHeight}px`,
    '--init-active-card-height': `${activeHeight}px`,
    '--init-card-width': `${inactiveWidth}px`,
    '--init-active-card-width': `${activeWidth}px`,
    '--init-card-header-height': `${headerHeight}px`,
    '--init-card-name-size': `${nameSize}px`,
    '--init-card-header-font-size': `${headerFontSize}px`,
    '--init-card-value-height': `${scaled(25)}px`,
    '--init-card-value-label-size': `${scaled(9)}px`,
    '--init-card-value-size': `${scaled(13)}px`,
    '--init-card-gap': `${scaled(4)}px`
  }
})

const cardScalePercent = computed(() =>
  Math.round(clamp(Number(memory.value.initiativeCardScale) || 1, minCardScale, maxCardScale) * 100)
)

function resetCardScale(): void {
  memory.value.initiativeCardScale = 1
}

onMounted(() => {
  observePanel(panelRef.value)
  observeCards(cardsRef.value)
  restoreActiveTurn()
  window.addEventListener('keydown', onCardMenuKeydown)
})

function onCardMenuKeydown(event: KeyboardEvent): void {
  if (event.key == 'Escape' && cardMenu.value) {
    cardMenu.value = null
  }
}

watch(cardsRef, (el) => observeCards(el), { flush: 'post' })

watch(
  initiativeSignature,
  () => {
    restoreActiveTurn()
  },
  { flush: 'post' }
)

watch(
  initiativeList,
  (list) => {
    const active = list.find((c) => activeCodes.value.has(c.code()))
    if (active) {
      memory.value.currentInitiativeIdx = list.indexOf(active)
      return
    }
    if (memory.value.currentInitiativeIdx >= list.length) {
      memory.value.currentInitiativeIdx = Math.max(0, list.length - 1)
    }
  },
  { flush: 'post' }
)

onBeforeUnmount(() => {
  panelResizeObserver?.disconnect()
  cardsResizeObserver?.disconnect()
  window.removeEventListener('keydown', onCardMenuKeydown)
})

// 找出当前角色所在的先攻组（连续同阵营角色）
function getGroup(c: Creature): Creature[] {
  if (memory.value.initMode != 'grouped') return [c]
  const list = initiativeList.value
  const idx = list.indexOf(c)
  if (idx < 0) return [c]
  // 向左扩展
  let start = idx
  while (start > 0 && list[start - 1].faction == c.faction) start--
  // 向右扩展
  let end = idx
  while (end < list.length - 1 && list[end + 1].faction == c.faction) end++
  return list.slice(start, end + 1)
}

function selectCreature(code: string): void {
  const c = thisCreatures.value.find((x) => x.code() == code)
  if (!c) return
  const group = getGroup(c)
  const idx = initiativeList.value.indexOf(c)
  memory.value.currentInitiativeIdx = idx >= 0 ? idx : memory.value.currentInitiativeIdx
  const next = new Set<string>()
  for (const g of group) next.add(g.code())
  activeCodes.value = next
  for (const x of thisCreatures.value) {
    x.inRound = next.has(x.code())
  }
}

function runTurnTrigger(event: TurnEvent, code: string | null): void {
  const res = fireTurnEvent(event, code)
  if (res.errors.length > 0) {
    showToast(res.errors.join('；'), 'error', 5000)
  }
  const parts: string[] = []
  if (res.logs.length > 0) parts.push(...res.logs)
  else if (res.diffs.length > 0) parts.push(`${res.diffs.length} 项状态变化`)
  if (parts.length > 0) {
    showToast(`${EVENT_LABELS[event]}：${parts.join('；')}`, 'info', 5000)
  }
}

function groupAlive(group: Creature[]): Creature[] {
  return group.filter((c) => c.currentHP > 0)
}

function isRoundActive(): boolean {
  return turnLedger.started.size > 0 || turnLedger.ended.size > 0
}

/**
 * 进入某行动组的回合：对存活成员做回合开始结算（状态流逝/严重状态转化、冷却递减、
 * 动作与移动力按有效上限重置、触发 onStatusExpire），再逐个触发 onTurnStart。
 * 本轮该行动组已开始过（如「上一位（仅查看）」后再次推进）则跳过，避免重复结算与重复事件。
 */
function enterGroupTurn(leader: Creature): void {
  const group = getGroup(leader)
  const key = turnGroupKey(group.map((m) => m.code()))
  if (!claimTurnStart(turnLedger, key)) return
  const alive = groupAlive(group)
  const parts: string[] = []
  let hasError = false
  for (const m of alive) {
    const res = settleCreatureNewRound(m)
    parts.push(...res.errors, ...res.logs)
    if (res.errors.length > 0) hasError = true
  }
  if (parts.length > 0) {
    showToast(`回合开始结算：${parts.join('；')}`, hasError ? 'error' : 'info', 4000)
  } else if (alive.length > 0) {
    showToast(`已刷新 ${alive.map((m) => m.name()).join('、')} 的本回合资源`, 'info', 2000)
  }
  for (const m of alive) {
    runTurnTrigger('onTurnStart', m.code())
  }
}

/** 开始新一轮：若当前轮已开始则先 onRoundEnd + 推进场地剩余回合，再从首位进入回合开始结算 */
function startNewRound(): void {
  const list = initiativeList.value
  for (const c of thisCreatures.value) c.endTurnMarked = false
  if (list.length == 0) {
    resetTurnLedger(turnLedger)
    return
  }
  setNextHistoryLabel('先攻：新一轮')
  memory.value.inCombat = true
  if (isRoundActive()) {
    runTurnTrigger('onRoundEnd', null)
    advanceFieldRounds(mm)
    requestSceneDraw()
  }
  resetTurnLedger(turnLedger)
  const first = list.find((c) => c.currentHP > 0) ?? list[0]
  selectCreature(first.code())
  runTurnTrigger('onRoundStart', null)
  enterGroupTurn(first)
}

function nextTurn(): void {
  const list = initiativeList.value
  const current = list[memory.value.currentInitiativeIdx]
  if (!current) return
  setNextHistoryLabel('先攻：下一位')
  // 本轮尚未开始（如刚载入存档/手动点选角色）：先把当前行动组作为第 1 轮首个回合开始，不推进
  if (!isRoundActive()) {
    resetTurnLedger(turnLedger)
    selectCreature(current.code())
    runTurnTrigger('onRoundStart', null)
    enterGroupTurn(current)
    return
  }
  const groups = initiativeGroups.value
  const curGroupIdx = Math.max(0, currentGroupNumber.value - 1)
  const currentGroup = groups[curGroupIdx] ?? getGroup(current)
  const currentKey = turnGroupKey(currentGroup.map((m) => m.code()))
  // 当前回合结束（同组存活成员各触发一次）；来回切换查看时不重复触发
  if (claimTurnEnd(turnLedger, currentKey)) {
    for (const member of groupAlive(currentGroup)) runTurnTrigger('onTurnEnd', member.code())
  }
  // 推进后清除当前行动组的「结束回合」标记
  for (const member of currentGroup) member.endTurnMarked = false
  // 找下一个还有存活成员的行动组（跳过全灭行动组）；跨过末尾即视为跨轮
  const next = nextAliveGroupIndex(
    groups.map((g) => ({
      key: turnGroupKey(g.map((m) => m.code())),
      alive: g.some((m) => m.currentHP > 0)
    })),
    curGroupIdx
  )
  if (!next) return
  const wrapped = next.wrapped
  const nextC = groups[next.index][0] ?? current
  if (wrapped) {
    runTurnTrigger('onRoundEnd', null)
    advanceFieldRounds(mm)
    requestSceneDraw()
    resetTurnLedger(turnLedger)
    runTurnTrigger('onRoundStart', null)
  }
  selectCreature(nextC.code())
  enterGroupTurn(nextC)
}

function prevTurn(): void {
  const current = initiativeList.value[memory.value.currentInitiativeIdx]
  if (!current) return
  const currentGroup = getGroup(current)
  const firstIdx = initiativeList.value.indexOf(currentGroup[0])
  let prev = firstIdx - 1
  if (prev < 0) prev = initiativeList.value.length - 1
  // 跳到前一组的最后一个
  const prevC = initiativeList.value[prev]
  if (!prevC) return
  const prevGroup = getGroup(prevC)
  const firstOfPrev = prevGroup[0]
  const firstOfPrevIdx = initiativeList.value.indexOf(firstOfPrev)
  if (firstOfPrevIdx >= 0) selectCreature(firstOfPrev.code())
}

function newRound(): void {
  if (initiativeList.value.length == 0) return
  if (isRoundActive()) {
    openConfirm({
      title: '手动开始新一轮',
      description:
        '当前轮尚未结束，确定手动开始新一轮吗？\n将触发本轮结束（onRoundEnd）、推进场地剩余回合，并从首位重新开始（首个行动组会重新结算状态/冷却/资源）。',
      confirmText: '开始新一轮',
      onConfirm: () => startNewRound()
    })
    return
  }
  startNewRound()
}

function initiativeResultLine(creature: Creature): string {
  const base = creature.initiative()
  const roll = creature.tempInitiative
  return `${creature.name()} (${creature.code()}) 的先攻：${base} + d10(${roll}) = ${base + roll}`
}

async function copyInitiativeResults(): Promise<void> {
  const text = initiativeRollText.value || initiativeList.value.map(initiativeResultLine).join('\n')
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    initiativeCopyState.value = 'copied'
  } catch {
    initiativeCopyState.value = 'failed'
  }
}

async function makeInitiative(): Promise<void> {
  if (thisCreatures.value.length == 0) return
  openConfirm({
    title: '重掷先攻',
    description:
      '重掷先攻会为所有角色重新掷 d10，覆盖当前先攻加值（含手动调整值），并自动开始新一轮（若当前轮已开始会先触发本轮结束并推进场地剩余回合）。确定继续？',
    confirmText: '重掷并开始',
    onConfirm: async () => {
      await executeMakeInitiative()
    }
  })
}

async function executeMakeInitiative(): Promise<void> {
  setNextHistoryLabel('先攻：重掷先攻')
  initiativeCopyState.value = 'idle'
  for (const creature of thisCreatures.value) {
    creature.tempInitiative = d10()
  }
  initiativeRollText.value = initiativeList.value.map(initiativeResultLine).join('\n')
  await copyInitiativeResults()
  startNewRound()
}

function hpPct(c: Creature): number {
  return Math.max(0, Math.min(1, c.hpRatio()))
}

function shieldPct(c: Creature): number {
  const max = c.maxHP()
  if (max <= 0 || c.tempHP <= 0) return 0
  return Math.max(0, Math.min(1, c.tempHP / max))
}

function hpTooltip(c: Creature): string {
  const hp = Math.round(c.currentHP)
  const max = Math.round(c.maxHP())
  const pct = Math.round(hpPct(c) * 100)
  const sh = Math.round(c.tempHP)
  if (sh > 0) return `HP ${hp}+${sh} / ${max}（${pct}%，护盾 ${sh}）`
  return `HP ${hp} / ${max}（${pct}%）`
}

function hpValueText(c: Creature): string {
  const hp = Math.round(c.currentHP)
  const sh = Math.round(c.tempHP)
  return sh > 0 ? `${hp}+${sh}` : `${hp}`
}

function ppPct(c: Creature): number {
  const max = c.maxPP()
  if (max <= 0) return 0
  return Math.max(0, Math.min(1, c.currentPP / max))
}

function hpBarColor(c: Creature): string {
  const pct = hpPct(c)
  if (pct <= 0) return '#d1d5db'
  if (pct <= 0.25) return 'rgba(239, 68, 68, 0.56)'
  if (pct <= 0.5) return 'rgba(245, 158, 11, 0.54)'
  return 'rgba(34, 197, 94, 0.48)'
}

// 从 mapMemory 获取 token 图片
const tokenImageByCode = computed(() => {
  const map = new Map<string, string>()
  for (const asset of mm.assets) {
    if (!assetUsesToken(asset) || !asset.dataUrl) continue
    map.set(asset.key.toLowerCase(), asset.dataUrl)
  }
  return map
})

function getTokenImg(code: string, name: string): string | null {
  return (
    tokenImageByCode.value.get(code.toLowerCase()) ??
    tokenImageByCode.value.get(name.toLowerCase()) ??
    null
  )
}
</script>

<template>
  <div
    ref="panelRef"
    class="initiative-panel"
    :class="[densityClass, { 'initiative-panel--transparent': memory.initiativeTransparent }]"
    :style="layoutVars"
  >
    <div class="init-roster-toolbar">
      <span
        class="init-mode-pill"
        :class="memory.inCombat ? 'init-mode-pill--combat' : 'init-mode-pill--explore'"
        :title="
          memory.inCombat
            ? '战斗中：战术地图已启用耗移、借机提醒与拖拽自动攻击'
            : '探索模式：拖动 Token 自由移动，不消耗移动力、不触发借机与拖拽自动攻击'
        "
      >
        <span class="init-mode-dot" />
        {{ memory.inCombat ? '战斗中' : '探索模式' }}
      </span>

      <div class="init-view-switch" role="group" aria-label="视图切换">
        <button
          type="button"
          :class="{ active: memory.rosterView === 'card' }"
          title="卡片视图（立绘 + 血条/蓝条）"
          @click="memory.rosterView = 'card'"
        >
          卡片
        </button>
        <button
          type="button"
          :class="{ active: memory.rosterView === 'list' }"
          title="列表视图（紧凑行 + 筛选/排序/拖拽排序）"
          @click="memory.rosterView = 'list'"
        >
          列表
        </button>
      </div>

      <select
        v-model="memory.rosterFilterFaction"
        class="init-toolbar-select"
        title="按阵营筛选"
      >
        <option value="全部">全部阵营</option>
        <option value="玩家">玩家</option>
        <option value="友方">友方</option>
        <option value="中立">中立</option>
        <option value="敌方">敌方</option>
      </select>

      <select
        v-if="!memory.inCombat"
        v-model="memory.rosterSort"
        class="init-toolbar-select"
        title="探索模式排序方式"
      >
        <option value="custom">自定义排序</option>
        <option value="name">按名字</option>
        <option value="code">按代号</option>
        <option value="faction">按阵营</option>
        <option value="initiative">按先攻</option>
      </select>

      <label
        v-if="memory.rosterView === 'list'"
        class="init-toolbar-check"
        title="显示角色代号"
      >
        <input v-model="memory.rosterShowCode" type="checkbox" /> 代号
      </label>
      <label
        v-if="!memory.inCombat"
        class="init-toolbar-check"
        title="探索模式下是否显示先攻数值"
      >
        <input v-model="memory.rosterShowInitiative" type="checkbox" /> 先攻
      </label>

      <span class="init-toolbar-spacer" />

      <button
        v-if="!memory.inCombat"
        type="button"
        class="init-start-combat-btn"
        :disabled="thisCreatures.length === 0"
        title="进入战斗模式：按先攻排序并启用战术地图耗移、借机提醒与拖拽自动攻击"
        @click="startCombat"
      >
        开始战斗
      </button>
    </div>

    <div v-if="displayList.length > 0 && memory.rosterView === 'card'" ref="cardsRef" class="init-cards">
      <div class="init-card-track">
        <div
          v-for="c in displayList"
          :key="c.code()"
          class="init-card"
          :class="{
            'init-card-active': memory.inCombat && activeCodes.has(c.code()),
            'init-card-ko': c.currentHP <= 0
          }"
          :style="{ '--init-faction-color': factionColor[c.faction] ?? '#888' }"
          :title="
            memory.inCombat
              ? '点击设为当前行动组，双击打开角色详情，右键查看更多操作'
              : '点击打开角色详情并定位到地图，右键查看更多操作'
          "
          @click="handleItemClick(c.code())"
          @dblclick="openCharacter(c.code())"
          @contextmenu.prevent="openCardMenu(c, $event)"
        >
          <div
            class="init-card-header"
            :style="{ backgroundColor: factionColor[c.faction] ?? '#888' }"
          >
            <div class="init-card-bars">
              <div
                class="init-bg-bar init-bg-bar--hp"
                :title="hpTooltip(c)"
              >
                <div
                  class="init-bg-bar-fill"
                  :style="{ width: `${hpPct(c) * 100}%`, backgroundColor: hpBarColor(c) }"
                />
                <div
                  v-if="c.tempHP > 0"
                  class="init-bg-bar-shield"
                  :class="{ 'init-bg-bar-shield--heavy': c.tempHP > c.currentHP }"
                  :style="{ width: `${shieldPct(c) * 100}%` }"
                />
                <span class="init-bg-bar-value">{{ hpValueText(c) }}</span>
              </div>
              <div
                class="init-bg-bar init-bg-bar--pp"
                :title="`PP ${Math.round(c.currentPP)} / ${Math.round(c.maxPP())}（${Math.round(ppPct(c) * 100)}%）`"
              >
                <div
                  class="init-bg-bar-fill init-bg-bar-fill--pp"
                  :style="{ width: `${ppPct(c) * 100}%` }"
                />
                <span class="init-bg-bar-value">{{ Math.round(c.currentPP) }}</span>
              </div>
            </div>
            <div class="init-card-title-row">
              <span class="init-card-init">{{ c.name() }}</span>
              <span
                v-if="c.endTurnMarked"
                class="init-endturn-badge"
                title="已被招式标记：本回合应立即结束，点击「下一位」推进"
              >
                结束
              </span>
            </div>
          </div>
          <div class="init-card-art" :style="{ backgroundColor: factionBg[c.faction] ?? '#eee' }">
            <img
              v-if="getTokenImg(c.code(), c.name())"
              :src="getTokenImg(c.code(), c.name())!"
              class="init-token-img"
            />
            <span v-else class="init-card-name">{{ c.name().substring(0, 3) }}</span>
            <div class="init-hp-overlay" :style="{ height: (1 - hpPct(c)) * 100 + '%' }"></div>
          </div>
          <div
            v-if="memory.inCombat || memory.rosterShowInitiative"
            class="init-card-value"
            :title="`基础先攻 ${c.initiative()} + d10 ${c.tempInitiative}`"
          >
            <span class="init-card-value-label">先攻</span>
            <strong>{{ c.initiative() + c.tempInitiative }}</strong>
          </div>
        </div>
      </div>
    </div>

    <div v-else-if="displayList.length > 0 && memory.rosterView === 'list'" class="roster-list">
      <div
        v-for="c in displayList"
        :key="c.code()"
        class="roster-row"
        :class="{
          'roster-row-active': memory.inCombat && activeCodes.has(c.code()),
          'roster-row-ko': c.currentHP <= 0,
          dragging: draggedCode == c.code(),
          'drop-before': dragOverCode == c.code() && dropPosition == 'before',
          'drop-after': dragOverCode == c.code() && dropPosition == 'after'
        }"
        :title="
          memory.inCombat
            ? '点击设为当前行动组，双击打开详情，右键查看更多操作'
            : '点击打开角色详情，右键查看更多操作'
        "
        @dragover.prevent="updateRowDragTarget(c, $event)"
        @drop.prevent.stop="dropRowCharacter(c)"
        @click="handleItemClick(c.code())"
        @dblclick="openCharacter(c.code())"
        @contextmenu.prevent.stop="openCardMenu(c, $event)"
      >
        <div
          class="roster-row-hp-bg"
          :style="{
            width: `${hpPct(c) * 100}%`,
            backgroundColor: factionHpBg[c.faction] ?? '#e0e0e0'
          }"
        />
        <div
          v-if="c.tempHP > 0"
          class="roster-row-shield-bg"
          :class="{ 'roster-row-shield-bg--heavy': c.tempHP > c.currentHP }"
          :style="{ width: `${shieldPct(c) * 100}%` }"
        />
        <div class="roster-row-inner">
          <span
            v-if="!memory.inCombat"
            class="roster-drag-handle"
            :class="{ disabled: !canDragReorder }"
            :draggable="canDragReorder"
            :title="canDragReorder ? '拖动调整角色顺序' : '切换到自定义排序后可拖动'"
            @click.stop
            @dragstart.stop="startRowDrag(c, $event)"
            @dragend="finishRowDrag"
          >
            ☰
          </span>
          <span
            class="roster-faction-dot"
            :style="{ backgroundColor: factionColor[c.faction] ?? '#888' }"
          />
          <span class="roster-row-name">{{ c.name() }}</span>
          <span v-if="memory.rosterShowCode" class="roster-row-code">{{ c.code() }}</span>
          <span
            v-if="memory.inCombat || memory.rosterShowInitiative"
            class="roster-row-init"
            :title="`基础先攻 ${c.initiative()} + d10 ${c.tempInitiative}`"
          >
            {{ c.initiative() + c.tempInitiative }}
          </span>
          <span
            v-if="c.endTurnMarked"
            class="init-endturn-badge"
            title="已被招式标记：本回合应立即结束"
          >
            结束
          </span>
          <span class="roster-row-spacer" />
          <span
            class="roster-row-hp"
            :style="{ color: hpTextColor(c) }"
            :title="hpTooltip(c)"
          >
            {{ hpListText(c) }}
          </span>
          <span class="roster-row-pp" :title="`PP ${Math.round(c.currentPP)} / ${Math.round(c.maxPP())}`">
            {{ Math.round(c.currentPP) }}
          </span>
          <button
            type="button"
            class="roster-delete-btn"
            :title="`删除角色 ${c.name()}`"
            @click.stop="confirmDeleteCharacter(c)"
          >
            删除
          </button>
        </div>
      </div>
    </div>

    <div v-else class="init-empty">
      {{ thisCreatures.length === 0 ? '暂无角色' : '当前筛选条件下暂无角色' }}
    </div>

    <div v-if="memory.inCombat" class="init-footer">
      <div v-if="controlsExpanded" class="init-controls">
        <div class="init-control-group">
          <button
            class="w3-button"
            :class="{ 'w3-black': memory.initMode === 'individual' }"
            :aria-pressed="memory.initMode === 'individual'"
            title="按角色：每个角色单独行动（各自一个回合）"
            @click="memory.initMode = 'individual'"
          >
            按角色
          </button>
          <button
            class="w3-button"
            :class="{ 'w3-black': memory.initMode === 'grouped' }"
            :aria-pressed="memory.initMode === 'grouped'"
            title="同阵营合并：先攻顺序中连续的同阵营角色合并为一个行动组（一起行动）"
            @click="memory.initMode = 'grouped'"
          >
            同阵营合并
          </button>
        </div>
        <div class="init-control-group">
          <button
            class="w3-button"
            :class="{ 'w3-black': memory.initiativeTransparent }"
            :aria-pressed="memory.initiativeTransparent"
            title="切换面板背景半透明，方便透出下方地图"
            @click="memory.initiativeTransparent = !memory.initiativeTransparent"
          >
            半透明
          </button>
          <button
            class="w3-button"
            title="为所有角色重掷先攻（d10）并自动复制结果；会覆盖当前先攻加值（含手动调整值）"
            @click="makeInitiative"
          >
            重掷先攻
          </button>
          <button
            class="w3-button"
            :class="{ 'w3-green': initiativeCopyState == 'copied' }"
            :disabled="initiativeList.length == 0"
            title="复制当前先攻结果到剪贴板（不重掷）"
            @click="copyInitiativeResults"
          >
            {{ initiativeCopyState == 'copied' ? '结果已复制' : '复制先攻结果' }}
          </button>
          <button
            class="w3-button"
            title="手动开始新一轮：战斗开始时只开始第 1 轮（不扣场地剩余回合）；当前轮已开始时需确认，会触发 onRoundEnd、推进场地剩余回合并从首位重新结算"
            @click="newRound"
          >
            手动新一轮
          </button>
        </div>
        <label class="init-scale-control" title="调整所有先攻角色卡的总体大小">
          <span>角色卡</span>
          <input
            v-model.number="memory.initiativeCardScale"
            type="range"
            :min="minCardScale"
            :max="maxCardScale"
            step="0.1"
          />
          <output>{{ cardScalePercent }}%</output>
          <button
            type="button"
            :disabled="cardScalePercent == 100"
            title="将角色卡缩放重置为 100%"
            @click="resetCardScale"
          >
            重置缩放
          </button>
        </label>
      </div>

      <div v-if="initiativeCopyState == 'failed'" class="init-copy-warning">
        自动复制失败，请点击“复制先攻结果”重试。
      </div>

      <div class="init-sequence-bar">
        <button
          class="init-toggle"
          :title="controlsExpanded ? '收起控制菜单' : '展开控制菜单'"
          @click="controlsExpanded = !controlsExpanded"
        >
          {{ controlsExpanded ? '收起菜单' : '展开菜单' }}
        </button>
        <div class="init-turn-nav">
          <button
            class="init-turn-button"
            title="上一位（仅查看）：只切换当前高亮，不撤销已发生的效果、不触发回合事件；再点「下一位」也不会重复触发已结算的回合"
            @click="prevTurn"
          >
            上一位
          </button>
          <span
            class="init-turn-info"
            :title="
              memory.initMode === 'grouped'
                ? '合并模式下按行动组计数（同阵营连续角色为一个行动组）'
                : '按角色顺序计数'
            "
          >
            <span class="init-turn-label">
              {{ memory.initMode === 'grouped' ? '当前行动组' : '当前顺序' }}
            </span>
            <span class="init-turn-current">{{ currentGroupNumber }}</span>
            <span class="init-turn-total">/ {{ initiativeGroups.length }}</span>
            <span
              v-if="currentEndTurnMarked"
              class="init-turn-endturn"
              title="当前行动组已被招式标记：本回合应立即结束，点击「下一位」推进（推进后自动清除标记）"
            >
              已标记结束回合
            </span>
          </span>
          <button
            class="init-turn-button"
            title="下一位：结束当前行动组回合（onTurnEnd），进入下一存活行动组时自动做回合开始结算（状态流逝/冷却/资源/状态到期）并触发 onTurnStart；跨轮时触发 onRoundEnd、场地剩余回合 -1、onRoundStart。全灭行动组自动跳过；点错可按 Ctrl+Z 撤销上一步（含本次自动结算与回合事件）"
            @click="nextTurn"
          >
            下一位
          </button>
          <button
            v-if="pendingReadyCount > 0"
            class="init-turn-button init-pending-badge"
            title="有已到期或已过期的延迟效果 / 提醒卡片，点击打开「后续效果」面板处理"
            @click="openPendingPanel"
          >
            待处理效果 {{ pendingReadyCount }}
          </button>
          <button
            class="init-turn-button init-undo-button"
            title="结束当前战斗：回收所有 encounter 生命周期的招式变量并重置本轮回合计数"
            @click="endEncounter"
          >
            结束战斗
          </button>
          <button
            class="init-turn-button init-undo-button"
            title="撤销最近一步操作（Ctrl+Z）：若刚点了「下一位」，会一并撤回本次回合推进的自动结算、场地推进与触发的回合事件；可再点一次继续撤销上一步（如刚才用错的招式），之后用 Ctrl+Shift+Z / Ctrl+Y 重做"
            @click="requestHistoryUndo()"
          >
            撤销上一步
          </button>
        </div>
      </div>
    </div>

    <div v-else class="init-explore-footer">
      <span class="init-explore-count">
        共 {{ displayList.length }} / {{ thisCreatures.length }} 个角色
      </span>
      <span class="init-explore-hint">探索中 · 拖动 Token 不扣移动力</span>
      <button
        v-if="pendingReadyCount > 0"
        type="button"
        class="init-turn-button init-pending-badge"
        title="有已到期或已过期的延迟效果 / 提醒卡片，点击打开「后续效果」面板处理"
        @click="openPendingPanel"
      >
        待处理 {{ pendingReadyCount }}
      </button>
    </div>

    <Teleport to="body">
      <div
        v-if="cardMenu"
        class="init-menu-backdrop"
        @click="cardMenu = null"
        @contextmenu.prevent="cardMenu = null"
      />
      <ContextMenu
        v-if="cardMenu"
        :x="cardMenu.x"
        :y="cardMenu.y"
        :actions="cardMenuActions"
        @select="handleCardMenuSelect"
        @close="cardMenu = null"
      />
    </Teleport>

    <ConfirmDialog
      :open="confirmDialog.open"
      :title="confirmDialog.title"
      :description="confirmDialog.description"
      :confirm-text="confirmDialog.confirmText"
      :danger="confirmDialog.danger"
      :options="confirmDialog.options"
      @confirm="handleConfirmSubmit"
      @cancel="handleConfirmCancel"
    />
  </div>
</template>

<style scoped src="./InitiativePanel.css"></style>
