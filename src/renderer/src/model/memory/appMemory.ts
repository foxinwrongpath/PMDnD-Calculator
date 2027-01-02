import { ref } from 'vue'
import type { Creature } from '../Creature'
import type { Status } from '../DataType'
import { S_Null } from '../Status'

export class MainMemory {
  pageNumber: number
  pendingLoadData: string = ''
  constructor() {
    this.pageNumber = 10
  }
}

export const mainMemory = ref<MainMemory>(new MainMemory())

export class StatusMemory {
  cur: Creature | null
  pageNumber: number
  selectedPowerIdx: number
  initMode: 'individual' | 'grouped'
  currentInitiativeIdx: number
  initiativeTransparent: boolean
  initiativeControlsExpanded: boolean
  initiativeCardScale: number
  inCombat: boolean
  rosterView: 'card' | 'list'
  rosterSort: 'custom' | 'name' | 'code' | 'faction' | 'initiative'
  rosterFilterFaction: string
  rosterShowCode: boolean
  rosterShowHP: boolean
  rosterShowPP: boolean
  rosterShowInitiative: boolean

  newStatus: Status

  constructor() {
    this.cur = null
    this.pageNumber = 1
    this.selectedPowerIdx = 0
    this.initMode = 'individual'
    this.currentInitiativeIdx = 0
    this.initiativeTransparent = false
    this.initiativeControlsExpanded = true
    this.initiativeCardScale = 1
    this.inCombat = false
    this.rosterView = 'card'
    this.rosterSort = 'custom'
    this.rosterFilterFaction = '全部'
    this.rosterShowCode = true
    this.rosterShowHP = true
    this.rosterShowPP = true
    this.rosterShowInitiative = false
    this.newStatus = S_Null.duplicate()
  }
}

export const statusMemory = ref<StatusMemory>(new StatusMemory())

export class ToolsMemory {
  pageName: string
  dropMeters: number
  dropWeight: number
  dropPower: number
  gravity: number
  improvisedAttackerCode: string
  improvisedWeaponCode: string
  improvisedTargetCode: string

  craftLevel: number
  craftWeaponPower: number
  craftArmorCoef: number

  selectedDate: string

  raceStats: number[]
  raceStatAdjustments: number[]
  raceStatAttackSwap: boolean
  raceStatDefenseSwap: boolean
  raceStatUpperException: number
  raceStatLowerException: number

  constructor() {
    this.pageName = ''
    this.dropMeters = 5
    this.dropWeight = 0
    this.dropPower = 0
    this.gravity = 9.8
    this.improvisedAttackerCode = ''
    this.improvisedWeaponCode = ''
    this.improvisedTargetCode = ''

    this.craftLevel = 20
    this.craftWeaponPower = 50
    this.craftArmorCoef = 2

    this.selectedDate = new Date().toISOString().split('T')[0]
    this.raceStats = [0, 0, 0, 0, 0, 0]
    this.raceStatAdjustments = [0, 0, 0, 0, 0, 0]
    this.raceStatAttackSwap = false
    this.raceStatDefenseSwap = false
    this.raceStatUpperException = -1
    this.raceStatLowerException = -1
  }
}

export const toolsMemory = ref<ToolsMemory>(new ToolsMemory())
