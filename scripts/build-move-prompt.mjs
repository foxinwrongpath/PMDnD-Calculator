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
  const { IR_SCHEMA, EVENT_LABELS, CONTEXT_BINDINGS, EVENT_HINTS, BUILTIN_DOC_GROUPS } = mod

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
  lines.push('- `vars[].scope`：`caster` / `target` / `battle` / `move`；`lifetime`：`cast` / `turn` / `round` / `encounter` / `permanent`；`initial` 支持 `number` / `boolean` / `string`。')
  lines.push('')
  lines.push('## 上下文绑定')
  lines.push('')
  lines.push('处理器与自定义函数内可直接使用：`api`、`ctx`、' + CONTEXT_BINDINGS.map((x) => `\`${x}\``).join('、') + '。')
  lines.push('')
  lines.push('- **生物对象推荐属性**：`code`、`name`、`hp`、`tempHP`、`maxHP`、`pp`、`maxPP`、`lv`、`faction`、`species`、`gender`、`size`、`concentrating`、`dead`、`types`、`statuses`、`moves`、`hpRatio`、`x`、`y`、`elevation`、`opportunity`、`action`、`currentAction`、`bonusAction`、`currentBonusAction`、`reaction`、`currentReaction`、`mov`、`currentMov`。')
  lines.push('- **生物对象常用方法**：`status(name)`、`hasStatus(name)`、`hasType(elem)`、`typeMdf(elem)`、`hasMove(name)`、`level(stat)`、`attr(name)`、`mod(name)`、`save(skill)`、`check(skill)`、`saveAdvance(skill)`、`checkAdvance(skill)`、`var(key)`、`acc()`、`eva()`、`maxAction()`、`maxBonusAction()`、`maxReaction()`、`maxMov()`。')
  lines.push('- **`env` 对象**：`env.get(name)`、`env.set(name, layers)`、`env.add(name, delta)`、`env.clear()`、`env.intensity(elem)`、`env.list()`。')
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
