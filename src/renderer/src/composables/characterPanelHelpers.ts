/**
 * 角色详情面板纯展示/筛选/计算助手（从 CharacterFullPanel.vue 抽离）。
 */
import type { Creature } from '../model/Creature'
import { tagList, type Equipment, type Feature, type Item } from '../model/DataType'

export function valueToColor(val: number): string {
  if (val == 0) return 'lightgray'
  if (val > 0) return 'crimson'
  return 'dodgerblue'
}

export function signedValue(val: number): string {
  return val > 0 ? `+${val}` : `${val}`
}

export function overviewBattleChange(
  cur: Creature,
  index: 1 | 2 | 3 | 4 | 5
): { text: string; color: string } {
  const levelChange = cur.attributeChange.get(index)
  const statusChange = cur.attributeDChange.get(index) + cur.grandStatus().attributeMdf.get(index)
  const totalChange = levelChange + statusChange
  const text =
    statusChange == 0
      ? signedValue(levelChange)
      : `${signedValue(totalChange)}（状态 ${signedValue(statusChange)}）`
  return {
    text,
    color: valueToColor(-totalChange)
  }
}

export function overviewFeatureSource(feature: Feature): string {
  const parts = [feature.source, feature.sourceLevel].filter((part) => part.trim())
  if (feature.innate) parts.push('固有')
  if (!feature.known) parts.push('未知')
  return parts.join(' / ')
}

export function matchesFeatureKeyword(feature: Feature, keyword: string): boolean {
  if (!keyword) return true
  const lowerKeyword = keyword.toLowerCase()
  return (
    feature.name.toLowerCase().includes(lowerKeyword) ||
    feature.source.toLowerCase().includes(lowerKeyword) ||
    feature.description.toLowerCase().includes(lowerKeyword)
  )
}

export function matchesEquipmentOrItemKeyword(obj: Equipment | Item, keyword: string): boolean {
  if (!keyword) return true
  const lowerKeyword = keyword.toLowerCase()
  if ('slot' in obj) {
    const equipment = obj as Equipment
    return (
      equipment.name.toLowerCase().includes(lowerKeyword) ||
      equipment.slot.toLowerCase().includes(lowerKeyword) ||
      equipment.category.toLowerCase().includes(lowerKeyword) ||
      equipment.performance.toLowerCase().includes(lowerKeyword) ||
      equipment.description.toLowerCase().includes(lowerKeyword) ||
      tagList(equipment.tags).some((tag) => tag.toLowerCase().includes(lowerKeyword))
    )
  }
  if ('unitWeight' in obj) {
    const item = obj as Item
    return (
      item.name.toLowerCase().includes(lowerKeyword) ||
      item.type.toLowerCase().includes(lowerKeyword) ||
      item.effect.toLowerCase().includes(lowerKeyword) ||
      item.description.toLowerCase().includes(lowerKeyword) ||
      tagList(item.tags).some((tag) => tag.toLowerCase().includes(lowerKeyword))
    )
  }
  return false
}

export function calculateTotalWeight(items: (Equipment | Item)[]): number {
  return items.reduce((total, item) => {
    if ('weight' in item) return total + item.weight
    if ('unitWeight' in item) return total + item.unitWeight * item.quantity
    return total
  }, 0)
}
