<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { EditorState } from '@codemirror/state'
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  placeholder as cmPlaceholder
} from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import {
  HighlightStyle,
  bracketMatching,
  indentOnInput,
  syntaxHighlighting
} from '@codemirror/language'
import { javascript } from '@codemirror/lang-javascript'
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
  type Completion,
  type CompletionContext,
  type CompletionResult
} from '@codemirror/autocomplete'
import { lintGutter, linter, type Diagnostic } from '@codemirror/lint'
import { tags } from '@lezer/highlight'
import type { EventName, MoveProgram } from '@renderer/automation/ir'
import { compileSandboxFunction } from '@renderer/automation/sandbox'
import { ScriptError } from '@renderer/automation/values'
import {
  BUILTIN_DOC_GROUPS,
  CONTEXT_BINDINGS,
  fnArgNames,
  scriptArgNames
} from '@renderer/automation/scriptScope'

const props = withDefaults(
  defineProps<{
    modelValue: string
    program?: MoveProgram
    event?: EventName
    /** 若编辑的是自定义函数体，传入其参数名列表以供补全与校验 */
    fnParams?: string[]
    placeholder?: string
    minHeight?: string
    ariaLabel?: string
  }>(),
  {
    minHeight: '140px',
    placeholder: '',
    ariaLabel: '招式脚本编辑器'
  }
)

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

const hostRef = ref<HTMLElement | null>(null)
let view: EditorView | null = null
let syncingFromProp = false

const ENV_COMPLETIONS: Completion[] = [
  { label: 'get', type: 'method', detail: 'env.get(name)', info: '读取天气/气候/场地/地表层数' },
  { label: 'set', type: 'method', detail: 'env.set(name, layers)', info: '设置环境层数' },
  { label: 'add', type: 'method', detail: 'env.add(name, delta)', info: '增减环境层数' },
  { label: 'clear', type: 'method', detail: 'env.clear()', info: '清空当前环境层数' },
  { label: 'list', type: 'method', detail: 'env.list()', info: '列出当前生效的全部环境 [{ name, category, layers }]' },
  { label: 'intensity', type: 'method', detail: 'env.intensity(elem)', info: '读取某元素环境强度' }
]

const CTX_COMPLETIONS: Completion[] = [
  { label: 'event', type: 'property', info: '当前触发事件名' },
  { label: 'caster', type: 'property', info: '施法者 / 被动持有者' },
  { label: 'target', type: 'property', info: '事件目标生物' },
  { label: 'attacker', type: 'property', info: '反应事件中的攻击者/来源' },
  { label: 'amount', type: 'property', info: '伤害/事件数值' },
  { label: 'moveName', type: 'property', info: '招式名' },
  { label: 'statusName', type: 'property', info: '状态名' },
  { label: 'distance', type: 'property', info: '触及事件中的距离（米）' },
  { label: 'hit', type: 'property', info: '最近一次攻击是否命中' },
  { label: 'crit', type: 'property', info: '最近一次攻击是否暴击' },
  { label: 'dealt', type: 'property', info: '最近一次实际造成伤害' },
  { label: 'rawRoll', type: 'property', info: '最近一次攻击原始 d20 掷骰' },
  { label: 'totalDamage', type: 'property', info: '本次执行累计造成伤害' },
  { label: 'lastDamage', type: 'property', info: '最近一次伤害结果对象' },
  { label: 'checkOk', type: 'property', info: '最近一次豁免/检定是否通过' },
  { label: 'checkNatural', type: 'property', info: '最近一次豁免/检定原始骰' },
  { label: 'checkTotal', type: 'property', info: '最近一次豁免/检定总值' },
  { label: 'checkDC', type: 'property', info: '最近一次豁免/检定 DC' },
  { label: 'checkAdvance', type: 'property', info: '最近一次豁免/检定超值/差值' },
  { label: 'checkBonus', type: 'property', info: '最近一次豁免/检定加值' },
  { label: 'lastCheck', type: 'property', info: '最近一次豁免/检定结果对象' },
  { label: 'canceled', type: 'property', info: '当前攻击/伤害是否已取消' },
  { label: 'params', type: 'property', info: '本次施放的参数对象' }
]

/** 常见的生物对象变量名（用于 `caster.` / `target.` / `t.` 成员补全） */
const CREATURE_BINDING_NAMES = new Set([
  'caster',
  'target',
  'attacker',
  't',
  'a',
  'c',
  'enemy',
  'ally',
  'mover',
  'source'
])

