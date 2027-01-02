import type { Creature } from '../../model/Creature'
import { damageAspectList, damageTypeList } from '../../model/DataType'
import { damageCalcRaw, showHP } from '../../model/Damage'
import { envTypeMdfTotal } from '../../model/GlobalMemory'
import { ScriptError } from '../values'
import { formatBoluoD20Formula } from '../runtimeUtils'
import { worldMapView, type DamageOptions, type DamageOutcome, type HealOptions, type KernelEnv, type ReactionContext, type ShieldOptions } from './types'

export function fireHpTransition(
  env: KernelEnv,
  target: Creature,
  beforeHP: number,
  source?: Creature
): void {
  const afterHP = target.currentHP
  if (!env.hooks.reaction) return
  const src = source ?? env.caster
  if (beforeHP > 0 && afterHP <= 0) {
    env.hooks.trace(`[死亡] ${target.name()} 倒下（来源：${src.name()}，HP ${beforeHP} → ${afterHP}）`)
    env.hooks.reaction('onDeath', {
      event: 'onDeath',
      target,
      attacker: src,
      amount: 0,
      canceled: false,
      hpFirst: false
    })
  } else if (beforeHP <= 0 && afterHP > 0) {
    env.hooks.trace(`[复活] ${target.name()} 恢复意识（HP ${beforeHP} → ${afterHP}）`)
    env.hooks.reaction('onRevive', {
      event: 'onRevive',
      target,
      attacker: src,
      amount: afterHP,
      canceled: false,
      hpFirst: false
    })
  }
}

function notifyConcentrationOnDamage(env: KernelEnv, target: Creature, dmg: number): void {
  if (dmg <= 0 || !target.concentrating || target.currentHP <= 0) return
  const dc = Math.round(target.concentrationSaveFromDamage(dmg) * 100) / 100
  const msg = `${target.name()} 处于专注中且受到 ${dmg} 点伤害，请进行专注豁免（DC ${dc}）`
  env.hooks.trace(`[专注] ${msg}`)
  env.hooks.warn(msg)
}

