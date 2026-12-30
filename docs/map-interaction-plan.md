# 战术地图交互改造计划书（类博德之门 3 体验）

> 目标：在不破坏现有「面板结算」与「撤销/存档」体系的前提下，将战术地图从「仅展示棋子 + 右键跳面板」升级为**可在地图上直接选招式、预览范围与目标、确认即结算**的流畅战斗体验。
> 原则：**新逻辑一律抽离为独立 composable 与组件**，不再继续向 `GameScene.vue`（4,200+ 行）堆砌业务代码。

---

## 1. 现状盘点（已有基础）

| 能力 | 现有位置 | 复用方式 |
|---|---|---|
| 棋子右键菜单 | `components/ContextMenu.vue`、`GameScene.vue:154-215` | 扩展二级子菜单支持，挂接已预备招式 |
| 角色招式与自动程序 | `Creature.moves`（`inMemory == '是'`、`auto?: MoveProgram`、`cooldownLeft`、`charge`） | 直接读取状态并渲染图标/冷却/次数禁用态 |
| 无 UI 推演与提交 | `automation/plan.ts`（`previewPlan` / `commitPlan`） | 地图点击目标后直接干跑预览与同种子提交 |
| 推演结果展示 | `components/automation/PlanView.vue` | 复用为地图悬浮确认卡片 |
| 范围几何相交计算 | `automation/geometry.ts`（圆/锥/直线/矩形） | 复用计算预览范围内命中的棋子高亮 |
| 撤销/重做事务 | `gameScene/history.ts` + `automation/historyLabel.ts` | 自动记录为「自动招式：招式名」，`Ctrl/⌘+Z` 一键回滚 |
| 阵营判定与自动目标 | `automation/targeting.ts`（`isAllyOf` / `isEnemyOf` / `resolveAutoTargets`） | 判断目标合法性与默认选中 |

---

## 2. 总体架构设计

新增模块严格控制在独立目录中，`GameScene.vue` 只做事件转发和组件挂载（增量控制在 ~100 行以内）：

```text
src/renderer/src/
├── gameScene/
│   ├── useMapCasting.ts        # 核心状态机：瞄准/范围预览/目标选择/推演/提交
│   └── mapCastRendering.ts     # Canvas 绘制层：射程圈、AoE 形状、命中高亮、连线
└── components/
    ├── ContextMenu.vue         # 增强：支持二级子菜单（children?: ContextMenuAction[]）
    └── map/
        ├── TokenActionBar.vue  # 阶段三：底部 BG3 风格角色快捷动作栏
        └── MapCastPreview.vue  # 阶段二：悬浮结算预览卡（包装 PlanView + 确认/取消）
```

### 交互状态机（`useMapCasting.ts`）

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> aiming: 右键菜单/动作栏选择带 auto 的招式
  idle --> preview: 选择 target.mode 为 self / allEnemies / allAllies / all 的招式
  aiming --> aiming: 鼠标移动（更新悬停目标/方向/AoE 预览与命中集合）
  aiming --> preview: 左键确认目标或落点（自动调用 previewPlan）
  aiming --> idle: 右键 / Esc 取消
  preview --> idle: 点击「确认执行」（commitPlan + Toast + 刷新画布）
  preview --> aiming: 点击「重选目标」
  preview --> idle: 点击「取消」/ Esc
