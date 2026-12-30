<script setup lang="ts">
import { watch } from 'vue'
import { toolboxTab, type ToolboxTab } from '@renderer/gameScene/panelTabs'
import RestPanel from './RestPanel.vue'
import CalendarPanel from './CalendarPanel.vue'
import GrapplePanel from './GrapplePanel.vue'
import FallDamagePanel from './FallDamagePanel.vue'
import CraftingPanel from './CraftingPanel.vue'
import RaceStatsPanel from './RaceStatsPanel.vue'

const props = defineProps<{ params?: { tab?: ToolboxTab } }>()

const tabs: { id: ToolboxTab; label: string }[] = [
  { id: 'rest', label: '休息' },
  { id: 'calendar', label: '日历' },
  { id: 'grapple', label: '擒抱' },
  { id: 'fall', label: '坠落/临时武器' },
  { id: 'crafting', label: '工匠打造' },
  { id: 'race', label: '种族值' }
]

watch(
  () => props.params?.tab,
  (tab) => {
    if (tab) toolboxTab.value = tab
  },
  { immediate: true }
)
</script>

<template>
  <div class="tabbed-panel">
    <nav class="tp-tabs" role="tablist" aria-label="小工具">
      <button
        v-for="tab in tabs"
        :key="tab.id"
        type="button"
        role="tab"
        class="tp-tab"
        :class="{ active: toolboxTab == tab.id }"
        :aria-selected="toolboxTab == tab.id"
        @click="toolboxTab = tab.id"
      >
        {{ tab.label }}
      </button>
    </nav>
    <div class="tp-body">
      <RestPanel v-if="toolboxTab == 'rest'" />
      <CalendarPanel v-else-if="toolboxTab == 'calendar'" />
      <GrapplePanel v-else-if="toolboxTab == 'grapple'" />
      <FallDamagePanel v-else-if="toolboxTab == 'fall'" />
      <CraftingPanel v-else-if="toolboxTab == 'crafting'" />
      <RaceStatsPanel v-else-if="toolboxTab == 'race'" />
    </div>
  </div>
</template>

<style scoped>
.tabbed-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--theme-surface);
  color: var(--theme-text);
}

.tp-tabs {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--theme-border);
  background: var(--theme-bg-soft);
  flex: none;
}

.tp-tab {
  border: 1px solid transparent;
  background: transparent;
  color: var(--theme-text-muted);
  border-radius: 6px;
  padding: 4px 10px;
  font-size: 12px;
  cursor: pointer;
}

.tp-tab:hover {
  background: var(--theme-hover);
  color: var(--theme-text);
}

.tp-tab.active {
  border-color: var(--theme-accent);
  background: var(--theme-accent-soft);
  color: var(--theme-accent);
  font-weight: 600;
}

.tp-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
}
</style>