export function kernelDamage(
  env: KernelEnv,
  target: Creature,
  amount: number,
  rawOpts: DamageOptions = {}
): DamageOutcome {
  const caster = env.caster
  const linked = Boolean(rawOpts.linked)
  // D25: 消费跨招式「下一次攻击」修正队列
  let opts: DamageOptions = { ...rawOpts }
  let critThresholdDelta = 0
  if (!linked && caster.nextAttackMods && caster.nextAttackMods.length > 0) {
    const remaining: NonNullable<Creature['nextAttackMods']> = []
    for (const m of caster.nextAttackMods) {
      if (m.uses <= 0) continue
      if (m.adv) opts.adv = (opts.adv ?? 0) + m.adv
      if (m.dis) opts.dis = (opts.dis ?? 0) + m.dis
      if (m.modifier) opts.modifier = (opts.modifier ?? 0) + m.modifier
      if (m.naturalFloor !== undefined) {
        opts.naturalFloor = Math.max(opts.naturalFloor ?? 1, m.naturalFloor)
      }
      if (m.naturalBonus) opts.naturalBonus = (opts.naturalBonus ?? 0) + m.naturalBonus
      if (m.critThreshold !== undefined) {
        opts.critThreshold = Math.min(opts.critThreshold ?? 20, m.critThreshold)
      }
      if (m.critThresholdDelta) critThresholdDelta += m.critThresholdDelta
      if (m.critRollBonus) opts.critRollBonus = (opts.critRollBonus ?? 0) + m.critRollBonus
      if (m.noFumble) opts.noFumble = true
      if (m.ignoreMissPenalty) opts.ignoreMissPenalty = true
      if (m.noPreAttackReactions) opts.noPreAttackReactions = true
      if (m.tags && m.tags.length > 0) {
        opts.tags = [...new Set([...(opts.tags ?? []), ...m.tags])]
      }
      if (m.ignoreDis) {
        opts.dis = 0
      }
      env.hooks.trace(`[修正注入] ${caster.name()} 触发下一次攻击修正${m.label ? `（${m.label}）` : ''}`)
      if (m.uses > 1) remaining.push({ ...m, uses: m.uses - 1 })
    }
    caster.nextAttackMods = remaining
  }
  const activeMoveName = env.move.name || env.program.name
  const type = opts.type || env.powerMeta?.elemType || env.move.elemType || '无属性'
  if (!damageTypeList.includes(type)) {
    throw new ScriptError(`未知伤害属性 “${type}”`)
  }
  const attack = opts.attack || (env.powerMeta?.psType == '特殊' ? '特攻' : '物攻')
  const def = opts.def || (attack == '特攻' ? '特防' : '物防')
  const aspect = opts.aspect || env.powerMeta?.aspect || '无性相'
  if (!damageAspectList.includes(aspect)) {
    throw new ScriptError(`未知性相 “${aspect}”`)
  }
  const mod = opts.mod || '无加成'

  const last = env.state.lastAttack
  if (linked && !last) {
    throw new ScriptError('附伤/反伤（linked）之前必须有一次普通伤害结算')
  }

  let victim = target
  let powerAmount = Math.max(0, Number(amount) || 0)
  let hpFloor: number | undefined =
    opts.hpFloor !== undefined && isFinite(Number(opts.hpFloor))
      ? Math.max(0, Math.floor(Number(opts.hpFloor)))
      : undefined
  let hpFirst = Boolean(opts.hpFirst)
  let prevented = false
  let attackCanceled = false
  let reactionAdv = 0
  let reactionDis = 0
  let reactionIgnoreDis = false
  let reactionModifier = 0
  const attackTags = Array.isArray(opts.tags)
    ? opts.tags.map((t) => String(t).trim()).filter(Boolean)
    : []

  // ── 反应：即将发起攻击（攻击方视角，掷骰前，可给予优势/劣势/改威力/取消）──
  if (!linked && env.hooks.reaction) {
    const atkCtx: ReactionContext = {
      event: 'onBeforeAttack',
      target: victim,
      attacker: caster,
      amount: powerAmount,
      canceled: false,
      hpFirst: false,
      attackTags,
      activeMoveName,
      damageType: type,
      damageAspect: aspect,
      damageDef: def,
      damageAttack: attack,
      isStatusDamage: false
    }
    env.hooks.reaction('onBeforeAttack', atkCtx)
    if (atkCtx.canceled) {
      env.hooks.trace(`[反应] ${caster.name()}：攻击被取消（未掷骰）`)
      env.hooks.roll({ label: `攻击掷骰 → ${victim.name()}`, detail: '被反应取消，未掷骰', value: 0 })
      return {
        damage: 0,
        crit: false,
        hit: false,
        d20: 0,
        natural: 0,
        rollPct: 0,
        type,
        def,
        attack,
        aspect,
        modifier: 0,
        effectiveness: 0,
        shieldAbsorbed: 0,
        linked: false,
        prevented: true,
        attackCanceled: true,
        redirected: false
      }
    }
    if (atkCtx.amount !== undefined && isFinite(Number(atkCtx.amount))) {
      powerAmount = Math.max(0, Number(atkCtx.amount))
    }
    reactionAdv += Math.max(0, Math.min(20, Math.round(Number(atkCtx.attackAdv) || 0)))
    reactionDis += Math.max(0, Math.min(20, Math.round(Number(atkCtx.attackDis) || 0)))
    if (atkCtx.ignoreDis) reactionIgnoreDis = true
    if (atkCtx.attackModifier !== undefined && isFinite(Number(atkCtx.attackModifier))) {
      reactionModifier += Number(atkCtx.attackModifier)
    }
    if (
      atkCtx.attackCritThresholdDelta !== undefined &&
      isFinite(Number(atkCtx.attackCritThresholdDelta))
    ) {
      critThresholdDelta += Number(atkCtx.attackCritThresholdDelta)
    }
  }

  // ── 反应：即将被攻击（掷骰前，可取消 / 改威力 / 转移目标 / 设 HP 下限 / 本次攻击劣势）──
  if (!linked && !opts.noPreAttackReactions && env.hooks.reaction) {
    const ctx: ReactionContext = {
      event: 'onAttacked',
      target: victim,
      attacker: caster,
      amount: powerAmount,
      canceled: false,
      hpFirst,
      hpFloor,
      attackTags,
      activeMoveName,
      damageType: type,
      damageAspect: aspect,
      damageDef: def,
      damageAttack: attack,
      isStatusDamage: false
    }
    env.hooks.reaction('onAttacked', ctx)
    if (ctx.canceled) {
      env.hooks.trace(`[反应] ${caster.name()} → ${victim.name()}：攻击被取消（未掷骰）`)
      env.hooks.roll({ label: `攻击掷骰 → ${victim.name()}`, detail: '被反应取消，未掷骰', value: 0 })
      return {
        damage: 0,
        crit: false,
        hit: false,
        d20: 0,
        natural: 0,
        rollPct: 0,
        type,
        def,
        attack,
        aspect,
        modifier: 0,
        effectiveness: 0,
        shieldAbsorbed: 0,
        linked: false,
        prevented: true,
        attackCanceled: true,
        redirected: false
      }
    }
    if (ctx.redirectTo && ctx.redirectTo !== victim) {
      env.hooks.trace(`[反应] 攻击目标转移：${victim.name()} → ${ctx.redirectTo.name()}`)
      victim = ctx.redirectTo
    }
    if (ctx.amount !== undefined && isFinite(Number(ctx.amount))) {
      powerAmount = Math.max(0, Number(ctx.amount))
    }
    hpFloor = ctx.hpFloor
    hpFirst = ctx.hpFirst
    reactionAdv += Math.max(0, Math.min(20, Math.round(Number(ctx.attackAdv) || 0)))
    reactionDis += Math.max(0, Math.min(20, Math.round(Number(ctx.attackDis) || 0)))
    if (ctx.ignoreDis) reactionIgnoreDis = true
    if (ctx.attackModifier !== undefined && isFinite(Number(ctx.attackModifier))) {
      reactionModifier += Number(ctx.attackModifier)
    }
    if (ctx.attackCritThresholdDelta !== undefined && isFinite(Number(ctx.attackCritThresholdDelta))) {
      critThresholdDelta += Number(ctx.attackCritThresholdDelta)
    }
  }

  const defValue = Math.max(1, Math.floor(victim.getAttributeByName(def)))
  const ignoreSources = new Set(opts.ignoreResistFrom ?? [])
  const typeMdfWithIgnore = (elem: string): number => {
    if (ignoreSources.size === 0) return victim.typeMdf(elem)
    const parts = victim.typeMdfParts(elem)
    let sum = 0
    for (const k of ['race', 'classes', 'ability', 'equip', 'state', 'change', 'grandStatus'] as const) {
      const v = parts[k]
      if (v < 0 && ignoreSources.has(k)) continue
      sum += v
    }
    return sum
  }
  const typeEffectiveness = typeMdfWithIgnore(type) + typeMdfWithIgnore(aspect)
  const statusIncomingMod = Number(victim.grandStatus().incomingDamageMod) || 0
  const baseMdf =
    typeEffectiveness +
    victim.grandStatus().grandMdf +
    envTypeMdfTotal([type, aspect], caster, victim, env.world.env, worldMapView(env.world))
  const modifierRaw = opts.modifier !== undefined ? Number(opts.modifier) : linked ? last!.modifier : 0
  const modifier =
    (isFinite(modifierRaw) ? modifierRaw : 0) + (linked ? 0 : reactionModifier) + statusIncomingMod
  const totalMdf = baseMdf + modifier
  const stab = Math.floor(caster.typeStab(type) + (Number(caster.stabMods?.[type]) || 0))
  const cr = caster.battleLv()
  const atk = Math.max(1, Math.floor(caster.getAttackAttributeByName(attack)))
  const modValue = Math.floor(caster.getModifierByName(mod))
  const statusAdv =
    Math.floor(caster.getAttackAdvantageWithStatus(mod)) +
    Math.floor(victim.getUnderAttackAdvantageWithStatus())

  let natural = 0
  let crit = false
  let fumble = false
  let rollPct = 0
  let diceList: number[] = []
  let netAdv = 0
  let d = 0
  let a = 0
  const fixedNoRoll = !linked && Boolean(opts.noAttackRoll)

  if (linked) {
    natural = last!.natural
    crit = last!.crit
    rollPct = last!.rollPct
    diceList = [natural]
  } else if (fixedNoRoll) {
    // 无需攻击掷骰：固定原始掷骰 10，只计攻击掷骰加值 d（施法属性调整值 + 状态攻击修正），
    // 不计命中回避加值 a，不触发暴击/大失败。
    natural = 10
    crit = false
    fumble = false
    diceList = []
    a = 0
    d = modValue + statusAdv
    rollPct = Math.max(0, (10 + d) * 5)
  } else {
    const rawAdv = Math.round(Number(opts.adv) || 0)
    const rawDis = Math.round(Number(opts.dis) || 0)
    netAdv = reactionIgnoreDis
      ? Math.max(0, rawAdv) + reactionAdv
      : rawAdv - rawDis + reactionAdv - reactionDis
    netAdv = Math.max(-20, Math.min(20, netAdv))
    const diceCount = Math.abs(netAdv) + 1
    if (opts.natural !== undefined && isFinite(Number(opts.natural))) {
      natural = Math.max(1, Math.min(20, Math.round(Number(opts.natural))))
      diceList.push(natural)
    } else if (env.rollNatural) {
      const bonusSum = Math.round(modValue + statusAdv + Math.floor(caster.accuracy() - victim.evasion()))
      const advHint = netAdv > 0 ? `，优势 ${netAdv} 层（取高）` : netAdv < 0 ? `，劣势 ${Math.abs(netAdv)} 层（取低）` : ''
      natural = env.rollNatural({
        kind: 'attack',
        label: `${caster.name()} → ${victim.name()} 攻击掷骰`,
        formula: formatBoluoD20Formula(netAdv, bonusSum),
        detail: `直接填菠萝总值（${1 + bonusSum}–${20 + bonusSum}）${advHint}，自动还原自然骰与暴击/大失败`,
        min: 1 + bonusSum,
        max: 20 + bonusSum,
        netAdv,
        bonus: bonusSum
      })
      diceList.push(natural)
    } else {
      for (let i = 0; i < diceCount; i++) {
        diceList.push(1 + Math.floor(env.rng() * 20))
      }
      natural =
        netAdv > 0 ? Math.max(...diceList) : netAdv < 0 ? Math.min(...diceList) : diceList[0]
    }
    if (opts.naturalBonus !== undefined && isFinite(Number(opts.naturalBonus))) {
      const bonus = Math.round(Number(opts.naturalBonus))
      if (bonus !== 0) {
        const prevNat = natural
        natural = Math.max(1, Math.min(20, natural + bonus))
        env.hooks.trace(
          `[掷骰] 原始掷骰加值 ${bonus >= 0 ? '+' : ''}${bonus}：${prevNat} → ${natural}`
        )
      }
    }
    if (opts.naturalFloor !== undefined && isFinite(Number(opts.naturalFloor))) {
      const floor = Math.max(1, Math.min(20, Math.round(Number(opts.naturalFloor))))
      if (natural < floor) {
        env.hooks.trace(`[掷骰] 原始掷骰保底 ${floor}：${natural} → ${floor}`)
        natural = floor
      }
    }
    a = caster.accuracy() - victim.evasion()
    if (opts.ignoreMissPenalty) a = Math.max(0, a)
    d = modValue + statusAdv
    const baseCt =
      opts.critThreshold !== undefined
        ? Math.max(1, Math.min(20, Math.round(Number(opts.critThreshold) || 20)))
        : 20
    const ctLimit = Math.max(1, Math.min(20, Math.round(baseCt + critThresholdDelta)))
    crit = opts.canCrit !== false && (natural >= ctLimit || Boolean(victim.grandStatus().autoCrit))
    fumble = opts.noFumble ? false : natural <= 1
    const critRollBonus =
      opts.critRollBonus !== undefined && isFinite(Number(opts.critRollBonus))
        ? Math.round(Number(opts.critRollBonus))
        : 0
    if (fumble) {
      rollPct = 0
    } else if (crit) {
      rollPct = Math.max(0, (natural + d + Math.max(0, a) + 10 + critRollBonus) * 5)
    } else {
      rollPct = Math.max(0, (natural + d + a) * 5)
    }
  }

  const raw = damageCalcRaw(powerAmount, cr, atk, defValue, stab, totalMdf, rollPct)
  let final = victim.attackDamageAfterToughness(raw)
  let hit = final > 0 && !fumble
  const shieldRatio = opts.shieldRatio && opts.shieldRatio >= 1 ? Math.floor(opts.shieldRatio) : 1

  // ── 反应：攻击掷骰后（无论命中，不可修改本次伤害，D16）──
  if (!linked && !fixedNoRoll && env.hooks.reaction) {
    const rolledCtx: ReactionContext = {
      event: 'onAttackRolled',
      target: victim,
      attacker: caster,
      amount: final,
      canceled: false,
      hpFirst,
      hpFloor,
      attackTags,
      activeMoveName,
      damageType: type,
      damageAspect: aspect,
      damageDef: def,
      damageAttack: attack,
      isStatusDamage: false,
      hit,
      crit,
      rawRoll: natural
    }
    env.hooks.reaction('onAttackRolled', rolledCtx)
  }

  // ── 反应：即将受到伤害（掷骰后、扣血前，可取消 / 改数值 / 转移 / 设 HP 下限 / 优先扣血）──
  if (!linked && env.hooks.reaction && final > 0) {
    const ctx: ReactionContext = {
      event: 'onDamageIncoming',
      target: victim,
      attacker: caster,
      amount: final,
      canceled: false,
      hpFirst,
      hpFloor,
      attackTags,
      activeMoveName,
      damageType: type,
      damageAspect: aspect,
      damageDef: def,
      damageAttack: attack,
      isStatusDamage: false
    }
    env.hooks.reaction('onDamageIncoming', ctx)
    if (ctx.canceled) {
      env.hooks.trace(`[反应] ${victim.name()} 抵挡/免疫了本次伤害（${final} → 0）`)
      final = 0
      hit = false
      prevented = true
    } else {
      const next = Math.max(0, Math.round(Number(ctx.amount ?? final)))
      if (next !== final) {
        env.hooks.trace(`[反应] 伤害量调整：${final} → ${next}`)
        final = next
      }
      if (ctx.redirectTo && ctx.redirectTo !== victim) {
        env.hooks.trace(`[反应] 伤害转移：${victim.name()} → ${ctx.redirectTo.name()}（${final}）`)
        victim = ctx.redirectTo
      }
      hpFirst = ctx.hpFirst
      hpFloor = ctx.hpFloor
      if (final <= 0) hit = false
    }
  }

  // HP 下限（挺住/守住，或主动调用 opts.hpFloor）：限制最终伤害，使 HP 不会低于 floor
  if (final > 0 && hpFloor !== undefined) {
    const floor = Math.max(0, Math.floor(Number(hpFloor) || 0))
    const shieldCap = !hpFirst && victim.tempHP > 0 ? Math.ceil(victim.tempHP / shieldRatio) : 0
    const cap = Math.max(0, victim.currentHP - floor) + shieldCap
    if (cap < final) {
      env.hooks.trace(`[反应] HP 下限 ${floor} 生效：伤害 ${final} → ${cap}`)
      final = cap
      if (final <= 0) hit = false
    }
  }

  if (!linked) {
    env.state.lastAttack = {
      natural,
      crit,
      hit,
      rollPct,
      modifier,
      attackerCode: caster.code(),
      d,
      a
    }
  }

  const hpBefore = [victim.currentHP, victim.tempHP]
  const victimHpBefore = victim.currentHP
  if (final > 0) {
    if (hpFirst) {
      // 优先扣血：先扣 HP，剩余伤害再扣护盾
      const hpLoss = Math.min(final, Math.max(0, victim.currentHP))
      victim.currentHP -= hpLoss
      const rest = final - hpLoss
      if (rest > 0 && victim.tempHP > 0) {
        victim.tempHP = Math.max(0, victim.tempHP - Math.min(victim.tempHP, rest * shieldRatio))
      }
    } else {
      victim.takeHP([-final, 0], shieldRatio)
    }
  }
  const hpAfter = [victim.currentHP, victim.tempHP]
  const shieldAbsorbed = Math.max(0, hpBefore[1] - hpAfter[1])
  if (showHP(hpBefore) != showHP(hpAfter)) {
    env.hooks.diff({
      kind: 'hp',
      code: victim.code(),
      owner: victim.name(),
      label: 'HP',
      before: showHP(hpBefore),
      after: showHP(hpAfter),
      reason: linked
        ? `${type}附伤${crit ? '（暴击）' : ''}`
        : `${type}伤害${crit ? '（暴击）' : ''}${fumble ? '（大失败）' : ''}`
    })
  }

  if (!linked) {
    const totalBonus = d + a
    const bonusSign = totalBonus > 0 ? `+${totalBonus}` : totalBonus < 0 ? `${totalBonus}` : ''
    const totalRoll = natural + totalBonus
    const dicePart = diceList.length > 1 ? `D20(${diceList.join('/')})→${natural}` : `D20=${natural}`
    const advPart = netAdv ? `（${netAdv > 0 ? '优势' : '劣势'} ${Math.abs(netAdv)} 层）` : ''
    const detailText = fixedNoRoll
      ? `固定原始掷骰 10 + 修正 ${d}（不计命中回避），倍率 ${rollPct}%（不掷 d20，不暴击/大失败）`
      : `${dicePart}${bonusSign}${bonusSign ? `=${totalRoll}` : ''}` +
        `${advPart}${crit ? ' 暴击' : ''}${fumble ? ' 大失败' : ''}，倍率 ${rollPct}%`
    env.hooks.roll({
      label: fixedNoRoll ? `伤害掷骰（无需攻击掷骰） → ${victim.name()}` : `攻击掷骰 → ${victim.name()}`,
      detail: detailText,
      value: natural
    })
  }
  const modText = modifier !== 0 ? ` + 修正(${modifier})` : ''
  env.hooks.trace(
    `[${linked ? '附伤' : '伤害'}] ${caster.name()} → ${victim.name()}：威力 ${Math.round(powerAmount * 100) / 100} × 等级系数 ${cr} × ${attack} ${atk}` +
      ` × 属性一致(${stab}) × 伤害修正(${baseMdf}${modText} → ${totalMdf})` +
      ` × 骰子(${rollPct}%, 原始掷骰=${natural}${fixedNoRoll ? ', 无需攻击掷骰' : ''}${crit ? ', 暴击' : ''}${fumble ? ', 大失败' : ''}${
        !linked && netAdv ? `, ${netAdv > 0 ? '优势' : '劣势'}${Math.abs(netAdv)}层` : ''
      })` +
      ` ÷ ${def} ${defValue} = ${final}（${type}${aspect == '无性相' ? '' : aspect}）`
  )

  // ── 反应：受到伤害后（可反击/叠层等；此时不再允许修改本次伤害）──
  if (!linked && final > 0 && env.hooks.reaction) {
    const ctx: ReactionContext = {
      event: 'onDamaged',
      target: victim,
      attacker: caster,
      amount: final,
      canceled: false,
      hpFirst: false,
      attackTags,
      activeMoveName,
      damageType: type,
      damageAspect: aspect,
      damageDef: def,
      damageAttack: attack,
      isStatusDamage: false
    }
    env.hooks.reaction('onDamaged', ctx)
  }

  // ── 反应：造成暴击时（攻击方视角，任意非附伤攻击暴击后触发）──
  if (!linked && crit && env.hooks.reaction) {
    const critCtx: ReactionContext = {
      event: 'onDealtCrit',
      target: victim,
      attacker: caster,
      amount: final,
      canceled: false,
      hpFirst: false,
      attackTags,
      activeMoveName,
      damageType: type,
      damageAspect: aspect,
      damageDef: def,
      damageAttack: attack,
      isStatusDamage: false
    }
    env.hooks.reaction('onDealtCrit', critCtx)
  }

  // ── 死亡触发：伤害/后续反应结算后 HP 跨过 0 ──
  fireHpTransition(env, victim, victimHpBefore, caster)
  notifyConcentrationOnDamage(env, victim, final)

  return {
    damage: final,
    crit,
    hit,
    d20: natural,
    natural,
    rollPct,
    type,
    def,
    attack,
    aspect,
    modifier,
    effectiveness: typeEffectiveness,
    shieldAbsorbed,
    linked,
    prevented,
    attackCanceled,
    redirected: victim !== target,
    tags: attackTags
  }
}

