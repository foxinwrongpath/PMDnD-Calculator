<script setup lang="ts">
import { computed, ref } from 'vue'
import Creatures from '@renderer/model/Creature'
import { autoMemory, type PendingEffectRecord } from '@renderer/model/GlobalMemory'
import {
  addManualPendingNote,
  cancelPendingEffect,
  extendPendingEffect,
  triggerPendingEffectNow,
  updatePendingEffect
} from '@renderer/automation/triggers'
import { showToast } from '@renderer/toast'
import { FACTION_COLOR } from '@renderer/composables/initiativeHelpers'

const stateFilter = ref<'all' | 'ready' | 'waiting' | 'expired'>('all')

const showCreate = ref(false)
const newLabel = ref('')
const newDesc = ref('')
const newCaster = ref('')
const newTargets = ref<string[]>([])
const newRemaining = ref(10)
const newUnit = ref<'round' | 'turn'>('round')
const newKind = ref<'note' | 'once'>('note')

const editingId = ref<string | null>(null)
const editLabel = ref('')
const editDesc = ref('')
const editCaster = ref('')
const editTargets = ref<string[]>([])
const editRemaining = ref(1)
const editUnit = ref<'round' | 'turn'>('round')
const editKind = ref<'countdown' | 'once' | 'note'>('note')
const editConfirmMode = ref<'ask' | 'auto'>('ask')
const editState = ref<'waiting' | 'ready' | 'expired'>('waiting')

const creatureName = (code: string): string =>
  Creatures.value.find((c) => c.code() == code)?.name() ?? code

const creatureColor = (code: string): string => {
  const f = Creatures.value.find((c) => c.code() == code)?.faction
  return f ? (FACTION_COLOR[f] ?? '#94a3b8') : '#94a3b8'
}

const isSoonExpiring = (rec: PendingEffectRecord): boolean =>
  (rec.state ?? 'waiting') == 'waiting' && (rec.remaining ?? 0) <= 1

const stateOrder: Record<string, number> = { ready: 0, waiting: 1, expired: 2 }

const cards = computed<PendingEffectRecord[]>(() => {
  const list = [...(autoMemory.value.pendingEffects ?? [])]
  return list.sort((a, b) => {
    const sa = stateOrder[a.state ?? 'waiting'] ?? 1
    const sb = stateOrder[b.state ?? 'waiting'] ?? 1
    if (sa != sb) return sa - sb
    return (a.remaining ?? 0) - (b.remaining ?? 0)
  })
})

const readyCount = computed(() => cards.value.filter((c) => c.state == 'ready').length)
const waitingCount = computed(() => cards.value.filter((c) => (c.state ?? 'waiting') == 'waiting').length)
const expiredCount = computed(() => cards.value.filter((c) => c.state == 'expired').length)

const filteredCards = computed<PendingEffectRecord[]>(() => {
  if (stateFilter.value == 'all') return cards.value
  return cards.value.filter((c) => (c.state ?? 'waiting') == stateFilter.value)
})

function clearExpiredCards(): void {
  const expired = cards.value.filter((c) => c.state == 'expired')
  if (expired.length == 0) return
  for (const rec of expired) {
    if (editingId.value == rec.id) editingId.value = null
    cancelPendingEffect(rec.id)
  }
  if (stateFilter.value == 'expired') stateFilter.value = 'all'
  showToast(`已清空 ${expired.length} 条已过期卡片`, 'info')
}

function hasProgram(rec: PendingEffectRecord): boolean {
  return Boolean(rec.program && (rec.fnName || rec.code))
}

function isExecutable(rec: PendingEffectRecord): boolean {
  return rec.kind != 'note' && hasProgram(rec)
}

function badgeText(rec: PendingEffectRecord): string {
  if (rec.state == 'ready') return '待确认'
  if (rec.state == 'expired') return '已过期'
  const unit = rec.unit == 'turn' ? '回合' : '轮'
  if (rec.kind == 'note') return `提醒 · ${rec.remaining}${unit}`
  if (rec.kind == 'once') return `一次性 · ${rec.remaining}${unit}`
  return `${rec.remaining}${unit}后`
}

function openEdit(rec: PendingEffectRecord): void {
  if (editingId.value == rec.id) {
    editingId.value = null
    return
  }
  editingId.value = rec.id
  editLabel.value = rec.label
  editDesc.value = rec.description ?? ''
  editCaster.value = rec.casterCode
  editTargets.value = [...(rec.targetCodes ?? [])]
  editRemaining.value = rec.remaining ?? 0
  editUnit.value = rec.unit == 'turn' ? 'turn' : 'round'
  editKind.value = rec.kind ?? (hasProgram(rec) ? 'countdown' : 'note')
  editConfirmMode.value = rec.confirmMode == 'auto' ? 'auto' : 'ask'
  editState.value = rec.state ?? 'waiting'
}

