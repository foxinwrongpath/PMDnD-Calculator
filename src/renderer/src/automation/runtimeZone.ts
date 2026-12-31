/**
 * 运行时持久区域 / 光环实体 API 构建器（从 runtime.ts 抽离）。
 */
import type { Creature } from '../model/Creature'
import type { RuntimeWorld, ZoneEntity } from './kernel'
import { isAllyOf, isEnemyOf } from './targeting'
import { plain } from './runtimeUtils'

export interface ZoneApiDeps {
  world: RuntimeWorld
  caster: Creature
  defaultName: string
  moveName: string
  seed: number
  proxyMap: Map<object, Creature>
  trace: string[]
  resolveApiTarget: (target: unknown) => Creature
  tokenOfCreature: (code: string) => { x: number; y: number; elevation?: number } | undefined
  parseSide: (raw: unknown) => 'any' | 'enemy' | 'ally' | 'other'
  creatureProxy: (c: Creature) => Record<string, unknown>
}

export function buildZoneApi(deps: ZoneApiDeps): Record<string, unknown> {
  return Object.assign(Object.create(null) as Record<string, unknown>, {
    create: (opts: unknown) => {
      const o = (opts && typeof opts == 'object' ? opts : {}) as Record<string, unknown>
      const name = String(o.name ?? '').trim() || deps.defaultName
      const owner =
        o.owner !== undefined && o.owner !== null
          ? deps.resolveApiTarget(o.owner)
          : deps.caster
      const radius = Math.max(0, Number(o.radius) || 0)
      const list = (deps.world.zones ??= [])
      if (o.maxPerOwner !== undefined) {
        const cap = Math.max(1, Math.floor(Number(o.maxPerOwner) || 1))
        const owned = list.filter((z) => z.ownerCode == owner.code() && z.name == name)
        while (owned.length >= cap) {
          const oldest = owned.shift()!
          const idx = list.indexOf(oldest)
          if (idx >= 0) list.splice(idx, 1)
        }
      }
      let x: number | undefined
      let y: number | undefined
      let followCode: string | undefined
      if (o.center && typeof o.center == 'object') {
        const proxied = deps.proxyMap.get(o.center as object)
        if (proxied) {
          followCode = proxied.code()
        } else {
          const co = o.center as Record<string, unknown>
          if (co.x !== undefined) x = Number(co.x) || 0
          if (co.y !== undefined) y = Number(co.y) || 0
        }
      } else if (typeof o.center == 'string') {
        followCode = deps.resolveApiTarget(o.center).code()
      }
      const rec: ZoneEntity = {
        id: `zone-${deps.seed}-${list.length + 1}`,
        name,
        ownerCode: owner.code(),
        moveName: deps.moveName,
        x,
        y,
        followCode,
        radius,
        remaining:
          o.rounds !== undefined
            ? Math.max(0, Math.floor(Number(o.rounds) || 0))
            : o.remaining !== undefined
              ? Math.max(0, Math.floor(Number(o.remaining) || 0))
              : undefined,
        data:
          o.data && typeof o.data == 'object'
            ? { ...(o.data as Record<string, unknown>) }
            : undefined
      }
      list.push(rec)
      deps.trace.push(`[区域] 创建「${name}」（半径 ${radius}m，来源：${owner.name()}）`)
      return plain(rec)
    },
    list: (filter?: unknown) => {
      const list = deps.world.zones ?? []
      const f = (filter && typeof filter == 'object' ? filter : {}) as Record<string, unknown>
      const ownerCode =
        f.owner !== undefined && f.owner !== null
          ? deps.resolveApiTarget(f.owner).code()
          : undefined
      const name = f.name !== undefined ? String(f.name) : undefined
      return list
        .filter((z) => (!ownerCode || z.ownerCode == ownerCode) && (!name || z.name == name))
        .map((z) => plain(z))
    },
    get: (idOrName: unknown) => {
      const key = String(idOrName ?? '')
      const found = (deps.world.zones ?? []).find((z) => z.id == key || z.name == key)
      return found ? plain(found) : null
    },
    remove: (idOrName: unknown, filter?: unknown) => {
      const key = String(idOrName ?? '')
      const list = deps.world.zones
      if (!list || list.length == 0) return 0
      const f = (filter && typeof filter == 'object' ? filter : {}) as Record<string, unknown>
      const ownerCode =
        f.owner !== undefined && f.owner !== null
          ? deps.resolveApiTarget(f.owner).code()
          : undefined
      let removed = 0
      for (let i = list.length - 1; i >= 0; i--) {
        const z = list[i]
        if ((z.id == key || z.name == key) && (!ownerCode || z.ownerCode == ownerCode)) {
          list.splice(i, 1)
          removed++
        }
      }
      if (removed > 0) deps.trace.push(`[区域] 移除「${key}」×${removed}`)
      return removed
    },
    inZone: (target: unknown, idOrName: unknown) => {
      const c = deps.resolveApiTarget(target)
      const key = String(idOrName ?? '')
      const matches = (deps.world.zones ?? []).filter(
        (item) => item.id == key || item.name == key
      )
      if (matches.length == 0) return false
      const tTok = deps.tokenOfCreature(c.code())
      if (!tTok) return false
      return matches.some((z) => {
        let cx = z.x ?? 0
        let cy = z.y ?? 0
        if (z.followCode) {
          const fTok = deps.tokenOfCreature(z.followCode)
          if (!fTok) return false
          cx = fTok.x
          cy = fTok.y
        }
        return Math.hypot(tTok.x - cx, tTok.y - cy) <= z.radius + 1e-6
      })
    },
    creaturesIn: (idOrName: unknown, side?: unknown) => {
      const key = String(idOrName ?? '')
      const matches = (deps.world.zones ?? []).filter(
        (item) => item.id == key || item.name == key
      )
      if (matches.length == 0) return []
      const centers: { x: number; y: number; r: number }[] = []
      for (const z of matches) {
        if (z.followCode) {
          const fTok = deps.tokenOfCreature(z.followCode)
          if (!fTok) continue
          centers.push({ x: fTok.x, y: fTok.y, r: z.radius })
        } else {
          centers.push({ x: z.x ?? 0, y: z.y ?? 0, r: z.radius })
        }
      }
      if (centers.length == 0) return []
      const sideStr = deps.parseSide(side)
      return deps.world.creatures
        .filter((c) => {
          if (c.currentHP <= 0) return false
          if (sideStr == 'enemy' && !isEnemyOf(deps.caster, c)) return false
          if (sideStr == 'ally' && !isAllyOf(deps.caster, c)) return false
          if (sideStr == 'other' && c.code() == deps.caster.code()) return false
          const tok = deps.tokenOfCreature(c.code())
          return Boolean(
            tok && centers.some((ct) => Math.hypot(tok.x - ct.x, tok.y - ct.y) <= ct.r + 1e-6)
          )
        })
        .map((c) => deps.creatureProxy(c))
    }
  })
}
