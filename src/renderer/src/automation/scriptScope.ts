/**
 * 招式脚本的作用域约定（运行时、校验器与编辑器共用同一份定义）：
 * - 处理器代码是一段 JS 函数体，可直接使用顶层内置函数、上下文绑定、参数与自定义函数；
 * - 预留名不能用作参数/变量/函数名，避免与注入绑定冲突。
 */
import type { EventName, MoveProgram } from './ir'
import { SHADOW_NAMES } from './sandbox'

/** 上下文绑定：每次执行处理器/函数时按当前局面注入的只读（生物为动态代理）值 */
export const CONTEXT_BINDINGS = [
  'caster',
  'targets',
  'target',
  'attacker',
  'amount',
  'moveName',
  'statusName',
  'power',
  'moveType',
  'ring',
  'baseRing',
  'upcast',
  'params',
  'vars',
  'env'
] as const

/** 顶层内置函数名（等价于 api 上的同名方法；api 本身也始终可用） */
export const TOP_LEVEL_BUILTINS = [
  'log',
  'warn',
  'hint',
  'damage',
  'heal',
  'shield',
  'status',
  'removeStatus',
  'cleanse',
  'resource',
  'setCooldown',
  'addCooldown',
  'setCharge',
  'addCharge',
  'setType',
  'addType',
  'typeMdfMod',
  'levelMod',
  'levelOf',
  'attrMod',
  'save',
  'check',
  'moveDC',
  'concentrate',
  'endConcentrate',
  'concentrationSave',
  'endTurn',
  'dice',
  'd20',
  'randInt',
  'pick',
  'clamp',
  'getVar',
  'setVar',
  'addVar',
  'push',
  'pull',
  'pathDash',
  'teleportToFree',
  'moveAdjacent',
  'setElevation',
  'elevate',
  'elevation',
  'markOpportunity',
  'clearOpportunity',
  'opportunity',
  'inCircle',
  'inCone',
  'inLine',
  'inRect',
  'distance',
  'angleTo',
  'isAlly',
  'isEnemy',
  'allCreatures',
  'allies',
  'enemies',
  'getCreature',
  'preventDamage',
  'modifyDamage',
  'redirectDamage',
  'hpFloor',
  'hpFirst',
  'attackAdv',
  'attackDis',
  'ignoreDis',
  'delay',
  'remind',
  'moveToken',
  'shiftToken',
  'template',
  'center',
  'maxRing'
] as const

export const RESERVED_BINDINGS: ReadonlySet<string> = new Set<string>([
  'api',
  'ctx',
  ...TOP_LEVEL_BUILTINS,
  ...CONTEXT_BINDINGS,
  ...SHADOW_NAMES,
  'eval',
  'arguments',
  'undefined',
  'NaN',
  'Infinity',
  'Math',
  'JSON'
])

export const EVENT_HINTS: Record<EventName, string> = {
  cast: '施放时。可用 caster、targets（选中的目标数组）、power、ring、upcast、参数与 vars。',
  afterDamage: '每次主伤害结算后。target 为受伤者；damage() 的返回值里有 crit/hit/damage。',
  onHit: '主伤害命中时。target 为被命中者。',
  onCrit: '主伤害暴击时。target 为被暴击者。',
  onMiss: '主伤害未命中时。target 为原目标。',
  onTurnStart: '角色自己的回合开始时（先攻面板「下一位」推进）。caster 为角色。',
  onTurnEnd: '角色自己的回合结束时。',
  onRoundStart: '新一轮开始时（每个角色各触发一次）。',
  onRoundEnd: '一轮结束时（每个角色各触发一次）。',
  onBeforeAttack: '自身即将发起攻击（掷骰前，攻击方视角）：target 为被攻击者、attacker 为自身。可 attackAdv(n) / attackDis(n) / ignoreDis() / modifyDamage(d) / preventDamage。',
  onDealtCrit: '自身造成暴击时（攻击方视角，任意非附伤攻击暴击后触发）：target 为被暴击者、attacker 为自身、amount 为伤害量。',
  onAttacked: '即将被攻击（掷骰前）：target 为被攻击者、attacker 为攻击者。可 preventDamage / attackDis(n) / modifyDamage(d) / redirectDamage(c) / hpFloor(n) / hpFirst。',
  onDamageIncoming: '即将受到伤害（掷骰后扣血前）：target、attacker、amount 为最终伤害。可 preventDamage / modifyDamage(d) / redirectDamage(c) / hpFloor(n) / hpFirst。',
  onDamaged: '受到伤害后：target、attacker、amount。',
  onEnemyCast: '敌方施放招式时：target 为施放者，moveName 为招式名。',
  onEnterReach: '有生物进入 1.5m 触及范围：target 为移动者，ctx.distance 为距离。',
  onLeaveReach: '有生物离开 1.5m 触及范围：target 为移动者，ctx.distance 为距离。',
  onStatusExpire: '目标身上某个状态层数归零：target 为该生物，statusName 为状态名。',
  onDeath: '有生物死亡时：target 为死亡者，attacker 为伤害来源。',
  onRevive: '有生物复活时：target 为复活者，attacker 为来源。'
}

