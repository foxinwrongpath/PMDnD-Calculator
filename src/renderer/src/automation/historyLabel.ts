/**
 * 让「自动招式」等程序化操作产生带名称的撤销条目。
 * 写入方在批量修改前调用 setNextHistoryLabel，GameScene 的历史捕获在防抖结束时消费它。
 */
let pendingLabel = ''

export function setNextHistoryLabel(label: string): void {
  pendingLabel = label
}

export function consumeHistoryLabel(fallback = '编辑'): string {
  const label = pendingLabel || fallback
  pendingLabel = ''
  return label
}