const CREATURE_COMPLETIONS: Completion[] = [
  { label: 'hp', type: 'property', info: '当前 HP（推荐；兼容别名 currentHP）' },
  { label: 'currentHP', type: 'property', info: '兼容别名：当前 HP（推荐 hp）' },
  { label: 'tempHP', type: 'property', info: '护盾值' },
  { label: 'maxHP', type: 'property', info: '最大 HP（推荐；兼容别名 maxHp）' },
  { label: 'maxHp', type: 'property', info: '兼容别名：最大 HP（推荐 maxHP）' },
  { label: 'pp', type: 'property', info: '当前 PP（推荐；兼容别名 currentPP）' },
  { label: 'currentPP', type: 'property', info: '兼容别名：当前 PP（推荐 pp）' },
  { label: 'maxPP', type: 'property', info: '最大 PP' },
  { label: 'lv', type: 'property', info: '战斗等级' },
  { label: 'faction', type: 'property', info: '阵营（玩家 / 友方 / 敌方 等）' },
  { label: 'species', type: 'property', info: '种族/种类名' },
  { label: 'gender', type: 'property', info: '性别' },
  { label: 'size', type: 'property', info: '体型格数' },
  { label: 'concentrating', type: 'property', info: '是否正在专注' },
  { label: 'dead', type: 'property', info: '是否倒下（HP ≤ 0）' },
  { label: 'types', type: 'property', info: '当前拥有的属性数组' },
  { label: 'statuses', type: 'property', info: '当前生效的状态列表 [{ name, stacks }]' },
  { label: 'moves', type: 'property', info: '拥有的招式名数组' },
  { label: 'hpRatio', type: 'property', info: 'HP 比例（0–1）' },
  { label: 'x', type: 'property', info: '棋子 X 坐标（需在地图上）' },
  { label: 'y', type: 'property', info: '棋子 Y 坐标（需在地图上）' },
  { label: 'elevation', type: 'property', info: '高度层（米）' },
  { label: 'opportunity', type: 'property', info: '是否已标记借机攻击' },
  { label: 'action', type: 'property', info: '基础动作数' },
  { label: 'currentAction', type: 'property', info: '当前剩余动作' },
  { label: 'bonusAction', type: 'property', info: '基础附赠动作数' },
  { label: 'currentBonusAction', type: 'property', info: '当前剩余附赠动作' },
  { label: 'reaction', type: 'property', info: '基础反应数' },
  { label: 'currentReaction', type: 'property', info: '当前剩余反应' },
  { label: 'mov', type: 'property', info: '基础移动力' },
  { label: 'currentMov', type: 'property', info: '当前剩余移动力' },
  { label: 'name', type: 'property', info: '角色名' },
  { label: 'code', type: 'property', info: '角色代码' },
  { label: 'status', type: 'method', detail: 'status(name)', info: '读取状态层数' },
  { label: 'hasStatus', type: 'method', detail: 'hasStatus(name)', info: '是否拥有状态' },
  { label: 'hasType', type: 'method', detail: 'hasType(elem)', info: '是否拥有指定属性' },
  { label: 'typeMdf', type: 'method', detail: 'typeMdf(elem)', info: '读取对指定属性的抗性/易伤修正' },
  { label: 'hasMove', type: 'method', detail: 'hasMove(name)', info: '是否拥有指定招式' },
  { label: 'level', type: 'method', detail: 'level(stat)', info: '读取能力变化等级（物攻/物防/特攻/特防/速度/HP/PP）' },
  { label: 'attr', type: 'method', detail: 'attr(name)', info: '读取含全部修正后的属性' },
  { label: 'mod', type: 'method', detail: 'mod(name)', info: '读取属性调整值/固定修正' },
  { label: 'save', type: 'method', detail: 'save(skill)', info: '读取豁免加值' },
  { label: 'check', type: 'method', detail: 'check(skill)', info: '读取检定加值' },
  { label: 'saveAdvance', type: 'method', detail: 'saveAdvance(skill)', info: '读取豁免优劣势层数' },
  { label: 'checkAdvance', type: 'method', detail: 'checkAdvance(skill)', info: '读取检定优劣势层数' },
  { label: 'var', type: 'method', detail: 'var(key)', info: '读取已声明变量' },
  { label: 'acc', type: 'method', detail: 'acc()', info: '命中值' },
  { label: 'eva', type: 'method', detail: 'eva()', info: '闪避值' },
  { label: 'maxAction', type: 'method', detail: 'maxAction()', info: '含状态修正的动作上限' },
  { label: 'maxBonusAction', type: 'method', detail: 'maxBonusAction()', info: '含状态修正的附赠动作上限' },
  { label: 'maxReaction', type: 'method', detail: 'maxReaction()', info: '含状态修正的反应上限' },
  { label: 'maxMov', type: 'method', detail: 'maxMov()', info: '含状态修正的移动力上限' }
]

