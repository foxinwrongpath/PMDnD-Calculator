import { computed, ref, watch, type Ref, type WatchStopHandle } from 'vue'
import type { Creature } from '../model/Creature'

const creatureResourceKeys = [
  'currentHP',
  'tempHP',
  'currentPP',
  'currentMov',
  'currentAction',
  'currentBonusAction',
  'currentReaction',
  'tempInitiative'
] as const satisfies readonly (keyof Creature)[]
const creatureResourceKeySet = new Set<string>(creatureResourceKeys)

export function watchCreatureHistory(
  creatures: Ref<Creature[]>,
  onChange: () => void
): WatchStopHandle {
  const stopResources = watch(
    () => creatures.value.map((creature) => creatureResourceKeys.map((key) => creature[key])),
    onChange,
    { flush: 'post' }
  )
  const stopDetails = watch(
    () =>
      creatures.value.map((creature) =>
        Object.keys(creature)
          // 必须先排除再读取，避免 HP 修改也触发复杂数据的深度遍历。
          .filter((key) => !creatureResourceKeySet.has(key))
          .map((key) => {
            if (key === 'moves') {
              // 避免 Vue 深度遍历每个招式的 MoveProgram（仅追踪 auto 标识与其余字段）。
              return creature.moves.map((mv) => [
                mv.auto ? mv.auto.id : '',
                ...Object.keys(mv)
                  .filter((k) => k !== 'auto')
                  .map((k) => mv[k as keyof typeof mv])
              ])
            }
            return creature[key as keyof Creature]
          })
      ),
    onChange,
    { deep: true, flush: 'post' }
  )
  return () => {
    stopResources()
    stopDetails()
  }
}

export interface HistorySnapshot {
  label: string
  data: string
  byteSize: number
}

export interface HistoryManagerOptions {
  maxEntries?: number
  maxBytes?: number
  debounceMs?: number
}

const historyTextEncoder = new TextEncoder()

export class HistoryManager {
  private readonly maxEntries: number
  private readonly maxBytes: number
  private readonly debounceMs: number
  private currentSnapshot = ''
  private currentSnapshotByteSize = 0
  private debounceTimer: number | null = null
  private pendingSnapshot: (() => string) | null = null
  private pendingLabel: string | (() => string) = '编辑'
  private transactionDepth = 0
  private transactionLabel = ''

  readonly undoStack = ref<HistorySnapshot[]>([])
  readonly redoStack = ref<HistorySnapshot[]>([])
  readonly isRestoring = ref(false)
  readonly canUndo = computed(() => this.undoStack.value.length > 0)
  readonly canRedo = computed(() => this.redoStack.value.length > 0)

  constructor(options: HistoryManagerOptions = {}) {
    this.maxEntries = options.maxEntries ?? 50
    this.maxBytes = options.maxBytes ?? 180 * 1024 * 1024
    this.debounceMs = options.debounceMs ?? 400
  }

  initialize(snapshot: string): void {
    this.cancelPending()
    this.currentSnapshot = snapshot
    this.currentSnapshotByteSize = snapshot ? historyTextEncoder.encode(snapshot).byteLength : 0
    this.undoStack.value = []
    this.redoStack.value = []
    this.transactionDepth = 0
    this.transactionLabel = ''
  }

  clear(snapshot = this.currentSnapshot): void {
    this.initialize(snapshot)
  }

  beginTransaction(label: string): void {
    if (this.isRestoring.value) return
    if (this.transactionDepth == 0) {
      this.cancelPending()
      this.transactionLabel = label
    }
    this.transactionDepth += 1
  }

  endTransaction(snapshot: string): void {
    if (this.isRestoring.value) return
    if (this.transactionDepth <= 0) {
      this.capture(snapshot)
      return
    }
    this.transactionDepth -= 1
    if (this.transactionDepth == 0) {
      const label = this.transactionLabel || '操作'
      this.transactionLabel = ''
      this.capture(snapshot, label)
    }
  }

  capture(snapshot: string, label = '操作'): void {
    if (this.isRestoring.value) return
    if (this.transactionDepth > 0) return
    this.cancelPending()
    this.commit(snapshot, label)
  }

  captureDebounced(snapshotFactory: () => string, label: string | (() => string) = '编辑'): void {
    if (this.isRestoring.value || this.transactionDepth > 0) return
    this.cancelPending()
    this.pendingSnapshot = snapshotFactory
    this.pendingLabel = label
    this.debounceTimer = window.setTimeout(() => {
      this.debounceTimer = null
      this.flushPending()
    }, this.debounceMs)
  }

  /** 立即提交尚未到防抖时间的待捕获快照（撤销/重做前调用，避免刚做的操作被丢弃） */
  flushPending(): void {
    const factory = this.pendingSnapshot
    if (!factory) return
    const label = this.pendingLabel
    this.cancelPending()
    const text = typeof label == 'function' ? label() : label
    this.commit(factory(), text)
  }

  undo(): string | null {
    this.flushPending()
    this.cancelPending()
    const previous = this.undoStack.value.pop()
    if (!previous) return null
    this.redoStack.value.push({
      label: previous.label,
      data: this.currentSnapshot,
      byteSize: this.currentSnapshotByteSize
    })
    this.currentSnapshot = previous.data
    this.currentSnapshotByteSize = previous.byteSize
    this.prune(this.redoStack.value)
    return previous.data
  }

  redo(): string | null {
    this.flushPending()
    this.cancelPending()
    const next = this.redoStack.value.pop()
    if (!next) return null
    this.undoStack.value.push({
      label: next.label,
      data: this.currentSnapshot,
      byteSize: this.currentSnapshotByteSize
    })
    this.currentSnapshot = next.data
    this.currentSnapshotByteSize = next.byteSize
    this.prune(this.undoStack.value)
    return next.data
  }

  markRestored(snapshot: string): void {
    this.currentSnapshot = snapshot
    this.currentSnapshotByteSize = snapshot ? historyTextEncoder.encode(snapshot).byteLength : 0
  }

  dispose(): void {
    this.cancelPending()
  }

  private commit(snapshot: string, label: string): void {
    if (snapshot == this.currentSnapshot) return
    if (this.currentSnapshot) {
      this.undoStack.value.push({
        label,
        data: this.currentSnapshot,
        byteSize: this.currentSnapshotByteSize
      })
    }
    this.currentSnapshot = snapshot
    this.currentSnapshotByteSize = snapshot ? historyTextEncoder.encode(snapshot).byteLength : 0
    this.redoStack.value = []
    this.prune(this.undoStack.value)
  }

  private prune(stack: HistorySnapshot[]): void {
    while (stack.length > this.maxEntries) stack.shift()
    while (this.totalBytes() > this.maxBytes) {
      if (this.undoStack.value.length > 0) {
        this.undoStack.value.shift()
      } else if (this.redoStack.value.length > 0) {
        this.redoStack.value.shift()
      } else {
        break
      }
    }
  }

  private totalBytes(): number {
    const sum = (items: HistorySnapshot[]) =>
      items.reduce((total, item) => total + item.byteSize, 0)
    return (
      this.currentSnapshotByteSize +
      sum(this.undoStack.value) +
      sum(this.redoStack.value)
    )
  }

  private cancelPending(): void {
    if (this.debounceTimer != null) {
      window.clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    this.pendingSnapshot = null
    this.pendingLabel = '编辑'
  }
}
