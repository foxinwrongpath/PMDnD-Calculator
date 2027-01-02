<script setup lang="ts">
defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()

const panelShortcuts = [
  { keys: ['Ctrl/⌘', '1'], label: '施法' },
  { keys: ['Ctrl/⌘', '2'], label: '检定与豁免' },
  { keys: ['Ctrl/⌘', '3'], label: '角色/先攻' },
  { keys: ['Ctrl/⌘', '4'], label: '角色/先攻' },
  { keys: ['Ctrl/⌘', '5'], label: '伤害详细编辑' },
  { keys: ['Ctrl/⌘', '6'], label: '战术地图' }
]

const globalShortcuts = [
  { keys: ['Ctrl/⌘', 'K'], label: '打开 / 关闭命令面板（搜索面板与角色）' },
  { keys: ['Ctrl/⌘', 'S'], label: '保存到文件' },
  { keys: ['F5'], label: '快速存档' },
  { keys: ['F9'], label: '快速读取' },
  { keys: ['Ctrl/⌘', 'Z'], label: '撤销（地图绘制）' },
  { keys: ['Ctrl/⌘', 'Shift', 'Z'], label: '重做（地图绘制）' },
  { keys: ['F1'], label: '打开 / 关闭快捷键帮助' },
  { keys: ['Esc'], label: '关闭弹窗' }
]

const mapShortcuts = [
  { keys: ['1', '…', '9'], label: '选择绘制工具：测距、箭头、矩形、线形、锥状、扇形、圆形、多边形、迷雾' },
  { keys: ['0'], label: '切换迷雾可见性' },
  { keys: ['Ctrl/⌘', '+ 拖动'], label: '左键拖动 Token 消耗移动力；临时反转半格对齐' },
  { keys: ['滚轮'], label: '缩放地图' },
  { keys: ['右键'], label: '打开图形、Token 或迷雾的上下文菜单' }
]
</script>

<template>
  <div v-if="open" class="shortcut-backdrop" @click.self="emit('close')">
    <section
      class="shortcut-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcut-dialog-title"
    >
      <header class="shortcut-header">
        <div>
          <h2 id="shortcut-dialog-title">快捷键帮助</h2>
          <p>Tab 键已恢复为正常的焦点切换，不再作为组合键前缀。</p>
        </div>
        <button type="button" class="shortcut-close" aria-label="关闭快捷键帮助" @click="emit('close')">
          ×
        </button>
      </header>

      <div class="shortcut-body">
        <section class="shortcut-section">
          <h3>打开面板</h3>
          <ul>
            <li v-for="item in panelShortcuts" :key="item.label">
              <span class="shortcut-label">{{ item.label }}</span>
              <span class="shortcut-keys">
                <template v-for="(key, index) in item.keys" :key="key">
                  <span v-if="index > 0" class="shortcut-plus">+</span>
                  <kbd>{{ key }}</kbd>
                </template>
              </span>
            </li>
          </ul>
        </section>

        <section class="shortcut-section">
          <h3>全局</h3>
          <ul>
            <li v-for="item in globalShortcuts" :key="item.label">
              <span class="shortcut-label">{{ item.label }}</span>
              <span class="shortcut-keys">
                <template v-for="(key, index) in item.keys" :key="key">
                  <span v-if="index > 0" class="shortcut-plus">+</span>
                  <kbd>{{ key }}</kbd>
                </template>
              </span>
            </li>
          </ul>
        </section>

        <section class="shortcut-section shortcut-section--wide">
          <h3>战术地图</h3>
          <ul>
            <li v-for="item in mapShortcuts" :key="item.label">
              <span class="shortcut-label">{{ item.label }}</span>
              <span class="shortcut-keys">
                <template v-for="(key, index) in item.keys" :key="key">
                  <span v-if="index > 0" class="shortcut-plus">+</span>
                  <kbd>{{ key }}</kbd>
                </template>
              </span>
            </li>
          </ul>
        </section>
      </div>

      <footer class="shortcut-footer">
        <span>提示：输入框聚焦时不会触发单键快捷键。</span>
        <button type="button" class="shortcut-confirm" @click="emit('close')">知道了</button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.shortcut-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1200;
  display: grid;
  padding: 24px;
  place-items: center;
  background: rgba(20, 26, 38, 0.42);
}

.shortcut-dialog {
  display: flex;
  width: min(100%, 720px);
  max-height: min(88vh, 720px);
  flex-direction: column;
  overflow: hidden;
  border: 1px solid #d9dde5;
  border-radius: 14px;
  background: var(--theme-surface);
  color: var(--theme-text);
  box-shadow: 0 18px 48px rgba(20, 26, 38, 0.28);
}

.shortcut-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 18px 20px 14px;
  border-bottom: 1px solid #e4e8ef;
}

.shortcut-header h2 {
  margin: 0;
  font-size: 17px;
  font-weight: 650;
}

.shortcut-header p {
  margin: 5px 0 0;
  color: var(--theme-text-muted);
  font-size: 12px;
  line-height: 1.5;
}

.shortcut-close {
  display: grid;
  width: 30px;
  height: 30px;
  flex: 0 0 30px;
  padding: 0;
  place-items: center;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #667085;
  font-size: 22px;
  line-height: 1;
  cursor: pointer;
}

.shortcut-close:hover {
  background: var(--theme-hover);
  color: var(--theme-text);
}

.shortcut-body {
  display: grid;
  flex: 1;
  min-height: 0;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 18px 24px;
  padding: 16px 20px;
  overflow-y: auto;
}

.shortcut-section--wide {
  grid-column: 1 / -1;
}

.shortcut-section h3 {
  margin: 0 0 8px;
  color: #4d408b;
  font-size: 13px;
  font-weight: 700;
}

.shortcut-section ul {
  display: grid;
  gap: 7px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.shortcut-section li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 13px;
  line-height: 1.4;
}

.shortcut-label {
  min-width: 0;
}

.shortcut-keys {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}

.shortcut-plus {
  color: #8a91a0;
  font-size: 11px;
}

kbd {
  padding: 2px 7px;
  border: 1px solid #cfd5df;
  border-bottom-width: 2px;
  border-radius: 5px;
  background: #f6f7fa;
  color: #3b4354;
  font-family: inherit;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.5;
}

.shortcut-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 20px;
  border-top: 1px solid #e4e8ef;
  background: var(--theme-surface-soft);
  color: var(--theme-text-muted);
  font-size: 12px;
}

.shortcut-confirm {
  flex: 0 0 auto;
  padding: 7px 16px;
  border: 0;
  border-radius: 8px;
  background: #54459b;
  color: #ffffff;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

.shortcut-confirm:hover {
  background: #463882;
}

@media (max-width: 620px) {
  .shortcut-body {
    grid-template-columns: 1fr;
  }
}
</style>
