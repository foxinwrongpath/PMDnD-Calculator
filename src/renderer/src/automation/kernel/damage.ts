import type { Creature } from '../../model/Creature'
import { damageAspectList, damageTypeList } from '../../model/DataType'
import { damageCalcRaw, showHP } from '../../model/Damage'
import { envTypeMdfTotal } from '../../model/GlobalMemory'
import { ScriptError } from '../values'
import { worldMapView, type DamageOptions, type DamageOutcome, type HealOptions, type KernelEnv, type ReactionContext } from './types'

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

export function kernelDamage(
  env: KernelEnv,
  target: Creature,
  amount: number,
  opts: DamageOptions = {}
): DamageOutcome {
  const caster = env.caster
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

  const linked = Boolean(opts.linked)
  const last = env.state.lastAttack
  if (linked && !last) {
    throw new ScriptError('附伤/反伤（linked）之前必须有一次普通伤害结算')
  }

  let victim = target
  let powerAmount = Math.max(0, Number(amount) || 0)
  let hpFloor: number | undefined
  let hpFirst = false
  let prevented = false
  let attackCanceled = false
  let reactionAdv = 0
  let reactionDis = 0
  let reactionIgnoreDis = false

  // ── 反应：即将发起攻击（攻击方视角，掷骰前，可给予优势/劣势/改威力/取消）──
  if (!linked && env.hooks.reaction) {
    const atkCtx: ReactionContext = {
      event: 'onBeforeAttack',
      target: victim,
      attacker: caster,
      amount: powerAmount,
      canceled: false,
      hpFirst: false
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
  }

  // ── 反应：即将被攻击（掷骰前，可取消 / 改威力 / 转移目标 / 设 HP 下限 / 本次攻击劣势）──
  if (!linked && env.hooks.reaction) {
    const ctx: ReactionContext = {
      event: 'onAttacked',
      target: victim,
      attacker: caster,
      amount: powerAmount,
      canceled: false,
      hpFirst: false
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
  }

  const defValue = Math.max(1, Math.floor(victim.getAttributeByName(def)))
  const typeEffectiveness = victim.typeMdf(type) + victim.typeMdf(aspect)
  const baseMdf =
    typeEffectiveness +
    victim.grandStatus().grandMdf +
    envTypeMdfTotal([type, aspect], caster, victim, env.world.env, worldMapView(env.world))
  const modifierRaw = opts.modifier !== undefined ? Number(opts.modifier) : linked ? last!.modifier : 0
  const modifier = isFinite(modifierRaw) ? modifierRaw : 0
  const totalMdf = baseMdf + modifier
  const stab = Math.floor(caster.typeStab(type))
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
    for (let i = 0; i < diceCount; i++) {
      diceList.push(1 + Math.floor(env.rng() * 20))
    }
    natural =
      netAdv > 0 ? Math.max(...diceList) : netAdv < 0 ? Math.min(...diceList) : diceList[0]
    a = caster.accuracy() - victim.evasion()
    if (opts.ignoreMissPenalty) a = Math.max(0, a)
    d = modValue + statusAdv
    const ctLimit =
      opts.critThreshold !== undefined
        ? Math.max(1, Math.min(20, Math.round(Number(opts.critThreshold) || 20)))
        : 20
    crit = opts.canCrit !== false && natural >= ctLimit
    fumble = opts.noFumble ? false : natural <= 1
    if (fumble) {
      rollPct = 0
    } else if (crit) {
      rollPct = Math.max(0, (natural + d + Math.max(0, a) + 10) * 5)
    } else {
      rollPct = Math.max(0, (natural + d + a) * 5)
    }
  }

  const raw = damageCalcRaw(powerAmount, cr, atk, defValue, stab, totalMdf, rollPct)
  let final = victim.attackDamageAfterToughness(raw)
  let hit = final > 0 && !fumble
  const shieldRatio = opts.shieldRatio && opts.shieldRatio >= 1 ? Math.floor(opts.shieldRatio) : 1

  // ── 反应：即将受到伤害（掷骰后、扣血前，可取消 / 改数值 / 转移 / 设 HP 下限 / 优先扣血）──
  if (!linked && env.hooks.reaction && final > 0) {
    const ctx: ReactionContext = {
      event: 'onDamageIncoming',
      target: victim,
      attacker: caster,
      amount: final,
      canceled: false,
      hpFirst,
      hpFloor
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

  // HP 下限（挺住/守住）：限制最终伤害，使 HP 不会低于 floor
  if (!linked && final > 0 && hpFloor !== undefined) {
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
    env.hooks.roll({
      label: fixedNoRoll ? `伤害掷骰（无需攻击掷骰） → ${victim.name()}` : `攻击掷骰 → ${victim.name()}`,
      detail: fixedNoRoll
        ? `固定原始掷骰 10 + 修正 ${d}（不计命中回避），倍率 ${rollPct}%（不掷 d20，不暴击/大失败）`
        : `D20=${diceList.join('/')}→${natural}` +
          `${netAdv ? `（${netAdv > 0 ? '优势' : '劣势'} ${Math.abs(netAdv)} 层）` : ''}` +
          `${crit ? ' 暴击' : ''}${fumble ? ' 大失败' : ''}，倍率 ${rollPct}%`,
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
      hpFirst: false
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
      hpFirst: false
    }
    env.hooks.reaction('onDealtCrit', critCtx)
  }

  // ── 死亡触发：伤害/后续反应结算后 HP 跨过 0 ──
  fireHpTransition(env, victim, victimHpBefore, caster)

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
    redirected: victim !== target
  }
}

export function kernelHeal(
  env: KernelEnv,
  target: Creature,
  amount: number,
  opts: HealOptions = {}
): number {
  let value = Math.max(0, Math.floor(Number(amount) || 0))
  let formulaDetail = ''
  if (opts.power) {
    // 威力治疗：与手动治疗模式同一公式
    // damageCalcRaw(威力, 战斗等级, 攻击属性, 200, STAB, 治疗修正, 掷骰倍率)
    const caster = env.caster
    const type = opts.type || env.powerMeta?.elemType || env.move.elemType || '无属性'
    if (!damageTypeList.includes(type)) {
      throw new ScriptError(`未知治疗属性 “${type}”`)
    }
    const aspect = opts.aspect || env.powerMeta?.aspect || '无性相'
    if (!damageAspectList.includes(aspect)) {
      throw new ScriptError(`未知性相 “${aspect}”`)
    }
    const attack = opts.attack || '特防'
    const mod = opts.mod || '无加成'
    const modifierRaw = opts.modifier !== undefined ? Number(opts.modifier) : 0
    const modifier = isFinite(modifierRaw) ? modifierRaw : 0
    // 与手动治疗模式（computeHealResult / healCalc）一致：战斗等级按 100 计
    const cr = 100
    const atk = Math.max(1, Math.floor(caster.getAttackAttributeByName(attack)))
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
    const rollPct = Math.max(0, (10 + modValue) * 5)
    const power = Math.max(0, Number(amount) || 0)
    value = damageCalcRaw(power, cr, atk, 200, stab, totalMdf, rollPct)
    formulaDetail =
      `；威力公式：威力 ${Math.round(power * 100) / 100} × 战斗等级 ${cr} × 攻击属性 ${atk} / 200` +
      ` × STAB ${stab}% × 治疗修正 ${totalMdf} × 倍率 ${rollPct}%（关键属性 ${mod} 调整值 ${modValue}）`
  }
  const hpBefore = [target.currentHP, target.tempHP]
  const beforeHP = target.currentHP
  if (value > 0) target.takeHP([value, 0])
  const hpAfter = [target.currentHP, target.tempHP]
  const healed = Math.max(0, hpAfter[0] - hpBefore[0])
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
    `[治疗] ${env.caster.name()} → ${target.name()}：回复 ${healed} HP（申请 ${value}${formulaDetail}）`
  )
  fireHpTransition(env, target, beforeHP, env.caster)
  return healed
}

export function kernelShield(
  env: KernelEnv,
  target: Creature,
  amount: number,
  stack: boolean = false
): number {
  const value = Math.max(0, Math.floor(Number(amount) || 0))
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
      before: String(before),
      after: String(after),
      reason: '获得护盾'
    })
  }
  env.hooks.trace(`[护盾] ${env.caster.name()} → ${target.name()}：获得 ${gained} 护盾（${before} → ${after}）`)
  return gained
}

