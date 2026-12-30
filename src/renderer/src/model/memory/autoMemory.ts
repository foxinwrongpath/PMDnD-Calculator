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
}

/** 「自动招式」模块的跨生物/跨招式状态（随存档与历史快照一起保存） */
export class AutoMemory {
  battleVars: Record<string, number | boolean | string> = {}
  moveVars: Record<string, Record<string, number | boolean | string>> = {}
  mapControl: boolean = false
  lastProgramId: string = ''
  pendingEffects: PendingEffectRecord[] = []
}

export const autoMemory = ref<AutoMemory>(new AutoMemory())

