<script setup lang="ts">
import { watch } from 'vue'
import { sceneSettingsTab, type SceneSettingsTab } from '@renderer/gameScene/panelTabs'
import WeatherFieldPanel from './WeatherFieldPanel.vue'
import FieldEditPanel from './FieldEditPanel.vue'
import BackgroundSettingsPanel from './BackgroundSettingsPanel.vue'
import DungeonGeneratorPanel from './DungeonGeneratorPanel.vue'
import AssetManagerPanel from './AssetManagerPanel.vue'

const props = defineProps<{ params?: { tab?: SceneSettingsTab } }>()

const tabs: { id: SceneSettingsTab; label: string }[] = [
  { id: 'weather', label: '天气环境' },
  { id: 'field', label: '地图场地' },
  { id: 'background', label: '背景设置' },
  { id: 'dungeon', label: '迷宫生成' },
  { id: 'assets', label: '资产管理' }
]

watch(
  () => props.params?.tab,
  (tab) => {
    if (tab) sceneSettingsTab.value = tab
  },
  { immediate: true }
)
</script>

<template>
  <div class="tabbed-panel">
    <nav class="tp-tabs" role="tablist" aria-label="场景设置">
      <button
        v-for="tab in tabs"
        :key="tab.id"
        type="button"
        role="tab"
        class="tp-tab"
        :class="{ active: sceneSettingsTab == tab.id }"
        :aria-selected="sceneSettingsTab == tab.id"
        @click="sceneSettingsTab = tab.id"
      >
        {{ tab.label }}
      </button>
    </nav>
    <div class="tp-body">
      <WeatherFieldPanel v-if="sceneSettingsTab == 'weather'" />
      <FieldEditPanel v-else-if="sceneSettingsTab == 'field'" />
      <BackgroundSettingsPanel v-else-if="sceneSettingsTab == 'background'" />
      <DungeonGeneratorPanel v-else-if="sceneSettingsTab == 'dungeon'" />
      <AssetManagerPanel v-else-if="sceneSettingsTab == 'assets'" />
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
