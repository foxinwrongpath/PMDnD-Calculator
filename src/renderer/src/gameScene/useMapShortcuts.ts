/**
 * GameScene 全局键盘快捷键处理器（从 GameScene.vue 抽离）。
 */
import type { Ref } from 'vue'

export interface UseMapShortcutsDeps<DrawMode extends string = string> {
  setCtrlPressed: (pressed: boolean) => void
  mapCastActive: () => boolean
  cancelMapCast: () => void
  paletteOpen: Ref<boolean>
  shortcutHelpOpen: Ref<boolean>
  activePanelId: Ref<string>
  drawModes: readonly DrawMode[]
  openPanel: (component: string, id: string, title: string, params: Record<string, unknown>) => void
  togglePanel: (component: string, id: string, title: string, params: Record<string, unknown>) => void
  prepareBattlePanelFromCastingTargets: () => void
  saveToFile: () => void
  undoHistory: () => void
  redoHistory: () => void
  quickSave: () => void
  quickLoad: () => void
  enterDrawMode: (mode: DrawMode) => void
  toggleFogVisible: () => void
}

export function createMapKeyDownHandler<DrawMode extends string>(
  deps: UseMapShortcutsDeps<DrawMode>
): (e: KeyboardEvent) => void {
  return (e: KeyboardEvent): void => {
    if (e.key == 'Control' || e.key == 'Meta') {
      deps.setCtrlPressed(true)
      return
    }
    const target = e.target
    if (
      target instanceof HTMLElement &&
      (target.matches('input, textarea, select') ||
        target.isContentEditable ||
        Boolean(target.closest('[contenteditable="true"]')))
    ) {
      return
    }

    if (e.key == 'Escape') {
      if (deps.mapCastActive()) {
        e.preventDefault()
        deps.cancelMapCast()
        return
      }
      if (deps.paletteOpen.value) {
        e.preventDefault()
        deps.paletteOpen.value = false
        return
      }
      if (deps.shortcutHelpOpen.value) {
        e.preventDefault()
        deps.shortcutHelpOpen.value = false
        return
      }
    }
    if (e.key == 'F1') {
      e.preventDefault()
      deps.paletteOpen.value = false
      deps.shortcutHelpOpen.value = !deps.shortcutHelpOpen.value
      return
    }
    const key = e.key.toLowerCase()
    const mod = e.ctrlKey || e.metaKey
    if (mod && !e.altKey && !e.shiftKey && key == 'k') {
      e.preventDefault()
      deps.shortcutHelpOpen.value = false
      deps.paletteOpen.value = !deps.paletteOpen.value
      return
    }
    if (deps.paletteOpen.value || deps.shortcutHelpOpen.value) return
    if (mod && !e.altKey && !e.shiftKey && /^[1-6]$/.test(e.key)) {
      e.preventDefault()
      const panelShortcuts: Record<string, () => void> = {
        '1': () => deps.openPanel('MultiTargetPanel', 'panel-multi', '施法', {}),
        '2': () => deps.togglePanel('SurvivePanel', 'panel-survive', '检定与豁免', {}),
        '3': () => deps.openPanel('InitiativePanel', 'panel-initiative', '角色/先攻', {}),
        '4': () => deps.openPanel('InitiativePanel', 'panel-initiative', '角色/先攻', {}),
        '5': () => {
          deps.prepareBattlePanelFromCastingTargets()
          deps.openPanel('BattlePanel', 'panel-battle', '单目标详算', {})
        },
        '6': () => deps.openPanel('TacticalMapPanel', 'panel-map', '战术地图', {})
      }
      panelShortcuts[e.key]?.()
      return
    }
    if (mod && key == 's') {
      e.preventDefault()
      deps.saveToFile()
      return
    }
    if (mod && key == 'z') {
      e.preventDefault()
      if (e.shiftKey) deps.redoHistory()
      else deps.undoHistory()
      return
    }
    if (e.ctrlKey && !e.metaKey && key == 'y') {
      e.preventDefault()
      deps.redoHistory()
      return
    }
    if (e.key == 'F5') {
      e.preventDefault()
      deps.quickSave()
      return
    }
    if (e.key == 'F9') {
      e.preventDefault()
      deps.quickLoad()
      return
    }

    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return

    if (deps.activePanelId.value == 'panel-map' && /^[1-9]$/.test(e.key)) {
      const mode = deps.drawModes[Number(e.key) - 1]
      if (mode) {
        e.preventDefault()
        deps.enterDrawMode(mode)
      }
      return
    }
    if (deps.activePanelId.value == 'panel-map' && e.key == '0') {
      e.preventDefault()
      deps.toggleFogVisible()
      return
    }
  }
}