function closeEdit(): void {
  editingId.value = null
}

function toggleEditTarget(code: string): void {
  const idx = editTargets.value.indexOf(code)
  if (idx >= 0) editTargets.value.splice(idx, 1)
  else editTargets.value.push(code)
}

function saveEdit(rec: PendingEffectRecord): void {
  if (!editLabel.value.trim()) {
    showToast('标题不能为空', 'error')
    return
  }
  const res = updatePendingEffect(rec.id, {
    label: editLabel.value,
    description: editDesc.value,
    casterCode: editCaster.value,
    targetCodes: editTargets.value,
    remaining: editRemaining.value,
    unit: editUnit.value,
    kind: editKind.value,
    confirmMode: editConfirmMode.value,
    state: editState.value
  })
  if (res.ok) {
    editingId.value = null
    showToast(`已保存「${editLabel.value.trim()}」`, 'success')
  } else {
    showToast('保存失败：卡片已不存在', 'error')
  }
}

function applyCard(rec: PendingEffectRecord): void {
  const res = triggerPendingEffectNow(rec.id)
  if (editingId.value == rec.id) editingId.value = null
  if (res.errors.length > 0) showToast(`执行失败：${res.errors.join('；')}`, 'error')
  else showToast(`已应用「${rec.label}」（可 Ctrl/⌘+Z 撤销）`, 'success')
}

function extendCard(rec: PendingEffectRecord): void {
  const res = extendPendingEffect(rec.id, 1)
  if (editingId.value == rec.id && res.remaining !== undefined) {
    editRemaining.value = res.remaining
    if (res.remaining > 0 && (editState.value == 'ready' || editState.value == 'expired')) {
      editState.value = 'waiting'
    }
  }
  showToast(`已将「${rec.label}」延长 1 ${rec.unit == 'turn' ? '回合' : '轮'}`, 'info')
}

function removeCard(rec: PendingEffectRecord): void {
  if (editingId.value == rec.id) editingId.value = null
  const res = cancelPendingEffect(rec.id)
  if (res.ok) showToast(`已移除「${rec.label}」`, 'info')
}

function openCreate(): void {
  showCreate.value = !showCreate.value
  if (showCreate.value && !newCaster.value) {
    newCaster.value = Creatures.value[0]?.code() ?? ''
  }
}

function toggleTarget(code: string): void {
  const idx = newTargets.value.indexOf(code)
  if (idx >= 0) newTargets.value.splice(idx, 1)
  else newTargets.value.push(code)
}

function submitCreate(): void {
  if (!newLabel.value.trim()) {
    showToast('请填写标题', 'error')
    return
  }
  addManualPendingNote({
    label: newLabel.value,
    description: newDesc.value,
    casterCode: newCaster.value || (Creatures.value[0]?.code() ?? ''),
    targetCodes: [...newTargets.value],
    remaining: newRemaining.value,
    unit: newUnit.value,
    kind: newKind.value
  })
  newLabel.value = ''
  newDesc.value = ''
  newTargets.value = []
  showCreate.value = false
  showToast('已添加后续效果卡片', 'success')
}
</script>

