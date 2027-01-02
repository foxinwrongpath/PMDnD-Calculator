import { build } from 'esbuild'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const outDir = mkdtempSync(join(tmpdir(), 'pmdnd-prompt-'))
const outFile = join(outDir, 'scope.mjs')

try {
  await build({
    stdin: {
      contents: `
        export { IR_SCHEMA, EVENT_LABELS } from './src/renderer/src/automation/ir.ts'
        export { damageTypeList, damageAspectList } from './src/renderer/src/model/DataType.ts'
        export {
          CONTEXT_BINDINGS,
          TOP_LEVEL_BUILTINS,
          EVENT_HINTS,
          BUILTIN_DOC_GROUPS
        } from './src/renderer/src/automation/scriptScope.ts'
      `,
      resolveDir: resolve('.'),
      loader: 'ts'
    },
    outfile: outFile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    logLevel: 'silent'
  })

  const mod = await import(`file://${outFile.replace(/\\/g, '/')}`)
  const {
    IR_SCHEMA,
    EVENT_LABELS,
    damageTypeList,
    damageAspectList,
    CONTEXT_BINDINGS,
    EVENT_HINTS,
    BUILTIN_DOC_GROUPS
  } = mod

  const lines = []
  lines.push('# PMDnD 自动招式 AI 编写手册（可直接发给任意 AI）')
  lines.push('')
  lines.push('> 本文件由 `npm run generate:move-prompt` 从 `src/renderer/src/automation/scriptScope.ts` 与 `ir.ts` 自动生成，请勿手工修改。')
  lines.push('> **使用方法**：把本文件内容连同你的招式描述（如招式手册原文或自创设定）一起发给 AI，拿到生成的 `.pmove.json` 后，在计算器「招式库 → 导入 .pmove.json」中导入即可。')
  lines.push('')
  lines.push('## 给 AI 的指令')
  lines.push('')
  lines.push('请根据用户提供的招式描述，只输出一个**合法的 JSON 对象**（可保存为 `.pmove.json`），满足以下要求：')
  lines.push(`1. \`schema\` 固定为 \`${IR_SCHEMA}\`。`)
  lines.push('2. 所有逻辑都是纯 JS **函数体字符串**（不要写外层 `function`）。')
  lines.push('3. 优先使用顶层内置函数（下表），**严禁**使用 `Math.random`、`Date`、`window`、`document`、`fetch`、`eval`、`Function`、`Proxy`、`constructor`、`__proto__`、`prototype`、`async/await`。')
  lines.push('4. 命名规范：`camelCase`；`HP`/`PP`/`DC` 全大写（推荐 `t.hp` / `t.maxHP` / `t.pp` / `t.maxPP`）；`resource()` 推荐 `action` / `bonusAction` / `reaction` / `mov` / `pp` / `hp`；`opts` 键用英文 `camelCase`。')
  lines.push('5. 仅对纯数学、高频状态、冷却/次数、豁免/伤害进行自动化；纯剧情/RP 语义条件（如“舞蹈表演检定优势”）请用 `hint("...")` 输出提示交给 DM/PL 裁定。')
  lines.push('6. 若使用 `delay()`，优先传入本招式 `functions` 里定义的**函数名字符串**（如 `delay(1, "到期结算", { args: [targets[0]], unit: "round" })`），避免箭头函数闭包丢失局部变量。')
  lines.push('7. **先校验条件再产生副作用**：先检查 `targets` 与距离，确认至少有 1 个目标生效后再调用 `concentrate(caster)` 等状态/资源操作。')
  lines.push('8. **严格使用下方的合法枚举值**（例如光属性必须写 `"光耀"`，不能写 `"光"`）；非法值会在导入校验时被直接拦截。')
  lines.push('')
  lines.push('## JSON 结构（IR schema ' + IR_SCHEMA + '）')
  lines.push('')
  lines.push('```json')
  lines.push(JSON.stringify({
    schema: IR_SCHEMA,
    id: 'user.example-move',
    name: '示例招式',
    description: '简短描述（可选）',
    meta: {
      ring: 1,
      power: 50,
      elemType: '火',
      psType: '特殊',
      costPP: 30,
      cooldown: 0,
      maxCharge: 0,
      chargeAt: ''
    },
    params: [{ key: '蓄力', label: '蓄力', type: 'bool', default: false }],
    vars: [{ key: '剑意', scope: 'caster', initial: 0, min: 0, max: 5, lifetime: 'encounter' }],
    target: { mode: 'manual' },
    handlers: [
      {
        on: 'cast',
        code: 'for (const t of targets) {\n  const r = damage(t, power)\n  if (r.hit && !save(t, "体质").ok) status(t, "灼伤", 2)\n}'
      }
    ],
    statuses: [],
    functions: [
      { name: '生命比例', params: ['t'], code: 'return t.hp / Math.max(1, t.maxHP)' }
    ]
  }, null, 2))
  lines.push('```')
  lines.push('')
  lines.push('- `target.mode` 可选：`manual` / `self` / `allEnemies` / `allAllies` / `all` / `inRange`（此时加 `side: "enemy"|"ally"|"any"`, `range: 米`）。')
  lines.push('- `aim`（可选，用于地图范围预览与鼠标指定方向/落点）：`{ shape: "circle" | "cone" | "line" | "rect" | "dash", range?: 米, width?: 米, angle?: 度, side?: "enemy"|"ally"|"any", directionParam?: 参数名 }`。确认瞄准后，运行时可通过 `ctx.aimDir`（度，0=向右、顺时针）、`ctx.aimPoint`（`{ x, y }` 网格米）、`ctx.aimLength`（米）读取。')
  lines.push('- `vars[].scope`：`caster` / `target` / `battle` / `move`；`lifetime`：`cast` / `turn` / `round` / `encounter` / `permanent`；`initial` 支持 `number` / `boolean` / `string`。')
  lines.push('- `statuses[]`（自定义状态，可选）：常用字段 `{ name, accumulate: false, stack: 0, lossOnTurn: 1, lossOnHit: 0, lossOnHeal: 0, maxStack?, opposite?, tags?: string[], movMdf?, attributeMdf?, abilityCheckMdf?, abilitySaveMdf?, typeMdf?, onAttackMdf?, underAttackMdf?, grandMdf?, cannotMove?, noHeal?, cannotConcentrate?, lockDefense?, lockStats? }`；`accumulate` 缺省为 `false`、`stack` 缺省为 `0`，建议显式填写。`name` **不可**与内置状态同名，否则不会生效。')
  lines.push('  - **移动力修正请用 `movMdf`**（如 `"movMdf": -2` 表示移动力 `-2m`，随状态到期自动恢复），**不要**用 `attrMod(t, "速度", -2)`（`速度` 是战斗速度数值，不是米数）。')
  lines.push('  - **`abilitySaveMdf` / `abilityCheckMdf`**：键为六属性中文名（`力量`/`敏捷`/`体质`/`智力`/`感知`/`魅力`），值为优势/劣势层数（负=劣势）。')
  lines.push('- **合法枚举值（校验会直接拦截非法值）**：')
  lines.push('  - `meta.elemType` / `damage(..., { type })`：' + damageTypeList.map((t) => `\`"${t}"\``).join('、') + '。')
  lines.push('  - `damage(..., { aspect })`：' + damageAspectList.map((t) => `\`"${t}"\``).join('、') + '。')
  lines.push('  - `meta.psType`：`物理` / `特殊`；`damage(..., { attack })`：`物攻` / `特攻`；`damage(..., { def })`：`物防` / `特防`。')
  lines.push('  - `meta.chargeAt`：`""`（不自动恢复）/ `"每短休"` / `"每长休"`。')
  lines.push('  - `meta.ring`：`0`–`12` 的整数；`meta.costPP`：`>= 0`（允许非标准 PP，如 4 环 75 PP；若角色已有同名招式则保留角色原 `costPP`，临时升环默认按 `ring / baseRing` 比例缩放）。')
  lines.push('  - 动作消耗（`1动作` / `1附赠` / `1反应`）由角色卡招式本身字段控制，不在 `meta` 中填写。')
  lines.push('')
  lines.push('## 上下文绑定')
  lines.push('')
  lines.push('处理器与自定义函数内可直接使用：`api`、`ctx`、' + CONTEXT_BINDINGS.map((x) => `\`${x}\``).join('、') + '。')
  lines.push('- **地图瞄准上下文**：`ctx.aimDir`（方向角，度，0=向右、顺时针）、`ctx.aimPoint`（`{ x, y }` 网格坐标，米）、`ctx.aimLength`（长度/距离，米）；未通过地图瞄准施放时均为 `null`。')
  lines.push('')
  lines.push('- **生物对象推荐属性**：`code`、`name`、`hp`、`tempHP`、`maxHP`、`pp`、`maxPP`、`lv`、`raceLevel`、`weight`、`totalWeight`、`faction`、`species`、`gender`、`size`、`concentrating`、`dead`、`types`、`statuses`、`moves`、`preparedMoves`、`recentMoves`、`hpRatio`、`x`、`y`、`elevation`、`opportunity`、`action`、`currentAction`、`bonusAction`、`currentBonusAction`、`reaction`、`currentReaction`、`mov`、`currentMov`。')
  lines.push('- **生物对象常用方法**：`status(name)`、`hasStatus(name)`、`hasStatusFrom(name, moveOrCaster)`、`statusMdf(name)`、`hasType(elem)`、`typeMdf(elem)`、`hasMove(name)`、`isPrepared(name)`、`level(stat)`、`attr(name)`、`mod(name)`、`save(skill)`、`check(skill)`、`saveAdvance(skill)`、`checkAdvance(skill)`、`var(key)`、`acc()`、`eva()`、`maxAction()`、`maxBonusAction()`、`maxReaction()`、`maxMov()`。')
  lines.push('- **`env` 对象**：`env.get(name)`、`env.set(name, layers)`、`env.add(name, delta)`、`env.clear()`、`env.intensity(elem)`、`env.list()`。')
  lines.push('')
  lines.push('## 升环与多环位写法')
  lines.push('')
  lines.push('- **上下文变量**：`ring` 为本次施放环位，`baseRing` 为招式基础环位（`meta.ring`），`upcast = Math.max(0, ring - baseRing)`。`ring === 0` 表示戏法，不能升环。')
  lines.push('- **默认升环规则**：当 `upcast > 0` 且未传 `upcastBonus: false` 时，运行时会给**首次** `damage()` 自动追加 **`+10` 威力**；如果招式自带自定义升环缩放（如「每升一环威力 +15」或分档威力表），**必须**传入 `upcastBonus: false` 避免重复叠加。')
  lines.push('- **线性升环示例**：`const p = power + upcast * 15; damage(t, p, { type: "火", upcastBonus: false })`')
  lines.push('- **分档威力/段数/层数示例**：`const p = (ring >= 5 ? 130 : ring >= 3 ? 110 : 90)`、`const hits = (ring >= 4 ? 2 : 1)`、`if (ring >= 4) status(t, "灼伤", 3)`。')
  lines.push('')
  lines.push('## 常用进阶写法速查')
  lines.push('')
  lines.push('- **多模式/属性切换**：用 `params` 定义 `bool`/`string` 开关（如 `转为特殊`、`双目标`），代码里动态传 `damage(t, p, { type: 切换草 ? "草" : "光耀", attack: 转为特殊 ? "特攻" : "物攻", def: 转为特殊 ? "特防" : "物防", modifier: 双目标 ? -1 : 0, upcastBonus: false })`。')
  lines.push('- **豁免招式必传 `noAttackRoll: true`**：先做 `save()` 豁免再结算伤害时，`damage()` 必须传 `noAttackRoll: true`，否则会额外掷一次攻击骰（可能大失败打空或暴击翻倍）。')
  lines.push('- **持续场地优先用 `zone`**：用 `zone.create(...)` / `zone.inZone(target, name)` / `zone.remove(name)` 管理持久区域（不要手写 `vars` 存 X/Y + `Math.hypot`），这样地图才能渲染且可被其他招式清除。')
  lines.push('- **队友判定排除自身**：用 `isAlly(caster, attacker)` 判断“仅免疫队友伤害”时，必须同时写 `attacker.code != caster.code`（避免把自身反伤/代价伤害也免掉）。')
  lines.push('- **联携附伤 / 反伤**：第二段或自身反伤传 `linked: true` 复用同一次攻击掷骰（如 `if (r.hit) damage(caster, 155, { linked: true, type: "一般", modifier: -4 })`）。')
  lines.push('- **距离校验兼容无棋子**：`distance(caster, t)` 在任一方不在地图上时会抛 `ScriptError`。非强制地图招式请写 `let d = null; try { d = distance(caster, t) } catch {} if (d != null && d > 12) { hint("..."); continue }`。')
  lines.push('- **攻击方被动（`onBeforeAttack` / `onDealtCrit`）**：一次性优势或免劣势用 `vars` 计数，触发时扣减并调用 `attackAdv(1)` 或 `ignoreDis()`（免疫所有劣势且保留已有优势）。')
  lines.push('- **状态到期清理避坑（`onStatusExpire`）**：该事件会遍历场上**所有存活且挂载了该招式的生物**触发——多个角色共用同招式时会重复执行，施法者倒下则不会触发。凡是能写在 `statuses[]` 上的修正（`movMdf` / `attributeMdf` / `abilitySaveMdf` 等）**必须优先写进状态定义**让引擎自动回收，避免在 `onStatusExpire` 里手动 `attrMod` 回滚。')
  lines.push('- **防御与反制反应（`onAttacked` / `onDamageIncoming` / `onEnemyCast` / `onBeforeAttack`）**：`preventDamage()` 取消攻击/伤害、`modifyDamage(-20)` 减伤、`redirectDamage(ally)` 转移伤害、`hpFloor(1)` 挺住锁血。若在处理器内调用 `hint("...")`，运行时会自动把该反应提升为预览区可点击按钮（`target.mode === "self"` 打自己，否则 `onEnemyCast` 默认打向正在施法的角色）。')
  lines.push('- **延迟效果与人工提醒**：`delay(2, "到期打击", { unit: "round", args: [targets[0]], confirm: true, description: "到期确认" })`（`"到期打击"` 须写在 `functions` 里）；纯人工/剧情效果用 `remind("标题", "说明", { turns: 10, unit: "round" })` 或 `hint("...")`。')
  lines.push('- **自定义状态**：在 `statuses` 数组中声明，`name` **不可**与内置状态（如灼伤/中毒/麻痹/冻伤等）同名；否则不会生效。')
  lines.push('- **多招式复用的复合公式**：如升环威力、斩杀增伤、连击计数等无需新增特化 API，直接写在 `functions`（或全局共享函数库 `.pfn.json`）里即可。')
  lines.push('')
  lines.push('## 事件列表')
  lines.push('')
  lines.push('| 事件 | 中文名 | 说明 |')
  lines.push('|---|---|---|')
  for (const [key, label] of Object.entries(EVENT_LABELS)) {
    lines.push(`| \`${key}\` | ${label} | ${EVENT_HINTS[key] ?? ''} |`)
  }
  lines.push('')
  lines.push('## 内置函数速查')
  for (const group of BUILTIN_DOC_GROUPS) {
    lines.push('')
    lines.push(`### ${group.title}`)
    lines.push('')
    lines.push('| 函数签名 | 说明 |')
    lines.push('|---|---|')
    for (const item of group.items) {
      lines.push(`| \`${item.sig}\` | ${item.desc} |`)
    }
  }
  lines.push('')

  const targetPath = resolve('docs/ai-move-prompt.md')
  writeFileSync(targetPath, lines.join('\n'), 'utf8')
  console.log(`Generated ${targetPath} (${lines.length} lines)`)
} finally {
  rmSync(outDir, { recursive: true, force: true })
}