const BUILTIN_COMPLETIONS: Completion[] = BUILTIN_DOC_GROUPS.flatMap((group) =>
  group.items.map((item) => ({
    label: item.name,
    type: 'function',
    detail: item.sig,
    info: item.desc
  }))
)

function buildCompletionResult(context: CompletionContext): CompletionResult | null {
  // 支持中文与 ASCII 标识符；成员补全同时识别 `x.` 与 `targets[0].` 形式
  const memberMatch = context.matchBefore(
    /([\p{L}_][\p{L}\p{N}_]*)(?:\[[^\]\n]*\])?\.([\p{L}\p{N}_]*)/u
  )
  if (memberMatch) {
    const obj = memberMatch[1]
    const dotIdx = memberMatch.text.indexOf('.')
    const from = memberMatch.from + dotIdx + 1
    if (obj == 'vars') {
      const vars = props.program?.vars ?? []
      return {
        from,
        options: vars.map((v) => ({
          label: v.key,
          type: 'variable',
          detail: `${v.scope} · ${v.lifetime}`,
          info: v.label && v.label != v.key ? `${v.label}（初始 ${v.initial}）` : `初始 ${v.initial}`
        }))
      }
    }
    if (obj == 'env') {
      return { from, options: ENV_COMPLETIONS }
    }
    if (obj == 'api') {
      return {
        from,
        options: [...BUILTIN_COMPLETIONS, { label: 'env', type: 'namespace', info: '环境控制对象' }]
      }
    }
    if (obj == 'ctx') {
      return { from, options: CTX_COMPLETIONS }
    }
    if (obj == 'params') {
      const params = props.program?.params ?? []
      return {
        from,
        options: params.map((p) => ({
          label: p.key,
          type: 'property',
          detail: p.type,
          info: p.label && p.label != p.key ? `${p.label}（默认 ${p.default}）` : `默认 ${p.default}`
        }))
      }
    }
    if (CREATURE_BINDING_NAMES.has(obj) || (props.fnParams ?? []).includes(obj)) {
      return { from, options: CREATURE_COMPLETIONS }
    }
    // 其他对象的成员不提供补全，避免把顶层变量列表错误地弹在 `.` 之后
    return null
  }

  const word = context.matchBefore(/[\p{L}_][\p{L}\p{N}_]*/u)
  if (!word && !context.explicit) return null

  const options: Completion[] = [
    ...BUILTIN_COMPLETIONS,
    { label: 'api', type: 'namespace', info: '内置函数对象（api.damage 等价于 damage）' },
    { label: 'ctx', type: 'variable', info: '当前执行上下文对象' },
    ...CONTEXT_BINDINGS.map((name) => ({
      label: name,
      type: 'variable',
      info: name == 'vars' ? '已声明变量代理（vars.变量名）' : '上下文变量'
    }))
  ]

  for (const p of props.program?.params ?? []) {
    options.push({
      label: p.key,
      type: 'variable',
      detail: `参数 · ${p.type}`,
      info: p.label && p.label != p.key ? `${p.label}（默认 ${p.default}）` : `默认 ${p.default}`
    })
  }
  for (const fn of props.program?.functions ?? []) {
    options.push({
      label: fn.name,
      type: 'function',
      detail: `${fn.name}(${(fn.params ?? []).join(', ')})`,
      info: '本招式自定义函数'
    })
  }
  for (const fp of props.fnParams ?? []) {
    options.push({
      label: fp,
      type: 'variable',
      detail: '函数参数'
    })
  }

  return {
    from: word ? word.from : context.pos,
    options,
    validFor: /^[\p{L}\p{N}_]*$/u
  }
}

const scriptLinter = linter(
  (editorView): Diagnostic[] => {
    const code = editorView.state.doc.toString()
    if (!code.trim()) return []
    const argNames = props.program
      ? props.fnParams
        ? fnArgNames(props.program, props.fnParams)
        : scriptArgNames(props.program)
      : []
    try {
      compileSandboxFunction(code, argNames)
      return []
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      let from = 0
      let to = Math.min(code.length, code.indexOf('\n') > 0 ? code.indexOf('\n') : code.length)
      if (e instanceof ScriptError && e.offset !== undefined && e.offset >= 0 && e.offset <= code.length) {
        const line = editorView.state.doc.lineAt(e.offset)
        from = e.offset
        to = Math.max(line.to, Math.min(code.length, from + 1))
      } else if (e instanceof ScriptError && e.line !== undefined) {
        const lineNum = Math.max(1, Math.min(e.line, editorView.state.doc.lines))
        const line = editorView.state.doc.line(lineNum)
        from = line.from
        to = line.to
      }
      return [{ from, to: Math.max(from, to), severity: 'error', message }]
    }
  },
  { delay: 250 }
)

