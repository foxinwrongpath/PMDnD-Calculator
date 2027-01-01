/**
 * 施法面板纯格式化与判定助手（从 MultiTargetPanel.vue 抽离）。
 */
import type { Move, MovePower } from '../model/DataType'

export function isNoPowerPlaceholder(power: MovePower | null): boolean {
  return power != null && power.idx == 0 && power.power == 0 && power.extra.trim().length == 0
}

export function formatMoveRangeText(move: Move): string {
  const range = move.castRange
  return `${range}${range.includes('*') ? '（受威胁）' : ''}`
}

export function formatMoveDurationText(move: Move): string {
  return `${move.concentration.length > 0 ? '专注，至多 ' : ''}${move.duration.length > 0 ? move.duration : '立即'}`
}

export function formatMoveTypeText(move: Move): string {
  return move.ring < 0 ? '动作' : `${move.ring} 环`
}
