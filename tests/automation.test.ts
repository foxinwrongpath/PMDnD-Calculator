import test from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  cleanupUnusedAssets,
  externalizeQuickSaveAssets,
  hydrateQuickSaveAssets,
  writeFileAtomic
} from '../src/main/assetStore'
import { handleHP } from '../src/renderer/src/model/Damage'
import {
  assertSafeScript,
  compileSandboxFunction,
  extractScriptLocation
} from '../src/renderer/src/automation/sandbox'
import { isAllyOf, isEnemyOf, resolveAutoTargets } from '../src/renderer/src/automation/targeting'
import {
  buildDungeonFogPolygons,
  createEmptyDungeon,
  generateDungeon
} from '../src/renderer/src/gameScene/dungeonGenerator'
import {
  buildMaskLookup,
  normalizeBlobMask
} from '../src/renderer/src/gameScene/dungeonTilesetPack'
import {
  buildAimDrawing,
  calcAimAngleDeg,
  findOpportunityLeavingCreatures,
  formatElevationBadge,
  formatEnvSummary,
  splitSegmentAtDistance
} from '../src/renderer/src/gameScene/mapOverlayHelpers'
import { ScriptError } from '../src/renderer/src/automation/values'
import { validateProgram } from '../src/renderer/src/automation/validate'
import { BUILTIN_PROGRAMS } from '../src/renderer/src/automation/presets'
import { MOVE_TEMPLATES } from '../src/renderer/src/automation/templates'
import { IR_SCHEMA, type MoveProgram } from '../src/renderer/src/automation/ir'
import { runProgram, testProgramFunction } from '../src/renderer/src/automation/runtime'
import {
  deleteSharedFunction,
  exportSharedFunctionsJson,
  importSharedFunctionsJson,
  importSharedIntoProgram,
  sharedFunctions,
  upsertSharedFromCustomFn
} from '../src/renderer/src/automation/functionLibrary'
import {
  attachProgramToCreature,
  bindLibraryProgramsToCreature,
  exportMovePackJson,
  findProgramForMove,
  importMovePackJson,
  importProgramJson,
  saveProgram,
  userPrograms
} from '../src/renderer/src/automation/library'
import { CATALOG_PROGRAMS } from '../src/renderer/src/automation/catalog/commonMoves'
import { makeAttackMove } from '../src/renderer/src/automation/catalog/factory'
import {
  claimTurnEnd,
  claimTurnStart,
  createTurnLedger,
  nextAliveGroupIndex,
  resetTurnLedger,
  turnGroupKey
} from '../src/renderer/src/automation/turnLedger'
import { defaultStatusDef, isBuiltinStatusName, registerProgramStatuses } from '../src/renderer/src/automation/customStatus'
import {
  addManualPendingNote,
  cancelPendingEffect,
  cleanupEncounterVars,
  extendPendingEffect,
  settleCreatureNewRound,
  updatePendingEffect
} from '../src/renderer/src/automation/triggers'
import { formatPlanReport } from '../src/renderer/src/automation/plan'
import { resolveEnvState, getEnvLayers, writeEnvState } from '../src/renderer/src/automation/runtimeEnv'
import { parseCustomMoveOrigins } from '../src/renderer/src/model/CardReader'
import { useMapCasting } from '../src/renderer/src/gameScene/useMapCasting'
import Creatures from '../src/renderer/src/model/Creature'
import * as xlsx from 'xlsx'
import { autoMemory } from '../src/renderer/src/model/GlobalMemory'
import { Creature } from '../src/renderer/src/model/Creature'
import {
  Ability,
  Attribute,
  BattleAbility,
  ElemType,
  Move,
  Profile,
  Race,
  SizeAbility,
  Skill
} from '../src/renderer/src/model/DataType'
import { ResistManager, StatusManager } from '../src/renderer/src/model/StatusManager'
import { EnvMemory, type PendingEffectRecord } from '../src/renderer/src/model/GlobalMemory'

function makeTestCreature(code: string, name: string, faction: string): Creature {
  const profile = new Profile(name, code, '宝可梦', '', '', '')
  const zeroAttr = () => new Attribute(0, 0, 0, 0, 0, 0, 0)
  const zeroAbility = () => new Ability(0, 0, 0, 0, 0, 0)
  const zeroBattle = () => new BattleAbility(0, 0, 0, 0, 0, 0, 0, 0)
  const zeroElem = () => new ElemType()
  const c = new Creature(
    profile,
    [],
    new Attribute(100, 50, 50, 50, 50, 50, 50),
    zeroAttr(),
    zeroAttr(),
    zeroAttr(),
    new Ability(10, 10, 10, 10, 10, 10),
    zeroAbility(),
    zeroAbility(),
    zeroAbility(),
    zeroBattle(),
    zeroBattle(),
    zeroBattle(),
    zeroBattle(),
    new SizeAbility(1, 9, 0, 0, 0, 0),
    new Skill([]),
    new Skill([]),
    new Skill([]),
    new Skill([]),
    new Skill([]),
    new Skill([]),
    zeroElem(),
    zeroElem(),
    zeroElem(),
    zeroElem(),
    zeroElem(),
    zeroElem(),
    zeroElem(),
    zeroElem(),
    zeroElem(),
    zeroElem(),
    zeroElem(),
    zeroElem(),
    1,
    1,
    faction,
    100,
    0,
    50,
    1,
    1,
    1,
    'standard',
    [],
    new StatusManager([]),
    new ResistManager([]),
    0
  )
  return c
}

test('sandbox: 注释与字符串中的关键字不会误报', () => {
  assert.doesNotThrow(() => {
    assertSafeScript(`
      // 这里提到 window Date parent history self frames
      /* constructor prototype __proto__ */
      const msg = "parent history Date self frames"
      const tpl = \`Date: \${1 + 2}\`
      const re = /window|fetch/
      log(msg, tpl, re)
    `)
  })
})

test('sandbox: 真实访问受限全局与模板插值表达式会被拦截', () => {
  assert.throws(() => assertSafeScript('window.alert(1)'), /受限内容/)
  assert.throws(() => assertSafeScript('fetch("https://example.com")'), /受限内容/)
  assert.throws(() => assertSafeScript('Math.random()'), /受限内容/)
  assert.throws(() => assertSafeScript('const x = `${eval("1")}`'), /受限内容/)
  assert.throws(() => assertSafeScript('__loopGuard()'), /受限内容/)
})

test('sandbox: 死循环会被步数守卫拦截而非卡死', () => {
  const whileFn = compileSandboxFunction('while (true) {}', [])
  assert.throws(() => whileFn({}), /死循环/)

  const forFn = compileSandboxFunction('for (;;) {}', [])
  assert.throws(() => forFn({}), /死循环/)

  const doFn = compileSandboxFunction('do {} while (true)', [])
  assert.throws(() => doFn({}), /死循环/)

  // 正常循环不受影响
  const sumFn = compileSandboxFunction('let s = 0; for (let i = 1; i <= 10; i++) { s += i } return s', [])
  assert.equal(sumFn({}), 55)
})

test('validate: 所有内置示例与模板招式均通过校验', () => {
  for (const p of BUILTIN_PROGRAMS) {
    const errors = validateProgram(p)
    assert.deepEqual(errors, [], `内置招式 ${p.id} (${p.name}) 校验失败: ${errors.join('; ')}`)
  }
  for (const tpl of MOVE_TEMPLATES) {
    const p = tpl.build()
    const errors = validateProgram(p)
    assert.deepEqual(errors, [], `模板 ${tpl.id} (${tpl.name}) 校验失败: ${errors.join('; ')}`)
  }
})

test('testProgramFunction: 克隆世界隔离，不改动真实角色', () => {
  const caster = makeTestCreature('A', '皮卡丘', '玩家')
  const target = makeTestCreature('B', '小火龙', '敌方')
  caster.currentHP = 50
  const beforeCasterHP = caster.currentHP
  const beforeTargetHP = target.currentHP
  const beforeTargetStatus = target.status.stackOfStatus('灼伤')

  const program: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.isolation',
    name: '隔离测试',
    params: [],
    vars: [],
    target: { mode: 'manual' },
    handlers: [],
    functions: [
      {
        name: '伤敌并回血',
        params: ['t'],
        code: 'status(t, "灼伤", 2); heal(caster, 20); return t.status("灼伤")'
      }
    ]
  }

  const res = testProgramFunction(program, '伤敌并回血', [{ creature: 'B' }], [caster, target], 'A')
  assert.equal(res.ok, true)
  assert.equal(res.value, 2)
  assert.ok((res.diffs?.length ?? 0) > 0, '应记录推演产生的 Diff')
  assert.equal(caster.currentHP, beforeCasterHP, '真实施法者 HP 不应被修改')
  assert.equal(target.currentHP, beforeTargetHP, '真实目标 HP 不应被修改')
  assert.equal(target.status.stackOfStatus('灼伤'), beforeTargetStatus, '真实目标状态不应被修改')
})

test('自定义函数: 支持省略可选参数与传入多余参数', () => {
  const caster = makeTestCreature('A', '皮卡丘', '玩家')
  const program: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.optional-args',
    name: '可选参数测试',
    params: [],
    vars: [],
    target: { mode: 'manual' },
    handlers: [
      {
        on: 'cast',
        code: 'log(加成(10)); log(加成(10, 5)); log(加成(10, 5, 999))'
      }
    ],
    functions: [
      {
        name: '加成',
        params: ['base', 'bonus'],
        code: 'const b = bonus === undefined ? 2 : bonus; return base + b'
      }
    ]
  }
  assert.deepEqual(validateProgram(program), [])
  const res = runProgram({
    program,
    world: { creatures: [caster], battleVars: {}, moveVars: {}, tokens: [], env: new EnvMemory() },
    casterCode: 'A',
    targetCodes: [],
    params: {},
    moveName: '可选参数测试',
    powerIdx: 0,
    moveKey: 'A::可选参数测试',
    seed: 42,
    mapControl: false
  })
  assert.equal(res.ok, true, res.error)
  assert.deepEqual(res.logs, ['12', '15', '15'])
})

test('vars: 支持 number / boolean / string 类型', () => {
  const caster = makeTestCreature('A', '皮卡丘', '玩家')
  const program: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.typed-vars',
    name: '变量类型测试',
    params: [],
    vars: [
      { key: '计数', scope: 'caster', initial: 1, lifetime: 'encounter' },
      { key: '蓄力中', scope: 'caster', initial: false, lifetime: 'encounter' },
      { key: '形态', scope: 'battle', initial: '普通', lifetime: 'encounter' }
    ],
    target: { mode: 'manual' },
    handlers: [
      {
        on: 'cast',
        code: `
          vars.计数 += 2
          vars.蓄力中 = true
          vars.形态 = '雷神'
          log(typeof vars.计数, vars.计数, typeof vars.蓄力中, vars.蓄力中, typeof vars.形态, vars.形态)
        `
      }
    ]
  }
  assert.deepEqual(validateProgram(program), [])
  const battleVars: Record<string, number | boolean | string> = {}
  const res = runProgram({
    program,
    world: { creatures: [caster], battleVars, moveVars: {}, tokens: [], env: new EnvMemory() },
    casterCode: 'A',
    targetCodes: [],
    params: {},
    moveName: '变量类型测试',
    powerIdx: 0,
    moveKey: 'A::变量类型测试',
    seed: 42,
    mapControl: false
  })
  assert.equal(res.ok, true, res.error)
  assert.equal(caster.vars['计数'], 3)
  assert.equal(caster.vars['蓄力中'], true)
  assert.equal(battleVars['形态'], '雷神')
})

test('delay: 支持直接传入自定义函数名与参数', () => {
  const caster = makeTestCreature('A', '皮卡丘', '玩家')
  const program: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.named-delay',
    name: '延迟函数测试',
    params: [],
    vars: [],
    target: { mode: 'manual' },
    handlers: [
      {
        on: 'cast',
        code: 'delay(2, "后置结算", { label: "预知未来", args: [12, "超能"] })'
      }
    ],
    functions: [
      {
        name: '后置结算',
        params: ['bonus', 'elem'],
        code: 'log(elem + ":" + bonus)'
      }
    ]
  }
  const pendingEffects: PendingEffectRecord[] = []
  const castRes = runProgram({
    program,
    world: {
      creatures: [caster],
      battleVars: {},
      moveVars: {},
      tokens: [],
      env: new EnvMemory(),
      pendingEffects
    },
    casterCode: 'A',
    targetCodes: [],
    params: {},
    moveName: '延迟函数测试',
    powerIdx: 0,
    moveKey: 'A::延迟函数测试',
    seed: 7,
    mapControl: false
  })
  assert.equal(castRes.ok, true, castRes.error)
  assert.equal(pendingEffects.length, 1)
  assert.equal(pendingEffects[0].fnName, '后置结算')
  assert.deepEqual(pendingEffects[0].fnArgs, [12, '超能'])

  const trigRes = runProgram({
    program,
    world: { creatures: [caster], battleVars: {}, moveVars: {}, tokens: [], env: new EnvMemory() },
    casterCode: 'A',
    targetCodes: [],
    params: {},
    moveName: '延迟函数测试',
    powerIdx: 0,
    moveKey: 'A::延迟函数测试',
    seed: 8,
    mapControl: false,
    pendingFnName: pendingEffects[0].fnName,
    pendingFnArgs: pendingEffects[0].fnArgs,
    pendingLabel: pendingEffects[0].label
  })
  assert.equal(trigRes.ok, true, trigRes.error)
  assert.deepEqual(trigRes.logs, ['超能:12'])
})

