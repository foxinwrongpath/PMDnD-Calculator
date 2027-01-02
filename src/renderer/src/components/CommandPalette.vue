<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { PaletteCommand } from '../commandPalette'

const props = defineProps<{
  open: boolean
  commands: PaletteCommand[]
}>()

const emit = defineEmits<{
  close: []
  select: [id: string]
}>()

const query = ref('')
const activeIndex = ref(0)
const inputRef = ref<HTMLInputElement | null>(null)

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  const list = q
    ? props.commands.filter((command) =>
        `${command.label} ${command.group} ${command.hint ?? ''} ${command.keywords ?? ''}`
          .toLowerCase()
          .includes(q)
      )
    : props.commands
  return list.slice(0, 60)
})

const grouped = computed(() => {
  const groups: { name: string; items: { command: PaletteCommand; index: number }[] }[] = []
  filtered.value.forEach((command, index) => {
    let group = groups.find((item) => item.name == command.group)
    if (!group) {
      group = { name: command.group, items: [] }
      groups.push(group)
    }
    group.items.push({ command, index })
  })
  return groups
})

watch(
  () => props.open,
  (open) => {
    if (!open) return
    query.value = ''
    activeIndex.value = 0
    nextTick(() => inputRef.value?.focus())
  }
)

watch(filtered, () => {
  if (activeIndex.value >= filtered.value.length) activeIndex.value = 0
})

function moveActive(delta: number): void {
  const length = filtered.value.length
  if (length == 0) return
  activeIndex.value = (activeIndex.value + delta + length) % length
  nextTick(() => {
    document.querySelector('.palette-item--active')?.scrollIntoView({ block: 'nearest' })
  })
}

function choose(index: number): void {
  const command = filtered.value[index]
  if (!command) return
  emit('select', command.id)
  emit('close')
}

function onInputKeydown(event: KeyboardEvent): void {
  if (event.key == 'ArrowDown') {
    event.preventDefault()
    moveActive(1)
  } else if (event.key == 'ArrowUp') {
    event.preventDefault()
    moveActive(-1)
  } else if (event.key == 'Enter') {
    event.preventDefault()
    choose(activeIndex.value)
  } else if (event.key == 'Escape') {
    event.preventDefault()
    emit('close')
  } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() == 'k') {
    event.preventDefault()
    emit('close')
  }
}
</script>

<template>
  <div v-if="open" class="palette-backdrop" @click.self="emit('close')">
    <section class="palette" role="dialog" aria-modal="true" aria-label="命令面板">
      <div class="palette-search">
        <span class="palette-search-icon" aria-hidden="true">⌕</span>
        <input
          ref="inputRef"
          v-model="query"
          class="palette-input"
          type="text"
          placeholder="搜索面板、角色或操作…"
          aria-label="搜索面板、角色或操作"
          autocomplete="off"
          spellcheck="false"
          @keydown="onInputKeydown"
        />
        <kbd>Esc</kbd>
      </div>

      <div class="palette-results" role="listbox">
        <p v-if="filtered.length == 0" class="palette-empty">没有匹配的结果</p>
        <section v-for="group in grouped" :key="group.name" class="palette-group">
          <h3>{{ group.name }}</h3>
          <button
            v-for="item in group.items"
            :key="item.command.id"
            type="button"
            role="option"
            class="palette-item"
            :class="{ 'palette-item--active': item.index == activeIndex }"
            :aria-selected="item.index == activeIndex"
            @mouseenter="activeIndex = item.index"
            @click="choose(item.index)"
          >
            <span class="palette-item-label">{{ item.command.label }}</span>
            <span v-if="item.command.hint" class="palette-item-hint">{{ item.command.hint }}</span>
          </button>
        </section>
      </div>

      <footer class="palette-footer">
        <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
        <span><kbd>Enter</kbd> 打开</span>
        <span><kbd>Esc</kbd> 关闭</span>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.palette-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1250;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 12vh 20px 20px;
  background: rgba(20, 26, 38, 0.36);
}

.palette {
  display: flex;
  width: min(100%, 580px);
  max-height: min(72vh, 620px);
  flex-direction: column;
  overflow: hidden;
  border: 1px solid #d9dde5;
  border-radius: 14px;
  background: var(--theme-surface);
  color: var(--theme-text);
  box-shadow: 0 20px 56px rgba(20, 26, 38, 0.3);
}

.palette-search {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  border-bottom: 1px solid #e4e8ef;
}

.palette-search-icon {
  color: #6b7486;
  font-size: 20px;
  line-height: 1;
}

.palette-input {
  flex: 1;
  min-width: 0;
  padding: 4px 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--theme-text);
  font: inherit;
  font-size: 15px;
}

.palette-input::placeholder {
  color: #8a93a4;
}

kbd {
  padding: 1px 6px;
  border: 1px solid #cfd5df;
  border-bottom-width: 2px;
  border-radius: 5px;
  background: #f6f7fa;
  color: #3b4354;
  font-family: inherit;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.5;
}

.palette-results {
  flex: 1;
  min-height: 0;
  padding: 8px;
  overflow-y: auto;
}

.palette-empty {
  margin: 0;
  padding: 24px 12px;
  color: #7a8394;
  font-size: 13px;
  text-align: center;
}

.palette-group + .palette-group {
  margin-top: 6px;
}

.palette-group h3 {
  margin: 4px 8px 4px;
  color: #7a8394;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.06em;
}

.palette-item {
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.palette-item--active {
  background: #ece9f8;
  color: #3f317f;
}

.palette-item-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.palette-item-hint {
  flex: 0 0 auto;
  color: #8a93a4;
  font-size: 11px;
  white-space: nowrap;
}

.palette-footer {
  display: flex;
  gap: 14px;
  padding: 8px 14px;
  border-top: 1px solid #e4e8ef;
  background: var(--theme-surface-soft);
  color: #6b7486;
  font-size: 11px;
}

.palette-footer kbd {
  margin-right: 3px;
}
</style>
