# PMDnD Calculator 更新计划书（Roadmap）

> 整理日期：2026-12-30  
> 本文汇总截至目前**尚未实现 / 计划后续推进**的工作项，按优先级与主题分类。

---

## 一、已完成里程碑回顾

- **自动招式引擎 v2**：纯 JS IR schema 2、Acorn AST 沙箱与全形态循环守卫、报错行列号定位、推演/提交同种子隔离、撤销标签、19 项 headless 单元测试（`npm test`）。
- **编辑器体验**：CodeMirror 6（高亮/自动补全/lint）、参数化试算台（克隆隔离）、全局共享函数库（`.pfn.json`）、AI 编写手册自动生成（`npm run generate:move-prompt`）。
- **规则扩展（三批全部落地）**：`attrMod` 完整战斗属性、`MoveMeta` 短休/长休次数、`bonusAction/bonus` 兼容与命名规范、`damage` 返回 `effectiveness/shieldAbsorbed`、冷却/次数/属性/抗性临时修改、攻击方反应钩子（`onBeforeAttack/onDealtCrit/attackAdv`）、生物只读扩展、`allCreatures/allies/enemies/getCreature`、`env.list()`、`randInt/pick/clamp/hint`。
- **界面优化（P0–P2）**：精简侧栏状态管理、统一面板标题、常驻保存状态与撤销/重做栏、地图工具栏单行防遮挡、暗色主题变量收口、空状态引导、清理 `main.ts` 重复注册。
- **战术地图阶段一 & 二**：右键二级「施放招式 ▸」快捷菜单、地图瞄准/范围预览、悬浮 `MapCastPreview` 一键结算与撤销。
- **自动卡兼容**：`CardReader.ts` 读取 `自定义法表` 的 `招式原名`（`Move.originName`）及 `findProgramForMove()` 回退匹配。

---

## 二、待办与后续规划

### A. 自动招式内容建设（高价值）
1. **基于参数化工厂的官方招式批量内置**
   - 利用《招式手册》高度规整的特点，按「7 大招式类」提炼工厂函数（如 `makeAttackMove`、`makeSaveStatusMove`、`makeBuffMove`、`makeEnvMove`、`makeReactionMove`），先批量覆盖高频常用招式（而非逐个手写 1,973 条）。
   - 为 `法表大全`（4,957 条招式-环位条目）建立可选的「导入自动卡时自动匹配内置/用户招式库」开关。
2. **明确人工边界清单**
   - 对 `变身 / 模仿 / 写生 / 替身 / 道具投掷` 及剧情类 RP 条件，保持「提醒状态 + `hint()` + DM 手动处理」策略，避免过度工程化。
3. **AI 生成招式的工作流闭环**
   - 在 `MoveLibraryPanel.vue` 的「导入 .pmove.json」旁增加「**复制 AI 编写提示词**」按钮（直接复制/导出 `docs/ai-move-prompt.md`），降低 PL 自创招式门槛。
   - 导入 `.pmove.json` 时给出更友好的字段级修复建议。

### B. 战术地图交互增强（按需推进）
> 阶段三（底部 BG3 风格快捷动作栏 `TokenActionBar.vue`）**暂缓/不做**；后续仅按实际跑团需求考虑以下轻量化补充：
1. **范围几何绘制完善**：在 `mapCastRendering.ts` 中补齐锥形 / 直线 / 矩形的预览形状绘制（目前仅绘制了 `inRange` 圆形），直接复用 `automation/geometry.ts`。
2. **瞄准态悬浮信息**：在瞄准目标时，在棋子旁显示预计命中/优势/抗性倍率小徽章。
3. **多目标点选**：允许在地图上 `Shift+点击` 连续勾选多个目标后进入预览卡片。

### C. 架构拆分与工程质量（持续演进）
1. **超大 Vue 单体渐进拆分**
   - `GameScene.vue`（4,300+ 行）：抽出 `useMapSave.ts`（存档/快速存档）、`useMapShortcuts.ts`（键盘快捷键）、`useMapSidebar.ts`（导航配置）。
   - `CharacterFullPanel.vue`（4,240 行）：按页签拆分为基础信息 / 能力技能 / 招式 / 装备 / 状态子组件。
   - `MultiTargetPanel.vue`（3,809 行）：拆出目标列表、修正表单、结算结果预览组件。
2. **完成剩余 Tier 1/Tier 2 拆分**
   - `automation/runtime.ts`：继续拆出 `creatureProxy.ts`、`runtimeDisplace.ts`、`runtimeChecks.ts`。
   - `components/moveEditor/DeclEditor.vue`：继续拆出 `StatusDefEditor.vue`、`CustomFnEditor.vue`、`ParamsVarsEditor.vue`。
   - `panels/InitiativePanel.vue`：抽出 `composables/useInitiativeTurn.ts`。
   - `model/CardReader.ts`：按工作表区块拆成独立解析函数（并为 `自定义法表` 的 `招式原名` 补 fixture 单测）。
3. **自动化测试覆盖扩展**
   - 为 `useMapCasting.ts` 状态机、延迟效果队列、回合推进去重（`turnLedger.ts`）、`customStatus.ts` 补齐单元测试。
   - 在 CI（`.github/workflows/`）中接入 `npm test` + `npm run typecheck` + `npm run build:web`。

### D. 安全与沙箱（仅在大量分享第三方招式包时启用）
1. **Web Worker 执行 + 硬超时终止**：防止极端情况下同步大内存分配或正则回溯卡死界面。
2. **QuickJS（WASM）运行时**：作为 `sandbox.ts` 的可替换后端，提供真正的内存/指令/宿主隔离边界。
3. **延迟效果 UI 可见性**：在先攻面板或施法面板中更直观地展示 `PendingEffectRecord` 的 `fnName`、`fnArgs`、剩余回合与一键取消/立即触发按钮。

### E. 界面与体验细节打磨
1. **「存档」菜单弹窗化**：将侧栏底部嵌套的快速存档/读取/删除槽位收敛为一个简洁的存档管理弹窗。
2. **与 `upstream/main` 定期同步**：及时处理 `feat/automation` 分支与上游 `windaoist/PMDnD-Calculator` 的差异与冲突。
3. **暗色主题全量巡检**：继续清理剩余业务面板里的硬编码浅色背景与文字颜色。