test('functionLibrary: 共享函数校验、保存、引入与 JSON 导入导出', () => {
  sharedFunctions.value = []
  const saved = upsertSharedFromCustomFn(
    { name: '生命比例', params: ['t'], code: 'return t.hp / Math.max(1, t.maxHp)' },
    '返回 0~1 的生命比例'
  )
  assert.equal(saved.ok, true)
  assert.equal(saved.updated, false)
  assert.equal(sharedFunctions.value.length, 1)

  // 同名更新
  const updated = upsertSharedFromCustomFn({
    name: '生命比例',
    params: ['t'],
    code: 'return Math.round((t.hp / Math.max(1, t.maxHp)) * 100)'
  })
  assert.equal(updated.ok, true)
  assert.equal(updated.updated, true)
  assert.equal(sharedFunctions.value.length, 1)

  // 禁止与内置函数重名
  const bad = upsertSharedFromCustomFn({ name: 'damage', params: [], code: 'return 1' })
  assert.equal(bad.ok, false)

  // 引入到招式程序（内联副本）
  const program: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.import-shared',
    name: '引入测试',
    params: [],
    vars: [],
    target: { mode: 'manual' },
    handlers: []
  }
  assert.equal(importSharedIntoProgram(program, sharedFunctions.value[0]), 'added')
  assert.equal(importSharedIntoProgram(program, sharedFunctions.value[0]), 'updated')
  assert.equal(program.functions?.length, 1)

  // JSON 导出/导入
  const json = exportSharedFunctionsJson()
  deleteSharedFunction(sharedFunctions.value[0].id)
  assert.equal(sharedFunctions.value.length, 0)
  const imported = importSharedFunctionsJson(json)
  assert.equal(imported.ok, true)
  assert.equal(imported.added, 1)
  assert.equal(sharedFunctions.value.length, 1)
})

test('sandbox: 静态拦截与运行时报错能精确定位行列号', () => {
  try {
    assertSafeScript('const a = 1\nconst b = 2\nwindow.alert(1)')
    assert.fail('应抛出 ScriptError')
  } catch (e) {
    assert.ok(e instanceof ScriptError)
    assert.equal(e.line, 3)
    assert.equal(e.col, 1)
  }

  const fn = compileSandboxFunction('const x = 1\nconst y = 2\nreturn unknownVar', [])
  try {
    fn({})
    assert.fail('应抛出运行时错误')
  } catch (e) {
    const loc = extractScriptLocation(e)
    assert.ok(loc, '应能提取行列号')
    assert.equal(loc.line, 3)
  }
})

test('targeting: 阵营判定与自动目标规则（含范围回退）', () => {
  const player = makeTestCreature('P', '皮卡丘', '玩家')
  const ally = makeTestCreature('F', '妙蛙种子', '友方')
  const enemy = makeTestCreature('E', '小火龙', '敌方')

  assert.equal(isAllyOf(player, ally), true)
  assert.equal(isEnemyOf(player, enemy), true)
  assert.equal(isEnemyOf(player, ally), false)

  const enemies = resolveAutoTargets({ mode: 'allEnemies' }, player, [player, ally, enemy], [], false)
  assert.deepEqual(enemies?.codes, ['E'])

  const allies = resolveAutoTargets({ mode: 'allAllies' }, player, [player, ally, enemy], [], false)
  assert.deepEqual(allies?.codes, ['P', 'F'])

  const inRangeFallback = resolveAutoTargets(
    { mode: 'inRange', side: 'enemy', range: 3 },
    player,
    [player, ally, enemy],
    [],
    false
  )
  assert.deepEqual(inRangeFallback?.codes, ['E'])
  assert.ok(inRangeFallback?.note.includes('未开启地图控制'))
})

test('presets: 全部内置示例招式均可无错执行（headless 回归）', () => {
  for (const preset of BUILTIN_PROGRAMS) {
    const caster = makeTestCreature('A', '施法者', '玩家')
    const ally = makeTestCreature('F', '友军', '友方')
    const target = makeTestCreature('B', '目标', '敌方')
    caster.currentHP = 80
    target.currentHP = 100
    const res = runProgram({
      program: preset,
      world: {
        creatures: [caster, ally, target],
        battleVars: {},
        moveVars: {},
        tokens: [
          { code: 'A', x: 0, y: 0, elevation: 0 },
          { code: 'F', x: 1, y: 0, elevation: 0 },
          { code: 'B', x: 2, y: 0, elevation: 0 }
        ],
        drawings: [],
        env: new EnvMemory(),
        pendingEffects: []
      },
      casterCode: 'A',
      targetCodes: ['B'],
      params: Object.fromEntries((preset.params ?? []).map((p) => [p.key, p.default])),
      moveName: preset.name,
      powerIdx: 0,
      powerOverride: { power: preset.meta?.power ?? 50, elemType: preset.meta?.elemType ?? '火', psType: preset.meta?.psType ?? '特殊' },
      moveKey: `A::${preset.name}`,
      seed: 12345,
      mapControl: true,
      ring: preset.meta?.ring ?? 1,
      baseRing: preset.meta?.ring ?? 1
    })
    assert.equal(res.ok, true, `内置招式 ${preset.id} (${preset.name}) 执行失败: ${res.error}`)
  }
})

test('sandbox (acorn AST): 属性名不误报，绕过写法与无大括号死循环被拦截', () => {
  // 普通属性名与对象键不误报
  assert.doesNotThrow(() => {
    assertSafeScript('const o = { parent: 1, Date: 2 }; return o.parent + o.Date')
  })

  // 计算属性绕过拦截
  assert.throws(() => assertSafeScript('const x = {}; return x["constructor"]'), /受限内容/)
  assert.throws(() => assertSafeScript('const x = {}; return x["__proto__"]'), /受限内容/)
  assert.throws(() => assertSafeScript('return Math["random"]()'), /受限内容/)
  assert.throws(() => assertSafeScript('return new Function("return 1")'), /受限内容/)
  assert.throws(() => assertSafeScript('return import.meta'), /受限内容|import\.meta/)

  // 无大括号单句死循环也会被 AST 守卫拦截
  const bracelessWhile = compileSandboxFunction('let i = 0; while (true) i++', [])
  assert.throws(() => bracelessWhile({}), /死循环/)
  const bracelessFor = compileSandboxFunction('let i = 0; for (;;) i++', [])
  assert.throws(() => bracelessFor({}), /死循环/)
})

test('delay: 参数序列化校验与生物引用归一化/还原', () => {
  const caster = makeTestCreature('A', '皮卡丘', '玩家')
  const target = makeTestCreature('B', '小火龙', '敌方')

  const program: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.delay-ref',
    name: '延迟引用测试',
    params: [],
    vars: [],
    target: { mode: 'manual' },
    handlers: [
      {
        on: 'cast',
        code: 'delay(1, "延迟打击", { args: [targets[0], 15] })'
      }
    ],
    functions: [
      {
        name: '延迟打击',
        params: ['t', 'bonus'],
        code: 'log(t.name + ":" + bonus)'
      }
    ]
  }
  const pendingEffects: PendingEffectRecord[] = []
  const castRes = runProgram({
    program,
    world: {
      creatures: [caster, target],
      battleVars: {},
      moveVars: {},
      tokens: [],
      env: new EnvMemory(),
      pendingEffects
    },
    casterCode: 'A',
    targetCodes: ['B'],
    params: {},
    moveName: '延迟引用测试',
    powerIdx: 0,
    moveKey: 'A::延迟引用测试',
    seed: 11,
    mapControl: false
  })
  assert.equal(castRes.ok, true, castRes.error)
  assert.deepEqual(pendingEffects[0].fnArgs, [{ __kind: 'creature', code: 'B' }, 15])

  // 到期触发时自动还原为场上实时生物代理
  target.profile.name = '喷火龙'
  const trigRes = runProgram({
    program,
    world: { creatures: [caster, target], battleVars: {}, moveVars: {}, tokens: [], env: new EnvMemory() },
    casterCode: 'A',
    targetCodes: [],
    params: {},
    moveName: '延迟引用测试',
    powerIdx: 0,
    moveKey: 'A::延迟引用测试',
    seed: 12,
    mapControl: false,
    pendingFnName: pendingEffects[0].fnName,
    pendingFnArgs: pendingEffects[0].fnArgs
  })
  assert.equal(trigRes.ok, true, trigRes.error)
  assert.deepEqual(trigRes.logs, ['喷火龙:15'])

  // 禁止传入不可序列化的函数
  const badProgram: MoveProgram = {
    ...program,
    id: 'test.delay-bad',
    handlers: [{ on: 'cast', code: 'delay(1, "延迟打击", { args: [() => {}] })' }]
  }
  const badRes = runProgram({
    program: badProgram,
    world: {
      creatures: [caster, target],
      battleVars: {},
      moveVars: {},
      tokens: [],
      env: new EnvMemory(),
      pendingEffects: []
    },
    casterCode: 'A',
    targetCodes: ['B'],
    params: {},
    moveName: '延迟引用测试',
    powerIdx: 0,
    moveKey: 'A::延迟引用测试',
    seed: 13,
    mapControl: false
  })
  assert.equal(badRes.ok, false)
  assert.match(badRes.error ?? '', /不能包含函数/)
})

test('attrMod & MoveMeta: 固定战斗属性修正与短休/长休次数挂载', () => {
  const caster = makeTestCreature('A', '快龙', '玩家')
  const program: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.dragon-dance',
    name: '龙之舞',
    meta: {
      ring: 2,
      power: 0,
      elemType: '龙',
      psType: '特殊',
      costPP: 0,
      maxCharge: 2,
      chargeAt: '每短休'
    },
    params: [],
    vars: [],
    target: { mode: 'self' },
    handlers: [
      {
        on: 'cast',
        code: `
          attrMod(caster, '物攻', 35)
          attrMod(caster, '速度', 10)
        `
      }
    ]
  }
  const mounted = attachProgramToCreature(program, caster)
  assert.equal(mounted.ok, true, mounted.message)
  const move = caster.getMove('龙之舞')
  assert.ok(move)
  assert.equal(move.maxCharge, 2)
  assert.equal(move.charge, 2)
  assert.equal(move.chargeAt, '每短休')

  const res = runProgram({
    program,
    world: { creatures: [caster], battleVars: {}, moveVars: {}, tokens: [], env: new EnvMemory() },
    casterCode: 'A',
    targetCodes: ['A'],
    params: {},
    moveName: '龙之舞',
    powerIdx: 0,
    moveKey: 'A::龙之舞',
    seed: 1,
    mapControl: false
  })
  assert.equal(res.ok, true, res.error)
  assert.equal(caster.attributeDChange.patk, 35)
  assert.equal(caster.attributeDChange.spd, 10)
  // 施放后自动扣除 1 次使用次数
  assert.equal(move.charge, 1)
})

test('naming: resource bonusAction/bonus 兼容与生物代理别名一致', () => {
  const caster = makeTestCreature('A', '快龙', '玩家')
  caster.currentBonusAction = 1
  const program: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.naming',
    name: '命名兼容测试',
    params: [],
    vars: [],
    target: { mode: 'self' },
    handlers: [
      {
        on: 'cast',
        code: `
          resource(caster, 'bonusAction', -1)
          log('afterDrop:' + caster.currentBonusAction)
          resource(caster, 'bonus', 1)
          log('afterAdd:' + caster.currentBonusAction)
          log('maxMatch:' + (caster.maxHP === caster.maxHp))
          log('ppMatch:' + (caster.pp === caster.currentPP))
          log('hpMatch:' + (caster.hp === caster.currentHP))
        `
      }
    ]
  }
  const res = runProgram({
    program,
    world: { creatures: [caster], battleVars: {}, moveVars: {}, tokens: [], env: new EnvMemory() },
    casterCode: 'A',
    targetCodes: ['A'],
    params: {},
    moveName: '命名兼容测试',
    powerIdx: 0,
    moveKey: 'A::命名兼容测试',
    seed: 1,
    mapControl: false
  })
  assert.equal(res.ok, true, res.error)
  assert.deepEqual(res.logs, [
    'afterDrop:0',
    'afterAdd:1',
    'maxMatch:true',
    'ppMatch:true',
    'hpMatch:true'
  ])
})

