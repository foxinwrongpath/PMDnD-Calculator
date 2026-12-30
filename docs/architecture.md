# PMDnD Calculator 系统总体结构与体验分析

> 本文基于仓库 `D:\codes\PMDnD-Calculator` 当前分支（`feat/automation`，v3.0.4）的实际代码结构与行数统计整理。

---

## 1. 总体架构

项目采用 **Electron + Vue 3 + TypeScript + Vite + Dockview**，通过 `src/renderer/src/platform/` 抽象层让同一套前端同时运行在 **桌面端（Electron）** 与 **网页端（`dist-web`）**。

```mermaid
flowchart TB
  subgraph Host["宿主与平台层"]
    Main["src/main/index.ts (Electron 主进程)"]
    Preload["src/preload/index.ts (IPC 桥接)"]
    Web["platform/web.ts (浏览器适配)"]
    Types["platform/types.ts (AppAPI 接口)"]
  end

  subgraph UI["渲染层 UI（Vue 3 + Dockview）"]
    App["App.vue / main.ts"]
    GS["GameScene.vue (总控：地图/快捷键/存档/历史/布局)"]
    SB["SceneSidebar.vue (主导航)"]
    TB["SceneToolbar.vue (地图浮动工具栏)"]
    DV["SceneDockview.vue (25 个业务面板容器)"]
    WB["CalculatorWorkbench.vue (工作台首页)"]
    Aux["CommandPalette / ShortcutHelp / ToastHost"]
    Panels["panels/*.vue (战斗/角色/地图/工具/招式/规则查阅)"]
  end

  subgraph Core["领域模型与状态层 (src/renderer/src/model)"]
    GM["GlobalMemory.ts (全局响应式状态/环境/地图/AutoMemory)"]
    CR["Creature.ts / DataType.ts / essClasses.ts"]
    SM["Status.ts / StatusManager.ts / WeatherField.ts / Damage.ts"]
    IO["CardReader.ts / XlsxImages.ts / MapAssets.ts / MapFields.ts"]
  end

  subgraph Auto["自动招式引擎 (src/renderer/src/automation, 21 模块)"]
    IR["ir.ts / scriptScope.ts / validate.ts / migrate.ts"]
    Exec["sandbox.ts (Acorn AST) / runtime.ts / kernel.ts"]
    Tx["clone.ts / plan.ts / historyLabel.ts / triggers.ts / turnLedger.ts"]
    Lib["library.ts / functionLibrary.ts / presets.ts / templates.ts"]
  end

  Main --> Preload --> Types
  Web --> Types
  Types --> GS
  App --> GS
  GS --> SB
  GS --> TB
  GS --> DV
  GS --> WB
  GS --> Aux
  DV --> Panels
  Panels --> GM
  Panels --> CR
  Panels --> SM
  Panels --> Auto
  Auto --> Core
  GS --> IO
```

### 核心数据流
1. **存档与撤销**：`GameScene.vue` 监听全局状态变更并调用 `gameScene/history.ts`，使用 `ESSerializer` + `essClasses.ts` 序列化 `Creature` 与 `GlobalMemory` 快照，支持撤销/重做与多槽位快速存档。
2. **双平台适配**：启动时在 `main.ts` 判断 `if (!window.api) window.api = webPlatform`，业务面板统一调用 `window.api`。
3. **自动招式结算**：`AutoCastPanel.vue` → `plan.ts:previewPlan()`（克隆世界干跑，产出 `Diff` / `Roll` / `Logs` / `Warnings`）→ `commitPlan()`（同 `seed` 真实执行并打撤销标签）。

---

## 2. 目录与体量分布

| 层级 | 目录 | 职责 | 关键大文件（行数） |
|---|---|---|---|
| 宿主层 | `src/main`、`src/preload` | 窗口管理、文件读写、快速存档、自动保存 IPC | `main/index.ts` (238) |
| 平台层 | `src/renderer/src/platform` | Electron/Web 统一 `AppAPI` 接口 | `web.ts` (157)、`types.ts` (36) |
| 总控与地图 | `src/renderer/src/GameScene.vue`、`gameScene/` | 地图画布、拖拽/测距/绘制、撤销历史、快捷键、侧栏菜单、布局预设 | `GameScene.vue` (**4,037**) |
| 业务面板 | `src/renderer/src/panels`（26 个 `.vue`） | 角色卡、多目标施法、先攻、状态、天气/场地、检定、工具、招式库/编辑器、规则查阅 | `CharacterFullPanel.vue` (**4,240**)、`MultiTargetPanel.vue` (**3,809**)、`BattlePanel.vue` (1,354)、`MovePanel.vue` (1,237)、`InitiativePanel.vue` (1,035) |
| 领域模型 | `src/renderer/src/model` | 生物/招式/状态/天气/场地/伤害公式/Excel 导入导出 | `GlobalMemory.ts` (1,772)、`Status.ts` (1,600)、`DataType.ts` (1,026)、`Creature.ts` (1,024)、`CardReader.ts` (913) |
| 自动招式 | `src/renderer/src/automation`（21 个 `.ts`） | IR v2、Acorn AST 沙箱、脚本运行时、内核 API、推演/提交、触发器、招式库与共享函数库 | `runtime.ts` (**2,201**)、`kernel.ts` (1,273)、`presets.ts` (531)、`sandbox.ts` (422) |
| 编辑器组件 | `src/renderer/src/components/moveEditor` | CodeMirror 6 编辑器、处理器/声明/试算台/代码参考 | `DeclEditor.vue` (945)、`EditorTestBench.vue` (492)、`ScriptCodeEditor.vue` (433) |
| 通用壳组件 | `src/renderer/src/components` | 侧栏、工具栏、Dockview、首页工作台、命令面板、快捷键帮助、Toast | `CalculatorWorkbench.vue` (736)、`SceneSidebar.vue` (650)、`CommandPalette.vue` (257) |

