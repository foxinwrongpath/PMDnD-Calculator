/**
 * 招式库：用户自定义招式的本地存储、导入导出、复制删除，以及挂载到角色
 * （写入/更新角色招式并内嵌 Move.auto，设为已预备）。
 */
import { computed, markRaw, ref } from 'vue'
import { BUILTIN_PROGRAMS } from './presets'
import { CATALOG_PROGRAMS } from './catalog/commonMoves'
import { validateProgram } from './validate'
import { registerProgramStatuses } from './customStatus'
import { resolveMaxCharge } from './kernel/stats'
import { deepCloneJson as deepClone, genAutomationId } from './functionLibrary'
import { migrateProgram } from './migrate'
import { IR_SCHEMA, type MoveMeta, type MoveProgram } from './ir'
import { Move, MovePower, damageTypeList } from '../model/DataType'
import type { Creature } from '../model/Creature'

const STORAGE_KEY = 'pmdnd.auto.moveLibrary.v1'

function genId(): string {
  return genAutomationId('user')
}

function sanitize(raw: unknown): MoveProgram | null {
  if (!raw || typeof raw != 'object' || Array.isArray(raw)) return null
  const migrated = migrateProgram(raw)
  if (!migrated.ok || !migrated.program) return null
  const p = migrated.program
  if (!p.id || typeof p.id != 'string') p.id = genId()
  if (!p.name || typeof p.name != 'string') p.name = '未命名招式'
  p.schema = IR_SCHEMA
  if (!Array.isArray(p.params)) p.params = []
  if (!Array.isArray(p.vars)) p.vars = []
  if (!p.target) p.target = { mode: 'manual' }
  if (!Array.isArray(p.handlers)) p.handlers = []
  if (validateProgram(p).length > 0) return null
  return p
}

function loadFromStorage(): MoveProgram[] {
  try {
    if (typeof localStorage == 'undefined') return []
    const text = localStorage.getItem(STORAGE_KEY)
    if (!text) return []
    const raw = JSON.parse(text)
    if (!Array.isArray(raw)) return []
    const out: MoveProgram[] = []
    for (const item of raw) {
      const p = sanitize(item)
      if (p) out.push(p)
    }
    return out
  } catch {
    return []
  }
}

export const userPrograms = ref<MoveProgram[]>(loadFromStorage())

// 启动时把用户招式包里的自定义状态注册进状态目录
for (const p of userPrograms.value) registerProgramStatuses(p)

// shortcut: localStorage 容量约 5–10 MB，大型官方招式包超限时需迁移到 IndexedDB / Electron 文件存储
function persist(): boolean {
  try {
    if (typeof localStorage == 'undefined') return true
    localStorage.setItem(STORAGE_KEY, JSON.stringify(userPrograms.value))
    return true
  } catch {
    return false
  }
}

export const allPrograms = computed<MoveProgram[]>(() => [
  ...userPrograms.value,
  ...BUILTIN_PROGRAMS,
  ...CATALOG_PROGRAMS
])

export function isBuiltinProgram(id: string): boolean {
  return BUILTIN_PROGRAMS.some((p) => p.id == id) || CATALOG_PROGRAMS.some((p) => p.id == id)
}

export function isUserProgram(id: string): boolean {
  return userPrograms.value.some((p) => p.id == id)
}

export function findProgramById(id: string): MoveProgram | undefined {
  return (
    userPrograms.value.find((p) => p.id == id) ??
    BUILTIN_PROGRAMS.find((p) => p.id == id) ??
    CATALOG_PROGRAMS.find((p) => p.id == id)
  )
}

/** 按招式匹配招式库中的程序：优先匹配招式名，未命中时回退匹配招式原名（支持自定义法表改名招式） */
export function findProgramForMove(move: { name: string; originName?: string }): MoveProgram | undefined {
  const byName = allPrograms.value.find((p) => p.name == move.name)
  if (byName) return byName
  if (move.originName) {
    return allPrograms.value.find((p) => p.name == move.originName)
  }
  return undefined
}

/**
 * 导入角色卡后自动把招式库（用户/示例/官方招式包）中匹配的程序绑定到 Move.auto。
 * 已有 auto 的招式不会被覆盖。
 */
