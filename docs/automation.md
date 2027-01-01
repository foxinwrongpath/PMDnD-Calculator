# 自动招式（Automation）代码参考

> 适用版本：PMDnD-Calculator v3.0.4+（代码版，IR schema 2；已覆盖 971 招式审计全部 P1 与高频 P2 API）
> 入口：施法面板「自动结算」；侧栏「工具 → 招式库 / 招式编辑器」；命令面板（Ctrl/⌘+K）搜索「招式」。

## 1. 概念

- **招式程序（IR）**：一份纯 JSON 的招式定义。招式逻辑全部是 **JS 代码**：每个事件处理器是一段 JS 函数体，可调用内置函数、使用上下文变量与自定义函数。旧的图形化积木 / DSL / 表达式引擎已移除。
- **运行时**：在克隆世界上执行脚本「推演」，再以同一随机种子在真实状态上「提交」，所有写操作经过内核 API 并记录差异（Diff），一次撤销全部回滚。
- **内核 API**：伤害/治疗/护盾/状态/资源/变量/地图操作，全部包装现有模型函数（`damageCalcRaw`、`takeHP`、`StatusManager` 等），不复制规则公式。

## 2. 使用流程

1. **招式库**（工具 → 招式库）：分「招式」与「共享函数」两个页签。
   - 招式：新建 / 导入 `.pmove.json` / 复制 / 导出 / 删除；内置示例只读，可「复制并编辑」。点「+ 新建招式」展开模板库（空白、单体伤害、范围伤害、治疗、护盾、增益、持续伤害、延迟效果、被动反击、环位效果）；选模板后打开编辑器改代码，保存后进入招式库。
   - 共享函数：跨招式复用的自定义函数库，可新建 / 编辑 / 删除 / 导入导出 `.pfn.json`；招式编辑器里可把单个函数「存为全局」或从库中「引入副本」（引入后内联到招式，导出的招式包独立可用）。
2. **招式编辑器**：
   - 左侧是**事件处理器**列表：每项选择触发事件（`cast` / `onHit` / `onDamaged` …）并写一段 JS 函数体。代码编辑器支持 JS 语法高亮、自动补全（内置函数、`api` / `ctx` / `vars.` / `env.` / `params.`、生物成员、本招式参数与自定义函数、函数参数）、实时语法与沙箱校验（错误行内标红并定位）、Tab 缩进；下方「代码参考」可展开查看上下文变量、内置函数与事件说明。
   - 右侧声明区：招式数值（环位/威力/属性/类型/PP/冷却/使用次数与恢复时机）、参数、变量（数字 / 开关 / 文本）、自定义状态、自定义函数（支持全局共享函数库）、目标规则。
   - 「挂载到角色」：角色已有同名招式则只替换自动程序并设为已预备（保留原威力/PP/环位等战斗数值；若程序 `meta` 里显式写了冷却 / 使用次数 / 恢复时机，则同步到该招式）；否则按招式数值新建一条已预备招式。
   - 「试算台」：选施法者/目标、威力/属性/类型/参数，只推演不改存档；有自定义函数时可单独调用测试——在克隆世界上干跑，显示返回值、产生的变更条数与日志，不会改动真实角色。
3. **施法面板 → 自动结算**：选施法者与招式，程序自动切换到「招式自带」；调整参数、目标、施放环位与地图开关；「推演」查看差异表/掷骰/日志/计算溯源；「执行」落地（撤销条目为「自动招式：招式名」）。
4. **回合事件**：先攻面板「下一位 / 新轮」会触发已挂载招式的回合处理器并回收生命周期变量（见 §4.3、§4.12）。

## 3. 招式程序结构（IR，schema 2）

```json
{
  "schema": 2,
  "id": "user.xxx",
  "name": "招式名",
  "description": "说明（可选）",
  "meta": { "ring": 1, "power": 50, "elemType": "火", "psType": "特殊", "costPP": 10, "cooldown": 0, "maxCharge": 0, "chargeAt": "" },
  "params": [{ "key": "蓄力", "type": "number", "default": 0 }],
  "vars": [{ "key": "剑意", "scope": "caster", "initial": 0, "max": 5, "lifetime": "encounter" }],
  "target": { "mode": "manual" },
  "handlers": [{ "on": "cast", "code": "for (const t of targets) { damage(t, power) }" }],
  "statuses": [],
  "functions": [{ "name": "生命比例", "params": ["target"], "code": "return target.hp / Math.max(1, target.maxHP)" }]
}
```

- `meta`：挂载到角色时用于创建招式的数值（环位 `ring` 0–12、威力、属性、物理/特殊、PP 消耗、结构化冷却回合数 `cooldown`、最大使用次数 `maxCharge`（0 = 不限）与恢复时机 `chargeAt`（`''` / `'每短休'` / `'每长休'`））。
- `params`：施放时填写的参数。参数名会成为处理器里的顶层变量（如 `治疗量`），也可用 `params.治疗量` 读取。参数名必须是合法 JS 标识符，且不能与内置函数/上下文变量重名。
- `vars`：跨回合保存的状态。`initial` 可为数字、开关（`true/false`）或文本（`"..."`），变量类型由 `initial` 推断，**读写都按该类型强制转换**（如开关变量赋 `1` 会得到 `true`，文本变量赋数字会转成文本；文本变量 `+=` 为拼接）；`min` / `max` 仅对数字变量生效，非数字变量设置会在校验时报错。`scope` 为 `caster` / `target` / `battle` / `move`；`lifetime` 为 `cast`（单次施放结束清除）/ `turn` / `round` / `encounter` / `permanent`。代码里用 `vars.变量名` 读写（自动按作用域归属并夹在 min/max 内），也可用 `getVar / setVar / addVar` 或 `目标.var('变量名')`。
- `target`：`manual` / `self` / `allEnemies` / `allAllies` / `all` / `inRange`（`side`: `enemy|ally|any`，`range`: 米）。
- `aim`（可选）：地图瞄准与范围预览声明 `{ shape: "circle" | "cone" | "line" | "rect" | "dash", range?, width?, angle?, side?, directionParam?, centered?, castRange? }`；不填时保持旧行为。确认瞄准后，方向角/落点/距离会通过 `ctx.aimDir`、`ctx.aimPoint`、`ctx.aimLength` 注入（若指定 `directionParam`，同时写入对应参数）。`centered: true` 使 `circle / rect` 以施法者为中心；`castRange` 为远程圆形 AoE 绘制最大射程圈与超距红字提醒。
- `handlers`：`{ on, code }`。`code` 是一段 JS 函数体（可 `return`，不要写外层 `function`）。只写一个函数表达式（如 `() => { ... }`）或只声明函数不调用不会执行任何逻辑，保存/校验时会报错提示。
- `statuses`：招式包携带的自定义状态定义（保存/施放时注册；不可与内置状态同名）。
- `functions`：自定义函数 `{ name, params, code }`，`code` 是函数体；在处理器中按函数名直接调用。