test('batch1: 生物只读扩展、全局查询、env.list、确定性随机与 hint', () => {
  const caster = makeTestCreature('A', '喷火龙', '玩家')
  const ally = makeTestCreature('F', '妙蛙种子', '友方')
  const enemy = makeTestCreature('E', '水箭龟', '敌方')
  caster.typeRace.value[11] = 1 // 火
  caster.concentrating = true
  enemy.currentHP = 0

  const env = new EnvMemory()
  env.setWeather('大晴天', 3)

  const program: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.batch1',
    name: '第一批测试',
    params: [],
    vars: [],
    target: { mode: 'self' },
    handlers: [
      {
        on: 'cast',
        code: `
          log('hasFire:' + caster.hasType('火'))
          log('types:' + caster.types.join(','))
          log('conc:' + caster.concentrating)
          log('deadE:' + getCreature('E').dead)
          status(getCreature('E'), '灼伤', 2)
          log('burnE:' + getCreature('E').statuses.map(s => s.name + s.stacks).join(','))
          log('all:' + allCreatures().length)
          log('allies:' + allies().map(c => c.code).join(','))
          log('enemies:' + enemies().map(c => c.code).join(','))
          log('envCount:' + env.list().length)
          const r = randInt(2, 5)
          log('randOk:' + (r >= 2 && r <= 5))
          log('pick:' + pick(['甲']))
          log('clamp:' + clamp(120, 0, 100))
          hint('舞蹈表演检定具有优势')
        `
      }
    ]
  }
  const res = runProgram({
    program,
    world: { creatures: [caster, ally, enemy], battleVars: {}, moveVars: {}, tokens: [], env },
    casterCode: 'A',
    targetCodes: ['A'],
    params: {},
    moveName: '第一批测试',
    powerIdx: 0,
    moveKey: 'A::第一批测试',
    seed: 99,
    mapControl: false
  })
  assert.equal(res.ok, true, res.error)
  assert.deepEqual(res.logs, [
    'hasFire:true',
    'types:火',
    'conc:true',
    'deadE:true',
    'burnE:灼伤2',
    'all:3',
    'allies:A,F',
    'enemies:E',
    'envCount:1',
    'randOk:true',
    'pick:甲',
    'clamp:100'
  ])
  assert.ok(res.warnings.some((w) => w.includes('[提示] 舞蹈表演检定具有优势')))
})

test('batch2: damage 返回 effectiveness/shieldAbsorbed，冷却/次数与属性/抗性修改', () => {
  const caster = makeTestCreature('A', '快龙', '玩家')
  const target = makeTestCreature('B', '喷火龙', '敌方')
  caster.battleLv = () => 50
  target.tempHP = 15
  target.typeMdfRace.value[11] = 1 // 火易伤 +1

  const otherProgram: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.batch2-other',
    name: '副招式',
    meta: { ring: 1, power: 20, elemType: '一般', psType: '物理', maxCharge: 3, cooldown: 2 },
    params: [],
    vars: [],
    target: { mode: 'manual' },
    handlers: []
  }

  const program: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.batch2',
    name: '第二批测试',
    meta: { ring: 1, power: 40, elemType: '火', psType: '物理' },
    params: [],
    vars: [],
    target: { mode: 'manual' },
    handlers: [
      {
        on: 'cast',
        code: `
          const res = damage(targets[0], 2000, { type: '火', noAttackRoll: true })
          log('eff:' + res.effectiveness)
          log('shieldAbs:' + (res.shieldAbsorbed > 0))
          setCooldown(caster, '副招式', 4)
          addCooldown(caster, '副招式', -1)
          setCharge(caster, '副招式', 2)
          addCharge(caster, '副招式', -1)
          setType(targets[0], ['水', '龙'])
          addType(targets[0], '飞行')
          log('types:' + targets[0].types.join(','))
          typeMdfMod(targets[0], '电', 2)
          log('mdfElec:' + targets[0].typeMdf('电'))
        `
      }
    ]
  }
  assert.equal(attachProgramToCreature(otherProgram, caster).ok, true)
  const mounted = attachProgramToCreature(program, caster)
  assert.equal(mounted.ok, true, mounted.message)
  const otherMove = caster.getMove('副招式')!

  const res = runProgram({
    program,
    world: { creatures: [caster, target], battleVars: {}, moveVars: {}, tokens: [], env: new EnvMemory() },
    casterCode: 'A',
    targetCodes: ['B'],
    params: {},
    moveName: '第二批测试',
    powerIdx: 0,
    moveKey: 'A::第二批测试',
    seed: 7,
    mapControl: false
  })
  assert.equal(res.ok, true, res.error)
  assert.equal(otherMove.cooldownLeft, 3)
  assert.equal(otherMove.charge, 1)
  assert.equal(res.logs[0], 'eff:1')
  assert.equal(res.logs[1], 'shieldAbs:true')
  assert.equal(res.logs[2], 'types:飞行,水,龙')
  assert.equal(res.logs[3], 'mdfElec:2')
})

test('batch3: 攻击方反应钩子 onBeforeAttack(attackAdv) 与 onDealtCrit', () => {
  const caster = makeTestCreature('A', '快龙', '玩家')
  const enemy = makeTestCreature('B', '木守宫', '敌方')
  caster.battleLv = () => 50

  // 挂载被动招式「龙舞余韵」：下次攻击获得优势 1 层，第一次暴击后记录标记
  const passive: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.dragon-dance-passive',
    name: '龙舞余韵',
    params: [],
    vars: [
      { key: '下次优势', scope: 'caster', initial: 1, lifetime: 'encounter' },
      { key: '已暴击加速', scope: 'caster', initial: false, lifetime: 'encounter' }
    ],
    target: { mode: 'self' },
    handlers: [
      {
        on: 'onBeforeAttack',
        code: `
          if (vars.下次优势 > 0) {
            vars.下次优势 -= 1
            attackAdv(1)
            log('advUsed')
          }
        `
      },
      {
        on: 'onDealtCrit',
        code: `
          if (!vars.已暴击加速) {
            vars.已暴击加速 = true
            log('critDash')
          }
        `
      }
    ]
  }
  assert.equal(attachProgramToCreature(passive, caster).ok, true)

  const attack: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.claw-strike',
    name: '龙爪',
    params: [],
    vars: [],
    target: { mode: 'manual' },
    handlers: [
      {
        on: 'cast',
        code: 'damage(targets[0], 50, { critThreshold: 1 })' // 必然暴击以验证 onDealtCrit
      }
    ]
  }

  const res = runProgram({
    program: attack,
    world: { creatures: [caster, enemy], battleVars: {}, moveVars: {}, tokens: [], env: new EnvMemory() },
    casterCode: 'A',
    targetCodes: ['B'],
    params: {},
    moveName: '龙爪',
    powerIdx: 0,
    moveKey: 'A::龙爪',
    seed: 42,
    mapControl: false
  })
  assert.equal(res.ok, true, res.error)
  assert.equal(caster.vars['下次优势'], 0)
  assert.equal(caster.vars['已暴击加速'], true)
  assert.ok(res.trace.some((t) => t.includes('优势 1 层')))
})

test('library: findProgramForMove 支持通过 originName 匹配改名招式', () => {
  const renamed = { name: '炽天龙舞', originName: '标准伤害' }
  const found = findProgramForMove(renamed)
  assert.ok(found, '应能通过招式原名匹配到内置招式')
  assert.equal(found.name, '标准伤害')
  assert.equal(findProgramForMove({ name: '完全不存在的招式' }), undefined)
})

test('catalog: 内置主手徒手攻击通过校验并可执行，导入角色自动绑定（含原名回退）', () => {
  assert.ok(Array.isArray(CATALOG_PROGRAMS))
  const unarmed = BUILTIN_PROGRAMS.find((p) => p.name === '主手徒手攻击')
  assert.ok(unarmed, '应内置「主手徒手攻击」')
  assert.equal(unarmed.meta?.power, 50)
  assert.equal(unarmed.meta?.elemType, '无属性')
  assert.equal(unarmed.meta?.psType, '物理')

  const caster = makeTestCreature('A', '快龙', '玩家')
  const enemy = makeTestCreature('B', '木守宫', '敌方')
  caster.battleLv = () => 50
  const res = runProgram({
    program: unarmed,
    world: {
      creatures: [caster, enemy],
      battleVars: {},
      moveVars: {},
      tokens: [
        { code: 'A', x: 0, y: 0, elevation: 0 },
        { code: 'B', x: 2, y: 0, elevation: 0 }
      ],
      env: new EnvMemory(),
      pendingEffects: []
    },
    casterCode: 'A',
    targetCodes: ['B'],
    params: {},
    moveName: unarmed.name,
    powerIdx: 0,
    moveKey: `A::${unarmed.name}`,
    seed: 42,
    mapControl: true,
    ring: 0,
    baseRing: 0
  })
  assert.equal(res.ok, true, `主手徒手攻击执行失败: ${res.error}`)

  // 导入角色卡后自动绑定（按名 + 按 originName）
  const c = makeTestCreature('C', '喷火龙', '玩家')
  c.moves.push(
    { name: '主手徒手攻击', inMemory: '是' } as unknown as (typeof c.moves)[number],
    { name: '重拳', originName: '标准伤害', inMemory: '是' } as unknown as (typeof c.moves)[number]
  )
  const bound = bindLibraryProgramsToCreature(c)
  assert.equal(bound.bound, 2)
  assert.equal(bound.viaOrigin, 1)
  assert.equal(c.moves[0].auto?.name, '主手徒手攻击')
  assert.equal(c.moves[1].auto?.name, '标准伤害')
})

test('factory: 多环位差异效果（hitsByRing / stacksByRing / ringEffects / upcastBonus）', () => {
  const mv = makeAttackMove({
    id: 'test.multi-ring',
    name: '多环连击',
    description: '1 环 1 段，3 环 2 段，4 环追加高环提示与额外状态',
    meta: { ring: 1, power: 40, elemType: '火', psType: '物理' },
    powerByRing: { 3: 60, 5: 80 },
    hits: 1,
    hitsByRing: { 3: 2 },
    upcastBonus: false,
    onHitStatus: { name: '灼伤', stacks: 1, stacksByRing: { 4: 3 } },
    ringEffects: [{ minRing: 4, code: 'log("tier4")' }]
  })
  assert.deepEqual(validateProgram(mv), [])
  assert.ok(mv.handlers[0].code.includes('upcastBonus: false'))

  const runAtRing = (ring: number) => {
    const caster = makeTestCreature('A', '快龙', '玩家')
    const enemy = makeTestCreature('B', '木守宫', '敌方')
    caster.battleLv = () => 50
    const res = runProgram({
      program: mv,
      world: { creatures: [caster, enemy], battleVars: {}, moveVars: {}, tokens: [], env: new EnvMemory() },
      casterCode: 'A',
      targetCodes: ['B'],
      params: {},
      moveName: '多环连击',
      powerIdx: 0,
      moveKey: 'A::多环连击',
      seed: 1,
      mapControl: false,
      baseRing: 1,
      ring
    })
    assert.equal(res.ok, true, res.error)
    return res
  }

  const r1 = runAtRing(1)
  assert.equal(r1.logs.includes('tier4'), false)
  assert.equal(r1.rolls.length, 1)

  const r4 = runAtRing(4)
  assert.equal(r4.rolls.length, 2) // 3 环起 2 段
  assert.equal(r4.logs.filter((l) => l == 'tier4').length, 2) // 每段触发一次 ringEffects
})

test('turnLedger: 回合组去重、跨轮重置与跳过全灭组', () => {
  const ledger = createTurnLedger()
  const key = turnGroupKey(['A', 'B'])
  assert.equal(claimTurnStart(ledger, key), true)
  assert.equal(claimTurnStart(ledger, key), false)
  assert.equal(claimTurnEnd(ledger, key), true)
  assert.equal(claimTurnEnd(ledger, key), false)
  resetTurnLedger(ledger)
  assert.equal(claimTurnStart(ledger, key), true)

  const next = nextAliveGroupIndex(
    [
      { key: 'A', alive: true },
      { key: 'B', alive: false },
      { key: 'C', alive: true }
    ],
    0
  )
  assert.deepEqual(next, { index: 2, wrapped: false })
})

test('customStatus: 禁止覆盖内置状态，自定义状态可正常注册', () => {
  assert.equal(isBuiltinStatusName('灼伤'), true)
  assert.equal(isBuiltinStatusName('测试自定义状态_唯一'), false)
  const prog: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.custom-status',
    name: '自定义状态测试',
    params: [],
    vars: [],
    target: { mode: 'self' },
    statuses: [defaultStatusDef('灼伤'), defaultStatusDef('测试自定义状态_唯一')],
    handlers: []
  }
  assert.doesNotThrow(() => registerProgramStatuses(prog))
})

test('pendingEffects: delay(confirm/description)、remind() 与手动卡片管理', () => {
  const caster = makeTestCreature('A', '沙奈朵', '玩家')
  const enemy = makeTestCreature('B', '喷火龙', '敌方')
  const prog: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.pending-board',
    name: '预知未来',
    params: [],
    vars: [],
    target: { mode: 'manual' },
    handlers: [
      {
        on: 'cast',
        code: `
          delay(2, "到期打击", { confirm: true, description: "到期造成超能伤害", args: [targets[0]] })
          remind("龙舞·首次暴击", "攻击掷骰 +5", { turns: 10, unit: "round" })
        `
      }
    ],
    functions: [{ name: '到期打击', params: ['t'], code: 'log("hit:" + t.name)' }]
  }
  const pendingEffects: PendingEffectRecord[] = []
  const res = runProgram({
    program: prog,
    world: {
      creatures: [caster, enemy],
      battleVars: {},
      moveVars: {},
      tokens: [],
      env: new EnvMemory(),
      pendingEffects
    },
    casterCode: 'A',
    targetCodes: ['B'],
    params: {},
    moveName: '预知未来',
    powerIdx: 0,
    moveKey: 'A::预知未来',
    seed: 1,
    mapControl: false
  })
  assert.equal(res.ok, true, res.error)
  assert.equal(pendingEffects.length, 2)
  assert.equal(pendingEffects[0].confirmMode, 'ask')
  assert.equal(pendingEffects[0].description, '到期造成超能伤害')
  assert.equal(pendingEffects[1].kind, 'note')
  assert.equal(pendingEffects[1].label, '龙舞·首次暴击')

  // 管理助手测试
  autoMemory.value.pendingEffects = []
  const added = addManualPendingNote({
    label: '测试提醒',
    description: '说明',
    casterCode: 'A',
    targetCodes: ['B'],
    remaining: 2
  })
  assert.equal(autoMemory.value.pendingEffects.length, 1)
  extendPendingEffect(added.id, 1)
  assert.equal(added.remaining, 3)
  const upd = updatePendingEffect(added.id, {
    label: '更新后提醒',
    description: '新说明',
    remaining: 5,
    unit: 'turn',
    kind: 'once'
  })
  assert.equal(upd.ok, true)
  assert.equal(added.label, '更新后提醒')
  assert.equal(added.description, '新说明')
  assert.equal(added.remaining, 5)
  assert.equal(added.unit, 'turn')
  assert.equal(added.kind, 'once')
  assert.equal(cancelPendingEffect(added.id).ok, true)
  assert.equal(autoMemory.value.pendingEffects.length, 0)
})

