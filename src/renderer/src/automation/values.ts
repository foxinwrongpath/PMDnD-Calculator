/**
 * 脚本运行时共用的小工具：错误类型、生物引用与值转换。
 * 招式程序本身是纯 JS 代码，这里只保留内核 api 与触发器之间传递参数所需的类型。
 */

export class ScriptError extends Error {
  line?: number
  col?: number
  offset?: number
  constructor(message: string, line?: number, col?: number, offset?: number) {
    super(message)
    this.name = 'ScriptError'
    this.line = line
    this.col = col
    this.offset = offset
  }
}

export interface CreatureRef {
  __kind: 'creature'
  code: string
}

export type PlainValue = number | string | boolean | null
export type Value = PlainValue | CreatureRef | Value[] | Record<string, PlainValue> | undefined

export function isCreatureRef(v: unknown): v is CreatureRef {
  return (
    typeof v == 'object' &&
    v !== null &&
    (v as { __kind?: string }).__kind == 'creature' &&
    typeof (v as { code?: unknown }).code == 'string'
  )
}

export function toNumber(v: unknown): number {
  if (typeof v == 'number') return isFinite(v) ? v : 0
  if (typeof v == 'boolean') return v ? 1 : 0
  if (typeof v == 'string') {
    const n = Number(v)
    return isFinite(n) ? n : 0
  }
  return 0
}

export function toBool(v: unknown): boolean {
  if (typeof v == 'boolean') return v
  if (typeof v == 'number') return v !== 0
  if (typeof v == 'string') return v.length > 0
  if (Array.isArray(v)) return v.length > 0
  return Boolean(v)
}

export function toText(v: unknown): string {
  if (v === undefined || v === null) return ''
  if (typeof v == 'number') return Number.isInteger(v) ? String(v) : String(Math.round(v * 1000) / 1000)
  if (typeof v == 'string') return v
  if (typeof v == 'boolean') return v ? 'true' : 'false'
  if (isCreatureRef(v)) return v.code
  return String(v)
}
