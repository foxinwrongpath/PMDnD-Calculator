# PMDnD Calculator 更新计划书（Roadmap）

> 整理日期：2027-01-01  
> 本文汇总截至 `feat/automation` 最新进展的**已完成里程碑**、**产品定位取舍**与**尚未实现 / 计划后续推进**的工作项，按优先级与主题分类。

---

## 一、已完成里程碑回顾

- **自动招式引擎 v2**：纯 JS IR schema 2、Acorn AST 沙箱与全形态循环守卫、报错行列号定位、推演/提交同种子隔离、撤销标签、**48 项** headless 单元测试（`npm test`）及 GitHub Actions CI。
- **971 招式全量缺口审计与内核 API 补齐（P0 + P1 全部清零）**：
  - 在 `PMDnD-Move-Pack` 完成全部 **971** 个单招式文件（65 批）的自动化缺口审计，去重归纳出 **59 项**缺口（17 P1 + 42 P2）。
  - 主仓库已落地全部 **P0 / P1（17/17）** 及 **17 项高频 P2**：
    - 伤害与掷骰：`damage({ hpFirst, hpFloor, tags, naturalFloor, naturalBonus, critRollBonus, noPreAttackReactions })`、`onBeforeAttack/onAttacked` `attackModifier(delta)`、`nextAttackMod / clearNextAttackMod`、`stab / stabMod`、`fallDamage`、自动暴击 `autoCrit`。
    - 状态与复原：`removeStatus(t, name, stacks?)`、内置状态补齐（`倒地 / 隐形 / 窒息 / 擒抱`）、`statusDamage / tickStatus / statusConvertCheck`、`source` 来源元数据与 `removeStatusBySource`、`restore / restoreableStatuses / removeStatusByTag`、`statusMdfMod`、`StatusDef` 扩展（`tags / cannotMove / autoCrit / noOpportunity / lockStats / cannotConcentrate / noHeal`）。
    - 资源/区域/限制/事件：`meta.maxChargeByRing`、`meta.chargeGroup`、`zone` 持久区域/光环实体（支持多片同名区域匹配与 FIFO 上限）、`grantMove / revokeMove / preparedMoves`、`restrictMoves / clearMoveRestriction / recentMoves`、`onConcentrationEnd`、`onAnyTurnStart`、`onRest`（已接入 `RestPanel.vue`）、`onStatusApplied`、`setNoOpportunity`。
    - 只读上下文与查询：`raceLevel`、`castStat`、`weight / totalWeight`、`levelBaseOf`、`concentrationDC`、`moveComponents`、`ability(name)`、反应上下文 `ctx.activeMoveName / damageType / damageAspect / damageDef / damageAttack / isStatusDamage / attackTags / reason`。
