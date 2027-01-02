<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive, watch } from 'vue'

export interface ConfirmDialogOption {
  key: string
  label: string
  hint?: string
  checked?: boolean
}

const props = withDefaults(
  defineProps<{
    open: boolean
    title: string
    description?: string
    confirmText?: string
    cancelText?: string
    danger?: boolean
    options?: ConfirmDialogOption[]
  }>(),
  {
    description: '',
    confirmText: '确定',
    cancelText: '取消',
    danger: false,
    options: () => []
  }
)

const emit = defineEmits<{
  confirm: [values: Record<string, boolean>]
  cancel: []
}>()

const optionState = reactive<Record<string, boolean>>({})

function syncOptions(): void {
  for (const k of Object.keys(optionState)) delete optionState[k]
  for (const opt of props.options) {
    optionState[opt.key] = Boolean(opt.checked)
  }
}

watch(
  () => [props.open, props.options],
  () => {
    if (props.open) syncOptions()
  },
  { immediate: true, deep: true }
)

function handleConfirm(): void {
  emit('confirm', { ...optionState })
}

function handleKeydown(e: KeyboardEvent): void {
  if (!props.open) return
  if (e.key === 'Escape') {
    e.preventDefault()
    emit('cancel')
  } else if (e.key === 'Enter' && !(e.target instanceof HTMLInputElement)) {
    e.preventDefault()
    handleConfirm()
  }
}

onMounted(() => window.addEventListener('keydown', handleKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', handleKeydown))
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="confirm-backdrop" @click.self="emit('cancel')">
      <section
        class="confirm-dialog"
        role="dialog"
        aria-modal="true"
        :aria-label="title"
      >
        <header class="confirm-header">
          <div>
            <h2>{{ title }}</h2>
            <p v-if="description">{{ description }}</p>
          </div>
          <button
            type="button"
            class="confirm-close"
            aria-label="关闭弹窗"
            @click="emit('cancel')"
          >
            ×
          </button>
        </header>

        <div v-if="options.length > 0" class="confirm-body">
          <label v-for="opt in options" :key="opt.key" class="confirm-option">
            <input v-model="optionState[opt.key]" type="checkbox" />
            <span class="confirm-option-text">
              <span class="confirm-option-label">{{ opt.label }}</span>
              <span v-if="opt.hint" class="confirm-option-hint">{{ opt.hint }}</span>
            </span>
          </label>
        </div>

        <footer class="confirm-footer">
          <button type="button" class="confirm-btn confirm-btn--cancel" @click="emit('cancel')">
            {{ cancelText }}
          </button>
          <button
            type="button"
            class="confirm-btn"
            :class="danger ? 'confirm-btn--danger' : 'confirm-btn--primary'"
            @click="handleConfirm"
          >
            {{ confirmText }}
          </button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.confirm-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1250;
  display: grid;
  padding: 24px;
  place-items: center;
  background: rgba(20, 26, 38, 0.42);
}

.confirm-dialog {
  display: flex;
  width: min(100%, 440px);
  flex-direction: column;
  overflow: hidden;
  border: 1px solid #d9dde5;
  border-radius: 14px;
  background: var(--theme-surface);
  color: var(--theme-text);
  box-shadow: 0 18px 48px rgba(20, 26, 38, 0.28);
}

.confirm-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 18px 20px 14px;
  border-bottom: 1px solid #e4e8ef;
}

.confirm-header h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 650;
  line-height: 1.35;
}

.confirm-header p {
  margin: 6px 0 0;
  color: var(--theme-text-muted);
  font-size: 12.5px;
  line-height: 1.55;
  white-space: pre-line;
}

.confirm-close {
  display: grid;
  width: 28px;
  height: 28px;
  flex: 0 0 28px;
  padding: 0;
  place-items: center;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #667085;
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
}

.confirm-close:hover {
  background: var(--theme-hover);
  color: var(--theme-text);
}

.confirm-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 20px;
}

.confirm-option {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid #e4e8ef;
  border-radius: 10px;
  background: var(--theme-surface-soft);
  cursor: pointer;
  transition: border-color 0.15s ease, background 0.15s ease;
}

.confirm-option:hover {
  border-color: #c7d0e0;
  background: #f2f5fb;
}

.confirm-option input[type='checkbox'] {
  margin-top: 2px;
  accent-color: var(--theme-accent, #6652be);
  cursor: pointer;
}

.confirm-option-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.confirm-option-label {
  font-size: 13px;
  font-weight: 500;
  color: var(--theme-text);
}

.confirm-option-hint {
  font-size: 11.5px;
  color: var(--theme-text-muted);
  line-height: 1.4;
}

.confirm-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 20px 16px;
  border-top: 1px solid #eef0f5;
}

.confirm-btn {
  padding: 7px 14px;
  border: 1px solid transparent;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease;
}

.confirm-btn--cancel {
  border-color: #d9dde5;
  background: var(--theme-surface);
  color: var(--theme-text-secondary);
}

.confirm-btn--cancel:hover {
  background: #f3f5f9;
}

.confirm-btn--primary {
  background: var(--theme-accent, #6652be);
  color: #ffffff;
}

.confirm-btn--primary:hover {
  background: var(--theme-accent, #6652be);
  filter: brightness(1.08);
}

.confirm-btn--danger {
  background: #dc2626;
  color: #ffffff;
}

.confirm-btn--danger:hover {
  background: #b91c1c;
}
</style>
