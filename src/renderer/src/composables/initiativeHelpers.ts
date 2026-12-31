/**
 * 先攻面板纯数据常量与排序/分组工具（从 InitiativePanel.vue 抽离）。
 */
import type { Creature } from '../model/Creature'

export const FACTION_ORDER: Record<string, number> = { 玩家: 0, 友方: 1, 中立: 2, 敌方: 3 }

export const FACTION_COLOR: Record<string, string> = {
  玩家: '#2196f3',
  友方: '#4caf50',
  中立: '#f9a825',
  敌方: '#e53935'
}

export const FACTION_BG: Record<string, string> = {
  玩家: 'rgba(179,217,255,0.9)',
  友方: 'rgba(179,255,179,0.9)',
  中立: 'rgba(255,233,179,0.9)',
  敌方: 'rgba(255,179,179,0.9)'
}

export function sortCreaturesByInitiative(creatures: Creature[]): Creature[] {
  return [...creatures].sort((a, b) => {
    const diff = b.initiative() + b.tempInitiative - (a.initiative() + a.tempInitiative)
    if (diff != 0) return diff
    return (FACTION_ORDER[a.faction] ?? 4) - (FACTION_ORDER[b.faction] ?? 4)
  })
}

export function groupInitiativeCreatures(list: Creature[], mode: string): Creature[][] {
  if (mode != 'grouped') return list.map((c) => [c])
  const groups: Creature[][] = []
  for (const c of list) {
    const last = groups[groups.length - 1]
    if (last && last[0].faction == c.faction) last.push(c)
    else groups.push([c])
  }
  return groups
}