export function bindLibraryProgramsToCreature(creature: Creature): {
  bound: number
  viaOrigin: number
} {
  const byName = new Map<string, MoveProgram>()
  for (const p of allPrograms.value) {
    if (!byName.has(p.name)) byName.set(p.name, p)
  }
  let bound = 0
  let viaOrigin = 0
  for (const mv of creature.moves ?? []) {
    if (mv.auto) continue
    const exact = byName.get(mv.name)
    const matched = exact ?? (mv.originName ? byName.get(mv.originName) : undefined)
    if (!matched) continue
    registerProgramStatuses(matched)
    mv.auto = markRaw(deepClone(matched))
    bound += 1
    if (!exact && mv.originName) viaOrigin += 1
  }
  return { bound, viaOrigin }
}

/** 将招式库中的最新程序同步到当前已加载的角色（已绑定按 id 刷新，未绑定按名称/原名绑定） */
export function syncLibraryProgramsToCreatures(creatures: Creature[]): {
  updated: number
  bound: number
  viaOrigin: number
} {
  const byId = new Map<string, MoveProgram>()
  const byName = new Map<string, MoveProgram>()
  for (const p of allPrograms.value) {
    byId.set(p.id, p)
    if (!byName.has(p.name)) byName.set(p.name, p)
  }
  let updated = 0
  let bound = 0
  let viaOrigin = 0
  for (const creature of creatures) {
    for (const mv of creature.moves ?? []) {
      if (mv.auto) {
        const latest = byId.get(mv.auto.id)
        if (!latest) continue
        if (JSON.stringify(mv.auto) == JSON.stringify(latest)) continue
        registerProgramStatuses(latest)
        mv.auto = markRaw(deepClone(latest))
        updated += 1
      } else {
        const exact = byName.get(mv.name)
        const matched = exact ?? (mv.originName ? byName.get(mv.originName) : undefined)
        if (!matched) continue
        registerProgramStatuses(matched)
        mv.auto = markRaw(deepClone(matched))
        bound += 1
        if (!exact && mv.originName) viaOrigin += 1
      }
    }
  }
  return { updated, bound, viaOrigin }
}

export function cloneProgram<T extends MoveProgram>(program: T): T {
  return deepClone(program)
}

/** 生成一个新的用户招式副本（新 id，不改动原招式） */
export function makeProgramCopy(program: MoveProgram, nameSuffix = '（副本）'): MoveProgram {
  const copy = deepClone(program)
  copy.id = genId()
  copy.name = `${program.name}${nameSuffix}`
  return copy
}

/** 新建空白招式（默认模板：对选中目标造成一次标准伤害） */
export function makeBlankProgram(name = '新招式'): MoveProgram {
  return {
    schema: IR_SCHEMA,
    id: genId(),
    name,
    description: '',
    meta: { power: 50, elemType: '无属性', psType: '物理', costPP: 0 },
    params: [],
    vars: [],
    target: { mode: 'manual' },
    handlers: [
      {
        on: 'cast',
        code: 'for (const t of targets) {\n  damage(t, power)\n}'
      }
    ]
  }
}

export function saveProgram(program: MoveProgram): { ok: boolean; error?: string; program?: MoveProgram } {
  const clean = sanitize(program)
  if (!clean) {
    const errors = validateProgram(program)
    return { ok: false, error: errors[0] ?? '招式程序无效' }
  }
  registerProgramStatuses(clean)
  const prev = [...userPrograms.value]
  const idx = userPrograms.value.findIndex((p) => p.id == clean.id)
  if (idx >= 0) userPrograms.value.splice(idx, 1, clean)
  else userPrograms.value.push(clean)
  if (!persist()) {
    userPrograms.value = prev
    return { ok: false, error: '本地存储空间已满，招式未能保存（请删除部分招式后重试）' }
  }
  return { ok: true, program: clean }
}

export function deleteProgram(id: string): boolean {
  const idx = userPrograms.value.findIndex((p) => p.id == id)
  if (idx < 0) return false
  userPrograms.value.splice(idx, 1)
  persist()
  return true
}

export function exportProgramJson(program: MoveProgram): string {
  return JSON.stringify({ format: 'pmdnd-move', version: 2, program }, null, 2)
}