## 4. 脚本编写

### 4.1 上下文变量（处理器与自定义函数里可直接使用）

| 名称 | 含义 |
|---|---|
| `api` | 内置函数对象（`api.damage(...)` 等价于 `damage(...)`） |
| `ctx` | 当前执行上下文：`ctx.event`、`ctx.target`、`ctx.attacker`、`ctx.amount`、`ctx.moveName`、`ctx.distance`、`ctx.statusName`、`ctx.hit / ctx.crit / ctx.dealt / ctx.rawRoll`、`ctx.totalDamage`、`ctx.lastDamage`、`ctx.lastCheck / ctx.checkOk / ctx.checkNatural / ctx.checkTotal / ctx.checkDC / ctx.checkAdvance / ctx.checkBonus`、`ctx.canceled`、`ctx.params`、`ctx.caster`、`ctx.aimDir / ctx.aimPoint / ctx.aimLength`（地图瞄准注入，未通过地图瞄准时为 `null`） |
| `caster` | 施法者（反应事件中为被动招式持有者） |
| `targets` | 本次施放选中的目标数组（反应/回合事件为空数组） |
| `target` | 事件涉及的目标生物（`cast` 中为 `null`，请遍历 `targets`；`onHit` 等为受伤者；反应事件见 §4.3） |
| `attacker` | 反应事件中的攻击者/来源（普通施放为 `null`） |
| `amount` / `moveName` / `statusName` | 反应事件上下文中的伤害量 / 敌方招式名 / 到期状态名（不适用时为 `0` 或 `''`） |
| `power` | 本次威力（当前选择威力档 / 试算台覆盖） |
| `moveType` | 本次属性（`elemType`） |
| `ring` / `baseRing` / `upcast` | 本次施放环位 / 招式基础环位（0 = 戏法）/ 临时升环数 |
| `params` | 参数对象（也可直接用参数名） |
| `vars` | 变量代理：`vars.剑意` 读取、`vars.剑意 += 1` 写入 |
| `env` | 环境对象：`env.get(name)` / `env.set(name, layers)` / `env.add(name, delta)` / `env.clear()` / `env.intensity(elem)` / `env.list()` |

### 4.2 生物对象

`caster`、`targets[i]`、`target`、`attacker` 以及 `inCircle` 等返回的元素都是生物对象（实时读取当前状态）：

- 属性（推荐名）：`hp`、`tempHP`、`maxHP`、`pp`、`maxPP`、`lv`、`faction`、`species`、`gender`、`size`、`concentrating`、`dead`、`types`、`statuses`、`moves`、`hpRatio`、`x`、`y`、`elevation`、`opportunity`、`action` / `currentAction`、`bonusAction` / `currentBonusAction`、`reaction` / `currentReaction`、`attackAction` / `currentAttackAction`、`mov` / `currentMov`、`name`、`code`（兼容别名：`currentHP` 同 `hp`、`maxHp` 同 `maxHP`、`currentPP` 同 `pp`）。
- 方法：`status('灼伤')`（层数）、`hasStatus('灼伤')`、`hasType('火')`、`typeMdf('火')`、`hasMove('十万伏特')`、`level('物防')`（能力变化等级）、`attr('物攻')`、`mod('命中')`、`save('体质')`（豁免加值）、`check('运动')`（检定加值）、`saveAdvance('体质')` / `checkAdvance('运动')`（优劣势层数）、`var('变量名')`、`acc()`、`eva()`、`maxAction()` / `maxBonusAction()` / `maxReaction()` / `maxMov()`。

### 4.3 事件

| 事件 | 触发时机与可用绑定 |
|---|---|
| `cast` | 施放时（会扣除招式 PP/次数/冷却）。`caster`、`targets`、`power`、`ring`… |
| `afterDamage` | 每次主伤害结算后。`target` 为受伤者；`ctx.lastDamage` / `damage()` 返回值含 `crit/hit/damage` |
| `onHit` / `onCrit` / `onMiss` | 主伤害命中 / 暴击 / 未命中时。`target` 为原目标 |
| `onTurnStart` / `onTurnEnd` | 角色自己的回合开始 / 结束（先攻面板「下一位」推进）。`caster` 为角色 |
| `onRoundStart` / `onRoundEnd` | 轮开始 / 结束（对每个存活角色各触发一次） |
| `onBeforeAttack` | 自身即将发起攻击（掷骰前，攻击方视角）。`target`=被攻击者、`attacker`=自身、`amount`=威力；可 `attackAdv / attackDis / modifyDamage / preventDamage` |
| `onDealtCrit` | 自身造成暴击时（攻击方视角，任意非附伤攻击暴击后触发）。`target`=被暴击者、`attacker`=自身、`amount`=伤害量 |
| `onAttacked` | 即将被攻击（掷骰前）。`target`=被攻击者、`attacker`=攻击者、`amount`=基础威力；可 `preventDamage / attackDis / modifyDamage / redirectDamage / hpFloor / hpFirst` |
| `onDamageIncoming` | 即将受到伤害（掷骰后扣血前）。`amount`=最终伤害；可 `preventDamage / modifyDamage / redirectDamage / hpFloor / hpFirst` |
| `onDamaged` | 受到伤害后（伤害 > 0）。`target`、`attacker`、`amount`；可反击/叠层，不可再修改本次伤害 |
| `onEnemyCast` | 其他角色施放招式前（`cast` 处理器执行前）。`target`=施放者、`moveName`=招式名；不打断施法 |
| `onEnterReach` | 有棋子移动后进入 1.5m 触及范围。`target`=移动者、`ctx.distance`=移动后距离 |
| `onLeaveReach` | 有棋子离开 1.5m 触及范围（借机攻击时机）。`target`=移动者、`ctx.distance`=距离 |
| `onStatusExpire` | 状态层数从 >0 归零（扣层/驱散/自然流逝）。`target`=持有者、`statusName`=状态名 |
| `onDeath` / `onRevive` | HP 从 >0 跨到 ≤0 / 从 ≤0 回到 >0。`target`=死亡者或复活者、`attacker`=来源 |

