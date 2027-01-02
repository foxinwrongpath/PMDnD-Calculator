import type { AppAPI } from './types'

const STORAGE_KEY = 'pmdnd-latest-save'
const QUICK_SLOT_COUNT = 10
const QUICK_SLOT_PREFIX = 'pmdnd-quick-slot-'
const QUICK_SLOT_TIME_PREFIX = 'pmdnd-quick-slot-time-'
const QUICK_SLOT_META_KEY = 'pmdnd-quick-slot-meta'

interface WebSlotMeta {
  updatedAt: number
  characterCount: number
  fileSizeBytes: number
}

function readSlotMeta(): Record<string, WebSlotMeta> {
  try {
    const raw = JSON.parse(localStorage.getItem(QUICK_SLOT_META_KEY) ?? '{}')
    return raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, WebSlotMeta>)
      : {}
  } catch {
    return {}
  }
}

function writeSlotMeta(meta: Record<string, WebSlotMeta>): void {
  try {
    localStorage.setItem(QUICK_SLOT_META_KEY, JSON.stringify(meta))
  } catch {
    // 元数据缓存失败不影响主存档
  }
}

function timestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-').substring(0, 19)
}

function downloadFile(data: string, filename: string): void {
  const blob = new Blob([data], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}

function alertQuota(): void {
  alert(
    'localStorage 容量已满。\n\n' +
      '请清理部分快速存档，或使用「存档到文件」将存档导出为 JSON 文件。\n' +
      '菜单：存档 → 删除快速存档'
  )
}

function trySaveLatest(data: string): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, data)
    return true
  } catch {
    return false
  }
}

function saveCharacterCount(data: string | null): number | undefined {
  if (data == null) return undefined
  try {
    const parsed = JSON.parse(data) as { creatures?: unknown }
    return Array.isArray(parsed.creatures) ? parsed.creatures.length : 0
  } catch {
    return 0
  }
}

function utf8Size(data: string | null): number | undefined {
  return data == null ? undefined : new TextEncoder().encode(data).byteLength
}

