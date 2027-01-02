import { computed, type Ref } from 'vue'
import type { QuickSaveSlotInfo } from '../platform/types'
import { showToast } from '../toast'

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024
    return `${kb >= 100 ? kb.toFixed(0) : kb.toFixed(1)} KB`
  }
  const mb = bytes / (1024 * 1024)
  return `${mb >= 100 ? mb.toFixed(0) : mb.toFixed(2)} MB`
}

export interface SaveManagerDeps {
  quickSaveSlots: Ref<QuickSaveSlotInfo[]>
  hasContent: () => boolean
  serialize: () => string
  loadFromJson: (data: string) => void
  markSaved: () => void
}

export function useSaveManager(deps: SaveManagerDeps) {
  const { quickSaveSlots, hasContent, serialize, loadFromJson, markSaved } = deps

  const recentQuickSaves = computed(() =>
    quickSaveSlots.value
      .filter((slot) => slot.exists && slot.updatedAt)
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
      .slice(0, 3)
  )

  function currentQuickSlots(): QuickSaveSlotInfo[] {
    if (quickSaveSlots.value.length > 0) return quickSaveSlots.value
    return Array.from({ length: 10 }, (_, idx) => ({ slot: idx + 1, exists: false }))
  }

  function quickSlotText(slot: QuickSaveSlotInfo | undefined): string {
    if (!slot) return ''
    if (!slot.exists || !slot.updatedAt) return `${slot.slot}: 空`
    const date = new Date(slot.updatedAt)
    const text = `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
    const characterCount = slot.characterCount ?? 0
    return `${slot.slot}: ${text} · ${characterCount}角色 · ${formatFileSize(slot.fileSizeBytes ?? 0)}`
  }

  async function refreshQuickSaveSlots(): Promise<void> {
    if (!window.api?.quickSaveSlots) return
    quickSaveSlots.value = await window.api.quickSaveSlots()
  }

  async function saveQuickSlot(slot: number): Promise<void> {
    if (!window.api || !hasContent()) return
    const result = await window.api.quickSave(serialize(), slot)
    if (!result.success) {
      showToast(result.message ?? `快速存档到槽位 ${slot} 失败`, 'error')
      return
    }
    await refreshQuickSaveSlots()
    markSaved()
    showToast(`已快速存档到槽位 ${slot}`, 'success')
  }

  async function loadQuickSlot(slot: number): Promise<void> {
    if (!window.api) return
    if (hasContent() && !window.confirm('读取快速存档会覆盖当前进度，确定继续吗？')) return
    const result = await window.api.quickLoad(slot)
    if (result.success && result.data) {
      loadFromJson(result.data)
      showToast(`已读取槽位 ${slot} 的快速存档`, 'success')
    } else if (result.message) {
      showToast(result.message, 'error')
    }
  }

  async function deleteQuickSlot(slot: number): Promise<void> {
    if (!window.api?.deleteQuickSave) return
    const result = await window.api.deleteQuickSave(slot)
    if (!result.success) {
      showToast(result.message ?? `删除槽位 ${slot} 失败`, 'error')
      return
    }
    await refreshQuickSaveSlots()
    showToast(`已删除槽位 ${slot} 的快速存档`, 'info')
  }

  async function loadFromQuickSave(): Promise<void> {
    if (!window.api) return
    if (hasContent() && !window.confirm('快速读取会覆盖当前进度，确定继续吗？')) return
    const result = await window.api.quickLoad()
    if (result.success && result.data) {
      loadFromJson(result.data)
      showToast('已读取快速存档', 'success')
    } else if (result.message) {
      showToast(result.message, 'error')
    }
  }

  async function saveToFile(): Promise<void> {
    if (!window.api || !hasContent()) return
    const result = await window.api.saveState(serialize())
    if (result.success) {
      markSaved()
      showToast('已保存到文件', 'success')
    } else if (result.message) {
      showToast(result.message, 'error')
    }
  }

  async function loadFromFile(): Promise<void> {
    if (!window.api) return
    if (hasContent() && !window.confirm('从文件读取会覆盖当前进度，确定继续吗？')) return
    const result = await window.api.openLoadDialog()
    if (result.success && result.data) {
      loadFromJson(result.data)
      showToast('已读取存档文件', 'success')
    }
  }

  async function buildSaveJson(): Promise<void> {
    if (!window.api || !hasContent()) return
    const result = await window.api.quickSave(serialize())
    if (!result.success) {
      showToast(result.message ?? '快速存档失败', 'error')
      return
    }
    await refreshQuickSaveSlots()
    markSaved()
    showToast('已快速存档', 'success')
  }

  return {
    recentQuickSaves,
    currentQuickSlots,
    quickSlotText,
    refreshQuickSaveSlots,
    saveQuickSlot,
    loadQuickSlot,
    deleteQuickSlot,
    loadFromQuickSave,
    saveToFile,
    loadFromFile,
    buildSaveJson
  }
}