test('plan: formatPlanReport 生成适合 DM 发给 PL 的可读战斗日志', () => {
  const text = formatPlanReport(
    {
      ok: true,
      seed: 123,
      rolls: [{ label: '喷射火焰 攻击', detail: 'D20=15 -> 22（命中）' }],
      diffs: [
        { owner: '喷火龙', label: 'PP', before: '10', after: '8', reason: '消耗' },
        { owner: '妙蛙花', label: 'HP', before: '120', after: '78', reason: '火伤害' }
      ],
      logs: ['目标陷入灼伤'],
      warnings: [],
      trace: []
    },
    { casterName: '喷火龙', targetNames: ['妙蛙花'], moveName: '喷射火焰', upcast: 1 }
  )
  assert.match(text, /喷火龙对妙蛙花使用了喷射火焰（升环 \+1，PP 10-2=8）。/)
  assert.match(text, /【骰子】喷射火焰 攻击：D20=15 -> 22（命中）/)
  assert.match(text, /妙蛙花 HP：120-42=78（火伤害）/)
  assert.match(text, /目标陷入灼伤/)
})

test('CardReader: parseCustomMoveOrigins 解析自定义法表的改名映射', () => {
  const sheet = xlsx.utils.aoa_to_sheet([
    ['表头1'],
    ['表头2'],
    ['表头3'],
    ['序号', '类型', '招式名', '招式原名'],
    [1, '攻击', '焚天烈焰', '喷射火焰'],
    [2, '攻击', '十万伏特', '十万伏特'],
    [3, '变化', '', '龙之舞'],
    [4, '变化', '星陨之舞', '龙之舞']
  ])
  const map = parseCustomMoveOrigins(sheet)
  assert.equal(map.size, 2)
  assert.equal(map.get('焚天烈焰'), '喷射火焰')
  assert.equal(map.get('星陨之舞'), '龙之舞')
  assert.equal(map.has('十万伏特'), false)
})

test('useMapCasting: 瞄准 -> 选目标 -> 预览 -> 返回瞄准 -> 提交与取消状态机', () => {
  const prev = Creatures.value
  try {
    const caster = makeTestCreature('A', '喷火龙', '玩家')
    const enemy = makeTestCreature('B', '妙蛙花', '敌方')
    caster.battleLv = () => 50
    const manualProg: MoveProgram = {
      schema: IR_SCHEMA,
      id: 'test.map-cast-manual',
      name: '火花',
      params: [],
      vars: [],
      target: { mode: 'manual' },
      handlers: [{ on: 'cast', code: 'damage(targets[0], 30, { noAttackRoll: true })' }]
    }
    const selfProg: MoveProgram = {
      schema: IR_SCHEMA,
      id: 'test.map-cast-self',
      name: '聚气',
      params: [],
      vars: [],
      target: { mode: 'self' },
      handlers: [{ on: 'cast', code: 'attrMod(caster, "物攻", 10)' }]
    }
    assert.equal(attachProgramToCreature(manualProg, caster).ok, true)
    assert.equal(attachProgramToCreature(selfProg, caster).ok, true)
    Creatures.value = [caster, enemy]

    const mc = useMapCasting()
    assert.equal(mc.state.value, 'idle')

    assert.equal(mc.startCast('A', '火花'), true)
    assert.equal(mc.state.value, 'aiming')
    mc.confirmTarget('B')
    assert.equal(mc.state.value, 'preview')
    assert.deepEqual(mc.selectedTargetCodes.value, ['B'])
    assert.equal(mc.plan.value?.ok, true)

    mc.backToAiming()
    assert.equal(mc.state.value, 'aiming')
    mc.cancel()
    assert.equal(mc.state.value, 'idle')

    // 自身招式应直接进入 preview 并可提交
    assert.equal(mc.startCast('A', '聚气'), true)
    assert.equal(mc.state.value, 'preview')
    assert.equal(mc.commit(), true)
    assert.equal(mc.state.value, 'idle')
  } finally {
    Creatures.value = prev
  }
})

test('runtimeEnv: 环境状态校验与层数读写', () => {
  const env = new EnvMemory()
  const sun = resolveEnvState('暴晒')
  assert.equal(sun.category, '天气')
  writeEnvState(env, sun, '暴晒', 3)
  assert.equal(getEnvLayers(env, '暴晒'), 3)
  assert.throws(() => resolveEnvState('不存在的天气XYZ'), /未知环境状态/)
})

test('library: .pmove-pack.json 整包导出、信任确认与按 id 新增/更新', () => {
  const prev = [...userPrograms.value]
  try {
    userPrograms.value = []
    const mv1: MoveProgram = {
      schema: IR_SCHEMA,
      id: 'pack.test.1',
      name: '测试包招式一',
      params: [],
      vars: [],
      target: { mode: 'manual' },
      handlers: [{ on: 'cast', code: 'log("v1")' }]
    }
    const mv2: MoveProgram = {
      schema: IR_SCHEMA,
      id: 'pack.test.2',
      name: '测试包招式二',
      params: [],
      vars: [],
      target: { mode: 'self' },
      handlers: [{ on: 'cast', code: 'hint("ok")' }]
    }
    const json = exportMovePackJson([mv1, mv2], { packName: '测试包', packVersion: '1.2.0' })

    // 未确认脚本信任时必须拦截
    const blocked = importMovePackJson(json)
    assert.equal(blocked.ok, false)
    assert.equal(blocked.needsScriptConfirm, true)

    // 确认后首次导入新增 2 个
    const res1 = importMovePackJson(json, { allowScript: true })
    assert.equal(res1.ok, true)
    assert.equal(res1.packName, '测试包')
    assert.equal(res1.packVersion, '1.2.0')
    assert.equal(res1.added, 2)
    assert.equal(res1.updated, 0)

    // 再次导入按 id 更新
    const updatedJson = exportMovePackJson([{ ...mv1, name: '测试包招式一·改' }], {
      packName: '测试包',
      packVersion: '1.2.1'
    })
    const res2 = importMovePackJson(updatedJson, { allowScript: true })
    assert.equal(res2.ok, true)
    assert.equal(res2.added, 0)
    assert.equal(res2.updated, 1)
    assert.equal(userPrograms.value.find((p) => p.id == 'pack.test.1')?.name, '测试包招式一·改')
  } finally {
    userPrograms.value = prev
  }
})

test('onBeforeAttack: ignoreDis() 免疫传入与受击方附加的劣势并保留优势', () => {
  const caster = makeTestCreature('A', '秘传剑士', '玩家')
  const enemy = makeTestCreature('B', '守护者', '敌方')
  caster.battleLv = () => 50

  const passive: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.ignore-dis-passive',
    name: '秘传心眼',
    params: [],
    vars: [],
    target: { mode: 'self' },
    handlers: [{ on: 'onBeforeAttack', code: 'ignoreDis()' }]
  }
  const enemyDis: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.enemy-dis-passive',
    name: '扰乱',
    params: [],
    vars: [],
    target: { mode: 'self' },
    handlers: [{ on: 'onAttacked', code: 'attackDis(2)' }]
  }
  const strike: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.ignore-dis-strike',
    name: '试剑',
    params: [],
    vars: [],
    target: { mode: 'manual' },
    handlers: [{ on: 'cast', code: 'damage(targets[0], 50, { adv: 1, dis: 3 })' }]
  }
  assert.equal(attachProgramToCreature(passive, caster).ok, true)
  assert.equal(attachProgramToCreature(enemyDis, enemy).ok, true)

  const res = runProgram({
    program: strike,
    world: { creatures: [caster, enemy], battleVars: {}, moveVars: {}, tokens: [], env: new EnvMemory() },
    casterCode: 'A',
    targetCodes: ['B'],
    params: {},
    moveName: '试剑',
    powerIdx: 0,
    moveKey: 'A::试剑',
    seed: 7,
    mapControl: false
  })
  assert.equal(res.ok, true, res.error)
  assert.ok(res.trace.some((t) => t.includes('免疫所有劣势')))
  // 原先 adv 1 - dis 3 - 受击方 dis 2 = -4，免疫后应保留 adv 1（即优势 1 层，共掷 2d20 取高）
  assert.equal(res.rolls.length, 1)
  assert.match(res.rolls[0].detail, /优势|2d20|取高|D20/)
})

test('removeStatus 支持按层数扣减且不影响剩余层数', () => {
  const caster = makeTestCreature('A', '施法者', '玩家')
  const prog: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.remove-status-stacks',
    name: '净化冥想',
    params: [],
    vars: [],
    target: { mode: 'self' },
    handlers: [
      {
        on: 'cast',
        code: [
          'status(caster, "灼伤", 15)',
          'const d1 = removeStatus(caster, "灼伤", 10)',
          'log("d1=" + d1, "left=" + caster.status("灼伤"))',
          'const d2 = removeStatus(caster, "灼伤", 10)',
          'log("d2=" + d2, "left2=" + caster.status("灼伤"))'
        ].join('\n')
      }
    ]
  }
  const res = runProgram({
    program: prog,
    world: { creatures: [caster], battleVars: {}, moveVars: {}, tokens: [], env: new EnvMemory() },
    casterCode: 'A',
    targetCodes: [],
    params: {},
    moveName: '净化冥想',
    powerIdx: 0,
    moveKey: 'A::净化冥想',
    seed: 1,
    mapControl: false
  })
  assert.equal(res.ok, true, res.error)
  assert.deepEqual(res.logs, ['d1=10 left=5', 'd2=5 left2=0'])
})

test('damage opts 支持 hpFirst 与 hpFloor（含 linked）', () => {
  const caster = makeTestCreature('A', '勇者', '玩家')
  const enemy = makeTestCreature('B', '木桩', '敌方')
  caster.battleLv = () => 50
  caster.currentHP = 20
  caster.tempHP = 50
  enemy.currentHP = 100
  enemy.tempHP = 50

  const prog: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.damage-hpfirst-floor',
    name: '舍身冲撞',
    params: [],
    vars: [],
    target: { mode: 'manual' },
    handlers: [
      {
        on: 'cast',
        code: [
          'damage(targets[0], 1000, { noAttackRoll: true, hpFirst: true, hpFloor: 5 })',
          'damage(caster, 1000, { linked: true, hpFirst: true, hpFloor: 1 })'
        ].join('\n')
      }
    ]
  }
  const res = runProgram({
    program: prog,
    world: { creatures: [caster, enemy], battleVars: {}, moveVars: {}, tokens: [], env: new EnvMemory() },
    casterCode: 'A',
    targetCodes: ['B'],
    params: {},
    moveName: '舍身冲撞',
    powerIdx: 0,
    moveKey: 'A::舍身冲撞',
    seed: 1,
    mapControl: false
  })
  assert.equal(res.ok, true, res.error)
  assert.equal(enemy.currentHP, 5)
  assert.equal(enemy.tempHP, 50)
  assert.equal(caster.currentHP, 1)
  assert.equal(caster.tempHP, 50)
})

test('onBeforeAttack: attackModifier(delta) 修改伤害修正乘区', () => {
  const caster = makeTestCreature('A', '剑舞者', '玩家')
  const enemy = makeTestCreature('B', '目标', '敌方')
  caster.battleLv = () => 50

  const passive: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.atk-mod-passive',
    name: '剑舞余韵',
    params: [],
    vars: [],
    target: { mode: 'self' },
    handlers: [{ on: 'onBeforeAttack', code: 'attackModifier(0.5)' }]
  }
  const strike: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.atk-mod-strike',
    name: '斩击',
    params: [],
    vars: [],
    target: { mode: 'manual' },
    handlers: [
      { on: 'cast', code: 'const r = damage(targets[0], 50, { noAttackRoll: true, modifier: 0.5 }); log("mod=" + r.modifier)' }
    ]
  }
  assert.equal(attachProgramToCreature(passive, caster).ok, true)

  const res = runProgram({
    program: strike,
    world: { creatures: [caster, enemy], battleVars: {}, moveVars: {}, tokens: [], env: new EnvMemory() },
    casterCode: 'A',
    targetCodes: ['B'],
    params: {},
    moveName: '斩击',
    powerIdx: 0,
    moveKey: 'A::斩击',
    seed: 2,
    mapControl: false
  })
  assert.equal(res.ok, true, res.error)
  assert.deepEqual(res.logs, ['mod=1'])
})