<template>
  <div class="pending-panel panel-page">
    <header class="pp-head">
      <div class="pp-title-wrap">
        <h2 class="pp-title">后续效果 / 计时板</h2>
        <div class="pp-filters">
          <button
            type="button"
            class="pp-filter-btn"
            :class="{ active: stateFilter == 'all' }"
            @click="stateFilter = 'all'"
          >
            全部 {{ cards.length }}
          </button>
          <button
            type="button"
            class="pp-filter-btn pp-filter-btn--ready"
            :class="{ active: stateFilter == 'ready' }"
            @click="stateFilter = 'ready'"
          >
            待确认 {{ readyCount }}
          </button>
          <button
            type="button"
            class="pp-filter-btn"
            :class="{ active: stateFilter == 'waiting' }"
            @click="stateFilter = 'waiting'"
          >
            等待中 {{ waitingCount }}
          </button>
          <button
            type="button"
            class="pp-filter-btn pp-filter-btn--expired"
            :class="{ active: stateFilter == 'expired' }"
            @click="stateFilter = 'expired'"
          >
            已过期 {{ expiredCount }}
          </button>
        </div>
      </div>
      <div class="pp-head-actions">
        <button
          v-if="expiredCount > 0"
          type="button"
          class="pp-btn pp-btn-danger"
          title="移除全部已过期卡片"
          @click="clearExpiredCards"
        >
          清空已过期
        </button>
        <button type="button" class="pp-btn pp-btn-primary" @click="openCreate">
          {{ showCreate ? '收起' : '+ 新建提醒' }}
        </button>
      </div>
    </header>

    <section v-if="showCreate" class="pp-create">
      <div class="pp-row">
        <input v-model="newLabel" class="pp-input pp-grow" placeholder="标题，如：龙之舞·首次暴击 +5" />
        <select v-model="newKind" class="pp-select">
          <option value="note">人工提醒</option>
          <option value="once">一次性效果</option>
        </select>
      </div>
      <textarea
        v-model="newDesc"
        class="pp-textarea"
        rows="2"
        placeholder="说明（可选）：给 DM/PL 看的触发条件或效果"
      ></textarea>
      <div class="pp-row pp-wrap">
        <label class="pp-inline">
          来源
          <select v-model="newCaster" class="pp-select">
            <option v-for="c in Creatures" :key="c.code()" :value="c.code()">
              {{ c.name() }}
            </option>
          </select>
        </label>
        <label class="pp-inline">
          有效期
          <input v-model.number="newRemaining" type="number" min="1" class="pp-input pp-num" />
        </label>
        <select v-model="newUnit" class="pp-select">
          <option value="round">轮</option>
          <option value="turn">来源回合</option>
        </select>
      </div>
      <div v-if="Creatures.length > 0" class="pp-targets">
        <span class="pp-sub">目标（可选）：</span>
        <button
          v-for="c in Creatures"
          :key="c.code()"
          type="button"
          class="pp-chip"
          :class="{ active: newTargets.includes(c.code()) }"
          @click="toggleTarget(c.code())"
        >
          {{ c.name() }}
        </button>
      </div>
      <div class="pp-row">
        <button type="button" class="pp-btn pp-btn-primary" @click="submitCreate">添加卡片</button>
        <button type="button" class="pp-btn" @click="showCreate = false">取消</button>
      </div>
    </section>

    <p v-if="cards.length == 0" class="pp-empty">
      当前没有待生效的延迟效果或提醒卡片。自动招式调用 <code>delay()</code> / <code>remind()</code> 或点击右上角「+ 新建提醒」后会显示在这里。
    </p>

    <ul v-else class="pp-list">
      <li
        v-for="rec in filteredCards"
        :key="rec.id"
        class="pp-card"
        :class="[
          'pp-card--' + (rec.state ?? 'waiting'),
          {
            'pp-card--expanded': editingId == rec.id,
            'pp-card--soon': isSoonExpiring(rec)
          }
        ]"
        @click="openEdit(rec)"
      >
        <div class="pp-card-head">
          <span class="pp-badge" :class="'pp-badge--' + (rec.state ?? 'waiting')">
            {{ badgeText(rec) }}
          </span>
          <span v-if="isSoonExpiring(rec)" class="pp-soon-tag">即将到期</span>
          <span v-if="rec.confirmMode == 'ask' && isExecutable(rec)" class="pp-sub">DM确认</span>
          <span class="pp-edit-hint">{{ editingId == rec.id ? '▾ 收起' : '设置' }}</span>
        </div>

        <strong class="pp-card-title">{{ rec.label }}</strong>

        <div v-if="editingId != rec.id" class="pp-card-meta">
          <span class="pp-meta-text">
            <span class="pp-faction-dot" :style="{ backgroundColor: creatureColor(rec.casterCode) }" />
            {{ creatureName(rec.casterCode) }}
            <template v-if="rec.targetCodes.length > 0">
              →
              <template v-for="(tc, tidx) in rec.targetCodes" :key="tc">
                <span v-if="tidx > 0">、</span>
                <span class="pp-faction-dot" :style="{ backgroundColor: creatureColor(tc) }" />
                {{ creatureName(tc) }}
              </template>
            </template>
          </span>
        </div>
        <p v-if="editingId != rec.id && rec.description" class="pp-card-desc">
          {{ rec.description }}
        </p>

        <div v-if="editingId == rec.id" class="pp-editor" @click.stop>
          <div class="pp-row pp-wrap">
            <input v-model="editLabel" class="pp-input pp-grow" placeholder="标题" />
            <select v-model="editKind" class="pp-select">
              <option value="note">人工提醒</option>
              <option value="once">一次性效果</option>
              <option v-if="hasProgram(rec)" value="countdown">延迟触发</option>
            </select>
            <select v-model="editState" class="pp-select">
              <option value="waiting">等待中</option>
              <option value="ready">待确认</option>
              <option value="expired">已过期</option>
            </select>
          </div>
          <textarea
            v-model="editDesc"
            class="pp-textarea"
            rows="2"
            placeholder="说明（可选）：触发条件、效果备注等"
          ></textarea>
          <div class="pp-row pp-wrap">
            <label class="pp-inline">
              来源
              <select v-model="editCaster" class="pp-select">
                <option v-for="c in Creatures" :key="c.code()" :value="c.code()">
                  {{ c.name() }}
                </option>
              </select>
            </label>
            <label class="pp-inline">
              剩余
              <input v-model.number="editRemaining" type="number" min="0" class="pp-input pp-num" />
            </label>
            <select v-model="editUnit" class="pp-select">
              <option value="round">轮</option>
              <option value="turn">来源回合</option>
            </select>
            <select
              v-if="hasProgram(rec) && editKind == 'countdown'"
              v-model="editConfirmMode"
              class="pp-select"
            >
              <option value="ask">到期需 DM 确认</option>
              <option value="auto">到期自动执行</option>
            </select>
          </div>
          <div v-if="Creatures.length > 0" class="pp-targets">
            <span class="pp-sub">目标：</span>
            <button
              v-for="c in Creatures"
              :key="c.code()"
              type="button"
              class="pp-chip"
              :class="{ active: editTargets.includes(c.code()) }"
              @click="toggleEditTarget(c.code())"
            >
              {{ c.name() }}
            </button>
          </div>
          <div class="pp-row pp-wrap">
            <button type="button" class="pp-btn pp-btn-primary" @click="saveEdit(rec)">
              保存设置
            </button>
            <button type="button" class="pp-btn" @click="closeEdit">取消</button>
          </div>
        </div>

        <div class="pp-card-actions" @click.stop>
          <button
            v-if="isExecutable(rec)"
            type="button"
            class="pp-btn pp-btn-primary pp-btn-sm"
            @click="applyCard(rec)"
          >
            ✓ 应用
          </button>
          <button type="button" class="pp-btn pp-btn-sm" @click="extendCard(rec)">
            +1{{ rec.unit == 'turn' ? '回合' : '轮' }}
          </button>
          <button
            v-if="rec.kind == 'note'"
            type="button"
            class="pp-btn pp-btn-primary pp-btn-sm"
            @click="removeCard(rec)"
          >
            ✓ 已处理
          </button>
          <button
            v-else
            type="button"
            class="pp-btn pp-btn-danger pp-btn-sm"
            @click="removeCard(rec)"
          >
            ✕
          </button>
        </div>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.pending-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: 13px;
}

