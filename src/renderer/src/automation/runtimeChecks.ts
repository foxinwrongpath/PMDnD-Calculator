/**
 * 运行时豁免 / 检定与确定性掷骰助手（从 runtime.ts 抽离）。
 */
import type { Creature } from '../model/Creature'
import { Skill } from '../model/DataType'
import type { ManualRollRequest, RollRecord } from './kernel'
import { formatBoluoD20Formula, round2 } from './runtimeUtils'
import { ScriptError } from './values'

export interface CheckRollResult {
  ok: boolean
  natural: number
  total: number
  dc: number
  advance: number
  bonus: number
  skill: string
  kind: 'save' | 'check'
  dice: number[]
  auto: boolean
}

export interface CheckRollDeps {
  rng: () => number
  rollNatural?: (req: Omit<ManualRollRequest, 'index'>) => number
  defaultDC: () => number
  rolls: RollRecord[]
  trace: string[]
}

export function performSkillRoll(
  deps: CheckRollDeps,
  kind: 'save' | 'check',
  target: Creature,
  skill: string,
  dcOpt?: number,
  advOpt?: number,
  disOpt?: number
): CheckRollResult {
  const validSkills = ['力量', '敏捷', '体质', '智力', '感知', '魅力', ...Skill.nameList]
  if (!validSkills.includes(skill)) {
    throw new ScriptError(
      `未知的${kind == 'save' ? '豁免' : '检定'}项目 “${skill}”（可用：六属性或技能名）`
    )
  }
  const dc = dcOpt !== undefined && isFinite(dcOpt) ? dcOpt : deps.defaultDC()
  const bonusRaw = kind == 'save' ? target.skillSave(skill) : target.skillMod(skill)
  const bonus = isFinite(bonusRaw) ? bonusRaw : 0
  const baseAdvanceRaw =
    kind == 'save' ? target.skillSaveAdvanceWithStatus(skill) : target.skillCheckAdvanceWithStatus(skill)
  const baseAdvance = isFinite(baseAdvanceRaw) ? baseAdvanceRaw : 0
  const advance = Math.max(-99, Math.min(99, Math.round(baseAdvance + (advOpt ?? 0) - (disOpt ?? 0))))
  const advText = advance > 0 ? `（优势 ${advance} 层）` : advance < 0 ? `（劣势 ${Math.abs(advance)} 层）` : ''
  let ok = false
  let natural = 20
  let total = 20 + bonus
  const dice: number[] = []
  let auto = false

  if (advance >= 99) {
    ok = true
    auto = true
  } else if (advance <= -99) {
    ok = false
    auto = true
    natural = 1
    total = 1 + bonus
  } else {
    const diceCount = Math.min(20, Math.abs(advance) + 1)
    const minRollRaw = Math.floor(Number(target.skillMin.get(skill)) || 0)
    const minRoll = Math.max(1, Math.min(20, minRollRaw))
    let successCount = 0
    if (deps.rollNatural) {
      const b = Math.round(Number(bonus) || 0)
      const nat = deps.rollNatural({
        kind,
        label: `${target.name()} ${skill}${kind == 'save' ? '豁免' : '检定'}`,
        formula: formatBoluoD20Formula(advance, b),
        detail: `DC ${round2(dc)}${advText}，直接填菠萝总值（${1 + b}–${20 + b}）`,
        min: 1 + b,
        max: 20 + b,
        netAdv: advance,
        bonus: b
      })
      const clampedNat = Math.min(20, Math.max(nat, minRoll))
      dice.push(clampedNat)
      const tot = clampedNat + bonus
      natural = clampedNat
      total = tot
      ok = clampedNat == 20 || (clampedNat != 1 && tot >= dc)
    } else {
      for (let i = 0; i < diceCount; i++) {
        const raw = 1 + Math.floor(deps.rng() * 20)
        const nat = Math.min(20, Math.max(raw, minRoll))
        dice.push(nat)
        const tot = nat + bonus
        if (nat == 20 || (nat != 1 && tot >= dc)) successCount += 1
      }
      natural = advance > 0 ? Math.max(...dice) : advance < 0 ? Math.min(...dice) : dice[0]
      total = natural + bonus
      ok = advance > 0 ? successCount > 0 : advance < 0 ? successCount == diceCount : successCount > 0
    }
  }

  deps.rolls.push({
    label: `${kind == 'save' ? '豁免' : '检定'} → ${target.name()}（${skill}）`,
    detail: auto
      ? `自动${ok ? '成功' : '失败'}（${advance >= 99 ? '优势' : '劣势'} ${Math.abs(advance)} 层）`
      : `D20=${dice.join('/')}→${natural} ${bonus >= 0 ? '+' : ''}${bonus} = ${total} / DC ${round2(dc)}${advText} → ${ok ? '通过' : '未通过'}`,
    value: natural
  })
  deps.trace.push(
    `[${kind == 'save' ? '豁免' : '检定'}] ${target.name()} ${skill}：D20(${auto ? '自动' : dice.join('/')}) → ${natural} ${bonus >= 0 ? '+' : ''}${bonus} = ${total} vs DC ${round2(dc)}${advText} → ${ok ? '通过' : '未通过'}`
  )
  return { ok, natural, total, dc, advance, bonus, skill, kind, dice, auto }
}

export function rollDiceExpr(
  expr: string,
  rng: () => number,
  rolls: RollRecord[],
  rollNatural?: (req: Omit<ManualRollRequest, 'index'>) => number
): number {
  const m = /^(\d*)[dD](\d+)([+-]\d+)?$/.exec(expr.replace(/\s+/g, ''))
  if (!m) throw new ScriptError(`无法解析骰子表达式 “${expr}”（示例："2d6+3"）`)
  const count = Math.max(1, Math.min(100, m[1] ? parseInt(m[1], 10) : 1))
  const sides = Math.max(1, Math.min(1000, parseInt(m[2], 10)))
  const mod = m[3] ? parseInt(m[3], 10) : 0
  if (rollNatural) {
    const min = count + mod
    const max = count * sides + mod
    const total = rollNatural({
      kind: 'dice',
      label: `掷骰 ${expr}`,
      formula: `{${expr.replace(/\s+/g, '')}}`,
      detail: `填掷骰总值（${min}–${max}）`,
      min,
      max
    })
    rolls.push({
      label: '掷骰（手动）',
      detail: `${expr} = ${total}`,
      value: total
    })
    return total
  }
  let total = 0
  const parts: number[] = []
  for (let i = 0; i < count; i++) {
    const v = 1 + Math.floor(rng() * sides)
    parts.push(v)
    total += v
  }
  total += mod
  rolls.push({
    label: '掷骰',
    detail: `${expr} = ${parts.join('+')}${mod ? (mod > 0 ? '+' : '') + mod : ''}`,
    value: total
  })
  return total
}
