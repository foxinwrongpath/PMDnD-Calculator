/**
 * 场景操作桥：让招式运行时在不直接依赖 GameScene.vue 的情况下
 * 请求重绘与镜头聚焦（由 GameScene 在挂载时注册实现）。
 * 棋子/模板的数据变更本身直接作用于 mapMemory（克隆世界推演时作用于克隆数据），
 * 因此地图写操作天然参与历史快照与撤销。
 */
export interface SceneOps {
  refresh(): void
  centerOn(code: string): void
}

let current: SceneOps | null = null

export function registerSceneOps(ops: SceneOps | null): void {
  current = ops
}

export function getSceneOps(): SceneOps | null {
  return current
}