function rollSupportD20(
  env: KernelEnv,
  target: Creature,
  kindLabel: '治疗' | '护盾',
  d: number
): { natural: number; crit: boolean; rollPct: number } {
  const caster = env.caster
  let natural = 10
  if (env.rollNatural) {
    const bonusSum = Math.round(d)
    natural = env.rollNatural({
      kind: 'attack',
      label: `${caster.name()} → ${target.name()} ${kindLabel}掷骰`,
      formula: formatBoluoD20Formula(0, bonusSum),
      detail: `直接填菠萝总值（${1 + bonusSum}–${20 + bonusSum}），${kindLabel}可暴击不会大失败`,
      min: 1 + bonusSum,
      max: 20 + bonusSum,
      netAdv: 0,
      bonus: bonusSum
    })
  } else {
    natural = 1 + Math.floor(env.rng() * 20)
  }
  const crit = natural >= 20
  const rollPct = crit ? Math.max(0, (natural + d + 10) * 5) : Math.max(0, (natural + d) * 5)
  const bonusSign = d > 0 ? `+${d}` : d < 0 ? `${d}` : ''
  const totalRoll = natural + d
  env.hooks.roll({
    label: `${kindLabel}掷骰 → ${target.name()}`,
    detail: `D20=${natural}${bonusSign}${bonusSign ? `=${totalRoll}` : ''}${crit ? ' 暴击' : ''}，倍率 ${rollPct}%`,
    value: natural
  })
  return { natural, crit, rollPct }
}

