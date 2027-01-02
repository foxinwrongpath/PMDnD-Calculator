/**
 * 克隆世界：用与存档相同的 ESSerializer 往返克隆生物，
 * 供招式程序「推演（dry-run）」使用，保证与真实执行行为一致。
 */
import ESSerializer from 'esserializer'
import { toRaw } from 'vue'
import type { Creature } from '../model/Creature'
import { ESS_CLASSES } from '../model/essClasses'
import type { MoveProgram } from './ir'

/**
 * 克隆世界：用与存档相同的 ESSerializer 往返克隆生物，
 * 供招式程序「推演（dry-run）」使用，保证与真实执行行为一致。
 *
 * 性能说明：每个招式挂载的 `move.auto`（MoveProgram）在推演期间是只读的，
 * 但其体积通常占整个生物 JSON 的 85% 以上。序列化前暂存引用并在反序列化后原样挂回，
 * 可大幅缩短推演耗时且完全保留被动/反应钩子行为。
 */
export function cloneCreatures(creatures: Creature[]): Creature[] {
  if (creatures.length == 0) return []
  const savedAutos: Array<Array<MoveProgram | null | undefined>> = []
  let json = ''
  try {
    for (let ci = 0; ci < creatures.length; ci++) {
      const moves = creatures[ci].moves
      const row: Array<MoveProgram | null | undefined> = new Array(moves.length)
      for (let mi = 0; mi < moves.length; mi++) {
        const rawMove = toRaw(moves[mi])
        const auto = rawMove.auto
        if (auto != null) {
          row[mi] = auto
          // 写 raw 对象，避免在推演克隆期间误触 Vue 响应式 setter。
          rawMove.auto = null
        }
      }
      savedAutos.push(row)
    }
    json = ESSerializer.serialize(creatures)
  } finally {
    for (let ci = 0; ci < savedAutos.length; ci++) {
      const moves = creatures[ci].moves
      const row = savedAutos[ci]
      for (let mi = 0; mi < row.length; mi++) {
        if (row[mi] != null) {
          toRaw(moves[mi]).auto = row[mi]
        }
      }
    }
  }
  const cloned = ESSerializer.deserialize(json, ESS_CLASSES) as Creature[]
  if (!Array.isArray(cloned)) return []
  for (let ci = 0; ci < cloned.length; ci++) {
    const c = cloned[ci]
    const row = savedAutos[ci]
    if (row && c.moves) {
      for (let mi = 0; mi < c.moves.length && mi < row.length; mi++) {
        if (row[mi] != null) {
          c.moves[mi].auto = row[mi]
        }
      }
    }
    c.validate()
  }
  return cloned
}
