/**
 * 克隆世界：用与存档相同的 ESSerializer 往返克隆生物，
 * 供招式程序「推演（dry-run）」使用，保证与真实执行行为一致。
 */
import ESSerializer from 'esserializer'
import type { Creature } from '../model/Creature'
import { ESS_CLASSES } from '../model/essClasses'

export function cloneCreatures(creatures: Creature[]): Creature[] {
  if (creatures.length == 0) return []
  const json = ESSerializer.serialize(creatures)
  const cloned = ESSerializer.deserialize(json, ESS_CLASSES) as Creature[]
  if (!Array.isArray(cloned)) return []
  for (const c of cloned) {
    c.validate()
  }
  return cloned
}
