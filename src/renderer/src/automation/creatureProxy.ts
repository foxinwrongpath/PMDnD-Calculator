/**
 * 招式脚本中的生物动态代理构建器（从 runtime.ts 抽离）。
 */
import type { Creature } from '../model/Creature'
import { damageTypeList } from '../model/DataType'
import { getLevelValue, getVarValue, type KernelEnv } from './kernel'
import { toText } from './values'
import { plain } from './runtimeUtils'

export interface CreatureProxyDeps {
  env: KernelEnv
  proxyCache: Map<string, Record<string, unknown>>
  proxyMap: Map<object, Creature>
  requireVar: (key: string) => void
  tokenOfCreature: (code: string) => { x: number; y: number; elevation?: number } | undefined
  tokenElevation: (token: { elevation?: number } | undefined) => number
}

const ABILITY_NAMES = ['力量', '敏捷', '体质', '智力', '感知', '魅力']

export function createCreatureProxy(
  c: Creature,
  deps: CreatureProxyDeps
): Record<string, unknown> {
  const cached = deps.proxyCache.get(c.code())
  if (cached) return cached
  const proxy: Record<string, unknown> = Object.create(null)
  const def = (key: string, getter: () => unknown): void => {
    Object.defineProperty(proxy, key, { enumerable: true, configurable: true, get: getter })
  }
  def('code', () => c.code())
  def('name', () => c.name())
  def('hp', () => c.currentHP)
  def('currentHP', () => c.currentHP)
  def('tempHP', () => c.tempHP)
  def('maxHp', () => c.maxHP())
  def('maxHP', () => c.maxHP())
  def('pp', () => c.currentPP)
  def('currentPP', () => c.currentPP)
  def('maxPP', () => c.maxPP())
  def('lv', () => c.battleLv())
  def('raceLevel', () =>
    Math.floor(
      c.contributingRaces().reduce((sum, r) => sum + (r.type == '种族' ? Number(r.lv) || 0 : 0), 0)
    )
  )
  def('faction', () => c.faction)
  def('species', () => c.profile?.species ?? '')
  def('gender', () => c.profile?.gender ?? '')
  def('size', () => c.sizeAbility?.size ?? 1)
  def('weight', () => Number(c.sizeAbility?.weight) || 0)
  def('totalWeight', () => c.totalWeight())
  def('concentrating', () => Boolean(c.concentrating))
  def('dead', () => c.currentHP <= 0)
  def('types', () => damageTypeList.filter((t) => c.typeStab(t) > 0))
  def('statuses', () =>
    (c.status?.status ?? [])
      .filter((s) => s.stack > 0)
      .map((s) =>
        plain({
          name: s.name,
          stacks: s.stack,
          tags: s.tags ? [...s.tags] : [],
          source: s.source ? { ...s.source } : undefined
        })
      )
  )
  def('moves', () => (c.moves ?? []).map((m) => m.name))
  def('preparedMoves', () =>
    (c.moves ?? [])
      .filter((m) => m.inMemory == '是')
      .map((m) =>
        plain({
          name: m.name,
          ring: m.ring,
          elemType: m.elemType,
          granted: Boolean(m.granted),
          grantedBy: m.grantedBy ?? ''
        })
      )
  )
  def('recentMoves', () =>
    (c.recentMovesList ?? []).map((r) => plain({ name: r.name, ring: r.ring }))
  )
  def('hpRatio', () => (c.maxHP() > 0 ? c.currentHP / c.maxHP() : 0))
  def('x', () => deps.tokenOfCreature(c.code())?.x)
  def('y', () => deps.tokenOfCreature(c.code())?.y)
  def('elevation', () => deps.tokenElevation(deps.tokenOfCreature(c.code())))
  def('opportunity', () => Boolean(c.opportunityMark))
  def('action', () => c.action ?? 0)
  def('currentAction', () => c.currentAction ?? 0)
  def('bonusAction', () => c.bonusAction ?? 0)
  def('currentBonusAction', () => c.currentBonusAction ?? 0)
  def('reaction', () => c.reaction ?? 0)
  def('currentReaction', () => c.currentReaction ?? 0)
  def('attackAction', () => c.attackAction ?? 0)
  def('currentAttackAction', () => c.currentAttackAction ?? 0)
  def('mov', () => c.sizeAbility?.mov ?? 0)
  def('currentMov', () => c.currentMov ?? 0)
  const methods: Record<string, unknown> = {
    var: (key: unknown) => {
      const k = toText(key)
      deps.requireVar(k)
      return getVarValue(deps.env, c, k)
    },
    status: (name: unknown) => c.status.stackOfStatus(toText(name)),
    hasStatus: (name: unknown) => c.status.stackOfStatus(toText(name)) > 0,
    hasStatusFrom: (name: unknown, moveOrCaster: unknown) => {
      const s = c.status.findStatus(toText(name))
      if (!s || s.stack <= 0 || !s.source) return false
      const k = toText(moveOrCaster)
      return s.source.moveName == k || s.source.casterCode == k
    },
    statusMdf: (name: unknown) => Number(c.statusMdfMap?.[toText(name)]) || 0,
    hasType: (elem: unknown) => c.typeStab(toText(elem)) > 0,
    stab: (elem: unknown) => c.typeStab(toText(elem)) + (Number(c.stabMods?.[toText(elem)]) || 0),
    ability: (name: unknown) => {
      const idx = ABILITY_NAMES.indexOf(toText(name))
      if (idx < 0) return 0
      return Number(c.abilityBase.get(idx) + c.abilityBaseD.get(idx)) || 0
    },
    typeMdf: (elem: unknown) => c.typeMdf(toText(elem)),
    typeMdfParts: (elem: unknown) => plain(c.typeMdfParts(toText(elem))),
    statusEffects: (name?: unknown) => {
      const filter = name !== undefined && name !== null && String(name).trim() !== '' ? toText(name) : ''
      return (c.status?.status ?? [])
        .filter((s) => s.stack > 0 && (!filter || s.name === filter))
        .map((s) =>
          plain({
            name: s.name,
            stacks: s.stack,
            movMdf: s.movMdf,
            movMdfPerStack: s.movMdfPerStack ?? 0,
            onAttackMdf: s.onAttackMdf,
            underAttackMdf: s.underAttackMdf,
            grandMdf: s.grandMdf,
            incomingDamageMod: s.incomingDamageMod ?? 0,
            actionMdf: s.actionMdf,
            bonusActionMdf: s.bonusActionMdf,
            reactionMdf: s.reactionMdf,
            tags: s.tags ? [...s.tags] : []
          })
        )
    },
    hasMove: (name: unknown) => Boolean(c.getMove(toText(name))),
    isPrepared: (name: unknown) => c.getMove(toText(name))?.inMemory == '是',
    attr: (name: unknown) => c.getAttributeByName(toText(name)),
    mod: (name: unknown) => c.getModifierByName(toText(name)),
    save: (name: unknown) => c.skillSave(toText(name)),
    check: (name: unknown) => c.skillMod(toText(name)),
    saveAdvance: (name: unknown) => c.skillSaveAdvanceWithStatus(toText(name)),
    checkAdvance: (name: unknown) => c.skillCheckAdvanceWithStatus(toText(name)),
    level: (name: unknown) => getLevelValue(c, toText(name)),
    acc: () => c.accuracy(),
    eva: () => c.evasion(),
    maxAction: () => c.maxAction(),
    maxBonusAction: () => c.maxBonusAction(),
    maxReaction: () => c.maxReaction(),
    maxMov: () => c.maxMov()
  }
  for (const key of Object.keys(methods)) {
    Object.defineProperty(proxy, key, {
      enumerable: true,
      configurable: true,
      value: methods[key]
    })
  }
  deps.proxyCache.set(c.code(), proxy)
  deps.proxyMap.set(proxy, c)
  return proxy
}
