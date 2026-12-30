/**
 * ESSerializer 反序列化所需的类清单（存档与克隆共用）。
 */
import {
  Ability,
  Attribute,
  BattleAbility,
  ElemType,
  Equipment,
  ExtraResist,
  Feature,
  Item,
  Move,
  MovePower,
  Profile,
  Race,
  Relative,
  SizeAbility,
  Skill,
  Status
} from './DataType'
import { Creature } from './Creature'
import { ResistManager, StatusManager } from './StatusManager'

export const ESS_CLASSES = [
  Profile,
  Relative,
  Ability,
  BattleAbility,
  SizeAbility,
  Attribute,
  Race,
  MovePower,
  Move,
  Skill,
  ElemType,
  ExtraResist,
  Status,
  StatusManager,
  ResistManager,
  Feature,
  Equipment,
  Item,
  Creature
]