- 回合事件不扣 PP 与次数；由角色已挂载招式的程序触发。
- 反应事件（`onAttacked / onDamageIncoming / onDamaged / onEnemyCast / onEnterReach / onLeaveReach / onStatusExpire / onDeath / onRevive`）以**已挂载招式（`Move.auto`）的被动形式**生效，详见 §4.9、§4.11、§4.12。
- 同一事件可以写多个处理器，按列表顺序执行。

### 4.4 内置函数（顶层可直接调用，也可写 `api.xxx`）

**伤害 / 治疗 / 状态**

| 函数 | 说明 |
|---|---|
| `damage(target, amount, opts?)` | 攻击/伤害结算（完整公式见 §4.5）。返回 `{ damage, crit, hit, natural, rawRoll, rollPct, modifier, linked, prevented, redirected, attackCanceled }` |
| `heal(target, amount, opts?)` | 治疗。`opts.power: true` 按威力公式；`type / aspect / attack / mod / modifier` 同治疗面板 |
| `shield(target, amount, stack?)` | 获得护盾；`stack: true` 叠加 |
| `status(target, name, stacks?)` | 施加状态（内置或本招式声明的自定义状态），返回施加后层数；`stacks` 为负数时减少/驱散该状态 |
| `removeStatus(target, name?)` | 移除指定状态；省略 `name` 或 `'all'` 清除全部状态 |
| `cleanse(target)` | 清除全部状态 |
| `resource(target, res, delta)` | 调整 `hp / pp / action / bonusAction（兼容 bonus）/ reaction / attackAction（兼容 attack）/ mov` 等资源 |
| `setCooldown(target, moveName, turns)` / `addCooldown(...)` | 设置/增减目标指定招式的冷却回合数 |
| `setCharge(target, moveName, value)` / `addCharge(...)` | 设置/增减目标指定招式的剩余使用次数 |
| `setType(target, types)` / `addType(target, type)` | 临时覆盖或追加目标属性（写入 `typeChange`） |
| `typeMdfMod(target, elem, delta)` | 临时调整目标对某属性/性相的抗性/易伤修正（写入 `typeMdfChange`） |
| `levelMod(target, stat, delta)` | 能力变化等级（物攻/物防/特攻/特防/速度/HP/PP） |
| `levelOf(target, stat)` | 读取能力变化等级 |
| `attrMod(target, stat, delta)` | 固定属性修正（HP/物攻/物防/特攻/特防/速度/PP、命中/闪避/先攻/效应强度/六属性） |

**豁免 / 检定 / 专注 / 回合**

| 函数 | 说明 |
|---|---|
| `save(target, skill, opts?)` | 豁免（`skill` 为六属性或技能名；`opts: { dc, adv, dis }`）。返回 `{ ok, natural, total, dc, advance }`，`ok=true` 表示通过 |
| `check(target, skill, opts?)` | 属性/技能检定，返回值同 `save` |
| `moveDC()` | 当前招式的豁免 DC（施法者 `getMoveDC` + 环境强度） |
| `concentrate(target)` / `endConcentrate(target)` | 开始 / 结束专注 |
| `concentrationSave(target, damage, dc?)` | 专注豁免（失败自动结束专注），返回 `{ ok, natural, total, dc }` |
| `endTurn()` | 标记施法者本回合立即结束（先攻面板「下一位」推进） |
| `dice('2d6+3')` / `d20()` | 确定性掷骰（计入掷骰记录） |
| `delay(turns, callback \| "自定义函数名", opts?)` | 延迟效果：第二个参数可传回调函数或本招式自定义函数名（推荐，避免闭包限制）；`opts.unit` 为 `'round'`（默认）或 `'turn'`，`opts.label` 为标签，`opts.args` 为传给自定义函数的参数数组；见 §4.12 |

**变量 / 日志**

| 函数 | 说明 |
|---|---|
| `getVar(target, key)` / `setVar(target, key, value)` / `addVar(target, key, delta)` | 读写声明过的变量（等价于 `vars.变量名`，可指定归属生物） |
| `log(...parts)` / `warn(text)` | 输出日志（结算后可复制）/ 警告（推演面板显示） |

**反应（仅 `onAttacked` / `onDamageIncoming` 可用，其他事件调用会报错）**

| 函数 | 说明 |
|---|---|
| `preventDamage()` | 取消本次攻击/伤害（免疫） |
| `attackDis(layers?)` | 本次攻击掷骰追加劣势层数（仅 `onAttacked`） |
| `modifyDamage(delta)` | 增减伤害量（不小于 0） |
| `redirectDamage(target)` | 把本次伤害转移给另一个生物 |
| `hpFloor(n)` | 本次伤害不会使 HP 低于 `n` |
| `hpFirst()` | 本次伤害优先扣除 HP（再扣护盾） |

**地图 / 位移 / 环境 / 几何**

| 函数 | 说明 |
|---|---|
| `push(target, distance, dir?, opts?)` / `pull(...)` | 击退 / 拉近（需开启地图控制）；`opts.noOpportunity` 不招致借机 |
| `pathDash(target, dir, distance, opts?)` | 沿方向冲刺（可穿过生物，终点须为空位） |
| `teleportToFree(target, x, y, opts?)` / `moveAdjacent(target, anchor?, opts?)` | 传送到最近空位 / 移动到参照生物（默认施法者）身旁 |
| `setElevation(target, value)` / `elevate(target, delta)` / `elevation(target)` | 设置 / 增减 / 读取高度层（米） |
| `markOpportunity(target)` / `clearOpportunity(target)` / `opportunity(target)` | 借机攻击标记 |
| `inCircle(cx, cy, r, side?)` / `inCone(x, y, dir, len, angle?, side?)` / `inLine(x, y, dir, len, width?, side?)` / `inRect(x1, y1, x2, y2, side?)` | 范围几何选目标，返回生物数组（`side`：`enemy / ally / other / any`） |
| `distance(a, b)` / `angleTo(a, b)` / `isAlly(a, b)` / `isEnemy(a, b)` | 3D 距离 / 方向角（度，0=右、顺时针）/ 友方 / 敌方 |
| `env.get / env.set / env.add / env.clear / env.intensity` | 天气/气候/场地/地表层数与元素环境强度 |
| `moveToken(code, x, y)` / `shiftToken(code, dx, dy)` / `template(shape, x, y, size, angle?)` / `center(code)` | 地图操作（需开启地图控制） |
| `maxRing()` | 施法者的最大环位 |

- 沙箱不提供 `Math.random`（请用 `d20()` / `dice()`），也不允许访问 `window / document / fetch / Date / localStorage / Function` 等宿主环境；`Math.*` 与 `JSON` 可用。
- 不支持 `async/await`；避免写死循环（运行时无法中断同步 JS）。

