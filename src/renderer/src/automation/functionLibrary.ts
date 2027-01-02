/**
 * 全局共享函数库：跨招式复用的自定义函数本地存储、校验与导入导出。
 * 招式通过「从全局库引入」内联副本到 MoveProgram.functions，保证导出的 .pmove.json 独立可用；
 * 也可在编辑器中把单个招式的自定义函数一键「存为全局」。
 */
import { ref } from 'vue'
import type { CustomFn, MoveProgram } from './ir'
import { compileSandboxFunction, isValidIdentifier } from './sandbox'
import { fnArgNames, FORBIDDEN_PARAM_NAMES, RESERVED_BINDINGS } from './scriptScope'

const STORAGE_KEY = 'pmdnd.auto.functionLibrary.v1'

export interface SharedFnDef extends CustomFn {
  id: string
  description?: string
}

export function genAutomationId(prefix: string): string {
  return `${prefix}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 7)}`
}

export function deepCloneJson<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T
}

function dummyProgramForLint(fn: CustomFn): MoveProgram {
  return {
    schema: 2,
    id: '__shared_fn_lint__',
    name: fn.name || '__lint__',
    params: [],
    vars: [],
    target: { mode: 'manual' },
    handlers: [],
    functions: [fn]
  }
}

export function validateSharedFunction(fn: CustomFn): string[] {
  const errors: string[] = []
  if (!fn || typeof fn != 'object') return ['函数格式不正确']
  if (typeof fn.name != 'string' || !isValidIdentifier(fn.name)) {
    errors.push(`函数名「${String(fn.name ?? '')}」不是合法的标识符`)
  } else if (RESERVED_BINDINGS.has(fn.name)) {
    errors.push(`函数名「${fn.name}」与内置函数/上下文变量重名，请换一个名字`)
  }

  const seenP = new Set<string>()
  const params = Array.isArray(fn.params) ? fn.params : []
  for (const p of params) {
    if (typeof p != 'string' || !isValidIdentifier(p)) {
      errors.push(`参数名「${String(p ?? '')}」不是合法的标识符`)
      continue
    }
    if (FORBIDDEN_PARAM_NAMES.has(p)) {
      errors.push(`参数名「${p}」是沙箱保留名/宿主全局名，请换一个名字`)
    }
    if (seenP.has(p)) errors.push(`参数名「${p}」重复`)
    seenP.add(p)
  }

  if (typeof fn.code != 'string' || !fn.code.trim()) {
    errors.push('函数代码不能为空')
  } else if (errors.length == 0) {
    try {
      compileSandboxFunction(fn.code, fnArgNames(dummyProgramForLint(fn), params))
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
  }
  return errors
}

function sanitize(raw: unknown): SharedFnDef | null {
  if (!raw || typeof raw != 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const fn: SharedFnDef = {
    id: typeof r.id == 'string' && r.id ? r.id : genAutomationId('fn'),
    name: typeof r.name == 'string' ? r.name : '',
    params: Array.isArray(r.params) ? r.params.map((x) => String(x)) : [],
    code: typeof r.code == 'string' ? r.code : '',
    description: typeof r.description == 'string' && r.description ? r.description : undefined
  }
  if (validateSharedFunction(fn).length > 0) return null
  return fn
}

function loadFromStorage(): SharedFnDef[] {
  try {
    if (typeof localStorage == 'undefined') return []
    const text = localStorage.getItem(STORAGE_KEY)
    if (!text) return []
    const raw = JSON.parse(text)
    if (!Array.isArray(raw)) return []
    const out: SharedFnDef[] = []
    for (const item of raw) {
      const fn = sanitize(item)
      if (fn) out.push(fn)
    }
    return out
  } catch {
    return []
  }
}

export const sharedFunctions = ref<SharedFnDef[]>(loadFromStorage())

// shortcut: localStorage 容量约 5–10 MB，若共享函数库规模超出则迁移到 IndexedDB / 文件存储
function persist(): boolean {
  try {
    if (typeof localStorage == 'undefined') return true
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sharedFunctions.value))
    return true
  } catch {
    return false
  }
}

export function makeBlankSharedFunction(name = '新共享函数'): SharedFnDef {
  return {
    id: genAutomationId('fn'),
    name,
    params: ['target'],
    code: 'return target.hp / Math.max(1, target.maxHp)',
    description: ''
  }
}

