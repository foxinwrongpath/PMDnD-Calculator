import { AllEnvStates, getEnvState } from '../model/WeatherField'
import type { EnvMemory } from '../model/GlobalMemory'
import { ScriptError } from './values'

export function resolveEnvState(name: string) {
  const state = getEnvState(name)
  if (!state) {
    throw new ScriptError(
      `未知环境状态 “${name}”（可用：${AllEnvStates.map((s) => s.name).join(' / ')}）`
    )
  }
  return state
}

export function getEnvLayers(store: EnvMemory, name: string): number {
  const state = resolveEnvState(name)
  if (state.category == '基本气候') return store.getClimateEffective(name)
  if (state.category == '天气') return store.getWeather(name)
  if (state.category == '背景场地') return store.getField(name)
  return store.getSurface(name)
}

export function getEnvStored(store: EnvMemory, state: { category: string }, name: string): number {
  if (state.category == '基本气候') return store.climateBase[name] ?? 0
  if (state.category == '天气') return store.getWeather(name)
  if (state.category == '背景场地') return store.getField(name)
  return store.getSurface(name)
}

export function writeEnvState(
  store: EnvMemory,
  state: { category: string },
  name: string,
  layers: number
): void {
  if (state.category == '基本气候') store.setClimateBase(name, layers)
  else if (state.category == '天气') store.setWeather(name, layers)
  else if (state.category == '背景场地') store.setField(name, layers)
  else store.setSurface(name, layers)
}