test('meta.maxChargeByRing 与 meta.chargeGroup 校验及共享扣减', () => {
  const caster = makeTestCreature('A', '守卫', '玩家')
  const p1: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.protect-1',
    name: '守住',
    meta: { ring: 1, maxChargeByRing: { '1': 1, '2': 2, '4': 3 }, chargeAt: '每短休', chargeGroup: 'protect' },
    params: [],
    vars: [],
    target: { mode: 'self' },
    handlers: [{ on: 'cast', code: 'log("ok")' }]
  }
  const p2: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.protect-2',
    name: '广域防守',
    meta: { ring: 2, maxChargeByRing: { '1': 1, '2': 2, '4': 3 }, chargeAt: '每短休', chargeGroup: 'protect' },
    params: [],
    vars: [],
    target: { mode: 'self' },
    handlers: [{ on: 'cast', code: 'log("ok2")' }]
  }
  assert.deepEqual(validateProgram(p1), [])
  assert.deepEqual(validateProgram(p2), [])
  assert.equal(attachProgramToCreature(p1, caster).ok, true)
  assert.equal(attachProgramToCreature(p2, caster).ok, true)
  assert.equal(caster.getMove('守住')?.maxCharge, 1)
  assert.equal(caster.getMove('广域防守')?.maxCharge, 2)

  // 施放守住应同时扣减同池的广域防守
  const r1 = runProgram({
    program: p1,
    world: { creatures: [caster], battleVars: {}, moveVars: {}, tokens: [], env: new EnvMemory() },
    casterCode: 'A',
    targetCodes: [],
    params: {},
    moveName: '守住',
    powerIdx: 0,
    moveKey: 'A::守住',
    seed: 1,
    mapControl: false
  })
  assert.equal(r1.ok, true, r1.error)
  assert.equal(caster.getMove('守住')?.charge, 0)
  assert.equal(caster.getMove('广域防守')?.charge, 1)

  // 池中守住已为 0，再次施放广域防守也应被阻止
  const r2 = runProgram({
    program: p2,
    world: { creatures: [caster], battleVars: {}, moveVars: {}, tokens: [], env: new EnvMemory() },
    casterCode: 'A',
    targetCodes: [],
    params: {},
    moveName: '广域防守',
    powerIdx: 0,
    moveKey: 'A::广域防守',
    seed: 2,
    mapControl: false
  })
  assert.equal(r2.ok, false)
  assert.match(r2.error ?? '', /共享次数池/)
})

test('raceLevel 与 castStat 只读上下文', () => {
  const caster = makeTestCreature('A', '铁甲', '玩家')
  caster.races.push(new Race('种族', '波士可多拉', 12, 1, 0, new Attribute(0, 0, 0, 0, 0, 0, 0), 0))
  caster.races.push(new Race('职业', '战士', 6, 1, 0, new Attribute(0, 0, 0, 0, 0, 0, 0), 0))

  const prog: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.race-level-cast-stat',
    name: '铁壁',
    params: [],
    vars: [],
    target: { mode: 'self' },
    handlers: [{ on: 'cast', code: 'log("rl=" + caster.raceLevel, "cs=" + castStat)' }]
  }
  assert.equal(attachProgramToCreature(prog, caster).ok, true)
  const mv = caster.getMove('铁壁')!
  mv.castAbility = '体质'

  const res = runProgram({
    program: prog,
    world: { creatures: [caster], battleVars: {}, moveVars: {}, tokens: [], env: new EnvMemory() },
    casterCode: 'A',
    targetCodes: [],
    params: {},
    moveName: '铁壁',
    powerIdx: 0,
    moveKey: 'A::铁壁',
    seed: 1,
    mapControl: false
  })
  assert.equal(res.ok, true, res.error)
  assert.deepEqual(res.logs, ['rl=12 cs=体质'])
})

test('D19/D8/D18: 内置状态倒地/隐形/窒息、attackTags 与 naturalFloor/naturalBonus', () => {
  const caster = makeTestCreature('A', '武者', '玩家')
  const enemy = makeTestCreature('B', '目标', '敌方')
  caster.battleLv = () => 50

  const watcher: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.tag-watcher',
    name: '标签监听',
    params: [],
    vars: [],
    target: { mode: 'self' },
    handlers: [
      { on: 'onBeforeAttack', code: 'log("tags=" + ctx.attackTags.join(","))' }
    ]
  }
  const strike: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.d19-d8-d18',
    name: '复合攻击',
    params: [],
    vars: [],
    target: { mode: 'manual' },
    handlers: [
      {
        on: 'cast',
        code: [
          'status(targets[0], "倒地", 1)',
          'status(caster, "隐形", 1)',
          'status(targets[0], "窒息", 2)',
          'const r = damage(targets[0], 60, { tags: ["普通攻击", "近战"], naturalFloor: 15, naturalBonus: 2 })',
          'log("nat>=" + (r.natural >= 15), "retTags=" + r.tags.join(","), "st=" + targets[0].status("窒息"))'
        ].join('\n')
      }
    ]
  }
  assert.equal(attachProgramToCreature(watcher, caster).ok, true)

  const res = runProgram({
    program: strike,
    world: { creatures: [caster, enemy], battleVars: {}, moveVars: {}, tokens: [], env: new EnvMemory() },
    casterCode: 'A',
    targetCodes: ['B'],
    params: {},
    moveName: '复合攻击',
    powerIdx: 0,
    moveKey: 'A::复合攻击',
    seed: 1,
    mapControl: false
  })
  assert.equal(res.ok, true, res.error)
  assert.equal(enemy.status.stackOfStatus('倒地'), 1)
  assert.equal(caster.status.stackOfStatus('隐形'), 1)
  assert.equal(enemy.status.stackOfStatus('窒息'), 2)
  assert.ok(res.logs.includes('tags=普通攻击,近战'))
  assert.ok(res.logs.includes('nat>=true retTags=普通攻击,近战 st=2'))
})

test('D5: onConcentrationEnd 在主动结束与豁免失败时触发并带 reason', () => {
  const caster = makeTestCreature('A', '法师', '玩家')
  const watcher: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.conc-end',
    name: '专注监听',
    params: [],
    vars: [],
    target: { mode: 'self' },
    handlers: [{ on: 'onConcentrationEnd', code: 'log("end=" + ctx.reason)' }]
  }
  const prog: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.conc-trigger',
    name: '专注测试',
    params: [],
    vars: [],
    target: { mode: 'self' },
    handlers: [
      {
        on: 'cast',
        code: [
          'concentrate(caster)',
          'endConcentrate(caster)',
          'concentrate(caster)',
          'concentrationSave(caster, 99999, 999)'
        ].join('\n')
      }
    ]
  }
  assert.equal(attachProgramToCreature(watcher, caster).ok, true)
  const res = runProgram({
    program: prog,
    world: { creatures: [caster], battleVars: {}, moveVars: {}, tokens: [], env: new EnvMemory() },
    casterCode: 'A',
    targetCodes: [],
    params: {},
    moveName: '专注测试',
    powerIdx: 0,
    moveKey: 'A::专注测试',
    seed: 1,
    mapControl: false
  })
  assert.equal(res.ok, true, res.error)
  assert.deepEqual(res.logs, ['end=voluntary', 'end=broken'])
})

test('D20/D29/D13: shield 威力公式、removeShield、weight 与 levelBaseOf', () => {
  const caster = makeTestCreature('A', '重装', '玩家')
  caster.sizeAbility.weight = 120
  caster.getAttackAttributeByName = () => 150
  caster.attributeChangeBase.pdef = 15
  caster.attributeChange.pdef = 30

  const prog: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.d20-d29-d13',
    name: '护盾与属性',
    params: [],
    vars: [],
    target: { mode: 'self' },
    handlers: [
      {
        on: 'cast',
        code: [
          'const g = shield(caster, 80, { power: true, attack: "物防" })',
          'const rm1 = removeShield(caster, 5)',
          'const rm2 = removeShield(caster)',
          'log("g>0=" + (g > 0), "rm1=" + rm1, "rm2=" + (rm2 === g - 5), "w=" + caster.weight, "lb=" + levelBaseOf(caster, "物防"))'
        ].join('\n')
      }
    ]
  }
  const res = runProgram({
    program: prog,
    world: { creatures: [caster], battleVars: {}, moveVars: {}, tokens: [], env: new EnvMemory() },
    casterCode: 'A',
    targetCodes: [],
    params: {},
    moveName: '护盾与属性',
    powerIdx: 0,
    moveKey: 'A::护盾与属性',
    seed: 1,
    mapControl: false
  })
  assert.equal(res.ok, true, res.error)
  assert.equal(caster.tempHP, 0)
  assert.deepEqual(res.logs, ['g>0=true rm1=5 rm2=true w=120 lb=15'])
})

test('D3: statusDamage、tickStatus（不扣层数）与 statusConvertCheck', () => {
  const caster = makeTestCreature('A', '火法', '玩家')
  const enemy = makeTestCreature('B', '靶子', '敌方')
  enemy.battleLv = () => 50
  enemy.currentHP = 500
  enemy.getAttributeByName = () => 50

  const prog: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.d3-status-damage',
    name: '灼热结算',
    params: [],
    vars: [],
    target: { mode: 'manual' },
    handlers: [
      {
        on: 'cast',
        code: [
          'status(targets[0], "灼伤", 5)',
          'const d1 = statusDamage(targets[0], 50, { type: "火" })',
          'const d2 = tickStatus(targets[0], "灼伤")',
          'const left = targets[0].status("灼伤")',
          'const cv = statusConvertCheck(targets[0], "灼伤", "严重灼伤", { dc: 999 })',
          'log("d1>0=" + (d1 > 0), "d2>0=" + (d2 > 0), "left=" + left, "conv=" + cv.converted, "plus=" + targets[0].status("严重灼伤"))'
        ].join('\n')
      }
    ]
  }
  const res = runProgram({
    program: prog,
    world: { creatures: [caster, enemy], battleVars: {}, moveVars: {}, tokens: [], env: new EnvMemory() },
    casterCode: 'A',
    targetCodes: ['B'],
    params: {},
    moveName: '灼热结算',
    powerIdx: 0,
    moveKey: 'A::灼热结算',
    seed: 1,
    mapControl: false
  })
  assert.equal(res.ok, true, res.error)
  assert.deepEqual(res.logs, ['d1>0=true d2>0=true left=5 conv=true plus=1'])
  assert.equal(enemy.status.stackOfStatus('灼伤'), 0)
})

test('D10/D12/D14/D2: source、removeStatusBySource、restore、tag、grapple 与 statusMdfMod', () => {
  const caster = makeTestCreature('A', '角斗士', '玩家')
  const enemy = makeTestCreature('B', '对手', '敌方')

  const prog: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.d10-d12-d14-d2',
    name: '状态综合',
    params: [],
    vars: [],
    target: { mode: 'manual' },
    statuses: [
      {
        name: '测试诅咒',
        accumulate: false,
        stack: 1,
        lossOnTurn: 0,
        lossOnHit: 0,
        lossOnHeal: 0,
        grandMdf: 0,
        onAttackMdf: 0,
        underAttackMdf: 0,
        tags: ['诅咒']
      }
    ],
    handlers: [
      {
        on: 'cast',
        code: [
          'statusMdfMod(targets[0], "中毒", 2)',
          'const ps = status(targets[0], "中毒", 3)',
          'const hasFrom = targets[0].hasStatusFrom("中毒", "状态综合")',
          'status(targets[0], "测试诅咒", 1)',
          'const rmTag = removeStatusByTag(targets[0], "诅咒")',
          'grapple(targets[0], caster)',
          'const gBy = grappledBy(targets[0])',
          'releaseGrapple(targets[0])',
          'const list1 = restoreableStatuses(targets[0], "次级").map(x => x.name)',
          'const rmSrc = removeStatusBySource(targets[0], { move: "状态综合" }, 2)',
          'const rmRest = restore(targets[0], "高等")',
          'log("ps=" + ps, "hf=" + hasFrom, "rmTag=" + rmTag, "gBy=" + (gBy ? gBy.code : "none"), "l1=" + list1.includes("中毒"), "rmSrc=" + rmSrc, "rmRest>0=" + (rmRest > 0))'
        ].join('\n')
      }
    ]
  }
  const res = runProgram({
    program: prog,
    world: { creatures: [caster, enemy], battleVars: {}, moveVars: {}, tokens: [], env: new EnvMemory() },
    casterCode: 'A',
    targetCodes: ['B'],
    params: {},
    moveName: '状态综合',
    powerIdx: 0,
    moveKey: 'A::状态综合',
    seed: 1,
    mapControl: false
  })
  assert.equal(res.ok, true, res.error)
  assert.deepEqual(res.logs, ['ps=5 hf=true rmTag=1 gBy=A l1=true rmSrc=2 rmRest>0=true'])
  assert.equal(enemy.status.stackOfStatus('中毒'), 0)
  assert.equal(enemy.status.stackOfStatus('擒抱'), 0)
})