### 4.5 掷骰与伤害规则

- **优势/劣势（层数制）**：净层数 = 优势 − 劣势。净 +N 层掷 N+1 个 d20 取最高；净 −N 层掷 N+1 个 d20 取最低。`save/check` 自动叠加目标状态优劣势，也可用 `adv / dis` 追加；攻击掷骰用 `damage(..., { adv, dis })`。
- **豁免/检定**：自然 1 必败、自然 20 必成；净优势 ≥ 99 自动成功、≤ −99 自动失败；`dc` 省略时取 `moveDC()`。
- **伤害公式**：`威力 × 攻击方挑战等级/100 × 攻击能力值/防御能力值 × 属性一致倍率 × 伤害修正倍率 × 攻击掷骰倍率`。
- **威力治疗**：`heal(t, 115, { power: true, mod: '体质', modifier: -2 })` 按与手动治疗模式一致的公式计算（战斗等级固定按 100；攻击属性缺省 `特防`，可用 `attack` 指定；`mod` 为施法关键属性；`modifier` 为治疗修正）。
  - 伤害/治疗修正倍率：`x ≥ 0 → (2+x)/2`；`x < 0 → 2/(2−x)`。
  - 攻击掷骰倍率：暴击 `(原始掷骰 + d + max(0,a) + 10)/20`；大失败 `0`；其他 `(原始掷骰 + d + a)/20`。`d` = 施法属性调整值 + 状态攻击修正；`a` = 命中 − 回避。
- **`damage` 选项**：
  - `type / def / attack / aspect / mod`：属性、防御项（物防/特防）、攻击属性（物攻/特攻/物防/特防/速度）、性相、关键属性。
  - `adv / dis`：攻击掷骰优劣势层数。
  - `modifier`：伤害修正 x（中文别名 `伤害修正`）。
  - `critThreshold`：暴击阈值（默认 20）；`canCrit: false` 不能暴击；`noFumble: true` 原始掷骰 1 不归零；`ignoreMissPenalty: true` 命中回避加值 a 不小于 0。
  - `upcastBonus: false`：关闭临时升环默认的「首次伤害威力 +10」。
  - `linked: true`：附伤/反伤——不重新掷骰，继承最近一次普通攻击的掷骰结果与伤害修正（可用 `modifier` 覆盖），不触发 `onHit/onCrit/onMiss/afterDamage`，不覆盖 `ctx.lastDamage`，但计入 `ctx.totalDamage`；主攻击未命中则附伤为 0；此前没有普通攻击时报错。
  - `noAttackRoll: true`：无需攻击掷骰（豁免伤害等）——不掷 d20、不暴击/不大失败，固定按原始掷骰 10 + 攻击掷骰加值 d 计算倍率；`natural/rawRoll` 记为 10，`crit=false`；仍触发 `onAttacked / onDamageIncoming` 与 `afterDamage / onHit`（不触发 `onCrit`；最终伤害为 0 时触发 `onMiss`）。
  - `shieldRatio`：护盾伤害比（默认 1）。
- 攻击后可用 `ctx.hit / ctx.crit / ctx.dealt / ctx.rawRoll` 与 `ctx.totalDamage`。

### 4.6 环位与升环

- **基础环位**：`meta.ring`（声明区「招式数值 → 环位」）：0 = 戏法（不能升环），1–6 常规，7–12 高阶，默认 1。挂载到角色时写入 `Move.ring`。
- **施放环位**：施法面板「施放环位（可输入）」可填基础环位或更高环位（上限 12）；高于基础环位即**临时升环**，`upcast = ring − baseRing`。试算台有「基础环位 / 施放环位」。
- **合法性**：不能低于基础环位；戏法不能升环；环位上限 12；临时升环后超过施法者 `maxRing()` 只在推演给出警告。
- **默认升环效应**：临时升环时本次施放的**第一次伤害威力 +10**（无论升几环只加一次；附伤不吃）。自定义升环效应时在首个 `damage(...)` 传 `upcastBonus: false`。
- **PP 消耗**：临时升环时 `costPP × ring / baseRing`（基础环位 ≥ 1；`costPP = 0` 时仍为 0）。
- 代码里可直接读 `ring` / `baseRing` / `upcast`，按环位写 `if (ring >= 3) { ... }`；`maxRing()` 读取施法者最大环位。

### 4.7 自定义状态

在声明区「自定义状态」中编辑，或直接写进 IR 的 `statuses`：

| 字段 | 含义 |
|---|---|
| `name` | 状态名（不能与内置状态同名） |
| `accumulate` / `stack` / `lossOnTurn` / `lossOnHit` / `lossOnHeal` | 累积型与否、默认层数、每回合/受击/受治疗减少层数 |
| `damageOnTurn: { power, elemType }` / `healOnTurn` | 每回合结算的持续伤害 / 持续治疗（状态面板「结算已选」） |
| `grandMdf` / `onAttackMdf` / `underAttackMdf` | 全局减伤 / 攻击掷骰修正 / 受击修正 |
| `attributeMdf: { pdef: -20, ... }` | 属性百分比修正（HP/物攻/物防/特攻/特防/速度/PP） |
| `typeMdf: { 火: -0.5, 冰: 0.5 }` | 属性/性相抗性修正（负=抗性，正=易伤） |
| `abilitySaveMdf` / `abilityCheckMdf` | 各属性豁免 / 检定的优劣势层数（正=优势，负=劣势） |
| `actionMdf` / `bonusActionMdf` / `reactionMdf` / `movMdf` | 动作 / 附赠 / 反应 / 移动力修正 |
| `maxStack` / `opposite` / `lockDefense` | 层数上限 / 互斥状态（1:1 抵消）/ 防御锁定（物防特防无法被降低） |

- 状态施加/抵消后立即刷新 `grandStatus()` 缓存，属性、抗性、豁免优劣势、行动修正立即生效。
- 行动经济：负向 `actionMdf` 等会立即扣减当前可用资源（不小于 0）；正向修正不自动返还已花费资源（进入自己回合或「本回合结算」时按有效上限重置）。

### 4.8 自定义函数

- 声明：`{ name, params, code }`，`code` 是函数体（`return ...`）。在处理器里按函数名直接调用。
- 函数可以使用全部上下文变量（`api`、`ctx`、`caster`、`targets`、`power`、`vars` 等）与自身参数；函数参数会遮蔽同名的上下文/内置绑定（例如参数叫 `target` 就会覆盖外层 `target`）。
- 递归深度上限 64 层。
- **全局共享函数库**：招式库「共享函数」页签维护跨招式复用的函数（localStorage + `.pfn.json` 导入导出）；声明区「存为全局」按名称新增/更新，库中「引入副本」把函数内联到当前招式的 `functions`（同名覆盖），招式包因此保持独立。
- 示例：

