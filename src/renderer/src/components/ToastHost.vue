<script setup lang="ts">
import { dismissToast, toasts } from '../toast'
</script>

<template>
  <div class="toast-host" role="status" aria-live="polite">
    <div v-for="toast in toasts" :key="toast.id" class="toast" :class="`toast--${toast.kind}`">
      <span class="toast-message">{{ toast.message }}</span>
      <button
        type="button"
        class="toast-close"
        aria-label="关闭提示"
        title="关闭提示"
        @click="dismissToast(toast.id)"
      >
        ×
      </button>
    </div>
  </div>
</template>

<style scoped>
.toast-host {
  position: fixed;
  left: 50%;
  bottom: 24px;
  z-index: 1300;
  display: flex;
  width: min(92vw, 520px);
  flex-direction: column;
  align-items: center;
  gap: 8px;
  transform: translateX(-50%);
  pointer-events: none;
}

.toast {
  display: flex;
  max-width: 100%;
  align-items: center;
  gap: 12px;
  padding: 10px 12px 10px 16px;
  border: 1px solid #cfd5df;
  border-left-width: 4px;
  border-radius: 10px;
  background: var(--theme-surface);
  color: var(--theme-text);
  box-shadow: 0 8px 24px rgba(25, 34, 50, 0.18);
  font-size: 13px;
  line-height: 1.45;
  pointer-events: auto;
  animation: toast-in 160ms ease-out;
}

.toast--info {
  border-left-color: #4a6fa5;
}

.toast--success {
  border-left-color: #2e8b57;
}

.toast--error {
  border-left-color: #c43d32;
  background: #fff6f4;
  color: #7d2119;
}

.toast-message {
  min-width: 0;
  overflow-wrap: anywhere;
}

.toast-close {
  display: grid;
  width: 24px;
  height: 24px;
  flex: 0 0 24px;
  padding: 0;
  place-items: center;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #667085;
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
}

.toast-close:hover {
  background: rgba(0, 0, 0, 0.07);
  color: var(--theme-text);
}

@keyframes toast-in {
  from {
    opacity: 0;
    transform: translateY(6px);
  }

  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@media (prefers-reduced-motion: reduce) {
  .toast {
    animation: none;
  }
}
</style>
