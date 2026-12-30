/**
 * 先攻回合事件去重记录：
 * 按「行动组」（先攻列表中连续的同一阵营成员；分别模式为单个角色）记录本轮是否已触发过
 * onTurnStart / onTurnEnd。用于「上一位（仅查看）」与「下一位」来回切换时，
 * 不重复触发同一行动组的回合开始/结束事件（以及跨轮时的 onRoundStart，避免延迟队列多减一轮）。
 */
export interface TurnLedger {
  started: Set<string>
  ended: Set<string>
}

export function createTurnLedger(): TurnLedger {
  return { started: new Set(), ended: new Set() }
}

export function turnGroupKey(codes: string[]): string {
  return codes.join(',')
}

export function resetTurnLedger(ledger: TurnLedger): void {
  ledger.started.clear()
  ledger.ended.clear()
}

/** 本轮该行动组是否还需要触发 onTurnEnd（未触发过则记为已触发并返回 true） */
export function claimTurnEnd(ledger: TurnLedger, key: string): boolean {
  if (ledger.ended.has(key)) return false
  ledger.ended.add(key)
  return true
}

/** 本轮该行动组是否还需要触发 onTurnStart（未触发过则记为已触发并返回 true） */
export function claimTurnStart(ledger: TurnLedger, key: string): boolean {
  if (ledger.started.has(key)) return false
  ledger.started.add(key)
  return true
}

/** 新一轮：清空本轮记录，并把首个行动组标记为已触发 onTurnStart */
export function beginTurnRound(ledger: TurnLedger, firstKey: string | null): void {
  resetTurnLedger(ledger)
  if (firstKey) ledger.started.add(firstKey)
}

export interface TurnGroupInfo {
  /** 行动组唯一键（成员代码以逗号连接） */
  key: string
  /** 组内是否还有存活成员（HP > 0） */
  alive: boolean
}

/**
 * 计算下一个有存活成员的行动组（跳过全灭行动组）。
 * 返回 { index, wrapped }：wrapped 表示越过列表末尾（跨轮）；全员倒下时退回下一组并标记是否跨轮。
 */
export function nextAliveGroupIndex(
  groups: TurnGroupInfo[],
  currentGroupIdx: number
): { index: number; wrapped: boolean } | null {
  if (groups.length == 0) return null
  const start = Math.max(0, Math.min(groups.length - 1, currentGroupIdx))
  for (let step = 1; step <= groups.length; step++) {
    const raw = start + step
    const idx = raw % groups.length
    if (groups[idx].alive) return { index: idx, wrapped: raw >= groups.length }
  }
  const raw = start + 1
  return { index: raw % groups.length, wrapped: raw >= groups.length }
}