export function kernelHeal(
  env: KernelEnv,
  target: Creature,
  amount: number,
  opts: HealOptions = {}
): number {
  if (target.grandStatus().noHeal) {
    env.hooks.trace(`[禁疗] ${target.name()} 处于禁疗状态，本次治疗被拦截（0 HP）`)
    return 0
  }
  let value = Math.max(0, Math.floor(Number(amount) || 0))
  let formulaDetail = ''
  if (opts.power) {
    // 威力治疗：与手动治疗模式同一公式
    // damageCalcRaw(威力, 战斗等级, 攻击属性, 200, STAB, 治疗修正, 掷骰倍率)
    const caster = env.caster
    const fallbackType = env.powerMeta?.elemType || env.move.elemType || '无属性'
    const type = opts.type || (damageTypeList.includes(fallbackType) ? fallbackType : '无属性')
    if (!damageTypeList.includes(type)) {
      throw new ScriptError(`未知治疗属性 “${type}”`)
    }
    const aspect = opts.aspect || env.powerMeta?.aspect || '无性相'
    if (!damageAspectList.includes(aspect)) {
      throw new ScriptError(`未知性相 “${aspect}”`)
    }
    const attack = opts.attack || '特防'
    const mod = opts.mod || '感知'
    const modifierRaw = opts.modifier !== undefined ? Number(opts.modifier) : 0
    const modifier = isFinite(modifierRaw) ? modifierRaw : 0
    // 按《第7章：战斗》：治疗挑战等级固定 100，防御方按 200*(1+挑战等级*0.0025)，掷 d20（可暴击不大失败，不计命中回避）
    const cr = 100
    const atk = Math.max(1, Math.floor(caster.getAttackAttributeByName(attack)))
    const defValue = Math.max(1, 200 * (1 + target.battleLv() * 0.0025))
    const stab = Math.floor(caster.typeStab(type))
    const baseMdf = envTypeMdfTotal(
      [type, aspect],
      caster,
      target,
      env.world.env,
      worldMapView(env.world)
    )
    const totalMdf = baseMdf + modifier
    const modValue = Math.floor(caster.getModifierByName(mod))
    const statusAdv = Math.floor(caster.getAttackAdvantageWithStatus(mod))
    const d = modValue + statusAdv
    const { natural, crit, rollPct } = rollSupportD20(env, target, '治疗', d)
    const power = Math.max(0, Number(amount) || 0)
    value = damageCalcRaw(power, cr, atk, defValue, stab, totalMdf, rollPct)
    formulaDetail =
      `；威力公式：威力 ${Math.round(power * 100) / 100} × 战斗等级 ${cr} × ${attack} ${atk} ÷ ${Math.round(defValue * 10) / 10}` +
      ` × STAB ${stab}% × 治疗修正 ${totalMdf} × 倍率 ${rollPct}%（D20=${natural}${crit ? ', 暴击' : ''}，${mod}调整 ${modValue}${statusAdv ? ` + 状态 ${statusAdv}` : ''}）`
  }
  const hpBefore = [target.currentHP, target.tempHP]
  const beforeHP = target.currentHP
  if (value > 0) target.takeHP([value, 0])
  const hpAfter = [target.currentHP, target.tempHP]
  const healed = Math.max(0, hpAfter[0] - hpBefore[0])
  const overflow = Math.max(0, value - healed)
  if (opts.toShield && overflow > 0) {
    target.tempHP = Math.max(0, (Number(target.tempHP) || 0) + overflow)
    hpAfter[1] = target.tempHP
    env.hooks.diff({
      kind: 'shield',
      code: target.code(),
      owner: target.name(),
      label: '护盾',
      before: String(hpBefore[1]),
      after: String(target.tempHP),
      reason: '溢出治疗转护盾'
    })
  }
  if (showHP(hpBefore) != showHP(hpAfter)) {
    env.hooks.diff({
      kind: 'hp',
      code: target.code(),
      owner: target.name(),
      label: 'HP',
      before: showHP(hpBefore),
      after: showHP(hpAfter),
      reason: '治疗'
    })
  }
  env.hooks.trace(
    `[治疗] ${env.caster.name()} → ${target.name()}：回复 ${healed} HP` +
      `${opts.toShield && overflow > 0 ? `，溢出 ${overflow} 转为护盾` : ''}（申请 ${value}${formulaDetail}）`
  )
  fireHpTransition(env, target, beforeHP, env.caster)
  return healed
}

