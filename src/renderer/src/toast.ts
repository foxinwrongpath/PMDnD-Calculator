import { reactive } from 'vue'

export type ToastKind = 'info' | 'success' | 'error'

export interface ToastItem {
  id: number
  message: string
  kind: ToastKind
}

export const toasts = reactive<ToastItem[]>([])

let nextToastId = 1

export function dismissToast(id: number): void {
  const index = toasts.findIndex((toast) => toast.id == id)
  if (index >= 0) toasts.splice(index, 1)
}

export function showToast(message: string, kind: ToastKind = 'info', duration = 3200): void {
  const text = message.trim()
  if (!text) return
  const id = nextToastId++
  toasts.push({ id, message: text, kind })
  window.setTimeout(() => dismissToast(id), duration)
}