```

---

## 3. 分阶段实施计划

### 阶段一：右键菜单快捷施法（预估 0.5–1 天，MVP）

**目标**：右键棋子即可看到该角色全部已预备招式，点击一键起手。

- **改动清单**：
  1. **`components/ContextMenu.vue`**：
     - 给 `ContextMenuAction` 新增可选字段 `children?: ContextMenuAction[]` 与 `badge?: string`（用于标记 `⚡自动`、冷却 `CD 2`、次数 `1/2`）。
     - 支持悬停展开二级子菜单，并做视口右侧/底部边界翻转防溢出。
  2. **`GameScene.vue`**：
     - 在 `ctxMenuActions` 中增加 `{ label: '施放招式', action: '', children: [...] }`，动态读取 `c.moves.filter(m => m.inMemory == '是')`。
     - 冷却中（`cooldownLeft > 0`）或次数耗尽（`maxCharge > 0 && charge <= 0`）的招式置灰禁用并显示原因。
     - 点击行为：
       - 若招式**没有** `auto`：自动设置施法者 + 选中该招式，打开 `MultiTargetPanel`。
       - 若招式**有** `auto`：阶段一先支持一键打开 `MultiTargetPanel`（切到自动结算）或对 `self` 目标直接触发；阶段二接入瞄准模式。
- **验收标准**：
  - 菜单不溢出屏幕边缘；
  - 冷却/次数状态与角色卡实时一致；
  - 不影响现有雾效/绘图/立绘缩放菜单项。

---

### 阶段二：地图点选目标、范围预览与悬浮结算（预估 2–4 天，核心体验）

**目标**：实现「点招式 → 地图实时瞄准与范围高亮 → 左键确认 → 悬浮预览 Diff/掷骰 → 一键执行并可撤销」。

- **改动清单**：
  1. **`gameScene/useMapCasting.ts`**：
     - 维护 `state`（`idle | aiming | preview`）、`casterCode`、`moveName`、`program`、`selectedTargetCodes`、`hoverWorldPos`、`previewPlanResult`、`seed`。
     - 与现有 `drawMode` 互斥：进入瞄准模式时自动退出绘图模式。
     - 提供 `startCast(casterCode, moveName)`、`updateHover(worldPos, hoverTokenCode)`、`confirmPoint(worldPos, clickedTokenCode)`、`rerollSeed()`、`commit()`、`cancel()`。
     - 支持按 `program.target.mode` 自动路由：`self / allEnemies / allAllies / all` 直接进预览；`manual / inRange` 进瞄准。
  2. **`gameScene/mapCastRendering.ts`**：
     - 在 `GameScene.vue` 主 Canvas 绘制循环末尾挂接 `drawMapCastOverlay(ctx, ...)`。
     - 绘制元素：施法者高亮环、施法者到悬停目标的虚线连线、范围形状半透明填充（复用 `geometry.ts`）、命中的合法目标棋子高亮边框。
  3. **`components/map/MapCastPreview.vue`**：
     - 复用 `components/automation/PlanView.vue` 展示本次 `Diff`、掷骰、日志与 `[提示]`。
     - 提供：「确认执行」「重掷种子」「在施法面板展开（高级/调参数）」「取消」。
     - 若招式声明了 `params`，在确认卡片顶部提供紧凑参数表单，修改后实时重新 `previewPlan`。
  4. **快捷键**：`Esc` 退出瞄准/预览；`Enter` 在预览态快速确认。
- **边界情况处理**：
  - 若目标棋子在施放前被删除或离场，`commit()` 前校验并提示取消。
  - `commitPlan` 使用与 `previewPlan` 相同的 `seed`，确保所见即所得。
  - 每次提交写入 `setNextHistoryLabel('自动招式：...')`，支持 `Ctrl/⌘+Z` 一次回滚全部效果。
- **验收标准**：
  - 无地图报错，瞄准态与拖拽/缩放/绘图模式不冲突；
  - 范围预览与实际 `inCircle / inCone / inLine / inRect` 结算目标集合完全一致；
  - 确认后棋子血条/状态/PP/冷却实时刷新，且可一步撤销。

---

### 阶段三：底部 BG3 风格快捷动作栏（预估 4–7 天，完整体）

**目标**：选中棋子后，在地图底部浮出角色专属动作栏，常规回合几乎无需切到侧栏面板。

- **改动清单**：
  1. **`components/map/TokenActionBar.vue`**：
     - 仅在战术地图可见且存在选中棋子时显示，居中浮于地图底部（适配触屏安全区 `env(safe-area-inset-bottom)` 与暗色主题变量 `--theme-*`）。
     - 左侧：角色头像/阵营色条、`HP / PP` 进度条、4 枚资源指示器（动作 / 附赠 / 反应 / 剩余移动力）。
     - 中部：已预备招式快捷格（优先展示挂载了 `auto` 的招式，带角标 `CD` / 次数 / 环位，支持 `Q / W / E / R` 或数字键触发）。
     - 右侧：常用快捷按钮（「状态」「角色卡」「刷新移动力」「结束回合」）。
  2. **先攻联动**：
     - 通过事件总线或 `provide/inject` 将 `InitiativePanel.vue` 的「下一位」推进逻辑暴露给动作栏「结束回合」（仅在当前选中角色正是当前行动者时高亮可用）。
  3. **多目标与升环支持**：
     - 动作栏点击带环位招式时，支持 `Shift+点击` 或小下拉快速切换临时升环等级。
- **验收标准**：
  - 窄窗口/分屏下横向可滚动不遮挡过多地图面积；
  - 与 `InitiativePanel` 回合推进、`TurnLedger` 去重及延迟效果队列完全同步；
  - 暗色/亮色主题下视觉一致。

---

## 4. 风险与应对

| 风险 | 影响 | 应对措施 |
|---|---|---|
| `GameScene.vue` 过于庞大 | 改动易引入拖拽/缩放回归 | 严格通过 `useMapCasting.ts` 与 `mapCastRendering.ts` 外挂，只在入口处加少量钩子 |
| 非自动化招式落差 | 点击后不能直接结算 | 菜单明确用 `⚡` 图标区分；无 `auto` 招式自动回退并打开 `MultiTargetPanel` 且预填好施法者与招式 |
| 指针事件冲突 | 左键点击同时触发选中/拖动/施法 | 瞄准态下拦截指针点击事件，右键/Esc 退出后恢复常规画布交互 |
| Canvas 坐标与 DPR 偏移 | 高分屏范围预览位置不准 | 复用 `gameScene/canvasGeometry.ts` 的既有屏幕↔世界坐标换算函数 |

---

## 5. 测试与验证计划

- **单元测试（`tests/`）**：为 `useMapCasting.ts` 的纯状态转移与目标校验编写 Node 无头测试（无需挂载 Vue）。
- **回归测试**：每次阶段完成后执行 `npm test` + `npm run typecheck:web` + `npm run build:web`。
- **手工联调清单**：
  1. 桌面端 Electron + 网页端 `dist-web` 双端验证菜单边界翻转；
  2. `Ctrl/⌘+拖动耗移` 与 `aiming` 模式切换无卡死；
  3. 含 `onBeforeAttack` / `onAttacked` / `onDealtCrit` 被动的招式在地图一键施放后，`Ctrl/⌘+Z` 可完整回滚。
