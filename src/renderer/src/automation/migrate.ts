/**
 * 招式包版本检查与旧版拒绝。
 * 当前 IR 版本为 2（纯 JS 代码版）；旧版（schema 0/1：积木/DSL 招式）不再支持，
 * 导入时给出明确提示；高于当前版本的招式包会被拒绝并提示升级计算器。
 */
import { IR_SCHEMA, type MoveProgram } from './ir'

type RawProgram = Record<string, unknown>

export interface MigrateResult {
  ok: boolean
  program?: MoveProgram
  error?: string
}

export function migrateProgram(raw: unknown): MigrateResult {
  if (!raw || typeof raw != 'object' || Array.isArray(raw)) {
    return { ok: false, error: '招式程序格式不正确' }
  }
  const data = JSON.parse(JSON.stringify(raw)) as RawProgram
  const version = typeof data.schema == 'number' ? data.schema : 0
  if (version > IR_SCHEMA) {
    return {
      ok: false,
      error: `招式包版本 ${version} 高于当前支持的版本 ${IR_SCHEMA}，请先升级计算器`
    }
  }
  if (version < IR_SCHEMA) {
    return {
      ok: false,
      error: `旧版招式包（schema ${version}：积木/DSL 招式）已停止支持，请用代码版招式重写或改用新版招式包`
    }
  }
  // 补齐可选数组，避免手工编辑的 v2 包缺字段
  data.params = Array.isArray(data.params) ? data.params : []
  data.vars = Array.isArray(data.vars) ? data.vars : []
  data.handlers = Array.isArray(data.handlers) ? data.handlers : []
  data.target = data.target && typeof data.target == 'object' ? data.target : { mode: 'manual' }
  // 兼容旧版或第三方招式包把无环位能力写成 meta.ring: -1 的情况
  if (data.meta && typeof data.meta == 'object' && !Array.isArray(data.meta)) {
    const meta = data.meta as Record<string, unknown>
    if (typeof meta.ring == 'number' && isFinite(meta.ring) && meta.ring < 0) {
      meta.ring = 0
    }
  }
  return { ok: true, program: data as unknown as MoveProgram }
}
