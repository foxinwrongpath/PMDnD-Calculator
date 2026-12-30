/**
 * 内核 API（barrel 入口）：已按职责拆分至 ./kernel/{types,vars,damage,status,stats}.ts。
 * 保留原文件路径 re-export，外部引用零改动。
 */
export * from './kernel/types'
export * from './kernel/vars'
export * from './kernel/damage'
export * from './kernel/status'
export * from './kernel/stats'