test('D1/D4/D7: zone 持久区域、grantMove/revokeMove、restrictMoves 与 recentMoves', () => {
  const caster = makeTestCreature('A', '阵法师', '玩家')
  const enemy = makeTestCreature('B', '入侵者', '敌方')

  const prog: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.d1-d4-d7',
    name: '布阵',
    params: [],
    vars: [],
    target: { mode: 'self' },
    handlers: [
      {
        on: 'cast',
        code: [
          'zone.create({ name: "撒菱", center: { x: 0, y: 0 }, radius: 2, rounds: 5, maxPerOwner: 1 })',
          'zone.create({ name: "撒菱", center: { x: 5, y: 0 }, radius: 2, rounds: 5, maxPerOwner: 1 })',
          'zone.create({ name: "多片撒菱", center: { x: 20, y: 0 }, radius: 1, rounds: 5 })',
          'zone.create({ name: "多片撒菱", center: { x: 5.5, y: 0 }, radius: 1, rounds: 5 })',
          'const inB = zone.inZone(getCreature("B"), "撒菱")',
          'const inMulti = zone.inZone(getCreature("B"), "多片撒菱")',
          'const cnt = zone.list({ name: "撒菱" }).length',
          'grantMove(caster, { name: "派生斩", ring: 3, power: 60, elemType: "钢" })',
          'const hasPrep = caster.isPrepared("派生斩")',
          'restrictMoves(caster, { allow: ["派生斩"], deny: "all", reason: "专注中" })',
          'log("cnt=" + cnt, "inB=" + (inB && inMulti), "prep=" + hasPrep)'
        ].join('\n')
      }
    ]
  }
  const blocked: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.blocked-move',
    name: '被封招式',
    params: [],
    vars: [],
    target: { mode: 'self' },
    handlers: [{ on: 'cast', code: 'log("should not run")' }]
  }
  const world = {
    creatures: [caster, enemy],
    battleVars: {},
    moveVars: {},
    tokens: [
      { code: 'A', x: 0, y: 0 },
      { code: 'B', x: 5.5, y: 0 }
    ],
    env: new EnvMemory(),
    zones: []
  }
  const res = runProgram({
    program: prog,
    world,
    casterCode: 'A',
    targetCodes: [],
    params: {},
    moveName: '布阵',
    powerIdx: 0,
    moveKey: 'A::布阵',
    seed: 1,
    mapControl: false
  })
  assert.equal(res.ok, true, res.error)
  assert.deepEqual(res.logs, ['cnt=1 inB=true prep=true'])
  assert.equal(caster.recentMovesList?.length, 1)
  assert.equal(caster.recentMovesList?.[0].name, '布阵')

  // 被 restrictMoves 拦截
  const resBlocked = runProgram({
    program: blocked,
    world,
    casterCode: 'A',
    targetCodes: [],
    params: {},
    moveName: '被封招式',
    powerIdx: 0,
    moveKey: 'A::被封招式',
    seed: 2,
    mapControl: false
  })
  assert.equal(resBlocked.ok, false)
  assert.match(resBlocked.error ?? '', /限制使用/)
})

test('D25/D34/D40/D15/D31/D11/D51/D52/D32: 跨招式修正注入、反应屏蔽、伤害元数据、自动暴击与状态施加钩子', () => {
  const caster = makeTestCreature('A', '刺客', '玩家')
  const enemy = makeTestCreature('B', '守护者', '敌方')
  caster.battleLv = () => 50
  enemy.battleLv = () => 50
  enemy.currentHP = 500
  enemy.getAttributeByName = () => 50
  caster.getAttackAttributeByName = () => 100

  const preBlockProbe: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.preblock-probe',
    name: '受击探测',
    params: [],
    vars: [],
    target: { mode: 'self' },
    handlers: [
      { on: 'onAttacked', code: 'log("SHOULD_NOT_FIRE")' },
      {
        on: 'onDamaged',
        code: 'log("meta=" + ctx.activeMoveName + "/" + ctx.damageType + "/" + ctx.damageDef + "/" + ctx.isStatusDamage)'
      }
    ]
  }
  const statusProbe: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.status-probe',
    name: '状态探测',
    params: [],
    vars: [],
    target: { mode: 'self' },
    handlers: [{ on: 'onStatusApplied', code: 'log("applied=" + ctx.statusName + ":" + ctx.amount)' }]
  }
  const castProg: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.d25-d34-bundle',
    name: '突袭',
    params: [],
    vars: [],
    target: { mode: 'manual' },
    statuses: [
      {
        name: '破绽状态',
        accumulate: false,
        stack: 1,
        lossOnTurn: 0,
        lossOnHit: 0,
        lossOnHeal: 0,
        grandMdf: 0,
        onAttackMdf: 0,
        underAttackMdf: 0,
        autoCrit: true
      }
    ],
    handlers: [
      {
        on: 'cast',
        code: [
          'setNoOpportunity(caster, true)',
          'stabMod(caster, "恶", 50)',
          'nextAttackMod(caster, { modifier: 0.5, critRollBonus: 4, noFumble: true, noPreAttackReactions: true })',
          'status(targets[0], "破绽状态", 1)',
          'const r = damage(targets[0], 60, { type: "恶" })',
          'const fd = fallDamage(targets[0], 6)',
          'const dc = concentrationDC(targets[0], 40)',
          'const comps = moveComponents()',
          'log("crit=" + r.crit, "stab=" + caster.stab("恶"), "fd>0=" + (fd > 0), "dc>0=" + (dc > 0), "hasV=" + (comps.V !== undefined), "ab=" + caster.ability("力量"))'
        ].join('\n')
      }
    ]
  }
  assert.equal(attachProgramToCreature(preBlockProbe, enemy).ok, true)
  assert.equal(attachProgramToCreature(statusProbe, enemy).ok, true)

  const res = runProgram({
    program: castProg,
    world: { creatures: [caster, enemy], battleVars: {}, moveVars: {}, tokens: [], env: new EnvMemory() },
    casterCode: 'A',
    targetCodes: ['B'],
    params: {},
    moveName: '突袭',
    powerIdx: 0,
    moveKey: 'A::突袭',
    seed: 3,
    mapControl: false
  })
  assert.equal(res.ok, true, res.error)
  assert.equal(caster.noOpportunityMove, true)
  assert.ok(!res.logs.includes('SHOULD_NOT_FIRE'))
  assert.ok(res.logs.includes('applied=破绽状态:1'))
  assert.ok(res.logs.includes('meta=突袭/恶/物防/false'))
  assert.ok(res.logs.includes('crit=true stab=50 fd>0=true dc>0=true hasV=true ab=10'))
  assert.equal(enemy.status.stackOfStatus('倒地'), 1)
})

test('D36/D38/D41/D56: StatusDef cannotMove / lockStats / cannotConcentrate / noHeal', () => {
  const caster = makeTestCreature('A', '受术者', '玩家')
  caster.currentHP = 50
  const prog: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.status-flags',
    name: '封锁',
    params: [],
    vars: [],
    target: { mode: 'self' },
    statuses: [
      {
        name: '全面封锁',
        accumulate: false,
        stack: 1,
        lossOnTurn: 0,
        lossOnHit: 0,
        lossOnHeal: 0,
        grandMdf: 0,
        onAttackMdf: 0,
        underAttackMdf: 0,
        cannotMove: true,
        lockStats: ['物攻'],
        cannotConcentrate: true,
        noHeal: true
      }
    ],
    handlers: [
      {
        on: 'cast',
        code: [
          'status(caster, "全面封锁", 1)',
          'const patk = levelMod(caster, "物攻", -20)',
          'const h = heal(caster, 50)',
          'concentrate(caster)',
          'log("patk=" + patk, "h=" + h, "conc=" + caster.concentrating)'
        ].join('\n')
      }
    ]
  }
  const res = runProgram({
    program: prog,
    world: { creatures: [caster], battleVars: {}, moveVars: {}, tokens: [], env: new EnvMemory() },
    casterCode: 'A',
    targetCodes: [],
    params: {},
    moveName: '封锁',
    powerIdx: 0,
    moveKey: 'A::封锁',
    seed: 1,
    mapControl: false
  })
  assert.equal(res.ok, true, res.error)
  assert.deepEqual(res.logs, ['patk=0 h=0 conc=false'])
  assert.equal(caster.grandStatus().cannotMove, true)
})

test('restrictMoves turns 自动递减与 encounter 变量回收', () => {
  const caster = makeTestCreature('A', '测试者', '玩家')
  const prevCreatures = Creatures.value
  const prevBattle = { ...autoMemory.value.battleVars }
  Creatures.value = [caster]
  try {
    const prog: MoveProgram = {
      schema: IR_SCHEMA,
      id: 'test.encounter-cleanup',
      name: '战斗计数',
      params: [],
      vars: [
        { key: '本战计数', scope: 'caster', initial: 0, lifetime: 'encounter' },
        { key: '永久计数', scope: 'caster', initial: 0, lifetime: 'permanent' },
        { key: '战局开关', scope: 'battle', initial: false, lifetime: 'encounter' }
      ],
      target: { mode: 'self' },
      handlers: [{ on: 'cast', code: 'vars.本战计数 += 1' }]
    }
    assert.equal(attachProgramToCreature(prog, caster).ok, true)
    caster.vars['本战计数'] = 3
    caster.vars['永久计数'] = 7
    autoMemory.value.battleVars['战局开关'] = true
    caster.moveRestrictions = { allow: ['斩击'], deny: 'all', turns: 2 }

    const r1 = settleCreatureNewRound(caster)
    assert.equal(caster.moveRestrictions?.turns, 1)
    assert.equal(r1.logs.length, 0)
    const r2 = settleCreatureNewRound(caster)
    assert.equal(caster.moveRestrictions, undefined)
    assert.ok(r2.logs.some((l) => l.includes('已自动解除')))

    const cleared = cleanupEncounterVars()
    assert.equal(cleared, 2)
    assert.equal('本战计数' in caster.vars, false)
    assert.equal(caster.vars['永久计数'], 7)
    assert.equal('战局开关' in autoMemory.value.battleVars, false)
  } finally {
    Creatures.value = prevCreatures
    autoMemory.value.battleVars = prevBattle
  }
})

test('importProgramJson / importMovePackJson 返回字段级错误修复提示', () => {
  const badSingle = importProgramJson(
    JSON.stringify({ schema: 2, name: '', params: [], vars: [], handlers: [{ on: 'cast', code: '' }] }),
    { allowScript: true }
  )
  assert.equal(badSingle.ok, false)
  assert.match(badSingle.error ?? '', /招式名称|name/)
  assert.match(badSingle.error ?? '', /target/)
  assert.ok((badSingle.details?.length ?? 0) >= 2)

  const badPack = importMovePackJson(
    JSON.stringify({
      format: 'pmdnd-move-pack',
      version: 1,
      packName: '损坏包',
      programs: [{ schema: 2, name: '坏招式', target: { mode: 'bogus' }, handlers: [{ on: 'cast', code: '' }] }]
    }),
    { allowScript: true }
  )
  assert.equal(badPack.ok, false)
  assert.equal(badPack.failed.length, 1)
  assert.match(badPack.failed[0], /坏招式（.*目标规则无效.*）/)
})

test('mapOverlayHelpers: 移动红线切分、借机离开检测与角标格式化', () => {
  const within = splitSegmentAtDistance({ x: 0, y: 0 }, { x: 3, y: 4 }, 6)
  assert.equal(within.exceeded, false)
  assert.equal(within.excessStart, null)
  assert.deepEqual(within.reachableEnd, { x: 3, y: 4 })

  const over = splitSegmentAtDistance({ x: 0, y: 0 }, { x: 10, y: 0 }, 4)
  assert.equal(over.exceeded, true)
  assert.deepEqual(over.reachableEnd, { x: 4, y: 0 })
  assert.deepEqual(over.excessStart, { x: 4, y: 0 })
  assert.deepEqual(over.excessEnd, { x: 10, y: 0 })

  const mover = makeTestCreature('M', '主角', '玩家')
  const enemy = makeTestCreature('E', '哥布林', '敌方')
  const usedEnemy = makeTestCreature('U', '已借机敌', '敌方')
  usedEnemy.opportunityMark = true
  const ally = makeTestCreature('A', '队友', '友方')
  const tokens = [
    { code: 'M', x: 0, y: 0, elevation: 0 },
    { code: 'E', x: 1, y: 0, elevation: 0 },
    { code: 'U', x: 1, y: 0, elevation: 0 },
    { code: 'A', x: 0, y: 1, elevation: 0 }
  ]
  const opp = findOpportunityLeavingCreatures(
    'M',
    mover,
    { x: 0, y: 0 },
    { x: 5, y: 0 },
    tokens,
    [mover, enemy, usedEnemy, ally]
  )
  assert.deepEqual(opp.map((c) => c.code()), ['E'])

  assert.equal(calcAimAngleDeg({ x: 0, y: 0 }, { x: 0, y: 5 }), 90)
  assert.equal(formatElevationBadge(0), '')
  assert.equal(formatElevationBadge(3), 'H+3m')
  assert.equal(formatElevationBadge(-2.5), 'H-2.5m')
  assert.deepEqual(
    formatEnvSummary({
      weatherLayers: { 暴晒: 5, 下雨: 0 },
      fieldLayers: { 电气场地: 3 },
      surfaceLayers: {}
    }),
    ['暴晒 5', '电气场地 3']
  )

  const dash = buildAimDrawing({ shape: 'dash', range: 6, width: 1 }, { x: 0, y: 0 }, { x: 6, y: 0 })
  assert.equal(dash?.type, 'polygon')
  const cone = buildAimDrawing({ shape: 'cone', range: 5, angle: 60 }, { x: 0, y: 0 }, { x: 0, y: 5 })
  assert.equal(cone?.type, 'cone')
  assert.equal(cone?.angle, 60)
})

