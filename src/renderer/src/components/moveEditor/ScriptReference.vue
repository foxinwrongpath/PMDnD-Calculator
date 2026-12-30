<script setup lang="ts">
import { BUILTIN_DOC_GROUPS, CONTEXT_BINDINGS, EVENT_HINTS } from '@renderer/automation/scriptScope'
import { EVENT_LABELS, type EventName } from '@renderer/automation/ir'

const EVENTS = Object.keys(EVENT_LABELS) as EventName[]
</script>

<template>
  <details class="script-ref">
    <summary class="sr-summary">代码参考：上下文变量 / 内置函数 / 事件</summary>

    <div class="sr-block">
      <h4 class="sr-title">上下文变量（处理器与自定义函数里可直接使用）</h4>
      <p class="sr-line">
        <code>api</code> 内置函数对象（<code>api.damage(...)</code> 等价于 <code>damage(...)</code>）；
        <code>ctx</code> 当前执行上下文（<code>ctx.hit / ctx.crit / ctx.totalDamage / ctx.lastDamage / ctx.lastCheck / ctx.target / ctx.attacker / ctx.amount …</code>）
      </p>
      <p class="sr-chips">
        <code v-for="b in CONTEXT_BINDINGS" :key="b" class="sr-chip">{{ b }}</code>
      </p>
      <p class="sr-tip">
        caster / targets / target / attacker 是生物对象：可读取 hp、tempHP、maxHp、pp、maxPP、lv、faction、hpRatio、x、y、elevation、action、currentAction、bonusAction、reaction、currentReaction、mov、currentMov、opportunity、name、code，
        可调用 status('中毒')、hasStatus('中毒')、level('物防')、attr('物攻')、mod('命中')、save('体质')、check('察觉')、var('变量名') 等方法。
        vars.变量名 读写声明的变量（如 vars.剑意 += 1）；参数可直接用名字读取，也可用 params.参数名。
        power 为本次威力，moveType 为属性，ring / baseRing / upcast 为环位。
        反应事件还会注入 attacker、amount（伤害量）、moveName（敌方招式名）、statusName（到期状态名）；触及事件的距离用 ctx.distance 读取。
      </p>
    </div>

    <div v-for="g in BUILTIN_DOC_GROUPS" :key="g.title" class="sr-block">
      <h4 class="sr-title">{{ g.title }}</h4>
      <div v-for="it in g.items" :key="it.name" class="sr-item">
        <code class="sr-sig">{{ it.sig }}</code>
        <span class="sr-desc">{{ it.desc }}</span>
      </div>
    </div>

    <div class="sr-block">
      <h4 class="sr-title">事件</h4>
      <div v-for="e in EVENTS" :key="e" class="sr-item">
        <code class="sr-sig">{{ EVENT_LABELS[e] }}（{{ e }}）</code>
        <span class="sr-desc">{{ EVENT_HINTS[e] }}</span>
      </div>
    </div>

    <p class="sr-tip">
      沙箱限制：不能访问 window / document / fetch / Date / localStorage 等宿主环境，也不能用 Math.random（请用 d20() / dice() 保证可推演）；不支持 async/await；循环有步数守卫（单次执行超过 10 万步会报错）。
      处理器请直接写要执行的语句（只写 () => { ... } 或只声明函数不会执行）；跨招式复用的函数可在「招式库 → 共享函数」中管理。
    </p>
  </details>
</template>

<style scoped>
.script-ref {
  border: 1px solid var(--theme-border);
  border-radius: 8px;
  background: var(--theme-bg-soft);
  font-size: 12px;
}

.sr-summary {
  cursor: pointer;
  padding: 8px 10px;
  font-weight: 500;
  user-select: none;
}

.sr-block {
  padding: 0 10px 10px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.sr-title {
  margin: 6px 0 2px;
  font-size: 12px;
  font-weight: 600;
  color: var(--theme-text);
}

.sr-line,
.sr-tip {
  margin: 0;
  font-size: 11px;
  line-height: 1.6;
  color: var(--theme-text-muted);
}

.sr-chips {
  margin: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.sr-chip {
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--theme-accent-soft);
  color: var(--theme-accent);
  font-size: 11px;
}

.sr-item {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 3px 0;
  border-top: 1px dashed var(--theme-border);
}

.sr-sig {
  font-family: var(--theme-mono, ui-monospace, SFMono-Regular, Consolas, monospace);
  font-size: 11.5px;
  color: var(--theme-text);
}

.sr-desc {
  font-size: 11px;
  line-height: 1.55;
  color: var(--theme-text-muted);
}

code {
  font-family: var(--theme-mono, ui-monospace, SFMono-Regular, Consolas, monospace);
}
</style>