---

## 3. 代码结构健康度诊断

### 优势
- **领域边界清晰**：`model/`、`automation/`、`platform/` 与 `panels/` 基本分层，自动招式运行时不依赖 Vue 响应式或界面组件，已经支持 Node 端无头单元测试（`npm test`）。
- **单源约定良好**：`scriptScope.ts` 统一驱动运行时、校验器与 CodeMirror 自动补全。
- **桌面/网页复用率高**：通过 `AppAPI` 抽象，构建 `dist-web` 零分支代码。

### 主要结构债
1. **四个超大单体文件**：`CharacterFullPanel.vue` (4,240)、`GameScene.vue` (4,037)、`MultiTargetPanel.vue` (3,809)、`runtime.ts` (2,201) 合计超过 **1.4 万行**，维护成本和改动回归风险偏高。
2. **重复的面板注册**：`main.ts` 通过 `app.component(...)` 全局注册了 20 个旧面板，而 `SceneDockview.vue` 又单独注册了全部 25 个面板（缺少 `ReferencePanel`、`MoveLibraryPanel`、`MoveEditorPanel`、`SettingsPanel`、`FieldEditPanel`、`TacticalMapPanel`）。
3. **主题变量未完全收口**：虽然引入了 `theme.css`，但 `SceneSidebar.vue`、`SceneToolbar.vue`、`SceneDockview.vue` 的 scoped CSS 中仍硬编码了大量浅色值（`#fff`、`#f5f5f5`、`#293246` 等）。

---

## 4. 界面布局合理性分析

### 做得好的地方
- **DM 控制台形态合理**：左侧可折叠导航 + 中央 Dockview 多标签/分屏/浮动窗口 + `Ctrl/⌘+K` 命令面板 + `F1` 快捷键帮助，非常适合跑团时多任务并行。
- **场景化布局预设**：`CalculatorWorkbench.vue` 提供「战斗 / 备团 / 地图」三种布局预设，减少每次开团重复开面板。
- **先攻面板支持透明浮动**：`.initiative-panel--transparent` 能叠加在战术地图上方不完全遮挡视野。
- **已考虑触屏/平板横屏**：侧栏、工具栏、Dockview 标签栏均带 `@media (pointer: coarse) and (orientation: landscape)` 放大热区。

### 明显不合理的布局点
1. **侧栏「状态管理」嵌套了全部角色**：`GameScene.vue:868` 把场上每个角色动态塞成侧栏三级子菜单。当参战单位超过 8~10 个时，侧栏迅速变长，且与「角色列表」功能重复。
2. **侧栏底部「存档」菜单过深、占位过高**：`SceneSidebar.vue` 中 `.sidebar-footer { max-height: 58% }`，且 `存档 → 快速存档 / 快速读取 / 删除快速存档 → 槽位` 是 **3 层嵌套菜单**，展开后几乎挤占半个侧栏。
3. **地图浮动工具栏容易遮挡棋子**：`SceneToolbar.vue` 采用顶部居中绝对定位 + `flex-wrap: wrap`。当战术地图处于分屏或窄窗口时，工具栏会换行成 2~3 行，直接盖住地图上边缘的棋子。
4. **面板命名跨入口不完全一致**：
   - 侧栏「短休与长休」 vs 工作台「休息」；
   - 「临时武器攻击及高空抛物」名称过长，在卡片/标签栏中容易挤压或截断；
   - 「常用」与「工作台」内容高度重叠。
5. **缺少明显的撤销/重做与保存状态常驻反馈**：跑团时 DM 最常做的是「不小心点错一步想撤回」和「确认当前是否已保存」，目前缺少顶栏/侧栏角标级的常驻提示。

---

## 5. 人性化操作优化建议（按优先级）

### P0（立竿见影、改动小）
- **精简侧栏「状态管理」**：点击直接打开 `StatusPanel`（由面板内下拉/侧栏切换目标角色），不再在导航栏展开 N 个角色子项。
- **统一并缩短面板标题**：如「临时武器与坠落」「休息」「伤害编辑」「招式编辑器」。
- **增加常驻保存状态与撤销/重做按钮**：在侧栏底部或工作台顶部显示 `未保存 ●` 指示与一键 `撤销 / 重做`（直接复用现有 `history.ts`）。

### P1（体验提升明显）
- **收敛「存档」菜单为弹窗/抽屉**：侧栏保留「存档管理」「快速存档 (F5)」「快速读取 (F9)」三项，槽位列表与删除放到独立小弹窗中，释放侧栏空间。
- **优化 `SceneToolbar.vue`**：窄容器下改为横向滚动或收起低频选项到「更多 ▾」弹出菜单，避免多行遮挡地图。
- **统一暗色主题变量**：把 `SceneSidebar.vue`、`SceneToolbar.vue`、`SceneDockview.vue` 中的硬编码色值迁移到 `theme.css` 的 `--theme-*` 变量，消除亮暗切换割裂感。

### P2（长期演进与工程健康）
- **空状态开团引导**：当 `characterCount === 0` 时，工作台首页突出「导入角色 (.xlsx)」与「从模板/示例开团」，降低新 DM 上手门槛。
- **清理冗余注册**：核查并移除 `main.ts` 中与 `SceneDockview.vue` 重复的全局组件注册。
- **渐进拆分超大文件**：优先拆分 `GameScene.vue`（侧栏菜单配置、存档控制器、快捷键监听独立成 composables）与 `runtime.ts`（生物代理、API 注册表、反应管线拆分），配套扩充 `tests/` 回归测试。
