import { ref } from 'vue'

export type SceneSettingsTab = 'weather' | 'field' | 'background' | 'assets'
export type ToolboxTab = 'calendar' | 'rest' | 'grapple' | 'fall' | 'crafting' | 'race'

export const sceneSettingsTab = ref<SceneSettingsTab>('weather')
export const toolboxTab = ref<ToolboxTab>('rest')