/**
 * 函数参数不可使用的名字：宿主全局/沙箱内部名（AST 检查会拦截同名标识符，无法靠参数遮蔽）。
 * 注意：上下文绑定与内置函数名（如 target、damage）允许作为函数参数遮蔽外层绑定，不在此列。
 */
export const FORBIDDEN_PARAM_NAMES: ReadonlySet<string> = new Set<string>([
  ...SHADOW_NAMES,
  'eval',
  'arguments',
  'undefined',
  'NaN',
  'Infinity'
])

/** 处理器的完整形参名列表（顺序即编译后的传参顺序，首项为 api，其次为这里列出的名字） */
export function scriptArgNames(program: MoveProgram): string[] {
  const params = (program.params ?? []).map((p) => p.key)
  const fns = (program.functions ?? []).map((f) => f.name)
  return ['ctx', ...TOP_LEVEL_BUILTINS, ...CONTEXT_BINDINGS, ...params, ...fns]
}

/** 自定义函数的完整形参名列表（与上下文/内置/招式参数同名的函数参数会遮蔽外层绑定） */
export function fnArgNames(program: MoveProgram, fnParams: string[]): string[] {
  const base = scriptArgNames(program).filter((n) => !fnParams.includes(n))
  return [...base, ...fnParams]
}

export interface BuiltinDoc {
  name: string
  sig: string
  desc: string
}

export interface BuiltinDocGroup {
  title: string
  items: BuiltinDoc[]
}

