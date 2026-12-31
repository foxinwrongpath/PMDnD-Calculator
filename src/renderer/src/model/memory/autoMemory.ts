import { ref } from 'vue'

/** 自动招式的延迟效果队列记录（纯 JSON，随 AutoMemory 存档与推演克隆） */
export interface PendingEffectRecord {
  id: string
  label: string
  casterCode: string
  targetCodes: string[]
  /** 剩余轮数/回合数（到期时触发并从队列移除） */
  remaining: number
  /** round = 按轮（onRoundStart 递减）；turn = 按施法者自身回合（onTurnStart 递减） */
  unit: 'round' | 'turn'
  /** 排入队列时的招式程序快照（automation/ir 的 MoveProgram） */
  program: unknown
  /** 到期要执行的回调源码（delay() 传入函数的 toString） */
  code: string
  /** 到期要执行的本招式自定义函数名（推荐替代 code 闭包序列化） */
  fnName?: string
  /** 传给 fnName 的参数列表 */
  fnArgs?: unknown[]
  moveName: string
  powerIdx: number
  powerOverride?: unknown
  ring?: number
  baseRing?: number
  params?: Record<string, number | boolean | string>
  moveKey?: string
  /** countdown = 到期触发/待确认；once = 事件型一次性；note = 纯人工提醒 */
  kind?: 'countdown' | 'once' | 'note'
  /** 事件标签（仅 once/note 展示用，如 onBeforeAttack / onDealtCrit / manual） */
  trigger?: string
  /** 给 DM 看的说明文案 */
  description?: string
  /** ask = 到期置为 ready 等 DM 确认应用/取消；auto = 到期直接执行（默认兼容） */
  confirmMode?: 'ask' | 'auto'
  /** 生命周期状态：waiting | ready | expired */
  state?: 'waiting' | 'ready' | 'expired'
}

/** 持久区域 / 光环实体（纯 JSON，随 AutoMemory 存档与推演克隆） */
export interface ZoneRecord {
  id: string
  name: string
  ownerCode: string
  moveName?: string
  x?: number
  y?: number
  followCode?: string
  radius: number
  remaining?: number
  data?: Record<string, unknown>
}

/** 「自动招式」模块的跨生物/跨招式状态（随存档与历史快照一起保存） */
export class AutoMemory {
  battleVars: Record<string, number | boolean | string> = {}
  moveVars: Record<string, Record<string, number | boolean | string>> = {}
  mapControl: boolean = false
  lastProgramId: string = ''
  pendingEffects: PendingEffectRecord[] = []
  zones: ZoneRecord[] = []
}

export const autoMemory = ref<AutoMemory>(new AutoMemory())