test('runtime: 注入 ctx.aimDir / ctx.aimPoint / ctx.aimLength', () => {
  const caster = makeTestCreature('A', '喷火龙', '玩家')
  const prog: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.aim-ctx',
    name: '火焰轮',
    params: [],
    vars: [],
    target: { mode: 'manual' },
    aim: { shape: 'dash', range: 6, width: 1, side: 'enemy' },
    handlers: [
      {
        on: 'cast',
        code: 'log(ctx.aimDir, ctx.aimLength, ctx.aimPoint.x, ctx.aimPoint.y)'
      }
    ]
  }
  const res = runProgram({
    program: prog,
    world: { creatures: [caster], battleVars: {}, moveVars: {}, tokens: [], env: new EnvMemory() },
    casterCode: 'A',
    targetCodes: [],
    params: {},
    moveName: '火焰轮',
    powerIdx: 0,
    moveKey: 'A::火焰轮',
    seed: 1,
    mapControl: false,
    aimDir: 90,
    aimPoint: { x: 2, y: 5 },
    aimLength: 6
  })
  assert.equal(res.ok, true, res.error)
  assert.deepEqual(res.logs, ['90 6 2 5'])
})

test('D6/D16/D23/D28/D39/D46/D49/D50: 中频候补 P2 API 回归', () => {
  const caster = makeTestCreature('A', '测试者', '玩家')
  const enemy = makeTestCreature('B', '靶子', '敌方')
  caster.maxHP = () => 100
  caster.currentHP = 90
  caster.tempHP = 0
  caster.battleLv = () => 50
  caster.getAttackAttributeByName = () => 100
  enemy.maxHP = () => 500
  enemy.currentHP = 500
  enemy.battleLv = () => 50
  enemy.getAttributeByName = () => 50
  enemy.typeMdfRace.value[ElemType.nameList.indexOf('火')] = -2

  // D16: onAttackRolled passive on enemy
  const rolledLog: string[] = []
  enemy.moves.push({
    name: '掷骰侦测',
    ring: 1,
    elemType: '无属性',
    psType: '物理',
    inMemory: '是',
    powerList: [],
    auto: {
      schema: IR_SCHEMA,
      id: 'test.d16-passive',
      name: '掷骰侦测',
      params: [],
      vars: [],
      target: { mode: 'self' },
      handlers: [
        {
          on: 'onAttackRolled',
          code: 'log("rolled:" + ctx.rawRoll + ":" + ctx.hit)'
        }
      ]
    }
  } as never)

  const env = new EnvMemory()
  env.setWeather('下雨', 5)

  const prog: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.mid-p2-batch',
    name: '中频P2测试',
    params: [],
    vars: [],
    target: { mode: 'manual' },
    statuses: [
      {
        name: '厚壳',
        accumulate: true,
        stack: 1,
        lossOnTurn: 1,
        lossOnHit: 0,
        lossOnHeal: 0,
        grandMdf: 0,
        onAttackMdf: 0,
        underAttackMdf: 0,
        incomingDamageMod: -1,
        movMdfPerStack: -1
      }
    ],
    handlers: [
      {
        on: 'cast',
        code: [
          // D28: overflow heal -> shield
          'const healed = heal(caster, 30, { toShield: true })',
          'log("d28:" + healed + ":" + caster.tempHP)',
          // D50: pre-roll natural & pass into damage
          'const nat = rollAttackNatural()',
          'const d1 = damage(targets[0], 100, { type: "火", natural: 15, noFumble: true })',
          // D46: ignoreResistFrom + typeMdfParts
          'const parts = targets[0].typeMdfParts("火")',
          'const d2 = damage(targets[0], 100, { type: "火", natural: 15, noFumble: true, ignoreResistFrom: ["race"] })',
          'log("d46:" + parts.race + ":" + (d2.damage > d1.damage))',
          // D6: refreshStatus & movMdfPerStack + D23: statusEffects + D39: incomingDamageMod
          'status(targets[0], "厚壳", 2)',
          'const ref = refreshStatus(targets[0], "厚壳", 4)',
          'const eff = targets[0].statusEffects("厚壳")',
          'const d3 = damage(targets[0], 100, { type: "火", natural: 15, noFumble: true, ignoreResistFrom: ["race"] })',
          'log("d6:" + ref + ":" + eff[0].movMdfPerStack + ":" + (d3.damage < d2.damage))',
          // D49: statusBaseOf
          'log("d49:" + statusBaseOf(caster, "潮湿") + ":" + (nat >= 1 && nat <= 20))'
        ].join('\n')
      }
    ]
  }
  const res = runProgram({
    program: prog,
    world: { creatures: [caster, enemy], battleVars: {}, moveVars: {}, tokens: [], env },
    casterCode: 'A',
    targetCodes: ['B'],
    params: {},
    moveName: '中频P2测试',
    powerIdx: 0,
    moveKey: 'A::中频P2测试',
    seed: 7,
    mapControl: false
  })
  assert.equal(res.ok, true, res.error)
  assert.equal(res.logs.includes('d28:10:20'), true, `logs=${JSON.stringify(res.logs)}`)
  assert.equal(res.logs.includes('rolled:15:true'), true, `logs=${JSON.stringify(res.logs)}`)
  assert.equal(res.logs.includes('d46:-2:true'), true, `logs=${JSON.stringify(res.logs)}`)
  assert.equal(res.logs.includes('d6:4:-1:true'), true, `logs=${JSON.stringify(res.logs)}`)
  assert.equal(res.logs.includes('d49:5:true'), true, `logs=${JSON.stringify(res.logs)}`)
  assert.equal(rolledLog.length, 0)
})

test('manualDice: 手动投骰磁带逐步暂停、生成菠萝公式、分支跳过与精确重放', () => {
  const caster = makeTestCreature('A', '皮卡丘', '玩家')
  const enemy = makeTestCreature('B', '小火龙', '敌方')
  caster.battleLv = () => 50
  caster.getAttackAttributeByName = () => 100
  caster.getModifierByName = () => 4
  enemy.maxHP = () => 500
  enemy.currentHP = 500
  enemy.battleLv = () => 50
  enemy.getAttributeByName = () => 50
  enemy.skillSave = () => 5

  const prog: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.manual-dice',
    name: '十万伏特测试',
    params: [],
    vars: [],
    target: { mode: 'manual' },
    handlers: [
      {
        on: 'cast',
        code: [
          'const r = damage(targets[0], 100, { type: "电", adv: 1 })',
          'if (r.hit) {',
          '  const sv = save(targets[0], "体质", { dc: 15 })',
          '  log("hit:" + r.natural + ":saveOk=" + sv.ok + ":" + sv.natural)',
          '} else {',
          '  log("miss:" + r.natural)',
          '}'
        ].join('\n')
      }
    ]
  }

  const run = (manualRolls: number[]) =>
    runProgram({
      program: prog,
      world: { creatures: [caster, enemy], battleVars: {}, moveVars: {}, tokens: [], env: new EnvMemory() },
      casterCode: 'A',
      targetCodes: ['B'],
      params: {},
      moveName: '十万伏特测试',
      powerIdx: 0,
      moveKey: 'A::十万伏特测试',
      seed: 1,
      mapControl: false,
      manualDice: true,
      manualRolls
    })

  // Step 0: should pause at attack roll with Boluo advantage formula {2d20kh1+4}
  const s0 = run([])
  assert.equal(s0.ok, false)
  assert.equal(s0.error, undefined)
  assert.equal(s0.pendingRoll?.kind, 'attack')
  assert.equal(s0.pendingRoll?.formula, '{2d20kh1+4}')
  assert.equal(s0.pendingRoll?.bonus, 4)
  assert.equal(s0.pendingRoll?.min, 5)
  assert.equal(s0.pendingRoll?.max, 24)
  assert.equal(s0.pendingRoll?.index, 0)

  // Step 1 (total = 19 -> natural 15): should pause at Constitution save {1d20+5}
  const s1 = run([19])
  assert.equal(s1.ok, false)
  assert.equal(s1.pendingRoll?.kind, 'save')
  assert.equal(s1.pendingRoll?.formula, '{1d20+5}')
  assert.equal(s1.pendingRoll?.bonus, 5)
  assert.equal(s1.pendingRoll?.min, 6)
  assert.equal(s1.pendingRoll?.max, 25)
  assert.equal(s1.pendingRoll?.index, 1)

  // Step 2 (total = 23 -> natural 18): completes with exact reverse-computed natural values
  const s2 = run([19, 23])
  assert.equal(s2.ok, true, s2.error)
  assert.equal(s2.pendingRoll, undefined)
  assert.deepEqual(s2.logs, ['hit:15:saveOk=true:18'])

  // Branch check: total = 5 -> natural 1 (fumble) skips save completely
  const sMiss = run([5])
  assert.equal(sMiss.ok, true, sMiss.error)
  assert.equal(sMiss.pendingRoll, undefined)
  assert.deepEqual(sMiss.logs, ['miss:1'])
})

test('dungeonGenerator: deterministic seed, all 3 modes, and fog polygons', () => {
  const a = generateDungeon({
    mode: 'pmd',
    width: 30,
    height: 20,
    seed: 'PMD42',
    sectorsX: 3,
    sectorsY: 2,
    corridorWidth: 1,
    extraLoops: 2,
    hazardDensity: 0.3,
    hazardTile: 'water',
    obstacleDensity: 0.2,
    monsterHouse: true,
    treasureCount: 2,
    trapCount: 2,
    placeStairsAndSpawn: true
  })
  const b = generateDungeon({
    mode: 'pmd',
    width: 30,
    height: 20,
    seed: 'PMD42',
    sectorsX: 3,
    sectorsY: 2,
    corridorWidth: 1,
    extraLoops: 2,
    hazardDensity: 0.3,
    hazardTile: 'water',
    obstacleDensity: 0.2,
    monsterHouse: true,
    treasureCount: 2,
    trapCount: 2,
    placeStairsAndSpawn: true
  })
  assert.deepEqual(a, b)
  assert.ok(a.rooms.length >= 2)
  assert.ok(a.markers.some((m) => m.kind === 'spawn'))
  assert.ok(a.markers.some((m) => m.kind === 'stairs_down'))
  assert.ok(a.rooms.some((r) => r.isMonsterHouse))

  const fog = buildDungeonFogPolygons(a)
  assert.equal(fog.length, a.rooms.filter((r) => !r.isStart).length)

  const large = generateDungeon({
    mode: 'large',
    width: 24,
    height: 16,
    seed: 'BOSS1',
    monsterHouse: true,
    placeStairsAndSpawn: true
  })
  assert.equal(large.rooms.length, 1)
  assert.equal(large.rooms[0].isMonsterHouse, true)
  assert.equal(buildDungeonFogPolygons(large).length, 1)

  const cave = generateDungeon({
    mode: 'cave',
    width: 28,
    height: 18,
    seed: 'CAVE7',
    placeStairsAndSpawn: true
  })
  let floorCount = 0
  for (const row of cave.tiles) {
    for (const tile of row) {
      if (tile === 'floor') floorCount++
    }
  }
  assert.ok(floorCount > 30)
  assert.equal(buildDungeonFogPolygons(cave).length, 1)
})

test('dungeonTilesetPack: normalizeBlobMask drops orphaned diagonals', () => {
  // NE (16) without both N (1) and E (2) must be cleared
  assert.equal(normalizeBlobMask(16), 0)
  assert.equal(normalizeBlobMask(1 | 16), 1)
  assert.equal(normalizeBlobMask(1 | 2 | 16), 1 | 2 | 16)
  // Full 8 neighbors stays 255
  assert.equal(normalizeBlobMask(255), 255)
  const { maskToCoord, fullCoord } = buildMaskLookup([
    { row: 0, col: 0, mask: 2 | 4 | 32 },
    { row: 1, col: 1, mask: 255 }
  ])
  assert.deepEqual(maskToCoord.get(2 | 4 | 32), { row: 0, col: 0 })
  assert.deepEqual(fullCoord, { row: 1, col: 1 })
})

test('createEmptyDungeon: builds walled blank room ready for painting', () => {
  const m = createEmptyDungeon(20, 14, 'BLANK', 'floor')
  assert.equal(m.width, 20)
  assert.equal(m.height, 14)
  assert.equal(m.tiles[0][0], 'wall')
  assert.equal(m.tiles[13][19], 'wall')
  assert.equal(m.tiles[5][5], 'floor')
  assert.equal(m.markers.length, 0)
})

test('dungeonGenerator: traps stay inside open room interior and away from spawn/stairs', () => {
  for (let i = 0; i < 20; i++) {
    const m = generateDungeon({
      mode: 'pmd',
      width: 30,
      height: 20,
      seed: `TRAP-${i}`,
      sectorsX: 3,
      sectorsY: 2,
      corridorWidth: 1,
      trapCount: 6,
      placeStairsAndSpawn: true
    })
    const spawn = m.markers.find((mk) => mk.kind === 'spawn')
    const exit = m.markers.find((mk) => mk.kind === 'stairs_down')
    const traps = m.markers.filter((mk) => mk.kind === 'trap')
    for (const t of traps) {
      // Must be strictly inside some room
      assert.ok(
        m.rooms.some((r) => t.x > r.x && t.x < r.x + r.w - 1 && t.y > r.y && t.y < r.y + r.h - 1),
        `trap (${t.x},${t.y}) should be inside room interior`
      )
      // Must keep safe distance from spawn and stairs
      if (spawn) assert.ok(Math.abs(t.x - spawn.x) + Math.abs(t.y - spawn.y) > 2)
      if (exit) assert.ok(Math.abs(t.x - exit.x) + Math.abs(t.y - exit.y) > 1)
    }
  }
})

