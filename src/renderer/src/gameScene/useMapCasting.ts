/**
 * 战术地图施法状态机（类 BG3 地图点选目标 + 悬浮推演确认）。
 * 与 GameScene.vue 解耦：只通过回调通知重绘/Toast/打开高级面板。
 */
import { computed, ref } from 'vue'
import Creatures from '../model/Creature'
import { autoMemory, mapMemory } from '../model/GlobalMemory'
import type { MoveProgram } from '../automation/ir'
import { commitPlan, newSeed, previewPlan, type Plan, type PlanRequest } from '../automation/plan'
import { defaultParams, resolveAutoTargets } from '../automation/runtime'

export type MapCastState = 'idle' | 'aiming' | 'preview'

export interface MapCastOptions {
  onRedraw?: () => void
  onToast?: (message: string, kind?: 'info' | 'success' | 'error') => void
  onOpenFullPanel?: (casterCode: string, moveName: string) => void
  onBeforeStart?: () => void
}

export function useMapCasting(opts: MapCastOptions = {}) {
  const state = ref<MapCastState>('idle')
  const casterCode = ref('')
  const moveName = ref('')
  const program = ref<MoveProgram | null>(null)
  const selectedTargetCodes = ref<string[]>([])
  const hoverWorldPos = ref<{ x: number; y: number } | null>(null)
  const hoverTokenCode = ref<string | null>(null)
  const paramValues = ref<Record<string, number | boolean | string>>({})
  const seed = ref<number>(0)
  const plan = ref<Plan | null>(null)
  const rangeNote = ref('')

  const active = computed(() => state.value != 'idle')
  const isAiming = computed(() => state.value == 'aiming')
  const isPreview = computed(() => state.value == 'preview')

  const caster = computed(() =>
    casterCode.value ? Creatures.value.find((c) => c.code() == casterCode.value) ?? null : null
  )

  function buildRequest(): PlanRequest | null {
    if (!program.value || !casterCode.value) return null
    const mv = caster.value?.getMove(moveName.value)
    return {
      program: program.value,
      casterCode: casterCode.value,
      targetCodes: selectedTargetCodes.value.slice(),
      params: { ...paramValues.value },
      moveName: moveName.value,
      powerIdx: 0,
      mapControl: autoMemory.value.mapControl,
      baseRing: mv ? mv.ring : program.value.meta?.ring ?? 1,
      ring: mv ? mv.ring : program.value.meta?.ring ?? 1
    }
  }

  function runPreview(): void {
    const req = buildRequest()
    if (!req) {
      plan.value = null
      return
    }
    plan.value = previewPlan(req, seed.value)
  }

  function startCast(code: string, name: string): boolean {
    const c = Creatures.value.find((x) => x.code() == code)
    if (!c) return false
    const mv = c.getMove(name)
    if (!mv?.auto) return false

    opts.onBeforeStart?.()
    casterCode.value = code
    moveName.value = name
    program.value = JSON.parse(JSON.stringify(mv.auto)) as MoveProgram
    paramValues.value = defaultParams(program.value)
    hoverTokenCode.value = null
    hoverWorldPos.value = null
    seed.value = newSeed()
    rangeNote.value = ''

    const resolved = resolveAutoTargets(
      program.value.target,
      c,
      Creatures.value,
      mapMemory.value.tokens,
      true
    )
    if (resolved && program.value.target.mode != 'manual') {
      selectedTargetCodes.value = resolved.codes
      rangeNote.value = resolved.note
      state.value = 'preview'
      runPreview()
      opts.onRedraw?.()
      return true
    }

    selectedTargetCodes.value = []
    state.value = 'aiming'
    opts.onToast?.(`瞄准「${name}」：左键点击目标棋子，右键或 Esc 取消`, 'info')
    opts.onRedraw?.()
    return true
  }

  function updateHover(worldPos: { x: number; y: number } | null, tokenCode: string | null): void {
    if (state.value != 'aiming') return
    hoverWorldPos.value = worldPos
    hoverTokenCode.value = tokenCode
    opts.onRedraw?.()
  }

  function confirmTarget(clickedTokenCode: string | null): void {
    if (state.value != 'aiming' || !program.value || !caster.value) return
    if (program.value.target.mode == 'inRange') {
      const resolved = resolveAutoTargets(
        program.value.target,
        caster.value,
        Creatures.value,
        mapMemory.value.tokens,
        true
      )
      selectedTargetCodes.value = resolved?.codes ?? []
      rangeNote.value = resolved?.note ?? ''
      state.value = 'preview'
      runPreview()
      opts.onRedraw?.()
      return
    }
    if (!clickedTokenCode) return
    const exists = Creatures.value.some((c) => c.code() == clickedTokenCode)
    if (!exists) return
    selectedTargetCodes.value = [clickedTokenCode]
    state.value = 'preview'
    runPreview()
    opts.onRedraw?.()
  }

  function updateParam(key: string, value: number | boolean | string): void {
    paramValues.value[key] = value
    if (state.value == 'preview') runPreview()
  }

  function rerollSeed(): void {
    seed.value = newSeed()
    if (state.value == 'preview') runPreview()
  }

  function backToAiming(): void {
    if (!program.value) return
    state.value = 'aiming'
    plan.value = null
    opts.onRedraw?.()
  }

  function commit(): boolean {
    const req = buildRequest()
    if (!req) return false
    const c = Creatures.value.find((x) => x.code() == req.casterCode)
    if (!c) {
      opts.onToast?.('施法者已不在场上，已取消施放', 'error')
      cancel()
      return false
    }
    const res = commitPlan(req, seed.value)
    if (!res.ok) {
      opts.onToast?.(`执行失败：${res.error ?? '未知错误'}`, 'error')
      return false
    }
    opts.onToast?.(`已执行「${req.moveName}」（可用 Ctrl/⌘+Z 撤销）`, 'success')
    cancel()
    return true
  }

  function openInFullPanel(): void {
    const code = casterCode.value
    const name = moveName.value
    cancel()
    if (code && name) opts.onOpenFullPanel?.(code, name)
  }

  function cancel(): void {
    state.value = 'idle'
    casterCode.value = ''
    moveName.value = ''
    program.value = null
    selectedTargetCodes.value = []
    hoverWorldPos.value = null
    hoverTokenCode.value = null
    plan.value = null
    rangeNote.value = ''
    opts.onRedraw?.()
  }

  return {
    state,
    active,
    isAiming,
    isPreview,
    casterCode,
    caster,
    moveName,
    program,
    selectedTargetCodes,
    hoverWorldPos,
    hoverTokenCode,
    paramValues,
    seed,
    plan,
    rangeNote,
    startCast,
    updateHover,
    confirmTarget,
    updateParam,
    rerollSeed,
    backToAiming,
    commit,
    openInFullPanel,
    cancel
  }
}