.pp-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}

.pp-title-wrap {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.pp-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}

.pp-counts {
  display: inline-flex;
  gap: 5px;
}

.pp-pill {
  font-size: 11px;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--theme-bg-muted, #eceef2);
  color: var(--theme-text-muted, #687184);
}

.pp-pill--ready {
  background: var(--theme-warning-bg, #fff3cd);
  color: var(--theme-warning-text, #9c5700);
  font-weight: 600;
}

.pp-pill--expired {
  background: var(--theme-error-bg, #fdecec);
  color: var(--theme-error-text, #a12020);
}

.pp-create {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border: 1px solid var(--theme-border, #d9dde5);
  border-radius: 8px;
  background: var(--theme-bg-soft, #f5f6f8);
}

.pp-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.pp-wrap {
  flex-wrap: wrap;
}

.pp-grow {
  flex: 1 1 160px;
  min-width: 0;
}

.pp-inline {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
}

.pp-input,
.pp-select,
.pp-textarea {
  border: 1px solid var(--theme-border, #d9dde5);
  border-radius: 6px;
  padding: 4px 8px;
  background: var(--theme-surface, #fff);
  color: var(--theme-text, #242936);
  font: inherit;
  font-size: 12px;
}

.pp-num {
  width: 60px;
}

.pp-targets {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
}

.pp-chip {
  border: 1px solid var(--theme-border, #d9dde5);
  background: var(--theme-surface, #fff);
  color: var(--theme-text, #242936);
  border-radius: 999px;
  padding: 2px 9px;
  font-size: 11px;
  cursor: pointer;
}

.pp-chip.active {
  border-color: var(--theme-accent, #6652be);
  background: var(--theme-accent-soft, #e8e5f6);
  color: var(--theme-accent, #6652be);
}

.pp-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
  gap: 8px;
  align-items: start;
}

.pp-card {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 9px 10px;
  border: 1px solid var(--theme-border, #d9dde5);
  border-radius: 8px;
  background: var(--theme-bg-soft, #f5f6f8);
  cursor: pointer;
  min-width: 0;
  transition: border-color 0.15s ease, box-shadow 0.15s ease, background 0.15s ease;
}

.pp-card:hover {
  border-color: var(--theme-accent, #6652be);
}

.pp-card--expanded {
  grid-column: 1 / -1;
  border-color: var(--theme-accent, #6652be);
  box-shadow: 0 0 0 1px var(--theme-accent, #6652be);
  background: var(--theme-surface, #fff);
  cursor: default;
}

.pp-card--ready {
  border-color: var(--theme-warning-text, #c26d00);
  box-shadow: 0 0 0 1px var(--theme-warning-text, #c26d00);
}

.pp-card--expired {
  opacity: 0.78;
}

.pp-card-head {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}

.pp-edit-hint {
  margin-left: auto;
  font-size: 11px;
  color: var(--theme-text-muted, #687184);
  flex-shrink: 0;
}

.pp-card-title {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pp-card--expanded .pp-card-title {
  white-space: normal;
}

.pp-badge {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--theme-accent-soft, #e8e5f6);
  color: var(--theme-accent, #6652be);
  white-space: nowrap;
}

.pp-badge--ready {
  background: var(--theme-warning-bg, #fff3cd);
  color: var(--theme-warning-text, #9c5700);
  font-weight: 600;
}

.pp-badge--expired {
  background: var(--theme-error-bg, #fdecec);
  color: var(--theme-error-text, #a12020);
}

.pp-card-meta,
.pp-sub {
  font-size: 11px;
  color: var(--theme-text-muted, #687184);
}

.pp-meta-text {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pp-card-desc {
  margin: 0;
  font-size: 12px;
  line-height: 1.4;
  color: var(--theme-text, #242936);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.pp-editor {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 6px;
  border-top: 1px dashed var(--theme-border, #d9dde5);
}

.pp-card-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 2px;
}

.pp-btn {
  border: 1px solid var(--theme-border, #d9dde5);
  border-radius: 6px;
  padding: 3px 10px;
  background: var(--theme-surface, #fff);
  color: var(--theme-text, #242936);
  font-size: 12px;
  cursor: pointer;
}

.pp-btn-sm {
  padding: 2px 7px;
  font-size: 11px;
}

.pp-btn:hover {
  background: var(--theme-hover, #eef0f5);
}

.pp-btn-primary {
  border-color: var(--theme-accent, #6652be);
  background: var(--theme-accent, #6652be);
  color: #fff;
}

.pp-btn-primary:hover {
  filter: brightness(1.08);
  background: var(--theme-accent, #6652be);
}

.pp-btn-danger:hover {
  color: var(--theme-error-text, #d33);
}

.pp-empty {
  margin: 0;
  padding: 12px;
  border: 1px dashed var(--theme-border, #d9dde5);
  border-radius: 8px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--theme-text-muted, #687184);
}

.pp-head-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.pp-filters {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}

.pp-filter-btn {
  padding: 2px 8px;
  border: 1px solid var(--theme-border, #d9dde5);
  border-radius: 999px;
  background: var(--theme-surface, #ffffff);
  color: var(--theme-text-muted, #687184);
  font-size: 11.5px;
  cursor: pointer;
}

.pp-filter-btn.active {
  border-color: var(--theme-accent, #6652be);
  background: var(--theme-accent-soft, #e8e5f6);
  color: var(--theme-accent, #6652be);
  font-weight: 600;
}

.pp-filter-btn--ready.active {
  border-color: #d97706;
  background: var(--theme-warning-bg);
  color: #92400e;
}

.pp-filter-btn--expired.active {
  border-color: #dc2626;
  background: var(--theme-error-bg);
  color: #991b1b;
}

.pp-card--soon {
  border-color: rgba(217, 119, 6, 0.65) !important;
}

.pp-soon-tag {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--theme-warning-bg);
  color: #92400e;
  font-size: 10.5px;
  font-weight: 600;
}

.pp-faction-dot {
  display: inline-block;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  margin-right: 3px;
  vertical-align: middle;
}
</style>