export interface StatusDamageOptions {
  type?: string
  def?: string
  aspect?: string
  modifier?: number
  hpFirst?: boolean
  hpFloor?: number
}

/** 按状态面板同一公式结算一次「状态伤害」：damageCalcRaw(power, cr, cr*2, defValue, 0, totalMdf, 50) */
export function kernelStatusDamage(
  env: KernelEnv,
  target: Creature,
  power: number,
  opts: StatusDamageOptions = {}
): number {
  const type = opts.type || '无属性'
  if (!damageTypeList.includes(type)) {
    throw new ScriptError(`未知状态伤害属性 “${type}”`)
  }
  const aspect = opts.aspect || '无性相'
  if (!damageAspectList.includes(aspect)) {
    throw new ScriptError(`未知性相 “${aspect}”`)
  }
  const def = opts.def || '特防'
  const defValue = Math.max(1, Math.floor(target.getAttributeByName(def)))
  const cr = target.battleLv()
  const baseMdf =
    target.typeMdf(type) +
    target.typeMdf(aspect) +
    target.grandStatus().grandMdf +
    envTypeMdfTotal([type, aspect], env.caster, target, env.world.env, worldMapView(env.world))
  const modifierRaw = opts.modifier !== undefined ? Number(opts.modifier) : 0
  const modifier = isFinite(modifierRaw) ? modifierRaw : 0
  const totalMdf = baseMdf + modifier
  const raw = damageCalcRaw(Math.max(0, Number(power) || 0), cr, Math.max(1, cr * 2), defValue, 0, totalMdf, 50)
  let final = target.attackDamageAfterToughness(raw)
  const hpFirst = Boolean(opts.hpFirst)
  if (final > 0 && opts.hpFloor !== undefined && isFinite(Number(opts.hpFloor))) {
    const floor = Math.max(0, Math.floor(Number(opts.hpFloor)))
    const shieldCap = !hpFirst && target.tempHP > 0 ? target.tempHP : 0
    const cap = Math.max(0, target.currentHP - floor) + shieldCap
    if (cap < final) final = cap
  }
  const hpBefore = [target.currentHP, target.tempHP]
  const victimHpBefore = target.currentHP
  if (final > 0) {
    if (hpFirst) {
      const hpLoss = Math.min(final, Math.max(0, target.currentHP))
      target.currentHP -= hpLoss
      const rest = final - hpLoss
      if (rest > 0 && target.tempHP > 0) {
        target.tempHP = Math.max(0, target.tempHP - rest)
      }
    } else {
      target.takeHP([-final, 0])
    }
  }
  const hpAfter = [target.currentHP, target.tempHP]
  if (showHP(hpBefore) != showHP(hpAfter)) {
    env.hooks.diff({
      kind: 'hp',
      code: target.code(),
      owner: target.name(),
      label: 'HP',
      before: showHP(hpBefore),
      after: showHP(hpAfter),
      reason: `${type}状态伤害`
    })
  }
  env.hooks.trace(
    `[状态伤害] ${target.name()}：威力 ${Math.round(Number(power) * 100) / 100} × 修正(${totalMdf}) ÷ ${def} ${defValue} = ${final}（${type}${aspect == '无性相' ? '' : aspect}）`
  )
  fireHpTransition(env, target, victimHpBefore, env.caster)
  notifyConcentrationOnDamage(env, target, final)
  return final
}