/** 编辑器「代码参考」与文档共用的内置函数速查 */
export const BUILTIN_DOC_GROUPS: BuiltinDocGroup[] = [
  {
    title: '伤害 / 治疗 / 状态',
    items: [
      {
        name: 'damage',
        sig: 'damage(target, amount, opts?)',
        desc: '攻击/伤害结算；opts：type、def、attack、aspect、mod、adv、dis、modifier、critThreshold、canCrit、noFumble、ignoreMissPenalty、linked、noAttackRoll、shieldRatio、upcastBonus。返回 { damage, crit, hit, natural, rawRoll, rollPct, modifier, effectiveness, shieldAbsorbed, linked }'
      },
      {
        name: 'heal',
        sig: 'heal(target, amount, opts?)',
        desc: '治疗；opts：power（按威力公式）、type、aspect、attack、mod、modifier'
      },
      { name: 'shield', sig: 'shield(target, amount, stack?)', desc: '获得护盾（stack=true 叠加）' },
      { name: 'status', sig: 'status(target, name, stacks?)', desc: '施加状态，返回施加后的层数' },
      { name: 'removeStatus', sig: 'removeStatus(target, name?)', desc: '移除指定状态；name 省略或 "all" 时清除全部' },
      { name: 'cleanse', sig: 'cleanse(target)', desc: '清除目标全部状态' },
      { name: 'resource', sig: 'resource(target, res, delta)', desc: '调整行动资源：action / bonusAction（兼容 bonus）/ reaction / mov / pp / hp' },
      { name: 'setCooldown', sig: 'setCooldown(target, moveName, turns)', desc: '设置目标指定招式的冷却回合数' },
      { name: 'addCooldown', sig: 'addCooldown(target, moveName, delta)', desc: '增减目标指定招式的冷却回合数' },
      { name: 'setCharge', sig: 'setCharge(target, moveName, value)', desc: '设置目标指定招式的剩余使用次数' },
      { name: 'addCharge', sig: 'addCharge(target, moveName, delta)', desc: '增减目标指定招式的剩余使用次数' },
      { name: 'setType', sig: 'setType(target, types)', desc: '临时覆盖目标属性（字符串或字符串数组，如 "水" 或 ["水", "飞行"]）' },
      { name: 'addType', sig: 'addType(target, type)', desc: '临时为目标追加属性' },
      { name: 'typeMdfMod', sig: 'typeMdfMod(target, elem, delta)', desc: '临时调整目标对某属性/性相的抗性修正（负=抗性，正=易伤）' },
      { name: 'levelMod', sig: 'levelMod(target, stat, delta)', desc: '调整能力变化等级（物攻/物防/特攻/特防/速度/HP/PP）' },
      { name: 'levelOf', sig: 'levelOf(target, stat)', desc: '读取能力变化等级' },
      { name: 'attrMod', sig: 'attrMod(target, stat, delta)', desc: '调整固定属性修正（HP/物攻/物防/特攻/特防/速度/PP、命中/闪避/先攻/效应强度或六属性）' }
    ]
  },
  {
    title: '豁免 / 检定 / 专注 / 回合',
    items: [
      { name: 'save', sig: 'save(target, skill, opts?)', desc: '豁免（skill 为六属性或技能名；opts：dc、adv、dis）。返回 { ok, natural, total, dc, advance }，ok=true 表示通过' },
      { name: 'check', sig: 'check(target, skill, opts?)', desc: '属性/技能检定，返回值同 save' },
      { name: 'moveDC', sig: 'moveDC()', desc: '当前招式的豁免 DC（含环境强度）' },
      { name: 'concentrate', sig: 'concentrate(target)', desc: '开始专注' },
      { name: 'endConcentrate', sig: 'endConcentrate(target)', desc: '结束专注' },
      { name: 'concentrationSave', sig: 'concentrationSave(target, damage, dc?)', desc: '专注豁免，失败自动结束专注。返回 { ok, natural, total, dc }' },
      { name: 'endTurn', sig: 'endTurn()', desc: '标记施法者本回合立即结束（由先攻面板「下一位」推进）' },
      { name: 'dice', sig: 'dice("2d6+3")', desc: '确定性掷骰' },
      { name: 'd20', sig: 'd20()', desc: '掷一个 d20（计入掷骰记录）' },
      { name: 'randInt', sig: 'randInt(min, max)', desc: '确定性区间随机整数（含两端）' },
      { name: 'pick', sig: 'pick(list)', desc: '从数组中确定性随机抽取一个元素（空数组返回 undefined）' },
      { name: 'clamp', sig: 'clamp(value, min, max)', desc: '将数值限制在 [min, max] 区间内' },
      { name: 'delay', sig: 'delay(turns, callback | "自定义函数名", opts?)', desc: '延迟效果：可传回调函数或本招式自定义函数名（推荐）。opts：unit("round"|"turn")、label、args、confirm(true=到期等 DM 确认)、description、kind("countdown"|"once")、trigger' },
      { name: 'remind', sig: 'remind(label, description?, opts?)', desc: '向「后续效果 / 计时板」添加一张人工提醒卡片（opts：turns=10、unit="round"|"turn"、targets=目标数组）' }
    ]
  },
  {
    title: '变量 / 日志',
    items: [
      { name: 'getVar', sig: 'getVar(target, key)', desc: '读取声明过的变量（也可直接写 vars.变量名）' },
      { name: 'setVar', sig: 'setVar(target, key, value)', desc: '设置变量' },
      { name: 'addVar', sig: 'addVar(target, key, delta)', desc: '增减变量' },
      { name: 'log', sig: 'log(...parts)', desc: '输出日志（结算后复制到剪贴板）' },
      { name: 'warn', sig: 'warn(text)', desc: '输出警告（推演面板显示）' },
      { name: 'hint', sig: 'hint(text)', desc: '输出人工裁定/剧情提示（以 [提示] 前缀显示在推演面板）' }
    ]
  },
  {
    title: '反应（仅 onAttacked / onDamageIncoming）',
    items: [
      { name: 'preventDamage', sig: 'preventDamage()', desc: '取消本次攻击/伤害' },
      { name: 'attackAdv', sig: 'attackAdv(layers?)', desc: '本次攻击掷骰追加优势层数（onBeforeAttack / onAttacked）' },
      { name: 'attackDis', sig: 'attackDis(layers?)', desc: '本次攻击掷骰追加劣势层数（onBeforeAttack / onAttacked）' },
      { name: 'ignoreDis', sig: 'ignoreDis()', desc: '本次攻击免疫所有劣势，且保留已有优势（onBeforeAttack / onAttacked）' },
      { name: 'modifyDamage', sig: 'modifyDamage(delta)', desc: '增减本次伤害量' },
      { name: 'redirectDamage', sig: 'redirectDamage(target)', desc: '把本次伤害转移给另一个生物' },
      { name: 'hpFloor', sig: 'hpFloor(value)', desc: '本次伤害不会使 HP 低于该值' },
      { name: 'hpFirst', sig: 'hpFirst()', desc: '本次伤害优先扣除 HP（再扣护盾）' }
    ]
  },
  {
    title: '地图 / 位移 / 环境 / 几何',
    items: [
      { name: 'push', sig: 'push(target, distance, dir?, opts?)', desc: '击退；opts.noOpportunity 不招致借机（需开启地图控制）' },
      { name: 'pull', sig: 'pull(target, distance, dir?, opts?)', desc: '拉近（需开启地图控制）' },
      { name: 'pathDash', sig: 'pathDash(target, dir, distance, opts?)', desc: '沿方向冲刺（需开启地图控制）' },
      { name: 'teleportToFree', sig: 'teleportToFree(target, x, y, opts?)', desc: '传送到最近空位（需开启地图控制）' },
      { name: 'moveAdjacent', sig: 'moveAdjacent(target, anchor?, opts?)', desc: '移动到参照生物身旁（默认施法者）' },
      { name: 'setElevation', sig: 'setElevation(target, value)', desc: '设置高度（米）' },
      { name: 'elevate', sig: 'elevate(target, delta)', desc: '增减高度（米）' },
      { name: 'elevation', sig: 'elevation(target)', desc: '读取高度（米）' },
      { name: 'markOpportunity', sig: 'markOpportunity(target)', desc: '标记已进行借机攻击' },
      { name: 'clearOpportunity', sig: 'clearOpportunity(target)', desc: '清除借机攻击标记' },
      { name: 'opportunity', sig: 'opportunity(target)', desc: '读取借机攻击标记' },
      { name: 'inCircle', sig: 'inCircle(cx, cy, r, side?)', desc: '圆形范围内的生物数组（side：enemy / ally / other / any）' },
      { name: 'inCone', sig: 'inCone(x, y, dir, len, angle?, side?)', desc: '锥形范围内的生物数组' },
      { name: 'inLine', sig: 'inLine(x, y, dir, len, width?, side?)', desc: '矩形/线形范围内的生物数组' },
      { name: 'inRect', sig: 'inRect(x1, y1, x2, y2, side?)', desc: '矩形范围内的生物数组' },
      { name: 'distance', sig: 'distance(a, b)', desc: '两生物间距离（米，含高度差）' },
      { name: 'angleTo', sig: 'angleTo(a, b)', desc: '从 a 指向 b 的角度（度，0=东，顺时针）' },
      { name: 'isAlly', sig: 'isAlly(a, b)', desc: '是否友方' },
      { name: 'isEnemy', sig: 'isEnemy(a, b)', desc: '是否敌方' },
      { name: 'allCreatures', sig: 'allCreatures()', desc: '返回场上全部生物代理数组（无需地图控制）' },
      { name: 'allies', sig: 'allies(of?)', desc: '返回指定生物（默认施法者）一侧的全体生物代理（含自身）' },
      { name: 'enemies', sig: 'enemies(of?)', desc: '返回指定生物（默认施法者）的全部敌方生物代理' },
      { name: 'getCreature', sig: 'getCreature(codeOrName)', desc: '按代码或名称查找生物代理，找不到返回 null' },
      { name: 'env', sig: 'env.get(name) / env.set(name, layers) / env.add(name, delta) / env.clear() / env.intensity(elem) / env.list()', desc: '天气/气候/场地/地表层数与元素环境强度' },
      { name: 'moveToken', sig: 'moveToken(code, x, y)', desc: '把棋子移到指定坐标（需开启地图控制）' },
      { name: 'shiftToken', sig: 'shiftToken(code, dx, dy)', desc: '按偏移移动棋子' },
      { name: 'template', sig: 'template(shape, x, y, size, angle?)', desc: '放置范围模板（circle / cone / rectangle）' },
      { name: 'center', sig: 'center(code)', desc: '镜头聚焦到棋子' },
      { name: 'maxRing', sig: 'maxRing()', desc: '施法者的最大环位' }
    ]
  }
]