- **编辑器体验与同步**：CodeMirror 6（高亮/自动补全/lint）、参数化试算台（克隆隔离）、全局共享函数库（`.pfn.json`）、AI 编写手册自动生成（`npm run generate:move-prompt`），以及 `MoveLibraryPanel.vue` 一键复制 AI 编写提示词入口；`MetaEditor.vue` 已同步 `chargeGroup / maxChargeByRing`，`StatusDefEditor.vue` 已同步 `cannotMove / autoCrit / noOpportunity / cannotConcentrate / noHeal / tags / lockStats`；导入 `.pmove.json` / `.pmove-pack.json` 支持字段级错误修复提示。
- **动作经济与攻击动作**：`Creature` 新增 `attackAction`（单次拆分数量）与 `currentAttackAction`（每回合重置为 `0`）及 `splitActionToAttack()`（1 动作拆 2~3 个攻击动作），脚本 `resource()` 支持 `attack / attackAction`；`InitiativePanel.vue`（2×2 网格）、`AutoCastPanel.vue` 与 `CharacterFullPanel.vue` 均提供 `动 / 附 / 反 / 攻` 快捷增减与「拆攻」操作。
- **运行时收尾与区域可视化**：`InitiativePanel.vue` 支持 `待处理效果 N` 跳转徽标与「结束战斗」清理 `encounter` 变量；`restrictMoves.turns` 在新回合自动递减；`AutoMemory.zones` 持久化持久区域并在战术地图绘制 `zone` 圆圈。
- **招式包迁移与同步**：`PMDnD-Calculator` 全部 18 个示例招式（`presets.ts`）已迁移至 `PMDnD-Move-Pack/src/packs/examples/`（`example-moves.pmove-pack.json`）；`official-moves` 已同步 `maxChargeByRing`、`chargeGroup: 'protect'`、`aim`（`喷射火焰` / `冰冻光束` / `地震`）与最新内置状态/IR 字段。主仓库保留离线回退与 headless 回归用例。
- **战术地图与自动施法增强**：补齐 `Shift+点击` 多目标点选、`centered / castRange` 居中形状与距离箭头、`MapCastPreview` 可复制战斗日志与提交自动复制；`AutoCastPanel.vue` 补齐「地图瞄准」按钮、资源/限制状态胶囊、快速选目标与隐藏阵亡、`lastParamsMemory`。
- **工程拆分减负**：已从 `runtime.ts` 拆出 `runtimeEnv / runtimeZone / creatureProxy / runtimeChecks / runtimeDisplace`；从 `GameScene.vue` 拆出 `useMapSidebar / useMapShortcuts`；从 `InitiativePanel.vue` / `CharacterFullPanel.vue` / `MultiTargetPanel.vue` 拆出 `initiativeHelpers / characterPanelHelpers / multiTargetHelpers`。
- **规则扩展（三批全部落地）**：`attrMod` 完整战斗属性、`MoveMeta` 短休/长休次数、`bonusAction/bonus` 兼容与命名规范、`damage` 返回 `effectiveness/shieldAbsorbed`、冷却/次数/属性/抗性临时修改、攻击方反应钩子（`onBeforeAttack/onDealtCrit/attackAdv`）、生物只读扩展、`allCreatures/allies/enemies/getCreature`、`env.list()`、`randInt/pick/clamp/hint`。
- **官方招式包与多环位工厂**：`catalog/factory.ts` 支持 `stacksByRing / pushByRing / hitsByRing / ringEffects / upcastBonus` 等多环位差异选项，`catalog/commonMoves.ts` 内置高频官方招式包；导入角色时自动按招式名或 `originName` 原名绑定。
- **后续效果 / 计时板面板**：新增独立 Dockview 面板 `PendingEffectsPanel.vue`，支持 `delay(confirm/description)` 与 `remind()` 记录及手动新建提醒；采用弹性多列紧凑卡片，点击可展开编辑（标题/类型/状态/说明/来源/目标/剩余时间/确认模式），支持立即应用、延长与取消。
- **自动施法结果保留与战斗日志**：`AutoCastPanel.vue` 执行后保留结果视图，并新增 `formatPlanReport()` 生成适合 DM 发给 PL 的可读战斗日志与一键复制按钮；提取 `declEditor.css` 修复 `MetaEditor.vue` 与 `StatusDefEditor.vue` 样式丢失。
- **界面优化（P0–P2 & 面板整合）**：精简侧栏状态管理、统一面板标题、常驻保存状态与撤销/重做栏、地图工具栏单行防遮挡、暗色主题变量收口、空状态引导、清理 `main.ts` 重复注册；将「场景」子页整合为 `SceneSettingsPanel.vue`（4 页签），将轻量小工具整合为 `ToolboxPanel.vue`（6 页签），清理遗留 `ToolsPanel.vue`；侧栏「存档」弹窗化（`SaveManagerModal.vue`），将「关于」并入 `SettingsPanel.vue`（接入主题变量）。
- **施法界面布局优化（`MultiTargetPanel.vue` & `PlanView.vue`）**：内联待生效延迟效果收敛为头部跳转徽标、「手动 | 自动」切换条并入头部、手动模式宽屏双栏（右侧吸顶战斗日志）、底部结算操作栏 `sticky` 吸底、`spell-meta-strip` 单行紧凑化、招式描述改为右上角非阻塞浮窗、自动模式「计算溯源」改为可复制弹窗。
- **工作台首页与布局预设（`CalculatorWorkbench.vue` & `GameScene.vue`）**：修复 `.eyebrow` 虚线框 Bug、全面接入 `--theme-*` 暗色主题变量、补齐 `后续效果 / 战术地图 / 招式库 / 场景设置` 入口；升级 `战斗 / 备团 / 地图` 三个预设并新增 `招式编写` 预设，切布局前检测未关闭的 `招式编辑器` 给出确认提示。
- **定位收敛与暗色主题巡检**：`BattlePanel.vue` 统一更名为「单目标详算」并增加说明条（精细拆解/手调覆盖）；`theme.css` 补齐 `Phase 4` 暗色规则（覆盖新版施法头部、下拉框、吸底栏、浮窗、战斗日志与徽标等）。
- **架构拆分与测试扩充**：`DeclEditor.vue` 已完整拆分为 `MetaEditor`、`ParamsVarsEditor`、`StatusDefEditor`、`CustomFnEditor`（共享 `declEditor.css`）；抽离 `automation/runtimeEnv.ts` 与 `CardReader.parseCustomMoveOrigins()`；新增 `parseCustomMoveOrigins`、`useMapCasting` 状态机与 `runtimeEnv` 单元测试。
- **战术地图阶段一 & 二（精简实用版）**：右键二级「施放招式 ▸」快捷菜单、悬浮 `MapCastPreview` 一键结算与撤销；补齐圆/锥/直线/矩形/冲刺方向预览绘制（复用 `automation/geometry.ts`），新增可选 `aim` 瞄准元数据与 `ctx.aimDir / ctx.aimPoint / ctx.aimLength` 注入；拖拽移动超出剩余移动力线段标红、离开敌方 1.5m 触及范围借机预警；新增棋子高度（`H+3m`）、状态/专注角标及画布右上角全局环境角标。
- **自动卡兼容**：`CardReader.ts` 读取 `自定义法表` 的 `招式原名`（`Move.originName`）及 `findProgramForMove()` 回退匹配。