export function kernelShield(
  env: KernelEnv,
  target: Creature,
  amount: number,
  stackOrOpts: boolean | ShieldOptions = false
): number {
  const opts: ShieldOptions =
    typeof stackOrOpts == 'boolean' ? { stack: stackOrOpts } : stackOrOpts ?? {}
  const stack = Boolean(opts.stack)
  let value = Math.max(0, Math.floor(Number(amount) || 0))
  let formulaDetail = ''
  if (opts.power) {
    const caster = env.caster
    const fallbackType = env.powerMeta?.elemType || env.move.elemType || '无属性'
    const type = opts.type || (damageTypeList.includes(fallbackType) ? fallbackType : '无属性')
    if (!damageTypeList.includes(type)) {
      throw new ScriptError(`未知护盾属性 “${type}”`)
    }
    const aspect = opts.aspect || env.powerMeta?.aspect || '无性相'
    if (!damageAspectList.includes(aspect)) {
      throw new ScriptError(`未知性相 “${aspect}”`)
    }
    const attack = opts.attack || '物防'
    const mod = opts.mod || '魅力'
    const modifierRaw = opts.modifier !== undefined ? Number(opts.modifier) : 0
    const modifier = isFinite(modifierRaw) ? modifierRaw : 0
    // 按《第7章：战斗》：护盾挑战等级固定 100，攻击属性物防，关键属性魅力，防御方 200*(1+挑战等级*0.0025)，掷 d20（可暴击不大失败，不计命中回避）
    const cr = 100
    const atk = Math.max(1, Math.floor(caster.getAttackAttributeByName(attack)))
    const defValue = Math.max(1, 200 * (1 + target.battleLv() * 0.0025))
    const stab = Math.floor(caster.typeStab(type))
    const baseMdf = envTypeMdfTotal(
      [type, aspect],
      caster,
      target,
      env.world.env,
      worldMapView(env.world)
    )
    const totalMdf = baseMdf + modifier
    const modValue = Math.floor(caster.getModifierByName(mod))
    const statusAdv = Math.floor(caster.getAttackAdvantageWithStatus(mod))
    const d = modValue + statusAdv
    const { natural, crit, rollPct } = rollSupportD20(env, target, '护盾', d)
    const power = Math.max(0, Number(amount) || 0)
    value = damageCalcRaw(power, cr, atk, defValue, stab, totalMdf, rollPct)
    formulaDetail =
      `；威力公式：威力 ${Math.round(power * 100) / 100} × 战斗等级 ${cr} × ${attack} ${atk} ÷ ${Math.round(defValue * 10) / 10}` +
      ` × STAB ${stab}% × 修正 ${totalMdf} × 倍率 ${rollPct}%（D20=${natural}${crit ? ', 暴击' : ''}，${mod}调整 ${modValue}${statusAdv ? ` + 状态 ${statusAdv}` : ''}）`
  }
  const before = target.tempHP
  if (value > 0) target.takeHP([0, value], 1, stack)
  const after = target.tempHP
  const gained = Math.max(0, after - before)
  if (after != before) {
    env.hooks.diff({
      kind: 'shield',
      code: target.code(),
      owner: target.name(),
      label: '护盾',
      before: showHP([target.currentHP, before]),
      after: showHP([target.currentHP, after])
    })
  }
  env.hooks.trace(
    `[护盾] ${env.caster.name()} → ${target.name()}：获得 ${gained} 护盾（${before} → ${after}${formulaDetail}）`
  )
  return gained
}

/** 移除护盾：amount 省略时清空全部护盾，否则扣除指定量（返回实际移除量） */
export function kernelRemoveShield(
  env: KernelEnv,
  target: Creature,
  amount?: number
): number {
  const before = Math.max(0, Math.floor(Number(target.tempHP) || 0))
  if (before <= 0) return 0
  const take = amount === undefined ? before : Math.max(0, Math.floor(Number(amount) || 0))
  const removed = Math.min(before, take)
  if (removed <= 0) return 0
  const after = before - removed
  target.tempHP = after
  env.hooks.diff({
    kind: 'shield',
    code: target.code(),
    owner: target.name(),
    label: '护盾',
    before: String(before),
    after: String(after),
    reason: amount === undefined ? '清空护盾' : '移除护盾'
  })
  env.hooks.trace(
    `[护盾] ${env.caster.name()} → ${target.name()}：移除 ${removed} 护盾（${before} → ${after}）`
  )
  return removed
}

