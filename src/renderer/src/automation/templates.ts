import { IR_SCHEMA, type Handler, type MoveProgram } from './ir'

export interface MoveTemplate {
  id: string
  name: string
  description: string
  build(): MoveProgram
}

interface TemplateData {
  meta?: MoveProgram['meta']
  params?: MoveProgram['params']
  vars?: MoveProgram['vars']
  target?: MoveProgram['target']
  statuses?: MoveProgram['statuses']
  handlers: Handler[]
}

function template(id: string, name: string, description: string, data: TemplateData): MoveTemplate {
  return {
    id,
    name,
    description,
    build: () => ({
      schema: IR_SCHEMA,
      id: `template.${id}`,
      name,
      description,
      meta: { ring: 1, power: 0, elemType: '无属性', psType: '物理', costPP: 0, ...(data.meta ?? {}) },
      params: data.params ?? [],
      vars: data.vars ?? [],
      target: data.target ?? { mode: 'manual' },
      statuses: data.statuses,
      handlers: data.handlers
    })
  }
}

const SINGLE_DAMAGE = template('single-damage', '单体伤害', '对选中的每个目标造成一次标准伤害（最常用起点）', {
  meta: { ring: 1, power: 60, elemType: '无属性', psType: '物理', costPP: 10 },
  handlers: [
    {
      on: 'cast',
      code: `for (const t of targets) {
  damage(t, power)
}`
    }
  ]
})

const AOE_DAMAGE = template('aoe-damage', '范围伤害', '以施法者棋子为圆心、半径 3m 内的敌人受到伤害（需双方在地图上有棋子）', {
  meta: { ring: 1, power: 50, elemType: '火', psType: '特殊', costPP: 15 },
  params: [{ key: '半径', label: '半径', type: 'number', default: 3 }],
  handlers: [
    {
      on: 'cast',
      code: `for (const t of inCircle(caster.x, caster.y, 半径, 'enemy')) {
  damage(t, power, { type: '火', def: '特防' })
}`
    }
  ]
})

const HEAL = template('heal', '治疗', '对选中的每个目标回复生命；把数值改成公式（如 威力公式）即可按属性缩放', {
  meta: { ring: 1, power: 60, elemType: '无属性', psType: '特殊', costPP: 10 },
  handlers: [
    {
      on: 'cast',
      code: `for (const t of targets) {
  heal(t, power)
}`
    }
  ]
})

const SHIELD = template('shield', '护盾', '给自己获得护盾', {
  meta: { ring: 1, power: 0, elemType: '无属性', psType: '物理', costPP: 10 },
  target: { mode: 'self' },
  handlers: [
    {
      on: 'cast',
      code: `shield(caster, 20)`
    }
  ]
})

const BUFF = template('buff', '增益', '自定义状态「强化」（物攻 +20%）并施加给己方全体', {
  meta: { ring: 1, power: 0, elemType: '无属性', psType: '物理', costPP: 10 },
  target: { mode: 'allAllies' },
  statuses: [
    {
      name: '强化',
      accumulate: true,
      stack: 1,
      lossOnTurn: 0,
      lossOnHit: 0,
      lossOnHeal: 0,
      grandMdf: 0,
      onAttackMdf: 0,
      underAttackMdf: 0,
      attributeMdf: { patk: 20 },
      maxStack: 1
    }
  ],
  handlers: [
    {
      on: 'cast',
      code: `for (const t of targets) {
  status(t, '强化', 1)
}`
    }
  ]
})

const DOT = template('dot', '持续伤害', '伤害并施加自定义状态「剧毒侵蚀」（每回合按状态面板结算持续伤害）', {
  meta: { ring: 1, power: 40, elemType: '毒', psType: '特殊', costPP: 10 },
  statuses: [
    {
      name: '剧毒侵蚀',
      accumulate: true,
      stack: 5,
      lossOnTurn: 0,
      lossOnHit: 0,
      lossOnHeal: 0,
      damageOnTurn: { power: 10, elemType: '毒' },
      grandMdf: 0,
      onAttackMdf: 0,
      underAttackMdf: 0,
      maxStack: 20
    }
  ],
  handlers: [
    {
      on: 'cast',
      code: `for (const t of targets) {
  damage(t, power, { type: '毒', def: '特防' })
  status(t, '剧毒侵蚀', 5)
}`
    }
  ]
})

const DELAY = template('delay', '延迟效果', '延迟 1 个自身回合后对目标造成伤害（由先攻面板「下一位」推进）', {
  meta: { ring: 1, power: 60, elemType: '火', psType: '特殊', costPP: 15 },
  handlers: [
    {
      on: 'cast',
      code: `delay(1, () => {
  for (const t of targets) {
    damage(t, power, { type: '火', def: '特防' })
  }
}, { unit: 'turn' })`
    }
  ]
})

const COUNTER = template('counter', '被动反击', '挂载后作为被动：被敌方攻击时自动反击（不主动施放）', {
  meta: { ring: 1, power: 50, elemType: '无属性', psType: '物理', costPP: 0 },
  target: { mode: 'self' },
  handlers: [
    {
      on: 'onAttacked',
      code: `if (target.code == caster.code && attacker && isEnemy(caster, attacker)) {
  damage(attacker, power)
}`
    },
    {
      on: 'cast',
      code: `log('「被动反击」是被动招式：挂载到角色后，被攻击时自动反击')`
    }
  ]
})

const RING_TIERS = template('ring-tiers', '环位效果', '基础效果 + 高环追加/替换效果（1 环基础；2 环追加灼伤；3 环起替换为更高伤害）', {
  meta: { ring: 1, power: 60, elemType: '火', psType: '特殊', costPP: 15 },
  handlers: [
    {
      on: 'cast',
      code: `for (const t of targets) {
  if (ring >= 3) {
    damage(t, power + 30, { type: '火', def: '特防', upcastBonus: false })
    status(t, '灼伤', 20)
  } else {
    damage(t, power, { type: '火', def: '特防', upcastBonus: false })
    if (ring >= 2) {
      status(t, '灼伤', 10)
    }
  }
}`
    }
  ]
})

export const MOVE_TEMPLATES: MoveTemplate[] = [
  SINGLE_DAMAGE,
  AOE_DAMAGE,
  HEAL,
  SHIELD,
  BUFF,
  DOT,
  DELAY,
  COUNTER,
  RING_TIERS
]

export function findMoveTemplate(id: string): MoveTemplate | null {
  return MOVE_TEMPLATES.find((t) => t.id == id) ?? null
}