export function saveSharedFunction(
  input: SharedFnDef
): { ok: boolean; fn?: SharedFnDef; errors: string[] } {
  const fn = deepCloneJson(input)
  if (!fn.id) fn.id = genAutomationId('fn')
  fn.params = Array.isArray(fn.params) ? fn.params.map((x) => x.trim()).filter(Boolean) : []
  const errors = validateSharedFunction(fn)
  if (errors.length > 0) return { ok: false, errors }

  const dupName = sharedFunctions.value.find((x) => x.name == fn.name && x.id != fn.id)
  if (dupName) {
    return { ok: false, errors: [`已存在同名共享函数「${fn.name}」`] }
  }

  const prev = [...sharedFunctions.value]
  const idx = sharedFunctions.value.findIndex((x) => x.id == fn.id)
  if (idx >= 0) sharedFunctions.value.splice(idx, 1, fn)
  else sharedFunctions.value.unshift(fn)
  if (!persist()) {
    sharedFunctions.value = prev
    return { ok: false, errors: ['本地存储空间已满，共享函数未能保存'] }
  }
  return { ok: true, fn: deepCloneJson(fn), errors: [] }
}

/** 从招式内的自定义函数存入全局库（按名称覆盖更新，不存在则新增） */
export function upsertSharedFromCustomFn(
  fn: CustomFn,
  description?: string
): { ok: boolean; fn?: SharedFnDef; updated: boolean; errors: string[] } {
  const existing = sharedFunctions.value.find((x) => x.name == fn.name)
  const target: SharedFnDef = {
    id: existing?.id ?? genAutomationId('fn'),
    name: fn.name,
    params: [...(fn.params ?? [])],
    code: fn.code,
    description: description ?? existing?.description
  }
  const res = saveSharedFunction(target)
  return { ...res, updated: Boolean(existing) }
}

export function deleteSharedFunction(id: string): boolean {
  const idx = sharedFunctions.value.findIndex((x) => x.id == id)
  if (idx < 0) return false
  sharedFunctions.value.splice(idx, 1)
  persist()
  return true
}

/** 把共享函数复制到招式的 functions 数组（同名则覆盖更新，返回 'added' | 'updated'） */
export function importSharedIntoProgram(
  program: MoveProgram,
  shared: SharedFnDef
): 'added' | 'updated' {
  if (!program.functions) program.functions = []
  const copy: CustomFn = {
    name: shared.name,
    params: [...(shared.params ?? [])],
    code: shared.code
  }
  const idx = program.functions.findIndex((f) => f.name == copy.name)
  if (idx >= 0) {
    program.functions.splice(idx, 1, copy)
    return 'updated'
  }
  program.functions.push(copy)
  return 'added'
}

export function exportSharedFunctionsJson(): string {
  return JSON.stringify({ kind: 'pmdnd-shared-functions', version: 1, functions: sharedFunctions.value }, null, 2)
}

export function importSharedFunctionsJson(
  text: string
): { ok: boolean; added: number; updated: number; errors: string[] } {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, added: 0, updated: 0, errors: ['JSON 格式不正确'] }
  }
  const rawList = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed == 'object' && Array.isArray((parsed as { functions?: unknown }).functions)
      ? (parsed as { functions: unknown[] }).functions
      : null
  if (!rawList) {
    return { ok: false, added: 0, updated: 0, errors: ['未找到函数列表'] }
  }
  let added = 0
  let updated = 0
  const errors: string[] = []
  for (let i = 0; i < rawList.length; i++) {
    const raw = rawList[i] as Record<string, unknown>
    if (!raw || typeof raw != 'object') {
      errors.push(`第 ${i + 1} 项格式不正确`)
      continue
    }
    const res = upsertSharedFromCustomFn(
      {
        name: String(raw.name ?? ''),
        params: Array.isArray(raw.params) ? raw.params.map((x) => String(x)) : [],
        code: String(raw.code ?? '')
      },
      typeof raw.description == 'string' ? raw.description : undefined
    )
    if (!res.ok) errors.push(`第 ${i + 1} 项「${String(raw.name ?? '')}」：${res.errors.join('；')}`)
    else if (res.updated) updated += 1
    else added += 1
  }
  return { ok: errors.length == 0 || added + updated > 0, added, updated, errors }
}