```js
// 函数：生命比例(target)
return target.hp / Math.max(1, target.maxHP)

// 处理器里调用：
const ratio = 生命比例(t)
```

### 4.9 反应事件与伤害管线

反应事件以**被动**方式生效：把带反应处理器的招式挂载到角色（`Move.auto`），之后任何符合时机的攻击/施法/移动都会自动触发；不需要施放，也不消耗 PP。只有存活（HP > 0）的角色会触发（`onDeath` 允许死亡者自身）；触发顺序按生物列表顺序，每个被动程序以确定性种子嵌套执行，日志/差异/溯源按时间顺序合并，推演与提交完全一致。

**反应修正**（只能写在 `onAttacked` / `onDamageIncoming` 内）：

| 函数 | 效果 |
|---|---|
| `preventDamage()` | 取消本次攻击/伤害（免疫）；`onAttacked` 阶段取消时不再掷骰，`onDamageIncoming` 阶段取消时伤害归零（`hit=false`，不触发 `onDamaged`） |
| `attackDis(层数)` | 本次攻击掷骰追加劣势层数（仅 `onAttacked`，掷骰前）：与攻击自身的 `adv/dis` 按层数 1:1 抵消后取净值；只影响当前这一次攻击 |
| `modifyDamage(delta)` | 修改伤害量（不小于 0）：`onAttacked` 改基础威力，`onDamageIncoming` 改最终伤害 |
| `redirectDamage(目标)` | 转移给另一个生物：`onAttacked` 掷骰前改换攻击目标（用新目标的防御/回避）；`onDamageIncoming` 把已算出的伤害转移给新目标（不触发新目标的 incoming 反应，但触发其 `onDamaged`） |
| `hpFloor(n)` | 本次伤害不会使 HP 低于 `n`（护盾仍按正常规则先吸收，`hpFirst` 时先扣 HP） |
| `hpFirst()` | 伤害优先扣除 HP，剩余部分再扣护盾 |

**规则细节**

- **攻击被取消不扣招式资源**：若一次施放中所有非附伤伤害尝试都在 `onAttacked`（掷骰前）被 `preventDamage()` 取消，则本次施放结束时不扣招式资源（PP / 使用次数 / 冷却）；若只是 `onDamageIncoming` 取消或多目标只取消部分，仍正常消耗。招式里手动 `resource(...)` 扣的动作/PP 不会自动退还。
- 反应按「事件」触发：所有存活角色的已挂载招式都会收到全局事件，处理器里用 `if (target.code == caster.code)`（伤害事件）或 `if (isEnemy(caster, attacker))` 等条件筛选。
- `onAttacked` 转移目标后不会对新目标再触发一次 `onAttacked`；其 `onDamageIncoming` 仍会正常触发。
- `onDamaged` 只在本次伤害 > 0 时触发；被取消/免疫的伤害不会触发。
- 附伤（`linked: true`）**不触发任何反应事件**，也不触发 `onHit/onCrit/onMiss/afterDamage`。
- 反应中再次造成伤害会正常触发新的反应；嵌套层数上限 8，超过时跳过并给出警告。
- 反应事件不会消耗 PP 与招式次数；`onEnemyCast` 中若击杀施放者，施放仍会继续执行（简化处理）。
- 在伤害反应处理器里调用 `damage()` 时，`caster`（被动持有者）作为攻击方、使用该被动招式的威力与属性。

### 4.10 范围几何、环境与专注

**范围几何选目标**（需要相关生物在地图上有棋子；只读，不受「控制地图」开关限制）

- `inCircle(x, y, 半径[, 阵营])`：圆形，棋子占地与圆相交即命中。
- `inCone(x, y, 方向角度, 长度[, 夹角, 阵营])`：锥形，顶点 + 方向（度，0=右，顺时针为正）+ 长度 + 总夹角（1–179，默认 45）。
- `inLine(x, y, 方向角度, 长度[, 宽度, 阵营])`：直线（带宽度矩形）。**“前方 N×M 格”**可用 `inLine(caster.x, caster.y, angleTo(caster, t) 或角度, 长度, 宽度, 'enemy')` 实现（1 格按 1m 计）。
- `inRect(x1, y1, x2, y2[, 阵营])`：轴对齐矩形。
- 返回生物数组，可直接 `for (const t of inCircle(...))`；已死亡或没有棋子的生物不计入。
- 阵营：`'enemy' / '敌方'`（相对施法者）、`'ally' / '友方'`（含自身）、`'other' / '其他'`、`'any' / 'all' / '全部'`（默认）。
- 判定按「棋子占地与形状相交」，坐标单位米，不处理视线/遮蔽/高度。

**环境（天气 / 基本气候 / 场地 / 地表）**

- `env.set('暴晒', 5)` 设置层数（0 即清除；基本气候按 1:1 抵消相反气候）；`env.add('下雨', 2)` 增减；`env.clear()` 清空全部。
- `env.get('暴晒')` 读取层数（基本气候返回抵消天气导出后的有效层数，如暴晒 5 → `env.get('强烈光照') = 5`）；`env.intensity('火')` 读取环境效应强度（每 5 层生效，与招式 DC 同源）。
- 可用名称：天气 `暴晒 / 下雨 / 下雪 / 冰雹 / 沙尘暴 / 起雾`；基本气候 `强烈光照 / 光照不足 / 气温上升 / 气温下降 / 湿度上升 / 湿度下降 / 气压上升 / 起风`；背景场地 `电气场地 / 薄雾场地 / 精神场地 / 青草场地 / 幽暗场地 / 龙之场地 / 失序场地`；普通场地 `结冰地表 / 着火地表`。未知名称会报错。
- 环境写操作产生 `kind: 'env'` 差异与 `[环境]` 溯源：推演使用环境快照克隆，提交写入 `envMemory` 并进入撤销；同一次施放里先改环境再攻击也会生效。

**专注**

- `concentrate(target)` / `endConcentrate(target)`：设置/清除 `target.concentrating`。
- `concentrationSave(target, damage, dc?)`：进行「专注」豁免（默认 DC = `target.concentrationSaveFromDamage(damage)`，可用 `dc` 覆盖）；失败时若目标正在专注则自动结束专注；返回 `{ ok, natural, total, dc }`，也可读 `ctx.checkDC` 等。
- 常见写法：在 `onDamaged` 里调用 `const r = concentrationSave(caster, amount); if (!r.ok) log(...)`。

### 4.11 位移、高度层与借机攻击

