<script setup lang="ts">
import type { QuickSaveSlotInfo } from '@renderer/platform/types'

defineProps<{
  open: boolean
  slots: QuickSaveSlotInfo[]
  slotLabel: (slot: QuickSaveSlotInfo) => string
}>()

const emit = defineEmits<{
  close: []
  saveFile: []
  loadFile: []
  quickSave: [slot: number]
  quickLoad: [slot: number]
  quickDelete: [slot: number]
}>()
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="sm-backdrop" @click="emit('close')">
      <div class="sm-dialog" role="dialog" aria-modal="true" aria-label="存档管理" @click.stop>
        <header class="sm-head">
          <h3 class="sm-title">存档管理</h3>
          <button type="button" class="sm-close" aria-label="关闭" @click="emit('close')">✕</button>
        </header>

        <section class="sm-section">
          <div class="sm-file-actions">
            <button type="button" class="sm-btn sm-btn-primary" @click="emit('saveFile'); emit('close')">
              存档到文件
            </button>
            <button type="button" class="sm-btn" @click="emit('loadFile'); emit('close')">
              从文件读取
            </button>
          </div>
        </section>

        <section class="sm-section">
          <h4 class="sm-subtitle">快速存档槽位</h4>
          <ul class="sm-slots">
            <li v-for="slot in slots" :key="slot.slot" class="sm-slot">
              <span class="sm-slot-info" :class="{ 'sm-slot-empty': !slot.exists }">
                {{ slotLabel(slot) }}
              </span>
              <span class="sm-slot-actions">
                <button
                  type="button"
                  class="sm-btn sm-btn-sm"
                  @click="emit('quickSave', slot.slot)"
                >
                  保存
                </button>
                <button
                  type="button"
                  class="sm-btn sm-btn-sm"
                  :disabled="!slot.exists"
                  @click="emit('quickLoad', slot.slot); emit('close')"
                >
                  读取
                </button>
                <button
                  type="button"
                  class="sm-btn sm-btn-sm sm-btn-danger"
                  :disabled="!slot.exists"
                  @click="emit('quickDelete', slot.slot)"
                >
                  删除
                </button>
              </span>
            </li>
          </ul>
        </section>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.sm-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2000;
  background: rgba(0, 0, 0, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

.sm-dialog {
  width: min(100%, 480px);
  max-height: 85vh;
  overflow: auto;
  background: var(--theme-surface, #fff);
  color: var(--theme-text, #242936);
  border: 1px solid var(--theme-border, #d9dde5);
  border-radius: 10px;
  box-shadow: 0 12px 32px var(--theme-shadow, rgba(0, 0, 0, 0.25));
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.sm-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-bottom: 1px solid var(--theme-border, #d9dde5);
  padding-bottom: 8px;
}

.sm-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}

.sm-close {
  border: 1px solid transparent;
  background: transparent;
  color: var(--theme-text-muted, #687184);
  font-size: 14px;
  border-radius: 6px;
  width: 28px;
  height: 28px;
  cursor: pointer;
}

.sm-close:hover {
  background: var(--theme-hover, #eef0f5);
  color: var(--theme-text, #242936);
}

.sm-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sm-subtitle {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--theme-text-muted, #687184);
}

.sm-file-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.sm-slots {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.sm-slot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 10px;
  border: 1px solid var(--theme-border, #d9dde5);
  border-radius: 8px;
  background: var(--theme-bg-soft, #f5f6f8);
}

.sm-slot-info {
  font-size: 12px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sm-slot-empty {
  color: var(--theme-text-muted, #687184);
}

.sm-slot-actions {
  display: inline-flex;
  gap: 5px;
  flex: none;
}

.sm-btn {
  border: 1px solid var(--theme-border, #d9dde5);
  border-radius: 6px;
  padding: 5px 12px;
  background: var(--theme-surface, #fff);
  color: var(--theme-text, #242936);
  font-size: 13px;
  cursor: pointer;
}

.sm-btn-sm {
  padding: 3px 8px;
  font-size: 12px;
}

.sm-btn:hover:not(:disabled) {
  background: var(--theme-hover, #eef0f5);
}

.sm-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.sm-btn-primary {
  border-color: var(--theme-accent, #6652be);
  background: var(--theme-accent, #6652be);
  color: #fff;
}

.sm-btn-primary:hover:not(:disabled) {
  background: var(--theme-accent, #6652be);
  filter: brightness(1.08);
}

.sm-btn-danger:hover:not(:disabled) {
  color: var(--theme-error-text, #d33);
}
</style>
