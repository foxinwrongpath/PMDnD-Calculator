import { ref } from 'vue'
import { getEnvState } from '../WeatherField'

export class EnvMemory {
  climateBase: Record<string, number> = {}
  weatherLayers: Record<string, number> = {}
  fieldLayers: Record<string, number> = {}
  surfaceLayers: Record<string, number> = {}

  constructor() {
    this.climateBase = {}
    this.weatherLayers = {}
    this.fieldLayers = {}
    this.surfaceLayers = {}
  }

  // ── 天气层数 ──

  setWeather(name: string, layers: number): void {
    if (layers <= 0) {
      delete this.weatherLayers[name]
    } else {
      this.weatherLayers[name] = layers
    }
  }

  getWeather(name: string): number {
    return this.weatherLayers[name] ?? 0
  }

  // ── 气候本底层数 ──

  setClimateBase(name: string, layers: number): void {
    const state = getEnvState(name)
    if (!state || state.category !== '基本气候') return

    // 处理相反状态
    if (state.opposite.length > 0 && layers > 0) {
      const opp = this.climateBase[state.opposite] ?? 0
      if (opp > 0) {
        const net = opp - layers
        if (net > 0) {
          this.climateBase[state.opposite] = net
        } else {
          delete this.climateBase[state.opposite]
          if (net < 0) {
            this.climateBase[name] = -net
          }
        }
        return
      }
    }

    if (layers <= 0) {
      delete this.climateBase[name]
    } else {
      this.climateBase[name] = layers
    }
  }

  getClimateBase(name: string): number {
    return this.climateBase[name] ?? 0
  }

  // 内部：某气候的原始有效层数（本底 + 天气导出，未抵消相反状态）
  getClimateRaw(name: string): number {
    let total = this.climateBase[name] ?? 0
    for (const [wname, wlayers] of Object.entries(this.weatherLayers)) {
      const ws = getEnvState(wname)
      if (ws && ws.exports.includes(name)) {
        total += wlayers
      }
    }
    return total
  }

  // 气候有效层数 = max(0, 本侧原始 − 对侧原始)
  getClimateEffective(name: string): number {
    const self = this.getClimateRaw(name)
    const state = getEnvState(name)
    if (state && state.opposite.length > 0) {
      const opp = this.getClimateRaw(state.opposite)
      return Math.max(0, self - opp)
    }
    return self
  }

  // 天气对某气候的导出层数（净值）
  getWeatherExport(name: string): number {
    let self = 0
    for (const [wname, wlayers] of Object.entries(this.weatherLayers)) {
      const ws = getEnvState(wname)
      if (ws && ws.exports.includes(name)) {
        self += wlayers
      }
    }
    const state = getEnvState(name)
    if (state && state.opposite.length > 0) {
      let opp = 0
      for (const [wname, wlayers] of Object.entries(this.weatherLayers)) {
        const ws = getEnvState(wname)
        if (ws && ws.exports.includes(state.opposite)) {
          opp += wlayers
        }
      }
      self = Math.max(0, self - opp)
    }
    return self
  }

  // ── 场地层数 ──

  setField(name: string, layers: number): void {
    if (layers <= 0) {
      delete this.fieldLayers[name]
    } else {
      this.fieldLayers[name] = layers
    }
  }

  getField(name: string): number {
    return this.fieldLayers[name] ?? 0
  }

  // ── 地表层数 ──

  setSurface(name: string, layers: number): void {
    if (layers <= 0) {
      delete this.surfaceLayers[name]
    } else {
      this.surfaceLayers[name] = layers
    }
  }

  getSurface(name: string): number {
    return this.surfaceLayers[name] ?? 0
  }
}

export const envMemory = ref<EnvMemory>(new EnvMemory())