**位移**（需开启「控制地图」；目标须在地图上有棋子；按 1m 网格吸附）

- `push(target, distance, dir?, opts?)`：击退，默认沿「施法者 → 目标」方向；`dir` 为角度（度，0=右、顺时针）或 `opts.dir`；遇其他存活生物停下。
- `pull(target, distance, dir?, opts?)`：拉近，默认沿「目标 → 施法者」方向。
- `teleportToFree(target, x, y, opts?)`：传送到 (x, y) 附近最近的空闲网格。
- `moveAdjacent(target, anchor?, opts?)`：移动到参照生物（默认施法者）1.5m 触及范围内最近的空闲格。
- `pathDash(target, dir, distance, opts?)`：沿方向冲刺，可穿过生物但终点必须为空位。
- `opts.noOpportunity: true`：本次移动不触发 `onLeaveReach`。
- 位移产生 `kind: 'map'` 差异（reason 为 击退/拉近/传送/移动到身旁/冲刺），并触发 `onEnterReach / onLeaveReach`。
- 未开启「控制地图」时位移被跳过并给出警告。

**高度层**

- 棋子 `elevation`（米）：正数高空、负数地下，默认 0，范围 -100～1000；`setElevation / elevate / elevation(target)` 或生物对象 `t.elevation`。需开启「控制地图」且目标在地图上有棋子。
- 高度变化产生 `kind: 'elevation'` 差异与 `[高度]` 溯源，随推演/提交与撤销生效；只改高度不触发进入/离开触及。
- **3D 距离**：`distance(a, b)` 与触及判定（1.5m）都使用 `√(水平距离² + 高度差²)`。

**借机攻击与标记**

- `onLeaveReach`：棋子移动使 3D 距离从 ≤ 1.5m 变为 > 1.5m 时触发，`ctx.distance` 为离开后的距离。
- `markOpportunity(target)` / `clearOpportunity(target)` / `opportunity(target)`：借机攻击标记；带标记的被动持有者不会再次触发 `onLeaveReach`；标记在每轮开始自动清除。
- 典型写法（内置「借机攻击」）：`onLeaveReach` 里 `if (target.faction != caster.faction && !caster.opportunity) { damage(target, power); markOpportunity(caster) }`。

### 4.12 状态驱散、延迟效果、状态到期/死亡/复活与冷却

**状态扣层 / 驱散**

- `status(t, '灼伤', -N)`：负层数减少层数（不小于 0）；归零时写「移除状态」差异并触发 `onStatusExpire`。
- `removeStatus(t, '状态名')` 移除指定状态；`removeStatus(t)` / `removeStatus(t, 'all')` / `cleanse(t)` 清除全部状态。每个被移除的状态都会写差异/溯源并触发 `onStatusExpire`。

**延迟效果**

- `delay(turns, callback | "函数名", opts?)`：
  - 第二个参数有两种形式：
    - **本招式自定义函数名**（推荐）：`delay(1, "延迟爆炸", { unit: 'turn', args: [t, power] })`；`opts.args` 会随队列一起序列化保存（支持基本类型、数组、纯对象与生物引用；生物在到期时按代码重新解析，已不在场上则传 `null` 并给出警告）。
    - **回调函数**：`delay(1, () => { ... })`；保存回调源码，到期时在相同上下文中重新编译执行。
  - `opts.unit = 'round'`（默认）：在 **N 轮后的轮开始**（`onRoundStart`，先攻面板「新一轮」或「下一位」跨轮时触发）执行；
  - `opts.unit = 'turn'`：在**施法者自身 N 个回合后的回合开始**（`onTurnStart` 且该生物为施法者）执行；
  - `opts.label`：自定义标签。
- 排入队列时保存：招式程序快照、函数名与参数（或回调源码）、原始目标列表、威力/环位/参数。到期时在相同施法者与目标上下文中执行，不重复触发 `onEnemyCast`、不再次扣 PP/次数。
- **注意**：回调/函数跨存档/回合执行，**不能捕获处理器里的局部变量**（如 `for (const t of targets)` 里的 `t` 不会保留）；推荐用自定义函数名 + `opts.args` 传参，或在回调里使用 `targets[0]`、`caster`、参数、`vars.变量名` 或 `api.getVar`。回调/函数内可以再次 `delay`。
- 队列保存在 `AutoMemory.pendingEffects`：推演使用克隆队列，提交后写入真实队列并进入存档/撤销；在 `onRoundStart` / 对应 `onTurnStart` 递减，到期执行并移除。
- **与施法界面的关系**：`delay` 是招式程序的一部分，在自动结算的「推演 / 执行」中运行——推演只在克隆队列里追加记录（溯源 `[延迟] 已预约：N 轮后执行`），点「执行」提交后才写入真实队列。到期由先攻面板「下一位 / 新一轮」触发 `onRoundStart` / `onTurnStart` 时执行，不需要重新选择施法者、招式或目标。
- **待生效列表与 DM 撤回**：施法面板顶部在队列非空时显示「待生效延迟效果（N）」列表，可**撤回**（`cancelPendingEffect`，写历史标签「撤回延迟效果：…」，可撤销恢复）或**立即触发**（`triggerPendingEffectNow`，不重复触发 `onEnemyCast`、不再次扣资源）。记录已到期或已撤回时提示「该延迟效果已不存在」。
- 延迟队列只在先攻面板触发回合/轮事件时推进（由「下一位 / 手动新一轮 / 重掷先攻」自动驱动）；手动点角色「本回合结算（状态/冷却/资源）」按钮不会推进延迟队列。

**状态到期 / 死亡 / 复活被动**

- `onStatusExpire`：状态层数归零时触发（自动扣层/驱散、互斥抵消、进入角色回合时的 `settleCreatureNewRound`、角色卡/状态面板/施法面板的「本回合结算」手动按钮）。
- `onDeath` / `onRevive`：HP 跨过 0 时触发（`attacker` 为来源，缺省为自身）。覆盖自动施放的伤害/治疗/资源调整、状态面板「结算已选」的状态伤害/治疗与施法面板手动结算（`notifyHpLifecycle`）；死亡者自身的 `onDeath` 也会触发（亡语/自爆/复活）。死亡判定只在 HP 真正从 >0 跨到 ≤0 时发生一次；已死亡目标再次受伤不会重复触发。

**持续治疗**

- 自定义状态 `healOnTurn`：状态面板「结算已选」时作为治疗条目回复 HP。

**行动经济**