export interface MovePackFile {
  format: 'pmdnd-move-pack'
  version: 1
  packName: string
  packVersion?: string
  description?: string
  programs: MoveProgram[]
}

export interface MovePackImportResult {
  ok: boolean
  error?: string
  details?: string[]
  needsScriptConfirm?: boolean
  packName?: string
  packVersion?: string
  added: number
  updated: number
  skipped: number
  failed: string[]
}

function formatJsonError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e)
  return msg ? `不是有效的 JSON 文件（${msg}）` : '不是有效的 JSON 文件'
}

/** 生成面向用户的字段级导入校验与修复提示 */
function explainSanitizeFailure(item: unknown): string[] {
  if (!item || typeof item != 'object' || Array.isArray(item)) {
    return ['招式条目应为 JSON 对象（如 { "schema": 2, "name": "...", "target": { "mode": "manual" }, "handlers": [...] }）']
  }
  const obj = item as Record<string, unknown>
  const migrated = migrateProgram(item)
  if (!migrated.ok && migrated.error) {
    return [migrated.error]
  }
  const hints: string[] = []
  if (!('schema' in obj)) {
    hints.push('缺少 schema 字段（请补上 "schema": 2）')
  }
  if (!obj.name || typeof obj.name != 'string' || !obj.name.trim()) {
    hints.push('缺少或无效的 name 字段（请填非空招式名称）')
  }
  if (!obj.target || typeof obj.target != 'object') {
    hints.push('缺少 target 字段（例如 "target": { "mode": "manual" }）')
  }
  if (!Array.isArray(obj.handlers)) {
    hints.push('缺少 handlers 数组（例如 "handlers": [{ "on": "cast", "code": "..." }]）')
  }
  const errors = validateProgram(obj as unknown as MoveProgram)
  const merged = [...new Set([...hints, ...errors])]
  return merged.length > 0 ? merged : ['招式程序格式不正确或缺少必要字段（请对照 docs/ai-move-prompt.md）']
}

/** 导出整包 `.pmove-pack.json`（供多招式分享、备份或独立招式包仓库发布） */
export function exportMovePackJson(
  programs: MoveProgram[],
  meta: { packName?: string; packVersion?: string; description?: string } = {}
): string {
  const pack: MovePackFile = {
    format: 'pmdnd-move-pack',
    version: 1,
    packName: meta.packName?.trim() || '自定义招式包',
    packVersion: meta.packVersion?.trim() || '1.0.0',
    description: meta.description?.trim() || undefined,
    programs: programs.map((p) => deepClone(p))
  }
  return JSON.stringify(pack, null, 2)
}

