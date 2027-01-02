/**
 * GameScene 侧栏菜单、底部入口与命令面板指令构建（从 GameScene.vue 抽离）。
 */
import { computed, type Ref } from 'vue'
import type { Creature } from '../model/Creature'
import type { PaletteCommand } from '../commandPalette'

export interface UseMapSidebarDeps {
  creatures: Ref<Creature[]>
  openPanelIds: Ref<ReadonlySet<string>>
  activePanelId: Ref<string>
  currentStatusCode: () => string | undefined
}

export function useMapSidebar(deps: UseMapSidebarDeps) {
  const menuGroups = computed(() => {
    return [
      {
        label: '常用',
        items: [
          { label: '施法', shortcut: 'Ctrl/⌘+1', action: 'panel-multi' },
          { label: '检定与豁免', shortcut: 'Ctrl/⌘+2', action: 'panel-survive' },
          { label: '先攻', shortcut: 'Ctrl/⌘+3', action: 'panel-initiative' },
          { label: '角色列表', shortcut: 'Ctrl/⌘+4', action: 'panel-characters' },
          { label: '单目标详算', shortcut: 'Ctrl/⌘+5', action: 'panel-battle' },
          {
            label: '状态管理',
            disabled: deps.creatures.value.length == 0,
            action: 'panel-status'
          },
          { label: '后续效果', action: 'panel-pending' },
          { separator: true, label: '' },
          { label: '导入角色...', action: 'import-xlsx' }
        ]
      },
      {
        label: '场景',
        items: [
          { label: '战术地图', shortcut: 'Ctrl/⌘+6', action: 'workspace-map' },
          { label: '迷宫编辑器', action: 'panel-dungeon-editor' },
          { label: '场景设置', action: 'panel-scene-settings' }
        ]
      },
      {
        label: '工具',
        items: [
          { label: '招式库', action: 'panel-move-library' },
          { label: '招式编辑器', action: 'panel-move-editor' },
          { separator: true, label: '' },
          { label: '小工具', action: 'panel-toolbox' }
        ]
      },
      {
        label: '资料',
        items: [{ label: '规则查阅', action: 'panel-reference' }]
      }
    ]
  })

  const footerGroups = computed(() => {
    return [
      { label: '存档', action: 'save-manager-modal' },
      { label: '设置', action: 'panel-settings' },
      { label: '快捷键帮助', shortcut: 'F1', action: 'shortcut-help' }
    ]
  })

  const paletteCommands = computed<PaletteCommand[]>(() => {
    const commands: PaletteCommand[] = []
    const add = (id: string, label: string, group: string, hint?: string, keywords?: string): void => {
      commands.push({ id, label, group, hint, keywords })
    }
    add('panel-multi', '施法', '面板', 'Ctrl/⌘+1', '攻击 治疗 结算')
    add('panel-survive', '检定与豁免', '面板', 'Ctrl/⌘+2', '掷骰 检定 豁免')
    add('panel-initiative', '先攻', '面板', 'Ctrl/⌘+3', '先攻 顺序')
    add('panel-characters', '角色列表', '面板', 'Ctrl/⌘+4', '角色')
    add('panel-battle', '单目标详算', '面板', 'Ctrl/⌘+5', '伤害 编辑 详细 单目标 覆盖 手调')
    add('workspace-map', '战术地图', '面板', 'Ctrl/⌘+6', '地图 Token 迷雾')
    add('panel-reference', '规则查阅', '面板', undefined, '状态 规则 图鉴')
    add('panel-move-library', '招式库', '工具', undefined, '自动 招式 程序 扩展')
    add('panel-move-editor', '招式编辑器', '工具', undefined, '自动 招式 代码 脚本 编辑')
    add('panel-pending', '后续效果', '面板', undefined, '延迟 提醒 计时 待确认')
    add('panel-weather', '天气背景场地', '面板')
    add('panel-field-editor', '地图场地编辑', '面板')
    add('panel-background', '背景设置', '面板')
    add('panel-assets', '资产管理', '面板')
    add('panel-calendar', '日历', '工具')
    add('panel-rest', '休息', '工具', undefined, '短休 长休')
    add('panel-grapple', '擒抱', '工具')
    add('panel-fall-damage', '临时武器与坠落', '工具', undefined, '坠落 伤害 高空抛物')
    add('panel-crafting', '工匠装备打造', '工具', undefined, '打造 装备')
    add('panel-race-stats', '种族值标准化', '工具', undefined, '种族值')
    add('command-palette', '命令面板', '操作', 'Ctrl/⌘+K')
    add('import-xlsx', '导入角色...', '操作', undefined, '导入 xlsx')
    add('quick-save-current', '快速存档', '操作', 'F5')
    add('save-dialog', '存档到文件', '操作', 'Ctrl/⌘+S')
    add('load-dialog', '从文件读取', '操作')
    add('panel-settings', '设置', '操作')
    add('shortcut-help', '快捷键帮助', '操作', 'F1')
    add('panel-about', '关于', '操作')
    add('layout-battle', '切换到战斗布局', '布局', undefined, '先攻 施法 角色列表 后续效果')
    add('layout-prep', '切换到备团布局', '布局', undefined, '角色列表 规则查阅 场景设置 招式库')
    add('layout-map', '切换到地图布局', '布局', undefined, '先攻 战术地图 后续效果 场景设置')
    add('layout-author', '切换到招式编写布局', '布局', undefined, '招式库 招式编辑器 自动')
    for (const creature of deps.creatures.value) {
      const encoded = encodeURIComponent(creature.code())
      add(`open-character:${encoded}`, `打开角色：${creature.name()}`, '角色', creature.code())
      add(`open-status:${encoded}`, `状态管理：${creature.name()}`, '角色', creature.code())
    }
    return commands
  })

  function sidebarActionForPanelId(panelId: string): string {
    if (panelId == 'panel-map') return 'workspace-map'
    if (panelId == 'panel-chars') return 'panel-characters'
    if (panelId == 'panel-status') {
      const code = deps.currentStatusCode()
      return code ? `panel-status-code-${encodeURIComponent(code)}` : 'panel-status'
    }
    if (panelId.startsWith('status-')) {
      return `panel-status-code-${encodeURIComponent(panelId.slice('status-'.length))}`
    }
    return panelId
  }

  const openedSidebarActions = computed<ReadonlySet<string>>(() => {
    const actions = new Set<string>()
    deps.openPanelIds.value.forEach((panelId) => actions.add(sidebarActionForPanelId(panelId)))
    return actions
  })

  const activeSidebarAction = computed(() => sidebarActionForPanelId(deps.activePanelId.value))

  return {
    menuGroups,
    footerGroups,
    paletteCommands,
    openedSidebarActions,
    activeSidebarAction
  }
}