- `Creature.maxAction() / maxBonusAction() / maxReaction() / maxMov()` = 基础值 + `grandStatus()` 修正（不小于 0）；状态变化时负向修正立即扣减当前可用资源，正向修正不自动返还；`resetRoundResources()` / `newRound()` 按有效上限重置。

**结构化冷却与使用次数**

- `Move.cooldownTurns / cooldownLeft` 与 `MoveMeta.cooldown`（声明区「冷却回合」）：挂载时写入 `cooldownTurns`。
- `Move.maxCharge / charge` 与 `MoveMeta.maxCharge / chargeAt`（声明区「使用次数 / 恢复时机」）：挂载时写入 `maxCharge` 并充满 `charge`；短休（系数 ≥ 50）恢复 `每短休` 的招式、长休（系数 ≥ 100）恢复 `每长休` 的招式，工具面板也可手动补满。重新挂载同名招式时，若程序 `meta` 显式包含 `cooldown` / `maxCharge` / `chargeAt`，会同步更新该招式的冷却回合、使用次数（变化时重新充满）与恢复时机。
- **施放前检查**：自动施放在执行 `cast` 处理器**之前**检查冷却与使用次数——`cooldownLeft > 0` 或 `maxCharge > 0 && charge <= 0` 时直接报错阻止（不会先结算效果再报错）；被取消的攻击（`waive`）同样先通过该检查。手动施法在次数用尽时禁用结算按钮并提示「次数已用尽」。
- 自动施放成功后 `cooldownLeft = cooldownTurns`、`charge` 减 1（不小于 0，写差异与溯源）。
- 手动施法：`moveUseCharge()` 同样扣减次数并设置剩余冷却；面板显示「冷却 剩余/总」「次数 剩余/总」。
- 递减：角色进入自己回合或「本回合结算」时所有招式 `cooldownLeft` 递减 1；长休清零。

- **最新新增 API 速查**：完整的顶层函数签名、上下文绑定与事件列表（含 `zone`、`grantMove / revokeMove`、`restrictMoves`、`nextAttackMod`、`statusDamage / tickStatus / statusConvertCheck`、`restore`、`grapple`、`onConcentrationEnd`、`onAnyTurnStart`、`onRest`、`onStatusApplied` 等）请以自动生成的 [ai-move-prompt.md](./ai-move-prompt.md) 为单一真相源。

## 5. 招式包（`.pmove.json`）与版本

```json
{ "format": "pmdnd-move", "version": 2, "program": { "schema": 2, "id": "...", "name": "...", "params": [], "vars": [], "target": { "mode": "manual" }, "handlers": [{ "on": "cast", "code": "..." }] } }
```

- 当前 `schema` 为 **2**（代码版）。旧版 `schema 0/1`（积木/DSL 招式）**不再支持**：导入会提示「旧版招式包…已停止支持」，编辑器打开旧 `Move.auto` 时会保留名称/描述并从空白代码模板开始。
- `schema` 高于当前支持版本会被拒绝并提示升级计算器。
- 由于所有招式都包含脚本代码，导入 `.pmove.json` 一律需要确认来源可信（`needsScriptConfirm`）。
- 保存/导入/挂载前会校验：名称、参数/函数标识符与保留名冲突、变量类型与 min/max、自定义状态重名、目标规则、`meta` 数值范围（环位 0–12、威力/PP/冷却/次数非负、属性/类型/恢复时机合法），以及处理器/函数代码能否通过沙箱编译（含「只写函数表达式不会执行」的提示）。
- 招式挂载到角色后程序**内嵌**在 `Move.auto` 中，存档自包含，读档不依赖招式库。
- 共享函数库文件 `.pfn.json`：`{ "kind": "pmdnd-shared-functions", "version": 1, "functions": [{ "id": "...", "name": "...", "params": [...], "code": "...", "description": "..." }] }`；导入时按函数名新增/覆盖，非法函数逐项跳过并在结果中报告。

## 6. 内置示例

| id | 名称 | 演示点 |
|---|---|---|
| `preset.standard-damage` | 标准伤害 | 最简攻击结算 |
| `preset.group-heal` | 群体治疗与护盾 | 参数、己方目标规则、治疗/护盾 |
| `preset.starfire-strike` | 星火剑意斩 | `vars.剑意` 叠层增伤、暴击触发、命中日志 |
| `preset.frost-nova` | 霜冻新星 | 自定义状态、多目标、状态层数联动 |
| `preset.script-execute` | 斩杀追击（脚本示例） | 自定义函数、`ctx.totalDamage`、日志 |
| `preset.poison-sting` | 毒刺连击（豁免/附伤示例） | 攻击优势、附伤（`linked` + 修正）、豁免分支与 `natural` |
| `preset.upcast-combo` | 升环二连踢（升环示例） | `upcast` 自定义升环效应（`upcastBonus: false`）、PP 按环位比例 |
| `preset.rock-smash` | 碎岩（属性变化示例） | 自定义状态「破甲」物防 -20%、`attrMod` 命中 -2、`levelMod` 速度等级 -10 |
| `preset.guard-counter` | 铁壁反击（反应示例） | `onAttacked` 消耗守势 `preventDamage()`、`onDamaged` 反击攻击者 |
| `preset.blizzard` | 暴风雪（范围几何示例） | `inCircle(t.x, t.y, 3, 'enemy')` 选范围、豁免分支施加寒冷 |
| `preset.sunny-day` | 大晴天（环境示例） | `env.set('暴晒', 5)`、`env.get` 读导出气候层数、`env.intensity('火')` |
| `preset.meditate` | 专注冥想（专注示例） | `concentrate`、`onDamaged` 中 `concentrationSave` 与打断 |
| `preset.shove` | 推击（击退示例） | 力量豁免失败 `push(t, 3)`，遇阻挡提前停下 |
| `preset.flame-wheel` | 火焰轮（冲刺示例） | `inLine` 记录路径敌人 + `pathDash` 冲刺 + 路径伤害 |
| `preset.flame-guard` | 火焰守护 | `onDamageIncoming` 消耗 1 反应 + 75 PP `preventDamage()` 并进入状态（`underAttackMdf -30`、`lockDefense`、`delay(1, ..., { unit: 'turn' })` 移除）；`onAttacked` 溅射状态并反击 |
| `preset.front-sweep` | 前方横扫（3×6格范围示例） | `inLine(caster.x, caster.y, 方向, 6, 3, 'enemy')` 选出前方矩形内敌人 |
| `preset.opportunity` | 借机攻击（离开触及示例） | `onLeaveReach` 借机攻击 + `markOpportunity` + 施放时清除标记 |
| `preset.ring-tiers` | 升环火球（环位效果示例） | `if (ring >= 3)` 分支替换效果、`upcastBonus: false` |