export const webPlatform: AppAPI = {
  async saveState(data) {
    try {
      downloadFile(data, `pmdnd-${timestamp()}.json`)
    } catch (error) {
      return { success: false, message: `存档文件导出失败：${String(error)}` }
    }

    if (!trySaveLatest(data)) {
      alert(
        '存档文件已开始下载，但 localStorage 容量已满。\n\n' +
          '浏览器内的“最新存档”未能更新。请确认文件已保存，然后清理部分快速存档。\n' +
          '菜单：存档 → 删除快速存档'
      )
      return {
        success: true,
        message: '文件已导出，但 localStorage 容量已满，未更新浏览器内最新存档'
      }
    }

    return { success: true }
  },

  async quickSave(data, requestedSlot) {
    let target = requestedSlot
    if (!target) {
      let empty: number | undefined
      let oldest = 1
      let oldestTime = Infinity
      for (let slot = 1; slot <= QUICK_SLOT_COUNT; slot++) {
        const exists = localStorage.getItem(`${QUICK_SLOT_PREFIX}${slot}`) != null
        if (!exists) {
          empty = slot
          break
        }
        const t = Number(localStorage.getItem(`${QUICK_SLOT_TIME_PREFIX}${slot}`)) || 0
        if (t < oldestTime) {
          oldestTime = t
          oldest = slot
        }
      }
      target = empty ?? oldest
    }
    const updatedAt = Date.now()
    try {
      localStorage.setItem(STORAGE_KEY, data)
      localStorage.setItem(`${QUICK_SLOT_PREFIX}${target}`, data)
      localStorage.setItem(`${QUICK_SLOT_TIME_PREFIX}${target}`, String(updatedAt))
    } catch {
      alertQuota()
      return { success: false, message: 'localStorage 容量已满' }
    }
    const meta = readSlotMeta()
    meta[String(target)] = {
      updatedAt,
      characterCount: saveCharacterCount(data) ?? 0,
      fileSizeBytes: utf8Size(data) ?? 0
    }
    writeSlotMeta(meta)
    return { success: true, slot: target, updatedAt }
  },

  async quickLoad(requestedSlot) {
    let target = requestedSlot
    if (!target) {
      let latestTime = -1
      for (let slot = 1; slot <= QUICK_SLOT_COUNT; slot++) {
        if (localStorage.getItem(`${QUICK_SLOT_PREFIX}${slot}`) == null) continue
        const t = Number(localStorage.getItem(`${QUICK_SLOT_TIME_PREFIX}${slot}`)) || 0
        if (t > latestTime) {
          latestTime = t
          target = slot
        }
      }
    }
    if (!target) return { success: false, message: '无存档' }
    const data = localStorage.getItem(`${QUICK_SLOT_PREFIX}${target}`)
    return data ? { success: true, data, slot: target } : { success: false, message: '该槽位为空' }
  },

  async quickSaveSlots() {
    const meta = readSlotMeta()
    let metaDirty = false
    const slots = Array.from({ length: QUICK_SLOT_COUNT }, (_, i) => {
      const slot = i + 1
      const key = String(slot)
      const rawTime = Number(localStorage.getItem(`${QUICK_SLOT_TIME_PREFIX}${slot}`)) || undefined
      const cached = meta[key]
      const data = cached && cached.updatedAt === rawTime ? null : localStorage.getItem(`${QUICK_SLOT_PREFIX}${slot}`)
      if (cached && cached.updatedAt === rawTime) {
        return {
          slot,
          exists: true,
          updatedAt: cached.updatedAt,
          fileName: `slot-${slot}`,
          characterCount: cached.characterCount,
          fileSizeBytes: cached.fileSizeBytes
        }
      }
      if (data == null) {
        if (key in meta) {
          delete meta[key]
          metaDirty = true
        }
        return { slot, exists: false, updatedAt: rawTime }
      }
      const entry: WebSlotMeta = {
        updatedAt: rawTime ?? 0,
        characterCount: saveCharacterCount(data) ?? 0,
        fileSizeBytes: utf8Size(data) ?? 0
      }
      meta[key] = entry
      metaDirty = true
      return {
        slot,
        exists: true,
        updatedAt: rawTime,
        fileName: `slot-${slot}`,
        characterCount: entry.characterCount,
        fileSizeBytes: entry.fileSizeBytes
      }
    })
    if (metaDirty) writeSlotMeta(meta)
    return slots
  },

  async deleteQuickSave(slot) {
    localStorage.removeItem(`${QUICK_SLOT_PREFIX}${slot}`)
    localStorage.removeItem(`${QUICK_SLOT_TIME_PREFIX}${slot}`)
    const meta = readSlotMeta()
    if (String(slot) in meta) {
      delete meta[String(slot)]
      writeSlotMeta(meta)
    }
    return { success: true }
  },

  async openLoadDialog() {
    return new Promise((resolve) => {
      const input = document.createElement('input')
      input.type = 'file'
      input.accept = '.json'
      input.onchange = async (e) => {
        const file = (e.target as HTMLInputElement).files?.[0]
        if (!file) return resolve({ success: false })
        try {
          const text = await file.text()
          resolve({ success: true, data: text })
        } catch {
          resolve({ success: false })
        }
      }
      input.oncancel = () => resolve({ success: false })
      input.click()
    })
  },

  getSaveDir: () => Promise.resolve(''),

  openSaveDir() {
    const data = localStorage.getItem(STORAGE_KEY)
    if (data) downloadFile(data, `pmdnd-${timestamp()}.json`)
    return Promise.resolve()
  },

  setZoomFactor(factor) {
    const normalized = Number.isFinite(factor) && factor > 0 ? factor : 1
    const appRoot = document.getElementById('app')
    if (!appRoot) return
    appRoot.style.setProperty('zoom', String(normalized))
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')))
  },

  onAutoSave(cb, shouldPrompt) {
    window.addEventListener('beforeunload', (e) => {
      if (shouldPrompt && !shouldPrompt()) return
      e.preventDefault()
      cb()
    })
  },

  autoSaveDone() {
    // web 下无需显式确认关闭
  }
}
