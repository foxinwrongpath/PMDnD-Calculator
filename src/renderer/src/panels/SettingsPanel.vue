<script setup lang="ts">
import pkg from '../../../../package.json'
import {
  appSettings,
  appSettingsError,
  renderScaleOptions,
  resetUiScale,
  setAutoBindMovesOnImport,
  setRenderScale,
  setThemeMode,
  setUiScale,
  uiScaleOptions
} from '@renderer/appSettings'

const repositoryUrl = 'https://github.com/windaoist/PMDnD-Calculator'
const licenseUrl = `${repositoryUrl}/blob/main/LICENSE`

function updateUiScale(event: Event): void {
  setUiScale((event.target as HTMLSelectElement).value)
}

function updateRenderScale(event: Event): void {
  setRenderScale((event.target as HTMLSelectElement).value)
}
</script>

<template>
  <div class="settings-panel">
    <section class="settings-section">
      <header>
        <h3>界面</h3>
      </header>

      <div class="setting-row">
        <label for="ui-scale">全局缩放</label>
        <div class="setting-control">
          <select
            id="ui-scale"
            class="w3-select w3-border"
            :value="appSettings.uiScale"
            @change="updateUiScale"
          >
            <option v-for="option in uiScaleOptions" :key="option.value" :value="option.value">
              {{ option.label }}
            </option>
          </select>
          <button
            type="button"
            class="w3-button w3-border"
            :disabled="appSettings.uiScale == 1"
            @click="resetUiScale"
          >
            恢复 100%
          </button>
        </div>
      </div>

      <div class="setting-row">
        <span class="setting-label">界面主题</span>
        <div class="mode-segment" role="group" aria-label="界面主题">
          <button
            type="button"
            :class="{ active: appSettings.themeMode == 'light' }"
            :aria-pressed="appSettings.themeMode == 'light'"
            @click="setThemeMode('light')"
          >
            日间
          </button>
          <button
            type="button"
            :class="{ active: appSettings.themeMode == 'dark' }"
            :aria-pressed="appSettings.themeMode == 'dark'"
            @click="setThemeMode('dark')"
          >
            夜间
          </button>
        </div>
      </div>

      <div class="setting-row">
        <label for="render-scale">画布渲染倍率</label>
        <div class="setting-control setting-control--single">
          <select
            id="render-scale"
            class="w3-select w3-border"
            :value="appSettings.renderScale"
            @change="updateRenderScale"
          >
            <option v-for="scale in renderScaleOptions" :key="scale" :value="scale">
              {{ scale }}x
            </option>
          </select>
        </div>
      </div>
      <p class="setting-hint">
        倍率越高地图越清晰，但会成倍增加 CPU / GPU 占用。地图操作卡顿或风扇噪音明显时，建议使用 2x 或更低。
      </p>

      <div v-if="appSettingsError" class="settings-error">{{ appSettingsError }}</div>
    </section>

    <section class="settings-section">
      <header>
        <h3>自动招式</h3>
      </header>
      <div class="setting-row">
        <label for="auto-bind-on-import">导入角色时自动匹配招式库</label>
        <div class="setting-control setting-control--single">
          <label class="setting-check">
            <input
              id="auto-bind-on-import"
              type="checkbox"
              :checked="appSettings.autoBindMovesOnImport"
              @change="setAutoBindMovesOnImport(($event.target as HTMLInputElement).checked)"
            />
            <span>{{ appSettings.autoBindMovesOnImport ? '已开启（按招式名或原名自动绑定）' : '已关闭（仅导入原始招式）' }}</span>
          </label>
        </div>
      </div>
      <p class="setting-hint">
        开启后，导入 Excel 角色卡（.xlsx）会自动匹配用户招式库与内置官方招式包（支持改名招式的「招式原名」回退），并弹出绑定数量提示。
      </p>
    </section>

    <section class="settings-section about-section">
      <header>
        <h3>关于</h3>
      </header>
      <dl class="about-details">
        <div>
          <dt>应用</dt>
          <dd>PMDnD计算器 · 版本 {{ pkg.version }}</dd>
        </div>
        <div>
          <dt>作者</dt>
          <dd>全体PMDnD贡献者</dd>
        </div>
        <div>
          <dt>GitHub</dt>
          <dd>
            <a :href="repositoryUrl" target="_blank" rel="noreferrer">{{ repositoryUrl }}</a>
          </dd>
        </div>
        <div>
          <dt>许可证</dt>
          <dd>
            <a :href="licenseUrl" target="_blank" rel="noreferrer">AGPL-3.0</a>
          </dd>
        </div>
      </dl>
    </section>
  </div>
</template>

<style scoped>
.settings-panel {
  height: 100%;
  overflow: auto;
  padding: 14px;
  background: var(--theme-surface, #fff);
  color: var(--theme-text, #262626);
  font-size: 14px;
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.settings-section {
  display: grid;
  gap: 14px;
}

.settings-section header {
  padding-bottom: 8px;
  border-bottom: 1px solid var(--theme-border, #dedede);
}

.settings-section h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}

.setting-row {
  display: grid;
  grid-template-columns: minmax(92px, 0.65fr) minmax(190px, 1.35fr);
  gap: 16px;
  align-items: center;
}

.setting-row > label,
.setting-label {
  font-weight: 600;
}

.setting-hint {
  margin: -6px 0 0;
  color: var(--theme-text-muted);
  font-size: 12px;
  line-height: 1.6;
}

.setting-control {
  display: grid;
  grid-template-columns: minmax(96px, 1fr) auto;
  gap: 8px;
  align-items: center;
}

.setting-control--single {
  grid-template-columns: minmax(96px, 1fr);
}

.setting-check {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  font-size: 13px;
}

.setting-control select,
.setting-control button {
  min-height: 34px;
  font-size: inherit;
}

.setting-control button {
  white-space: nowrap;
}

.mode-segment {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  overflow: hidden;
  border: 1px solid #bdbdbd;
  border-radius: 4px;
}

.mode-segment button {
  min-width: 0;
  min-height: 34px;
  padding: 5px 10px;
  border: 0;
  border-right: 1px solid #d1d1d1;
  background: var(--theme-surface);
  color: var(--theme-text-secondary);
  font: inherit;
  cursor: pointer;
  white-space: nowrap;
}

.mode-segment button:last-child {
  border-right: 0;
}

.mode-segment button:hover {
  background: #f2f5f9;
}

.mode-segment button.active {
  background: #2f5f9f;
  color: #fff;
}

.settings-error {
  padding: 8px 10px;
  border-left: 3px solid #c43d32;
  background: #fff2f0;
  color: #8d241c;
}

.about-details {
  margin: 0;
  font-size: 13px;
}

.about-details > div {
  display: grid;
  grid-template-columns: 4.5em minmax(0, 1fr);
  gap: 0.75em;
  padding: 0.45em 0;
  border-bottom: 1px solid var(--theme-border, #e5e7eb);
}

.about-details > div:last-child {
  border-bottom: 0;
}

.about-details dt {
  font-weight: 600;
  color: var(--theme-text-muted, #687184);
}

.about-details dd {
  min-width: 0;
  margin: 0;
  overflow-wrap: anywhere;
}

.about-details a {
  color: var(--theme-accent, #2f5f9f);
}

@container (max-width: 420px) {
  .setting-row {
    grid-template-columns: 1fr;
    gap: 6px;
  }
}
</style>