## 7. 已知限制

- 回合事件仅由先攻面板「下一位 / 手动新一轮 / 重掷先攻」驱动；角色卡/状态面板/施法面板的「本回合结算（状态/冷却/资源）」按钮不触发回合事件（但会结算状态流逝/冷却递减并触发 `onStatusExpire`）。
- `encounter` 生命周期变量暂不自动回收。
- 反应事件的简化：`onEnemyCast` 不打断施法；`onEnterReach / onLeaveReach` 固定 1.5m；`onDamaged` 在 HP ≤ 0 的角色身上不触发；反应连锁深度上限 8。
- 延迟效果队列只在先攻面板触发 `onRoundStart / onTurnStart` 时推进；回调不捕获处理器局部变量（见 §4.12）。
- `onDeath / onRevive` 由自动施放、状态面板状态伤害结算与施法面板手动结算触发，角色卡直接手动改 HP 不会触发。
- 先攻推进的简化：死亡角色按 HP ≤ 0 跳过；同一角色一轮内只做一次回合开始结算；「手动新一轮」中途使用会触发 `onRoundEnd` 并推进场地剩余回合；全员倒下时「下一位」仍在列表内循环并标记跨轮，但不会对死亡角色做回合开始结算或触发回合事件。
- `endTurn()` 只是标记（`Creature.endTurnMarked`），不会自动跨面板推进回合；仍需 DM 点击先攻面板「下一位」。标记随生物快照进入撤销/重做，推演不写入。
- 位移与高度层的简化：位移按 1m 网格吸附（斜向可能取整到最近格）；`pathDash` 可穿过生物但终点须为空位；地图没有墙体/地形障碍数据，路径阻挡只考虑其他存活生物棋子；高度层只参与 3D 距离与触及判定，不影响攻击/防御公式，也不在地图上单独绘制标记；借机攻击标记在每轮重置时清除。
- 范围几何选目标需要棋子都在地图上，且只按「棋子占地与形状相交」判定，不处理视线/遮蔽/高度；范围选出的目标仍需自行处理数量上限与分配。
- 环境 API 只读写全局环境层数（`envMemory` 的天气/气候/场地/地表），不直接创建/修改地图上的局部场地图层；专注仅维护 `concentrating` 标记与专注豁免，不记录具体专注的招式或持续时间。
- 地图读（选目标/坐标）与写操作都受「控制地图」开关约束；仍无 AoE 自动命中判定（可用 `inRange` 选目标 + 模板标记）。
- 脚本在受限 `Function` 沙箱中执行（同进程护栏，**不是安全隔离**）：用 acorn 做 AST 静态检查（禁用宿主全局、`constructor/__proto__/prototype`、`Reflect/Proxy`、`Object` 反射方法、`Math.random`、`eval/with`、动态 import、拼接/模板字符串形式的动态属性访问，不会误报注释/字符串/普通属性名），脚本拿到的生物代理、`ctx`、`api` 与返回值均为无原型对象；并为所有循环注入步数守卫（单次执行超过 10 万步报错，防止死循环卡死界面）；不支持 `async/await`。编辑器为 CodeMirror 6（JS 语法高亮、补全、行内 lint）。导入 `.pmove.json` 时会明确提示脚本将在本机进程中执行，请只导入可信来源。
- 招式里若包含脚本，导入 `.pmove.json` 一律需要确认来源可信。

## 8. 命名规范（Naming Convention）

为了避免新写招式或后续扩展 API 时出现混乱，统一约定如下（历史别名全部保留兼容，但新代码与文档推荐按此书写）：

### 8.1 标识符与缩写大小写
- 函数、变量、属性、事件参数统一使用 **`camelCase`**。
- **游戏专有缩写全大写**：`HP`、`PP`、`DC`（如 `maxHP`、`tempHP`、`maxPP`、`moveDC`、`checkDC`）。
- **生物代理推荐属性名**：
  - 当前值/上限：`hp` / `maxHP` / `tempHP`、`pp` / `maxPP`。
  - 行动资源：`action` / `currentAction`、`bonusAction` / `currentBonusAction`、`reaction` / `currentReaction`、`mov` / `currentMov`。
  - 兼容别名（不推荐新写，但运行时持续支持）：`currentHP`（同 `hp`）、`maxHp`（同 `maxHP`）、`currentPP`（同 `pp`）。

### 8.2 顶层函数 vs 生物代理方法
- **写操作 / 流程动作**放在顶层（也可通过 `api.xxx` 调用）：如 `damage()`、`heal()`、`shield()`、`status()`（施加）、`removeStatus()`、`cleanse()`、`resource()`、`levelMod()`、`attrMod()`。
- **只读查询**优先挂在生物代理上：如 `t.status(name)`（读取层数）、`t.hasStatus(name)`、`t.level(stat)`、`t.var(key)`、`t.attr(name)`、`t.mod(name)`、`t.save(skill)`、`t.check(skill)`。
  - 注意：`status` 在顶层是**施加状态**（`status(t, '灼伤', 1)`），在生物代理上是**读取层数**（`t.status('灼伤')`）。

### 8.3 字符串键名约定
- **`resource(target, res, delta)`**：英文键（大小写不敏感），`pp` / `hp` / `action` / `bonusAction`（兼容 `bonus`）/ `reaction` / `mov`。
- **`levelMod(target, stat, delta)` / `levelOf(target, stat)`**：中文能力名（`HP` / `物攻` / `物防` / `特攻` / `特防` / `速度` / `PP`）。
- **`attrMod(target, stat, delta)`**：中文属性名（`HP` / `物攻` / `物防` / `特攻` / `特防` / `速度` / `PP` / `命中` / `闪避` / `先攻` / `效应强度` / 六属性）。
- **选项对象 `opts`**：文档与补全统一推荐**英文 `camelCase` 键**（如 `adv`、`dis`、`linked`、`noAttackRoll`、`upcastBonus`）；`damage()` 保留已有中文别名仅作兼容。

### 8.4 新增 API 与事件约定
- **读 / 写 / 增**组合优先使用：`getX` / `setX` / `addX`（如 `getVar` / `setVar` / `addVar`、`env.get` / `env.set` / `env.add`）。
- **新增事件名**统一以 `on` 开头并使用 `camelCase`（如 `onHit`、`onTurnStart`、`onAttacked`）；历史事件 `cast` 与 `afterDamage` 保留不变。
- **运行时单源约定**：所有新增顶层内置函数或上下文绑定必须同步登记在 `src/renderer/src/automation/scriptScope.ts`，由运行时、校验器与 CodeMirror 补全共用。