test('dungeonGenerator: room merging, edge doorways, and water islands remain valid', () => {
  let sawWideMergedRoom = false
  let sawWater = false
  for (let i = 0; i < 25; i++) {
    const m = generateDungeon({
      mode: 'pmd',
      width: 44,
      height: 30,
      seed: `ADV-${i}`,
      sectorsX: 4,
      sectorsY: 3,
      corridorWidth: i % 2 === 0 ? 1 : 2,
      extraLoops: 2,
      hazardTile: 'water',
      hazardDensity: 0.7,
      monsterHouse: true,
      placeStairsAndSpawn: true,
      trapCount: 4
    })
    assert.ok(m.rooms.length >= 1)
    if (m.rooms.some((r) => r.w >= 14 || r.h >= 12)) sawWideMergedRoom = true
    if (m.tiles.some((row) => row.some((t) => t === 'water'))) sawWater = true
  }
  assert.ok(sawWideMergedRoom, 'expected at least one merged larger room across 25 seeds')
  assert.ok(sawWater, 'expected water features across 25 seeds')
})

test('assetStore: 外置/还原图片往返一致且能清理无引用文件', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmdnd-asset-test-'))
  try {
    const sampleDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII='
    const raw = JSON.stringify({
      creatures: [{ code: 'c1' }],
      map: { assets: [{ key: 'bg', dataUrl: sampleDataUrl }] }
    })
    const { json, characterCount } = externalizeQuickSaveAssets(raw, dir)
    assert.equal(characterCount, 1)
    assert.ok(json.includes('asset-ref:'))
    writeFileAtomic(path.join(dir, 'quick-slot-1.json'), json)

    const hydrated = JSON.parse(hydrateQuickSaveAssets(json, dir)) as {
      map: { assets: Array<{ dataUrl: string }> }
    }
    assert.equal(hydrated.map.assets[0].dataUrl, sampleDataUrl)

    const orphan = path.join(dir, 'assets', 'orphan.png')
    fs.writeFileSync(orphan, Buffer.from([1, 2, 3]))
    assert.equal(cleanupUnusedAssets(dir), 1)
    assert.equal(fs.existsSync(orphan), false)
    assert.equal(cleanupUnusedAssets(dir), 0)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('handleHP: 护盾倍率、叠盾与临时降上限时治疗边界', () => {
  assert.deepEqual(handleHP([50, 10], 100, [-6, 0], 2), [49, 0])
  assert.deepEqual(handleHP([50, 10], 100, [0, 8], 1, true), [50, 18])
  assert.deepEqual(handleHP([120, 0], 100, [20, 0]), [120, 0])
  assert.deepEqual(handleHP([90, 0], 100, [20, 0]), [100, 0])
})

test('library: localStorage 配额满时 saveProgram / importMovePackJson 返回失败并回滚', () => {
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
      removeItem: () => {}
    }
  })
  try {
    const beforeCount = userPrograms.value.length
    const prog: MoveProgram = {
      schema: IR_SCHEMA,
      id: 'user.quota.test',
      name: '配额测试招式',
      params: [],
      vars: [],
      target: { mode: 'manual' },
      handlers: [{ on: 'cast', code: 'hint("ok")' }]
    }
    const saveRes = saveProgram(prog)
    assert.equal(saveRes.ok, false)
    assert.equal(userPrograms.value.length, beforeCount)

    const packRes = importMovePackJson(
      JSON.stringify({ format: 'pmdnd-move-pack', version: 1, packName: '测试包', programs: [prog] }),
      { allowScript: true }
    )
    assert.equal(packRes.ok, false)
    assert.ok(packRes.error?.includes('localStorage'))
    assert.equal(userPrograms.value.length, beforeCount)
  } finally {
    if (prevDescriptor) Object.defineProperty(globalThis, 'localStorage', prevDescriptor)
    else delete (globalThis as { localStorage?: unknown }).localStorage
  }
})

test('onEnemyCast: 第三方角色的 hint 反应会进入 reactionOffers 且默认目标指向施法者 A', () => {
  const casterA = makeTestCreature('A', '角色A', '敌方')
  const targetB = makeTestCreature('B', '角色B', '玩家')
  const reactorC = makeTestCreature('C', '角色C', '玩家')

  const atkProg: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.atk.a',
    name: '撞击',
    params: [],
    vars: [],
    target: { mode: 'manual' },
    handlers: [{ on: 'cast', code: 'for (const t of targets) damage(t, 40)' }]
  }
  const nightShade: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.night.shade',
    name: '黑夜魔影',
    params: [],
    vars: [],
    target: { mode: 'manual' },
    handlers: [
      { on: 'cast', code: 'for (const t of targets) damage(t, 85, { type: "幽灵", attack: "特攻", def: "特防" })' },
      { on: 'onEnemyCast', code: 'hint("黑夜魔影：看见 " + target.name + " 正在施放「" + moveName + "」")' }
    ]
  }
  const mvC = new Move('是', 3, '黑夜魔影', '幽灵', '无加成', [], '', '', '', '', 0, '', '', '', '', 0, 0, '', '', '', '', '', '')
  mvC.auto = nightShade
  reactorC.moves.push(mvC)

  const res = runProgram({
    program: atkProg,
    world: { creatures: [casterA, targetB, reactorC], battleVars: {}, moveVars: {} },
    casterCode: 'A',
    targetCodes: ['B'],
    params: {},
    moveName: '撞击',
    powerIdx: 0,
    moveKey: 'A::撞击',
    seed: 1,
    mapControl: false
  })
  assert.equal(res.ok, true)
  const offer = res.reactionOffers?.find((o) => o.ownerCode === 'C' && o.moveName === '黑夜魔影')
  assert.ok(offer, 'expected reaction offer for reactor C')
  assert.equal(offer.event, 'onEnemyCast')
  assert.equal(offer.defaultTargetCode, 'A')
})

test('formatPlanReport: 待定反应按时序输出且相同掷骰行不重复', () => {
  const roll = { label: '攻击掷骰 → 冰晶', detail: 'D20=20+6=26 暴击，倍率 180%', value: 20 }
  const rxDiffs = [
    { kind: 'pp' as const, owner: '夜银河', label: 'PP', before: '1760', after: '1580', reason: '使用招式 黑夜魔影' },
    { kind: 'resource' as const, owner: '夜银河', label: '反应', before: '1', after: '0', reason: '资源调整' },
    { kind: 'status' as const, owner: '弗雷姆', label: '恍惚', before: '0', after: '3', reason: '施加状态' },
    { kind: 'hp' as const, owner: '弗雷姆', label: 'HP', before: '5484', after: '5481', reason: '幽灵伤害' }
  ]
  const mainDiffs = [
    { kind: 'hp' as const, owner: '冰晶', label: 'HP', before: '2314', after: '1895', reason: '火伤害（暴击）' },
    { kind: 'resource' as const, owner: '弗雷姆', label: '动作', before: '1', after: '0', reason: '资源调整' }
  ]
  const report = formatPlanReport(
    {
      ok: true,
      seed: 1,
      rolls: [roll],
      preReactionRolls: [roll],
      preReactionEntries: [{ header: '夜银河使用了黑夜魔影。', diffs: rxDiffs }],
      diffs: [...rxDiffs, ...mainDiffs],
      logs: ['夜银河使用了黑夜魔影。'],
      trace: [],
      warnings: []
    },
    { casterName: '弗雷姆', moveName: '火花', targetNames: ['冰晶'], includeWarnings: false }
  )
  const lines = report.split('\n')
  assert.equal(lines.filter((l) => l.includes('攻击掷骰 → 冰晶')).length, 1)
  const rxIdx = lines.indexOf('夜银河使用了黑夜魔影。')
  const dazeIdx = lines.findIndex((l) => l.includes('弗雷姆 恍惚'))
  const flameHpIdx = lines.findIndex((l) => l.includes('弗雷姆 HP'))
  assert.ok(rxIdx > 0 && rxIdx < dazeIdx && dazeIdx < flameHpIdx)
})

test('attackCritThreshold / critThresholdDelta: 多来源暴击阈值偏移可叠加', () => {
  const caster = makeTestCreature('A', '战士', '玩家')
  const enemy = makeTestCreature('B', '木桩', '敌方')
  caster.battleLv = () => 50

  const weaponPassive: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.weapon-crit',
    name: '武器锐锋',
    params: [],
    vars: [],
    target: { mode: 'self' },
    handlers: [{ on: 'onBeforeAttack', code: 'attackCritThreshold(-1)' }]
  }
  const classPassive: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.class-crit',
    name: '冠军暴击',
    params: [],
    vars: [],
    target: { mode: 'self' },
    handlers: [{ on: 'onBeforeAttack', code: 'attackCritThreshold(-1)' }]
  }
  const strike: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.crit-strike',
    name: '劈砍',
    params: [],
    vars: [],
    target: { mode: 'manual' },
    handlers: [
      {
        on: 'cast',
        code: [
          'const r17 = damage(targets[0], 50, { natural: 17 })',
          'const r18 = damage(targets[0], 50, { natural: 18 })',
          'log("r17=" + r17.crit + " r18=" + r18.crit)'
        ].join('\n')
      }
    ]
  }
  assert.equal(attachProgramToCreature(weaponPassive, caster).ok, true)
  assert.equal(attachProgramToCreature(classPassive, caster).ok, true)

  const res1 = runProgram({
    program: strike,
    world: { creatures: [caster, enemy], battleVars: {}, moveVars: {}, tokens: [], env: new EnvMemory() },
    casterCode: 'A',
    targetCodes: ['B'],
    params: {},
    moveName: '劈砍',
    powerIdx: 0,
    moveKey: 'A::劈砍',
    seed: 1,
    mapControl: false
  })
  assert.equal(res1.ok, true, res1.error)
  assert.deepEqual(res1.logs, ['r17=false r18=true'])

  // 再验证 nextAttackMod 的 critThresholdDelta 叠加（两个 -1 → 18 暴击，且消耗后恢复 20）
  const caster2 = makeTestCreature('C', '游侠', '玩家')
  const enemy2 = makeTestCreature('D', '靶子', '敌方')
  caster2.battleLv = () => 50
  const buffAndStrike: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.crit-queue',
    name: '队列暴击',
    params: [],
    vars: [],
    target: { mode: 'manual' },
    handlers: [
      {
        on: 'cast',
        code: [
          'nextAttackMod(caster, { critThresholdDelta: -1, uses: 1 })',
          'nextAttackMod(caster, { critThresholdDelta: -1, uses: 1 })',
          'const a = damage(targets[0], 50, { natural: 18 })',
          'const b = damage(targets[0], 50, { natural: 18 })',
          'log("a=" + a.crit + " b=" + b.crit)'
        ].join('\n')
      }
    ]
  }
  const res2 = runProgram({
    program: buffAndStrike,
    world: { creatures: [caster2, enemy2], battleVars: {}, moveVars: {}, tokens: [], env: new EnvMemory() },
    casterCode: 'C',
    targetCodes: ['D'],
    params: {},
    moveName: '队列暴击',
    powerIdx: 0,
    moveKey: 'C::队列暴击',
    seed: 1,
    mapControl: false
  })
  assert.equal(res2.ok, true, res2.error)
  assert.deepEqual(res2.logs, ['a=true b=false'])

  // 绝对值 critThreshold 与相对偏移 critThresholdDelta 混用：先取最小基础阈值 19，再叠加 -1 → 18
  const caster3 = makeTestCreature('E', '圣武士', '玩家')
  const enemy3 = makeTestCreature('F', '木偶', '敌方')
  caster3.battleLv = () => 50
  assert.equal(attachProgramToCreature(weaponPassive, caster3).ok, true)
  const mixedStrike: MoveProgram = {
    schema: IR_SCHEMA,
    id: 'test.crit-mixed',
    name: '混合暴击',
    params: [],
    vars: [],
    target: { mode: 'manual' },
    handlers: [
      {
        on: 'cast',
        code: [
          'nextAttackMod(caster, { critThreshold: 19, uses: 2 })',
          'const m17 = damage(targets[0], 50, { natural: 17 })',
          'const m18 = damage(targets[0], 50, { natural: 18 })',
          'log("m17=" + m17.crit + " m18=" + m18.crit)'
        ].join('\n')
      }
    ]
  }
  const res3 = runProgram({
    program: mixedStrike,
    world: { creatures: [caster3, enemy3], battleVars: {}, moveVars: {}, tokens: [], env: new EnvMemory() },
    casterCode: 'E',
    targetCodes: ['F'],
    params: {},
    moveName: '混合暴击',
    powerIdx: 0,
    moveKey: 'E::混合暴击',
    seed: 1,
    mapControl: false
  })
  assert.equal(res3.ok, true, res3.error)
  assert.deepEqual(res3.logs, ['m17=false m18=true'])
})