---

## 二、待办与后续规划

### A. 自动招式内容建设（持续扩展）
1. **继续在 `PMDnD-Move-Pack` 扩充官方招式包**
   - 依托 `src/factory.ts` 继续补齐《招式手册》中的高频招式（防御/场地/反应/多段类），并按需为导入自动卡增加「自动匹配招式库」开关。
2. **明确人工边界清单**
   - 对 `变身 / 模仿 / 写生 / 替身 / 道具投掷` 及剧情类 RP 条件，保持「提醒卡片（`remind()`）+ `hint()` + DM 手动处理」策略，避免过度工程化。

### B. 战术地图交互（定位：DM 专用 + 截图发给 PL）
> 鉴于计算器仅供 DM 操作、结果以截图形式分享给 PL，**明确不做**：底部 BG3 快捷动作栏 `TokenActionBar.vue`、伤害/治疗飘字与抖动动画、纯悬停视觉特效（悬停变暗/精细准星）、复杂折线寻路与障碍物碰撞。  
> 已完成：圆/锥/直线/矩形/冲刺方向预览、`aim`（含 `centered / castRange`）声明式瞄准与 `ctx.aimDir / ctx.aimPoint / ctx.aimLength` 注入、距离箭头、拖拽红线切分与 1.5m 借机预警、高度/状态/全局环境静态角标、`zone` 圆圈渲染、`Shift+点击` 多目标点选、`MapCastPreview` 可复制战斗日志。

### C. 架构拆分与工程质量（持续演进）
1. **超大 Vue 单体渐进拆分**
   - `CharacterFullPanel.vue` / `MultiTargetPanel.vue`：后续可按页签继续拆分。
   - `model/CardReader.ts`：待补齐真实 `.xlsx` 测试样例后再拆 `readCardFromXlsx`。
2. **自动化测试覆盖扩展**
   - 后续可补 3–5 条 Playwright 冒烟 E2E 测试。

### D. 安全与沙箱（仅在大量分享第三方招式包时启用）
1. **Web Worker 执行 + 硬超时终止**：防止极端情况下同步大内存分配或正则回溯卡死界面。
2. **QuickJS（WASM）运行时**：作为 `sandbox.ts` 的可替换后端，提供真正的内存/指令/宿主隔离边界。
3. **后续效果到期联动**：在先攻面板推进回合遇到 `ready` / `expired` 卡片时，支持弹窗或快捷入口一键跳转至「后续效果」面板确认。

### E. 界面与体验细节打磨
1. **与 `upstream/main` 定期同步**：及时处理 `feat/automation` 分支与上游 `windaoist/PMDnD-Calculator` 的差异与冲突。