/** 导入整包 `.pmove-pack.json`（也兼容直接传入 MoveProgram[] 数组） */
export function importMovePackJson(
  text: string,
  options: { allowScript?: boolean; overwrite?: boolean } = {}
): MovePackImportResult {
  const empty: MovePackImportResult = {
    ok: false,
    added: 0,
    updated: 0,
    skipped: 0,
    failed: []
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (e) {
    return { ...empty, error: formatJsonError(e) }
  }
  let packName = '招式包'
  let packVersion: string | undefined
  let items: unknown[]
  if (Array.isArray(raw)) {
    items = raw
  } else if (raw && typeof raw == 'object' && Array.isArray((raw as { programs?: unknown }).programs)) {
    const obj = raw as Record<string, unknown>
    if (typeof obj.packName == 'string' && obj.packName.trim()) packName = obj.packName.trim()
    if (typeof obj.packVersion == 'string' && obj.packVersion.trim()) {
      packVersion = obj.packVersion.trim()
    }
    items = obj.programs as unknown[]
  } else {
    return { ...empty, error: '招式包格式不正确：缺少 programs 数组' }
  }
  if (items.length == 0) {
    return { ...empty, error: '招式包中没有招式' }
  }
  if (!options.allowScript) {
    return {
      ...empty,
      packName,
      packVersion,
      needsScriptConfirm: true,
      error: `招式包「${packName}」包含 ${items.length} 个招式脚本：导入后会在本机进程中执行（沙箱仅限制宿主全局与死循环，不是安全隔离），请确认来源可信后再导入`
    }
  }

  const overwrite = options.overwrite !== false
  const prev = [...userPrograms.value]
  let added = 0
  let updated = 0
  let skipped = 0
  const failed: string[] = []
  let changed = false

  for (let i = 0; i < items.length; i++) {
    const clean = sanitize(items[i])
    if (!clean) {
      const maybeName =
        items[i] && typeof items[i] == 'object'
          ? String((items[i] as { name?: unknown }).name ?? `#${i + 1}`)
          : `#${i + 1}`
      const reasons = explainSanitizeFailure(items[i])
      failed.push(`${maybeName}（${reasons.join('；')}）`)
      continue
    }
    registerProgramStatuses(clean)
    const userIdx = userPrograms.value.findIndex((p) => p.id == clean.id)
    if (userIdx >= 0) {
      if (!overwrite) {
        skipped += 1
        continue
      }
      userPrograms.value.splice(userIdx, 1, clean)
      updated += 1
      changed = true
      continue
    }
    // 避免与内置招式 id 冲突：重新分配用户 id
    if (isBuiltinProgram(clean.id)) {
      clean.id = genId()
    }
    userPrograms.value.push(clean)
    added += 1
    changed = true
  }

  if (changed && !persist()) {
    userPrograms.value = prev
    return {
      ...empty,
      packName,
      packVersion,
      failed,
      error: `招式包「${packName}」写入本地存储失败（localStorage 容量可能已满），未保存任何改动`
    }
  }
  return {
    ok: added + updated + skipped > 0,
    error:
      added + updated + skipped == 0
        ? `招式包中没有可通过校验的招式${failed.length > 0 ? `：${failed[0]}` : ''}`
        : undefined,
    details: failed.length > 0 ? failed : undefined,
    packName,
    packVersion,
    added,
    updated,
    skipped,
    failed
  }
}

export function importProgramJson(
  text: string,
  options: { allowScript?: boolean } = {}
): {
  ok: boolean
  error?: string
  details?: string[]
  program?: MoveProgram
  needsScriptConfirm?: boolean
} {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (e) {
    return { ok: false, error: formatJsonError(e) }
  }
  const candidate =
    raw && typeof raw == 'object' && 'program' in (raw as Record<string, unknown>)
      ? (raw as { program?: unknown }).program
      : raw
  const migrated = migrateProgram(candidate)
  if (!migrated.ok || !migrated.program) {
    return { ok: false, error: migrated.error ?? '招式程序格式不正确或缺少必要字段' }
  }
  const p = sanitize(candidate)
  if (!p) {
    const details = explainSanitizeFailure(candidate)
    return {
      ok: false,
      error: details.join('；'),
      details
    }
  }
  if (!options.allowScript) {
    return {
      ok: false,
      needsScriptConfirm: true,
      error: `「${p.name}」包含招式脚本代码：导入后会在本机进程中执行（沙箱仅限制宿主全局与死循环，不是安全隔离），请确认来源可信后再导入`
    }
  }
  if (findProgramById(p.id)) p.id = genId()
  let name = p.name
  let n = 2
  while (allPrograms.value.some((x) => x.name == name)) {
    name = `${p.name} ${n}`
    n += 1
  }
  p.name = name
  const saved = saveProgram(p)
  return saved.ok ? { ok: true, program: saved.program } : { ok: false, error: saved.error }
}

/**
 * 同名招式已存在时同步结构化数值（冷却 / 使用次数 / 恢复时机）：
 * 只处理 meta 里显式写了相关字段的情况；威力、PP、环位等战斗数值仍保留角色原值。
 */
function syncStructuredMeta(move: Move, meta: MoveMeta): string[] {
  const notes: string[] = []
  if (meta.cooldown !== undefined) {
    const cd = Math.max(0, Math.floor(Number(meta.cooldown) || 0))
    if (move.cooldownTurns !== cd) {
      move.cooldownTurns = cd
      move.cooldownLeft = cd > 0 ? Math.min(move.cooldownLeft, cd) : 0
      notes.push(`冷却 ${cd} 回合`)
    }
  }
  if (meta.maxCharge !== undefined || meta.maxChargeByRing !== undefined || meta.chargeAt !== undefined) {
    if (meta.maxCharge !== undefined || meta.maxChargeByRing !== undefined) {
      const maxCharge = resolveMaxCharge(meta, move.ring)
      if (move.maxCharge !== maxCharge) {
        move.maxCharge = maxCharge
        move.charge = maxCharge
        notes.push(maxCharge > 0 ? `使用次数 ${maxCharge} 次` : '使用次数不限')
      }
    }
    const chargeAt = meta.chargeAt == '每短休' || meta.chargeAt == '每长休' ? meta.chargeAt : ''
    if (move.chargeAt !== chargeAt) {
      move.chargeAt = chargeAt
      notes.push(chargeAt ? `恢复时机 ${chargeAt}` : '恢复时机：不自动恢复')
    }
  }
  if (meta.chargeGroup !== undefined) {
    const group = String(meta.chargeGroup || '').trim() || undefined
    if (move.chargeGroup !== group) {
      move.chargeGroup = group
      notes.push(group ? `共享次数池 ${group}` : '取消共享次数池')
    }
  }
  return notes
}

/**
 * 把招式挂载到角色：
 * - 角色已有同名招式 → 替换/写入其 auto 程序并设为已预备（保留原威力、PP、环位等战斗数值；
 *   若程序 meta 里显式写了冷却 / 使用次数 / 恢复时机，则同步到该招式）；
 * - 否则按 program.meta 创建一条新招式（已预备），内嵌 auto 程序。
 */
export function attachProgramToCreature(
  program: MoveProgram,
  creature: Creature
): { ok: boolean; message: string } {
  const clean = sanitize(program)
  if (!clean) return { ok: false, message: '招式程序无效，无法挂载' }
  registerProgramStatuses(clean)
  const embedded = markRaw(deepClone(clean))
  const meta = clean.meta ?? {}
  const existing = creature.getMove(clean.name)
  if (existing) {
    existing.auto = embedded
    existing.inMemory = '是'
    const synced = syncStructuredMeta(existing, meta)
    const syncNote = synced.length > 0 ? `（已同步：${synced.join('、')}）` : ''
    return {
      ok: true,
      message: `已更新角色「${creature.name()}」的招式「${existing.name}」的自动程序，并设为已预备${syncNote}`
    }
  }
  const ringRaw = Number(meta.ring ?? 1)
  const ring = isFinite(ringRaw) ? Math.max(0, Math.min(12, Math.floor(ringRaw))) : 1
  const elemType = meta.elemType && damageTypeList.includes(meta.elemType) ? meta.elemType : '无属性'
  const psType = meta.psType == '特殊' ? '特殊' : '物理'
  const power = Math.max(0, Math.floor(Number(meta.power ?? 50)) || 0)
  const costPP = Math.max(0, Math.floor(Number(meta.costPP ?? 0)) || 0)
  const cooldownTurns = Math.max(0, Math.floor(Number(meta.cooldown ?? 0)) || 0)
  const maxCharge = resolveMaxCharge(meta, ring)
  const chargeAt = meta.chargeAt == '每短休' || meta.chargeAt == '每长休' ? meta.chargeAt : ''
  const chargeGroup = meta.chargeGroup ? String(meta.chargeGroup).trim() || undefined : undefined
  const move = new Move(
    '是',
    ring,
    clean.name,
    elemType,
    '无加成',
    [new MovePower(0, power, elemType, psType, '无性相', false, '')],
    '',
    '',
    '',
    '',
    costPP,
    '',
    '',
    '',
    '',
    maxCharge,
    maxCharge,
    chargeAt,
    '',
    '',
    '',
    '',
    clean.description ?? ''
  )
  move.auto = embedded
  move.cooldownTurns = cooldownTurns
  move.chargeGroup = chargeGroup
  creature.moves.push(move)
  const chargeNote = maxCharge > 0 ? `，${chargeAt ? chargeAt + ' ' : ''}${maxCharge} 次` : ''
  return {
    ok: true,
    message: `已把「${clean.name}」挂载到角色「${creature.name()}」（${ring == 0 ? '戏法' : ring + ' 环'}，威力 ${power}，${elemType}，${psType}，${costPP} PP${cooldownTurns > 0 ? `，冷却 ${cooldownTurns} 回合` : ''}${chargeNote}），并设为已预备`
  }
}
