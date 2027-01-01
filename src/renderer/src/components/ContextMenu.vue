<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from 'vue'

export interface ContextMenuAction {
  label: string
  action: string
  badge?: string
  separator?: boolean
  danger?: boolean
  disabled?: boolean
  children?: ContextMenuAction[]
}

const props = defineProps<{
  x: number
  y: number
  actions: ContextMenuAction[]
}>()

const emit = defineEmits<{
  select: [action: string]
  close: []
}>()

const menuRef = ref<HTMLElement | null>(null)
const submenuRef = ref<HTMLElement | null>(null)
const openSubIndex = ref<number | null>(null)
const menuPos = ref<{ left: number; top: number }>({ left: props.x, top: props.y })
const submenuStyle = ref<{ left: string; top: string }>({ left: '0px', top: '0px' })

function adjustPosition(): void {
  menuPos.value = { left: props.x, top: props.y }
  nextTick(() => {
    const el = menuRef.value
    if (!el) return
    const rect = el.getBoundingClientRect()
    let left = props.x
    let top = props.y
    if (left + rect.width > window.innerWidth - 8) {
      left = Math.max(8, Math.min(props.x - rect.width, window.innerWidth - rect.width - 8))
    }
    if (top + rect.height > window.innerHeight - 8) {
      top = Math.max(8, Math.min(props.y - rect.height, window.innerHeight - rect.height - 8))
    }
    menuPos.value = { left, top }
  })
}

onMounted(adjustPosition)

watch(
  () => [props.x, props.y, props.actions],
  () => {
    openSubIndex.value = null
    adjustPosition()
  },
  { immediate: true }
)

function openSubmenu(index: number, event: MouseEvent): void {
  openSubIndex.value = index
  const row = event.currentTarget as HTMLElement | null
  if (!row) return
  const rr = row.getBoundingClientRect()
  submenuStyle.value = { left: `${rr.right - 2}px`, top: `${rr.top - 4}px` }
  nextTick(() => {
    const sub = submenuRef.value
    if (!sub) return
    const sr = sub.getBoundingClientRect()
    let left = rr.right - 2
    if (left + sr.width > window.innerWidth - 8) {
      left = Math.max(8, rr.left - sr.width + 2)
    }
    let top = rr.top - 4
    if (top + sr.height > window.innerHeight - 8) {
      top = Math.max(8, window.innerHeight - sr.height - 8)
    }
    submenuStyle.value = { left: `${left}px`, top: `${top}px` }
  })
}

function handleClick(item: ContextMenuAction): void {
  if (item.disabled || (item.children && item.children.length > 0)) return
  emit('select', item.action)
}
</script>

<template>
  <div
    ref="menuRef"
    class="context-menu"
    :style="{ left: menuPos.left + 'px', top: menuPos.top + 'px' }"
    @click.stop
    @contextmenu.prevent
    @mouseleave="openSubIndex = null"
  >
    <template v-for="(item, i) in actions" :key="i">
      <div v-if="item.separator" class="context-menu-separator" />
      <div
        v-else-if="item.children && item.children.length > 0"
        class="context-menu-item context-menu-has-sub"
        :class="{
          'context-menu-item-disabled': item.disabled,
          open: openSubIndex == i
        }"
        @mouseenter="!item.disabled && openSubmenu(i, $event)"
        @click.stop="!item.disabled && openSubmenu(i, $event)"
      >
        <span class="context-menu-label">{{ item.label }}</span>
        <span class="context-menu-meta">
          <span v-if="item.badge" class="context-menu-badge">{{ item.badge }}</span>
          <span class="context-menu-arrow" aria-hidden="true">▸</span>
        </span>
      </div>
      <div
        v-else
        class="context-menu-item"
        :class="{
          'context-menu-item-danger': item.danger,
          'context-menu-item-disabled': item.disabled
        }"
        @mouseenter="openSubIndex = null"
        @click="handleClick(item)"
      >
        <span class="context-menu-label">{{ item.label }}</span>
        <span v-if="item.badge" class="context-menu-badge">{{ item.badge }}</span>
      </div>
    </template>

    <div
      v-if="openSubIndex !== null && actions[openSubIndex]?.children?.length"
      ref="submenuRef"
      class="context-submenu"
      :style="submenuStyle"
      @click.stop
      @contextmenu.prevent
    >
      <template v-for="(child, ci) in actions[openSubIndex].children" :key="ci">
        <div v-if="child.separator" class="context-menu-separator" />
        <div
          v-else
          class="context-menu-item"
          :class="{
            'context-menu-item-danger': child.danger,
            'context-menu-item-disabled': child.disabled
          }"
          @click.stop="handleClick(child)"
        >
          <span class="context-menu-label">{{ child.label }}</span>
          <span v-if="child.badge" class="context-menu-badge">{{ child.badge }}</span>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.context-menu,
.context-submenu {
  background: var(--theme-surface-raised, var(--theme-surface, #fff));
  border: 1px solid var(--theme-border, #ddd);
  border-radius: 6px;
  padding: 4px 0;
  min-width: 170px;
  box-shadow: 0 4px 16px var(--theme-shadow, rgba(0, 0, 0, 0.14));
  font-size: 13px;
  color: var(--theme-text, #333);
}

.context-menu {
  position: fixed;
  z-index: 1000;
  max-height: calc(100vh - 16px);
  overflow-y: auto;
}

.context-submenu {
  position: fixed;
  max-height: min(65vh, 360px);
  overflow-y: auto;
  z-index: 1001;
}

.context-menu-item {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 6px 14px;
  cursor: pointer;
  white-space: nowrap;
}

.context-menu-item:hover:not(.context-menu-item-disabled),
.context-menu-has-sub.open {
  background: var(--theme-hover, #e8f0fe);
  color: var(--theme-accent, #1a73e8);
}

.context-menu-item-danger {
  color: var(--theme-error-text, #d93025);
}

.context-menu-item-danger:hover:not(.context-menu-item-disabled) {
  background: var(--theme-error-bg, #fce8e6);
  color: var(--theme-error-text, #d93025);
}

.context-menu-item-disabled {
  color: var(--theme-text-muted, #999);
  cursor: default;
}

.context-menu-label {
  overflow: hidden;
  text-overflow: ellipsis;
}

.context-menu-meta {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
}

.context-menu-badge {
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 999px;
  background: var(--theme-accent-soft, #e8e5f6);
  color: var(--theme-accent, #55449a);
  font-variant-numeric: tabular-nums;
}

.context-menu-arrow {
  font-size: 11px;
  color: var(--theme-text-muted, #888);
}

.context-menu-separator {
  height: 1px;
  margin: 4px 0;
  background: var(--theme-border, #e5e7eb);
}
</style>