const scriptHighlightStyle = HighlightStyle.define([
  { tag: [tags.keyword, tags.controlKeyword, tags.operatorKeyword], color: 'var(--theme-syntax-keyword)' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--theme-syntax-string)' },
  { tag: [tags.number, tags.bool, tags.null], color: 'var(--theme-syntax-number)' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: 'var(--theme-syntax-comment)', fontStyle: 'italic' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: 'var(--theme-syntax-function)' },
  { tag: [tags.propertyName], color: 'var(--theme-syntax-property)' },
  { tag: [tags.operator, tags.punctuation], color: 'var(--theme-text-muted)' }
])

const editorTheme = EditorView.theme({
  '&': {
    fontSize: '12px',
    fontFamily: 'var(--theme-mono, ui-monospace, SFMono-Regular, Consolas, monospace)',
    backgroundColor: 'var(--theme-surface)',
    color: 'var(--theme-text)',
    border: '1px solid var(--theme-border)',
    borderRadius: '6px',
    overflow: 'hidden'
  },
  '&.cm-focused': {
    outline: 'none',
    borderColor: 'var(--theme-accent)'
  },
  '.cm-scroller': {
    overflow: 'auto',
    lineHeight: '1.6',
    minHeight: 'var(--sce-min-height, 140px)',
    maxHeight: '420px'
  },
  '.cm-content': {
    padding: '6px 0',
    caretColor: 'var(--theme-text)'
  },
  '.cm-line': {
    padding: '0 8px'
  },
  '.cm-gutters': {
    backgroundColor: 'var(--theme-bg-soft)',
    color: 'var(--theme-text-muted)',
    borderRight: '1px solid var(--theme-border)',
    minWidth: '30px'
  },
  '.cm-activeLine': {
    backgroundColor: 'var(--theme-hover)'
  },
  '.cm-activeLineGutter': {
    backgroundColor: 'var(--theme-hover)',
    color: 'var(--theme-text)'
  },
  '.cm-tooltip': {
    backgroundColor: 'var(--theme-surface-raised, var(--theme-surface))',
    color: 'var(--theme-text)',
    border: '1px solid var(--theme-border)',
    borderRadius: '6px',
    boxShadow: '0 6px 20px var(--theme-shadow, rgba(0, 0, 0, 0.16))'
  },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    backgroundColor: 'var(--theme-accent-soft, var(--theme-hover))',
    color: 'var(--theme-text)'
  },
  '.cm-completionDetail': {
    color: 'var(--theme-text-muted)',
    marginLeft: '8px',
    fontSize: '11px'
  }
})

onMounted(() => {
  if (!hostRef.value) return
  const state = EditorState.create({
    doc: props.modelValue ?? '',
    extensions: [
      lineNumbers(),
      highlightActiveLineGutter(),
      history(),
      drawSelection(),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      highlightActiveLine(),
      javascript(),
      syntaxHighlighting(scriptHighlightStyle),
      autocompletion({
        override: [buildCompletionResult],
        activateOnTyping: true
      }),
      lintGutter(),
      scriptLinter,
      cmPlaceholder(props.placeholder),
      EditorView.contentAttributes.of({ 'aria-label': props.ariaLabel }),
      keymap.of([
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...historyKeymap,
        ...completionKeymap,
        indentWithTab
      ]),
      EditorView.updateListener.of((update) => {
        if (!update.docChanged || syncingFromProp) return
        emit('update:modelValue', update.state.doc.toString())
      }),
      editorTheme
    ]
  })
  view = new EditorView({ state, parent: hostRef.value })
})

watch(
  () => props.modelValue,
  (next) => {
    if (!view) return
    const current = view.state.doc.toString()
    if (next === current) return
    syncingFromProp = true
    try {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: next ?? '' }
      })
    } finally {
      syncingFromProp = false
    }
  }
)

onBeforeUnmount(() => {
  view?.destroy()
  view = null
})
</script>

<template>
  <div
    ref="hostRef"
    class="script-code-editor"
    :style="{ '--sce-min-height': minHeight }"
  ></div>
</template>

<style scoped>
.script-code-editor {
  width: 100%;
  min-width: 0;
}
</style>
