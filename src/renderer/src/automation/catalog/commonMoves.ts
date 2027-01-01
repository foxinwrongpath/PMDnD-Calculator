/**
 * 官方高频招式包（由 catalog/factory.ts 参数化工厂生成）。
 * 首批覆盖：基础戏法、高频豁免状态攻击、强化/回复、天气与场地、防御反应。
 * 每个招式都是标准 MoveProgram（IR schema 2），天然通过 validateProgram 与无头回归测试。
 */
import type { MoveProgram } from '../ir'
import {
  makeAttackMove,
  makeBuffMove,
  makeEnvMove,
  makeReactionMove,
  makeSaveMove
} from './factory'

export const CATALOG_PROGRAMS: MoveProgram[] = [
  // ── 1. 高频戏法与标准直伤 ──
  makeAttackMove({
    id: 'catalog.tackle',
    name: '撞击',
    description: '一般属性近战戏法，造成 50 威力物理伤害。',
    meta: { ring: 0, power: 50, elemType: '一般', psType: '物理', costPP: 0 }
  }),
  makeAttackMove({
    id: 'catalog.ember',
    name: '火花',
    description: '火属性远程戏法，造成 40 威力特殊伤害。',
    meta: { ring: 0, power: 40, elemType: '火', psType: '特殊', costPP: 0 }
  }),
  makeAttackMove({
    id: 'catalog.water-gun',
    name: '水枪',
    description: '水属性远程戏法，造成 40 威力特殊伤害。',
    meta: { ring: 0, power: 40, elemType: '水', psType: '特殊', costPP: 0 }
  }),
  makeAttackMove({
    id: 'catalog.gust',
    name: '微风',
    description: '飞行属性远程戏法，即使大失败也会命中。',
    meta: { ring: 0, power: 40, elemType: '飞行', psType: '特殊', costPP: 0 },
    noFumble: true
  }),
  makeAttackMove({
    id: 'catalog.bug-buzz-cantrip',
    name: '虫鸣',
    description: '虫属性戏法，即使大失败也会命中。',
    meta: { ring: 0, power: 40, elemType: '虫', psType: '特殊', costPP: 0 },
    noFumble: true
  }),
  makeAttackMove({
    id: 'catalog.razor-leaf',
    name: '飞叶快刀',
    description: '草属性攻击，暴击阈值提高（19–20 暴击）。',
    meta: { ring: 1, power: 55, elemType: '草', psType: '物理', costPP: 30 },
    critThreshold: 19
  }),
  makeAttackMove({
    id: 'catalog.double-edge',
    name: '舍身冲撞',
    description: '高威力撞击，命中后自身承受同一次掷骰的反伤（修正 -4）。',
    meta: { ring: 3, power: 155, elemType: '一般', psType: '物理', costPP: 90 },
    recoil: { amount: 155, type: '一般', modifier: -4 }
  }),
  makeAttackMove({
    id: 'catalog.dragon-claw',
    name: '龙爪',
    description: '龙属性近战攻击，按环位提升威力。',
    meta: { ring: 1, power: 85, elemType: '龙', psType: '物理', costPP: 30 },
    powerByRing: { 2: 110, 3: 135, 4: 150, 5: 165, 6: 175 }
  }),

  // ── 2. 伤害 + 豁免 / 状态 / 击退 ──
  makeSaveMove({
    id: 'catalog.poison-liquid',
    name: '毒液',
    description: '毒属性远程戏法，体质豁免失败施加 2 层中毒。',
    meta: { ring: 0, power: 20, elemType: '毒', psType: '特殊', costPP: 0 },
    save: { skill: '体质', onFailStatus: { name: '中毒', stacks: 2 } }
  }),
  makeSaveMove({
    id: 'catalog.thundershock',
    name: '电击',
    description: '电属性远程戏法，体质豁免失败施加 2 层麻痹。',
    meta: { ring: 0, power: 20, elemType: '电', psType: '特殊', costPP: 0 },
    save: { skill: '体质', onFailStatus: { name: '麻痹', stacks: 2 } }
  }),
  makeSaveMove({
    id: 'catalog.astonish',
    name: '惊吓',
    description: '幽灵属性戏法，感知豁免成功则伤害修正 -2。',
    meta: { ring: 0, power: 50, elemType: '幽灵', psType: '特殊', costPP: 0 },
    save: { skill: '感知', beforeDamage: true, onSuccessModifier: -2 }
  }),
  makeSaveMove({
    id: 'catalog.confusion',
    name: '念力',
    description: '超能力属性戏法，智力豁免成功则伤害修正 -2。',
    meta: { ring: 0, power: 50, elemType: '超能力', psType: '特殊', costPP: 0 },
    save: { skill: '智力', beforeDamage: true, onSuccessModifier: -2 }
  }),
  {
    ...makeSaveMove({
      id: 'catalog.flamethrower',
      name: '喷射火焰',
      description: '火属性直线特殊攻击，体质豁免失败施加灼伤。',
      meta: { ring: 2, power: 90, elemType: '火', psType: '特殊', costPP: 60 },
      powerByRing: { 3: 110, 4: 120, 5: 130, 6: 140 },
      save: { skill: '体质', onFailStatus: { name: '灼伤', stacks: 2 } }
    }),
    aim: { shape: 'line', range: 6, width: 1, side: 'enemy' }
  },
  makeSaveMove({
    id: 'catalog.thunderbolt',
    name: '十万伏特',
    description: '电属性特殊攻击，体质豁免失败施加麻痹。',
    meta: { ring: 2, power: 90, elemType: '电', psType: '特殊', costPP: 60 },
    powerByRing: { 3: 110, 4: 120, 5: 130, 6: 140 },
    save: { skill: '体质', onFailStatus: { name: '麻痹', stacks: 2 } }
  }),
  {
    ...makeSaveMove({
      id: 'catalog.ice-beam',
      name: '冰冻光束',
      description: '冰属性直线特殊攻击，体质豁免失败施加冻伤。',
      meta: { ring: 2, power: 90, elemType: '冰', psType: '特殊', costPP: 60 },
      powerByRing: { 3: 110, 4: 120, 5: 130, 6: 140 },
      save: { skill: '体质', onFailStatus: { name: '冻伤', stacks: 2 } }
    }),
    aim: { shape: 'line', range: 6, width: 1, side: 'enemy' }
  },
  {
    ...makeSaveMove({
      id: 'catalog.earthquake',
      name: '地震',
      description: '地面属性范围攻击（周围 3m 敌方），力量豁免失败击退 1m。',
      meta: { ring: 3, power: 100, elemType: '地面', psType: '物理', costPP: 90 },
      target: { mode: 'inRange', side: 'enemy', range: 3 },
      save: { skill: '力量', beforeDamage: true, onSuccessModifier: -2, push: 1 }
    }),
    aim: { shape: 'circle', range: 3, centered: true, side: 'enemy' }
  },

  // ── 3. 回复与强化（含龙之舞）──
  makeBuffMove({
    id: 'catalog.dragon-dance',
    name: '龙之舞',
    description: '每短休 2 次：物攻 +35，获得 10 轮移动力 +2m 状态，并让下一次攻击获得优势。',
    meta: {
      ring: 2,
      power: 0,
      elemType: '龙',
      psType: '物理',
      costPP: 0,
      maxCharge: 2,
      maxChargeByRing: { '1': 1, '2': 2, '4': 3 },
      chargeAt: '每短休'
    },
    attrMods: [{ stat: '物攻', delta: 35 }],
    statuses: [{ name: '龙舞疾步', stacks: 10 }],
    customStatuses: [
      {
        name: '龙舞疾步',
        accumulate: false,
        stack: 10,
        lossOnTurn: 1,
        lossOnHit: 0,
        lossOnHeal: 0,
        grandMdf: 0,
        onAttackMdf: 0,
        underAttackMdf: 0,
        movMdf: 2
      }
    ],
    vars: [{ key: '下次攻击优势', scope: 'caster', initial: 0, min: 0, max: 1, lifetime: 'encounter' }],
    extraInitCode: 'vars.下次攻击优势 = 1',
    extraHandlers: [
      {
        on: 'onBeforeAttack',
        code: 'if (vars.下次攻击优势 > 0) { vars.下次攻击优势 = 0; attackAdv(1); log("龙之舞：本次攻击获得优势") }'
      }
    ],
    hint: '剧情效果：进行舞蹈表演时，表演检定获得优势；如使用附赠动作请手动扣除。'
  }),
  makeBuffMove({
    id: 'catalog.swords-dance',
    name: '剑舞',
    description: '大幅提升自身物攻能力变化等级（+35）。',
    meta: {
      ring: 2,
      power: 0,
      elemType: '一般',
      psType: '物理',
      costPP: 60,
      maxChargeByRing: { '1': 1, '2': 2, '4': 3 },
      chargeAt: '每短休'
    },
    levelMods: [{ stat: '物攻', delta: 35 }]
  }),
  makeBuffMove({
    id: 'catalog.bulk-up',
    name: '健美',
    description: '提升自身物攻与物防能力变化等级（各 +20）。',
    meta: {
      ring: 1,
      power: 0,
      elemType: '格斗',
      psType: '物理',
      costPP: 30,
      maxChargeByRing: { '1': 1, '2': 2, '4': 3 },
      chargeAt: '每短休'
    },
    levelMods: [
      { stat: '物攻', delta: 20 },
      { stat: '物防', delta: 20 }
    ]
  }),
  makeBuffMove({
    id: 'catalog.iron-defense',
    name: '铁壁',
    description: '大幅提升自身物防能力变化等级（+35）。',
    meta: {
      ring: 2,
      power: 0,
      elemType: '钢',
      psType: '物理',
      costPP: 60,
      maxChargeByRing: { '1': 1, '2': 2, '4': 3 },
      chargeAt: '每短休'
    },
    levelMods: [{ stat: '物防', delta: 35 }]
  }),
  makeBuffMove({
    id: 'catalog.calm-mind',
    name: '冥想',
    description: '提升自身特攻与特防能力变化等级（各 +20）。',
    meta: {
      ring: 1,
      power: 0,
      elemType: '超能力',
      psType: '特殊',
      costPP: 30,
      maxChargeByRing: { '1': 1, '2': 2, '4': 3 },
      chargeAt: '每短休'
    },
    levelMods: [
      { stat: '特攻', delta: 20 },
      { stat: '特防', delta: 20 }
    ]
  }),
  makeBuffMove({
    id: 'catalog.recover',
    name: '自我再生',
    description: '回复自身 HP（按威力公式结算）。',
    meta: { ring: 2, power: 80, elemType: '一般', psType: '特殊', costPP: 60 },
    heal: 80,
    healPower: true
  }),

  // ── 4. 天气与场地 ──
  makeEnvMove({
    id: 'catalog.rain-dance',
    name: '求雨',
    description: '将天气「下雨」设为 5 层（高环增加层数）。',
    meta: {
      ring: 2,
      power: 0,
      elemType: '水',
      psType: '特殊',
      costPP: 60,
      maxChargeByRing: { '1': 1, '2': 2, '4': 3 },
      chargeAt: '每短休'
    },
    envName: '下雨',
    layers: 5,
    layersByRing: { 4: 7, 6: 10 }
  }),
  makeEnvMove({
    id: 'catalog.sandstorm',
    name: '沙暴',
    description: '将天气「沙尘暴」设为 5 层（高环增加层数）。',
    meta: {
      ring: 2,
      power: 0,
      elemType: '岩石',
      psType: '特殊',
      costPP: 60,
      maxChargeByRing: { '1': 1, '2': 2, '4': 3 },
      chargeAt: '每短休'
    },
    envName: '沙尘暴',
    layers: 5,
    layersByRing: { 4: 7, 6: 10 }
  }),
  makeEnvMove({
    id: 'catalog.electric-terrain',
    name: '电气场地',
    description: '将「电气场地」设为 5 层（高环增加层数）。',
    meta: { ring: 2, power: 0, elemType: '电', psType: '特殊', costPP: 60 },
    envName: '电气场地',
    layers: 5,
    layersByRing: { 4: 7, 6: 10 }
  }),

  // ── 5. 反应防御 ──
  makeReactionMove({
    id: 'catalog.protect',
    name: '守住',
    description: '每短休 1 次：开启守势，即将受到攻击时消耗守势并取消本次攻击。',
    meta: {
      ring: 1,
      power: 0,
      elemType: '一般',
      psType: '特殊',
      costPP: 30,
      maxCharge: 1,
      chargeAt: '每短休',
      chargeGroup: 'protect'
    },
    vars: [{ key: '守势', scope: 'caster', initial: 0, min: 0, max: 1, lifetime: 'round' }],
    castCode: 'vars.守势 = 1\nlog(caster.name + " 摆出了守住姿态")',
    reactionEvent: 'onAttacked',
    reactionCode: 'if (vars.守势 > 0) { vars.守势 = 0; preventDamage() }'
  })
]
