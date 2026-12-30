/**
 * 招式库：用户自定义招式的本地存储、导入导出、复制删除，以及挂载到角色
 * （写入/更新角色招式并内嵌 Move.auto，设为已预备）。
 */
import { computed, ref } from 'vue'
import { BUILTIN_PROGRAMS } from './presets'
import { CATALOG_PROGRAMS } from './catalog/commonMoves'
import { validateProgram } from './validate'
import { registerProgramStatuses } from './customStatus'
import { migrateProgram } from './migrate'
import { IR_SCHEMA, type MoveMeta, type MoveProgram } from './ir'
import { Move, MovePower, damageTypeList } from '../model/DataType'
import type { Creature } from '../model/Creature'

const STORAGE_KEY = 'pmdnd.auto.moveLibrary.v1'

function genId(): string {
  return `user.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 7)}`
}

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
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

function persist(): void {
  try {
    if (typeof localStorage == 'undefined') return
    localStorage.setItem(STORAGE_KEY, JSON.stringify(userPrograms.value))
  } catch {
    // 存储不可用（隐私模式/配额）时仅保留内存态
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
  let bound = 0
  let viaOrigin = 0
  for (const mv of creature.moves ?? []) {
    if (mv.auto) continue
    const byName = allPrograms.value.find((p) => p.name == mv.name)
    const matched = byName ?? (mv.originName ? allPrograms.value.find((p) => p.name == mv.originName) : undefined)
    if (!matched) continue
    registerProgramStatuses(matched)
    mv.auto = deepClone(matched)
    bound += 1
    if (!byName && mv.originName) viaOrigin += 1
  }
  return { bound, viaOrigin }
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
  const idx = userPrograms.value.findIndex((p) => p.id == clean.id)
  if (idx >= 0) userPrograms.value.splice(idx, 1, clean)
  else userPrograms.value.push(clean)
  persist()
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

export function importProgramJson(
  text: string,
  options: { allowScript?: boolean } = {}
): { ok: boolean; error?: string; program?: MoveProgram; needsScriptConfirm?: boolean } {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, error: '不是有效的 JSON 文件' }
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
  if (!p) return { ok: false, error: '招式程序格式不正确或缺少必要字段' }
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
  if (meta.maxCharge !== undefined || meta.chargeAt !== undefined) {
    if (meta.maxCharge !== undefined) {
      const maxCharge = Math.max(0, Math.floor(Number(meta.maxCharge) || 0))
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
  const embedded = deepClone(clean)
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
  const maxCharge = Math.max(0, Math.floor(Number(meta.maxCharge ?? 0)) || 0)
  const chargeAt = meta.chargeAt == '每短休' || meta.chargeAt == '每长休' ? meta.chargeAt : ''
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
  creature.moves.push(move)
  const chargeNote = maxCharge > 0 ? `，${chargeAt ? chargeAt + ' ' : ''}${maxCharge} 次` : ''
  return {
    ok: true,
    message: `已把「${clean.name}」挂载到角色「${creature.name()}」（${ring == 0 ? '戏法' : ring + ' 环'}，威力 ${power}，${elemType}，${psType}，${costPP} PP${cooldownTurns > 0 ? `，冷却 ${cooldownTurns} 回合` : ''}${chargeNote}），并设为已预备`
  }
}
