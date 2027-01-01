/**
 * 计算器精简内置招式（开箱即用兜底）：
 * 原 18 个演示招式已全部迁入 PMDnD-Move-Pack/src/packs/examples/（example-moves.pmove-pack.json）供 AI 与作者参考。
 */
import { IR_SCHEMA, type MoveProgram } from './ir'

/** 主手徒手攻击：50 威力无属性物理钝击 */
export const UNARMED_STRIKE: MoveProgram = {
  schema: IR_SCHEMA,
  id: 'builtin.unarmed-strike',
  name: '主手徒手攻击',
  description: '通用近战主手徒手攻击：对选中目标造成 50 威力无属性物理钝击伤害（0 环 / 0 PP）。',
  meta: { ring: 0, power: 50, elemType: '无属性', psType: '物理', costPP: 0 },
  params: [],
  vars: [],
  target: { mode: 'manual' },
  handlers: [
    {
      on: 'cast',
      code: [
        'for (const t of targets) {',
        "  damage(t, 50, { type: '无属性', attack: '物攻', def: '物防', aspect: '钝击' })",
        '}'
      ].join('\n')
    }
  ]
}

/** 标准伤害：最常用的通用直伤模板 */
export const STANDARD_DAMAGE: MoveProgram = {
  schema: IR_SCHEMA,
  id: 'builtin.standard-damage',
  name: '标准伤害',
  description: '对选中目标各造成一次招式基础威力伤害（与手动模式「伤害」步骤等价）。',
  target: { mode: 'manual' },
  params: [],
  vars: [],
  handlers: [
    {
      on: 'cast',
      code: [
        'for (const t of targets) {',
        '  damage(t, power)',
        '}'
      ].join('\n')
    }
  ]
}

export const BUILTIN_PROGRAMS: MoveProgram[] = [UNARMED_STRIKE, STANDARD_DAMAGE]

export function findBuiltinProgram(id: string): MoveProgram | undefined {
  return BUILTIN_PROGRAMS.find((p) => p.id == id)
}
