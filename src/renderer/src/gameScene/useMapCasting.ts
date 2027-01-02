/**
 * 战术地图施法状态机（类 BG3 地图点选目标 + 悬浮推演确认）。
 * 与 GameScene.vue 解耦：只通过回调通知重绘/Toast/打开高级面板。
 */
import { computed, ref } from 'vue'
import Creatures from '../model/Creature'
import { autoMemory, mapMemory } from '../model/GlobalMemory'
import { creatureInDrawing } from '../automation/geometry'
import type { MoveProgram } from '../automation/ir'
import { getMoveActionCostOptions, type MoveActionCostOption } from '../automation/kernel/stats'
import type { ActionCostMode } from '../automation/kernel/types'
import { commitPlan, formatPlanReport, newSeed, previewPlan, type Plan, type PlanRequest, type ReactionOffer } from '../automation/plan'
import { defaultParams, resolveAutoTargets } from '../automation/runtime'
import { isAllyOf, isEnemyOf } from '../automation/targeting'
import { buildAimDrawing, calcAimAngleDeg } from './mapOverlayHelpers'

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
  const aimDir = ref<number | null>(null)
  const aimPoint = ref<{ x: number; y: number } | null>(null)
  const aimLength = ref<number | null>(null)
  const paramValues = ref<Record<string, number | boolean | string>>({})
  const seed = ref<number>(0)
  const plan = ref<Plan | null>(null)
  const rangeNote = ref('')
  const manualDice = ref(false)
  const manualRolls = ref<number[]>([])
  const manualRollHistory = ref<{ label: string; formula: string; value: number }[]>([])
  const stagedReactions = ref<ReactionOffer[]>([])
  const preReactionRolls = ref<Plan['rolls']>([])
  const mapControl = computed(() => autoMemory.value.mapControl)

  function stageReaction(offer: ReactionOffer): boolean {
    if (
      stagedReactions.value.some(
        (o) => o.ownerCode == offer.ownerCode && o.moveName == offer.moveName
      )
    ) {
      return false
    }
    if (stagedReactions.value.length === 0 && plan.value?.rolls) {
      preReactionRolls.value = plan.value.rolls.slice()
    }
    stagedReactions.value = [...stagedReactions.value, offer]
    resetManualRolls()
    if (state.value == 'preview') runPreview()
    return true
  }

  function clearStagedReactions(): void {
    stagedReactions.value = []
    preReactionRolls.value = []
  }

  function setMapControl(enabled: boolean): void {
    autoMemory.value.mapControl = enabled
    if (state.value == 'preview') runPreview()
  }
  const actionCostMode = ref<ActionCostMode>('auto')

  function setActionCostMode(mode: ActionCostMode): void {
    actionCostMode.value = mode
    if (state.value == 'preview') runPreview()
  }

  function resetManualRolls(): void {
    manualRolls.value = []
    manualRollHistory.value = []
  }

  function setManualDice(enabled: boolean): void {
    manualDice.value = enabled
    resetManualRolls()
    if (state.value == 'preview') runPreview()
  }

  function submitManualRoll(raw: string | number): void {
    const pr = plan.value?.pendingRoll
    if (!pr) return
    const text = String(raw).trim()
    if (!text) return
    const num = Number(text)
    if (!isFinite(num)) {
      opts.onToast?.('请输入有效的数字', 'error')
      return
    }
    const value = Math.max(pr.min, Math.min(pr.max, Math.round(num)))
    manualRolls.value = [...manualRolls.value, value]
    manualRollHistory.value = [
      ...manualRollHistory.value,
      { label: pr.label, formula: pr.formula, value }
    ]
    runPreview()
  }

  function autoRollCurrentStep(): void {
    const pr = plan.value?.pendingRoll
    if (!pr) return
    const span = Math.max(1, pr.max - pr.min + 1)
    const value = pr.min + Math.floor(Math.random() * span)
    manualRolls.value = [...manualRolls.value, value]
    manualRollHistory.value = [
      ...manualRollHistory.value,
      { label: pr.label, formula: pr.formula, value }
    ]
    runPreview()
  }

  function rewindManualRoll(toIndex?: number): void {
    const keep =
      toIndex !== undefined ? Math.max(0, toIndex) : Math.max(0, manualRolls.value.length - 1)
    manualRolls.value = manualRolls.value.slice(0, keep)
    manualRollHistory.value = manualRollHistory.value.slice(0, keep)
    runPreview()
  }

  const active = computed(() => state.value != 'idle')
  const isAiming = computed(() => state.value == 'aiming')
  const isPreview = computed(() => state.value == 'preview')

  const caster = computed(() =>
    casterCode.value ? Creatures.value.find((c) => c.code() == casterCode.value) ?? null : null
  )
  const actionCostOptions = computed<MoveActionCostOption[]>(() => {
    const mv = caster.value?.getMove(moveName.value)
    const rawRing = Number(mv ? mv.ring : program.value?.meta?.ring ?? 1)
    const safeRing = isFinite(rawRing) ? Math.max(0, Math.min(12, Math.floor(rawRing))) : 1
    return getMoveActionCostOptions(mv, safeRing, program.value)
  })
  const canChooseAttackAction = computed(() => actionCostOptions.value.length > 0)
  const actionCostNote = computed(() => {
    const mv = caster.value?.getMove(moveName.value)
    if (!mv) return ''
    const parts: string[] = []
    if (mv.costAction?.trim()) {
      parts.push(
        `${mv.costAction.trim()} ${mv.costAction.includes('*') || mv.costAction.includes('＊') ? '攻击' : ''}动作`
      )
    }
    if (mv.costBonusAction?.trim()) parts.push(`${mv.costBonusAction.trim()} 附赠动作`)
    if (mv.costReaction?.trim()) parts.push(`${mv.costReaction.trim()} 反应`)
    if (mv.costMove?.trim()) parts.push(`${mv.costMove.trim()}m 移动力`)
    return parts.join(' / ')
  })

  function buildRequest(): PlanRequest | null {
    if (!program.value || !casterCode.value) return null
    const mv = caster.value?.getMove(moveName.value)
    const rawRing = Number(mv ? mv.ring : program.value.meta?.ring ?? 1)
    const safeRing = isFinite(rawRing) ? Math.max(0, Math.min(12, Math.floor(rawRing))) : 1
    return {
      program: program.value,
      casterCode: casterCode.value,
      targetCodes: selectedTargetCodes.value.slice(),
      params: { ...paramValues.value },
      moveName: moveName.value,
      powerIdx: 0,
      mapControl: autoMemory.value.mapControl,
      baseRing: safeRing,
      ring: safeRing,
      aimDir: aimDir.value ?? undefined,
      aimPoint: aimPoint.value ? { ...aimPoint.value } : undefined,
      aimLength: aimLength.value ?? undefined,
      manualDice: manualDice.value,
      manualRolls: manualDice.value ? [...manualRolls.value] : undefined,
      actionCostMode: actionCostOptions.value.length > 0 ? actionCostMode.value : undefined,
      stagedReactions: stagedReactions.value.length > 0 ? stagedReactions.value.slice() : undefined,
      preReactionRolls: preReactionRolls.value.length > 0 ? preReactionRolls.value.slice() : undefined
    }
  }

  let previewTimer: ReturnType<typeof setTimeout> | null = null

  function clearPreviewTimer(): void {
    if (previewTimer !== null) {
      clearTimeout(previewTimer)
      previewTimer = null
    }
  }

  function schedulePreview(delayMs = 150): void {
    clearPreviewTimer()
    previewTimer = setTimeout(() => {
      previewTimer = null
      if (state.value == 'preview') runPreview()
    }, delayMs)
  }

  function runPreview(): void {
    clearPreviewTimer()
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
    aimDir.value = null
    aimPoint.value = null
    aimLength.value = null
    seed.value = newSeed()
    rangeNote.value = ''
    resetManualRolls()
    clearStagedReactions()

    // 带声明式 aim（圆/锥/线/矩形/冲刺）时优先进入地图瞄准态
    if (program.value.aim) {
      selectedTargetCodes.value = []
      state.value = 'aiming'
      const hint =
        program.value.aim.shape == 'circle' || program.value.aim.shape == 'rect'
          ? '左键点击目标位置'
          : '移动鼠标指定方向，左键确认'
      opts.onToast?.(`瞄准「${name}」：${hint}，右键或 Esc 取消`, 'info')
      opts.onRedraw?.()
      return true
    }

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
    opts.onToast?.(`瞄准「${name}」：左键点击目标棋子（Shift+左键可多选），右键或 Esc 取消`, 'info')
    opts.onRedraw?.()
    return true
  }

  function updateHover(worldPos: { x: number; y: number } | null, tokenCode: string | null): void {
    if (state.value != 'aiming') return
    hoverWorldPos.value = worldPos
    hoverTokenCode.value = tokenCode
    opts.onRedraw?.()
  }

  function confirmTarget(
    clickedTokenCode: string | null,
    gridPoint?: { x: number; y: number },
    confirmOpts?: { append?: boolean }
  ): void {
    if (state.value != 'aiming' || !program.value || !caster.value) return
    const aim = program.value.aim
    if (aim) {
      const casterToken = mapMemory.value.tokens.find((t) => t.code == casterCode.value)
      if (!casterToken) {
        opts.onToast?.('施法者不在地图上，无法指定方向/落点', 'error')
        return
      }
      const pt = gridPoint ?? (clickedTokenCode ? mapMemory.value.tokens.find((t) => t.code == clickedTokenCode) ?? null : null)
      if (!pt) return
      const targetPos = { x: pt.x, y: pt.y }
      const dir = calcAimAngleDeg(casterToken, targetPos)
      const dist = Math.hypot(targetPos.x - casterToken.x, targetPos.y - casterToken.y)
      const len = aim.range && aim.range > 0 ? aim.range : Math.max(1, dist)
      aimDir.value = dir
      aimPoint.value = targetPos
      aimLength.value = len
      if (aim.directionParam && aim.directionParam in paramValues.value) {
        paramValues.value[aim.directionParam] = dir
      }
      const drawing = buildAimDrawing(aim, casterToken, targetPos, dir, len)
      const side = aim.side ?? 'enemy'
      const hits: string[] = []
      if (drawing) {
        for (const t of mapMemory.value.tokens) {
          if (t.code == casterCode.value && side != 'ally') continue
          const c = Creatures.value.find((x) => x.code() == t.code)
          if (!c || c.currentHP <= 0) continue
          if (side == 'enemy' && !isEnemyOf(caster.value, c)) continue
          if (side == 'ally' && !isAllyOf(caster.value, c)) continue
          if (creatureInDrawing(t, c, drawing)) hits.push(t.code)
        }
      }
      selectedTargetCodes.value = hits
      const shapeLabel =
        aim.shape == 'dash'
          ? `方向 ${dir.toFixed(0)}°`
          : aim.shape == 'cone'
            ? `锥形 ${dir.toFixed(0)}°`
            : aim.shape == 'line'
              ? `直线 ${dir.toFixed(0)}°`
              : aim.shape == 'rect'
                ? '矩形范围'
                : '圆形范围'
      rangeNote.value = `${shapeLabel} · 命中 ${hits.length} 个`
      state.value = 'preview'
      runPreview()
      opts.onRedraw?.()
      return
    }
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
    if (confirmOpts?.append) {
      const idx = selectedTargetCodes.value.indexOf(clickedTokenCode)
      if (idx >= 0) selectedTargetCodes.value.splice(idx, 1)
      else selectedTargetCodes.value.push(clickedTokenCode)
      rangeNote.value =
        selectedTargetCodes.value.length > 0 ? `已选 ${selectedTargetCodes.value.length} 个目标` : ''
      opts.onToast?.(
        `已选 ${selectedTargetCodes.value.length} 个目标（继续 Shift+左键增减，普通左键确认并预览）`,
        'info'
      )
      opts.onRedraw?.()
      return
    }
    if (selectedTargetCodes.value.length > 0) {
      if (!selectedTargetCodes.value.includes(clickedTokenCode)) {
        selectedTargetCodes.value.push(clickedTokenCode)
      }
      rangeNote.value = `已选 ${selectedTargetCodes.value.length} 个目标`
    } else {
      selectedTargetCodes.value = [clickedTokenCode]
    }
    state.value = 'preview'
    runPreview()
    opts.onRedraw?.()
  }

  function updateParam(key: string, value: number | boolean | string): void {
    paramValues.value[key] = value
    resetManualRolls()
    if (state.value != 'preview') return
    if (typeof value == 'boolean') {
      runPreview()
    } else {
      schedulePreview(150)
    }
  }

  function rerollSeed(): void {
    seed.value = newSeed()
    resetManualRolls()
    if (state.value == 'preview') runPreview()
  }

  function backToAiming(): void {
    if (!program.value) return
    clearPreviewTimer()
    state.value = 'aiming'
    plan.value = null
    resetManualRolls()
    clearStagedReactions()
    opts.onRedraw?.()
  }

  function commit(): boolean {
    clearPreviewTimer()
    if (plan.value?.pendingRoll) {
      opts.onToast?.('请先完成当前步骤的手动投骰后再确认执行', 'info')
      return false
    }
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
    const targetNames = req.targetCodes.map(
      (code) => Creatures.value.find((x) => x.code() == code)?.name() ?? code
    )
    const report = formatPlanReport(res, {
      casterName: c.name(),
      moveName: req.moveName,
      targetNames,
      includeWarnings: false
    })
    if (typeof navigator != 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(report).catch(() => {})
      opts.onToast?.(`已执行「${req.moveName}」并复制战斗日志（可用 Ctrl/⌘+Z 撤销）`, 'success')
    } else {
      opts.onToast?.(`已执行「${req.moveName}」（可用 Ctrl/⌘+Z 撤销）`, 'success')
    }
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
    clearPreviewTimer()
    state.value = 'idle'
    casterCode.value = ''
    moveName.value = ''
    program.value = null
    selectedTargetCodes.value = []
    hoverWorldPos.value = null
    hoverTokenCode.value = null
    aimDir.value = null
    aimPoint.value = null
    aimLength.value = null
    plan.value = null
    rangeNote.value = ''
    resetManualRolls()
    clearStagedReactions()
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
    aimDir,
    aimPoint,
    aimLength,
    paramValues,
    seed,
    plan,
    rangeNote,
    manualDice,
    manualRollHistory,
    mapControl,
    setMapControl,
    actionCostMode,
    actionCostOptions,
    canChooseAttackAction,
    actionCostNote,
    setActionCostMode,
    stagedReactions,
    stageReaction,
    clearStagedReactions,
    setManualDice,
    submitManualRoll,
    autoRollCurrentStep,
    rewindManualRoll,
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
