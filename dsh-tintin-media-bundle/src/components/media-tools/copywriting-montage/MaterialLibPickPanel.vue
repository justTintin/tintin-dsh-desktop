<script setup lang="ts">
// ═══════════════════════════════════════════════════════════════
// MaterialLibPickPanel.vue — 单镜「素材库」手动取用面板（客户端镜头级素材检索接入·自动绑定 §D）。
// 分镜在线搜索弹窗右侧新增「素材库」tab，两种检索：
//   · 语义镜头检索（默认）：按该镜画面描述走 /material/search/shots 向量匹配，命中带
//     start_s/end_s → 写 stock 轨后弹窗按裁切范围播放；
//   · 关键词检索：/material/list 文本匹配 + 分页，命中整条素材（无裁切范围）。
// 单选（口径同在线），确认 emit('add', LibPick)——宿主 bindStockShotSlot 写该镜 stock 轨。
// HTTP 全在数据层（fetchMaterialShots/fetchMaterialGrid），取用归一经 materialLibPickLogic 纯逻辑；
// buildMedia*Url/buildShotThumbUrl 为纯 URL 组装辅助（同 Step2Panel 素材库 tab 既有先例）。
// 样式自带（工具类 scoped，同 OnlineStockPanel 拆出教训——嵌弹窗裸 HTML 报障）。
// ═══════════════════════════════════════════════════════════════
import { computed, onMounted, ref } from 'vue'
import TButton from '@/components/common/TButton.vue'
import { fetchMaterialGrid, fetchMaterialShots, type PickerItem } from '@/composables/useWorkbenchPickers'
import type { MaterialShotEntry } from '@/composables/materialLibraryLogic'
import { libMid, libName, libSub } from '@/composables/copywritingMontageStep1SplitLogic'
import { buildMediaServeUrl, buildMediaThumbUrl, buildShotThumbUrl } from '@/composables/workbenchChatContext'
import { shotEntryToPick, gridItemToPick, type LibPick } from '@/composables/materialLibPickLogic'
import { formatRangeLabel } from '@/composables/shotRangePlayback'
import { errText } from '@/composables/copywritingMontage/context'
import { clientError } from '@/utils/clientLog'

const props = withDefaults(defineProps<{ initialQuery?: string; mediaType?: string }>(), { initialQuery: '', mediaType: 'video' })
const emit = defineEmits<{ (e: 'add', pick: LibPick): void }>()

const PAGE_SIZE = 60
type Mode = 'semantic' | 'keyword'
const mode = ref<Mode>('semantic')
const serverUrl = ref('')
const kw = ref('')
const rows = ref<LibRow[]>([])
const total = ref(-1)
const page = ref(1)
const loading = ref(false)
const error = ref('')
const selected = ref<LibRow | null>(null)
const thumbFailed = ref<Record<string, boolean>>({})

interface LibRow { key: string; previewUrl: string; thumb: string; name: string; sub: string; pick: LibPick | null; hasRange: boolean }

async function ensureServerUrl(): Promise<void> {
  if (serverUrl.value) return
  try { serverUrl.value = String((await (window as any).tintin?.env?.serverPing?.())?.url || '') } catch (_) { /* 离线降级：无缩略图 */ }
}
const isSemantic = computed(() => mode.value === 'semantic')
const hasMore = computed(() => !isSemantic.value && (total.value < 0 ? rows.value.length >= PAGE_SIZE : page.value * PAGE_SIZE < total.value))

function toRowFromEntry(e: MaterialShotEntry): LibRow {
  const pick = shotEntryToPick(e)
  const thumb = buildShotThumbUrl(serverUrl.value, e.shotId) || buildMediaThumbUrl(serverUrl.value, e.parentId)
  const rangeLabel = formatRangeLabel(e.startS, e.endS)
  return {
    key: e.key, previewUrl: buildMediaServeUrl(serverUrl.value, e.parentId), thumb,
    name: e.filename || `素材 ${e.parentId}`, sub: rangeLabel ? `裁切 ${rangeLabel}` : (e.reason || ''),
    pick, hasRange: pick?.startS != null,
  }
}
function toRowFromGrid(it: PickerItem, i: number): LibRow {
  const pick = gridItemToPick(it)
  const mid = libMid(it)
  const rangeLabel = formatRangeLabel((it as Record<string, unknown>).start_s, (it as Record<string, unknown>).end_s)
  return {
    key: `g-${mid}-${i}`, previewUrl: mid ? buildMediaServeUrl(serverUrl.value, mid) : '', thumb: mid ? buildMediaThumbUrl(serverUrl.value, mid) : '',
    name: libName(it), sub: libSub(it) || rangeLabel, pick, hasRange: pick?.startS != null,
  }
}

async function run(p = 1): Promise<void> {
  await ensureServerUrl()
  loading.value = true
  error.value = ''
  selected.value = null
  page.value = Math.max(1, p)
  try {
    if (isSemantic.value) {
      const q = kw.value.trim()
      const entries = q ? await fetchMaterialShots({ query: q, topK: 30 }) : []
      rows.value = entries.map(toRowFromEntry)
      total.value = -1
    } else {
      const res = await fetchMaterialGrid({ search: kw.value, mediaType: props.mediaType, page: page.value, size: PAGE_SIZE })
      rows.value = res.items.map((it, i) => toRowFromGrid(it, i))
      total.value = res.total
    }
  } catch (e) {
    error.value = errText(e)
    rows.value = []
    clientError('copywriting-montage', '素材库检索失败', errText(e))
  } finally {
    loading.value = false
  }
}
function switchMode(m: Mode): void {
  if (mode.value === m) return
  mode.value = m
  void run(1)
}
function pick(r: LibRow): void { selected.value = r }
function add(): void { if (selected.value?.pick) emit('add', selected.value.pick) }

onMounted(() => { if (props.initialQuery) kw.value = props.initialQuery; void run(1) })
</script>

<template>
  <div class="material-lib-pick">
    <div class="ostock-cols">
      <div class="ostock-left">
        <div class="row osearch-row">
          <div class="mlp-mode">
            <button type="button" class="mlp-mode-btn" :class="{ on: isSemantic }" title="按画面描述做语义镜头检索（命中带裁切范围）" @click="switchMode('semantic')">语义匹配</button>
            <button type="button" class="mlp-mode-btn" :class="{ on: !isSemantic }" title="按关键词在素材库文本检索（整条素材）" @click="switchMode('keyword')">关键词</button>
          </div>
          <input v-model="kw" class="input grow" :placeholder="isSemantic ? '按画面描述语义检索镜头…' : '搜索素材库（关键词）…'" @keydown.enter="run(1)" />
          <TButton label="搜索" size="small" :loading="loading" @click="run(1)" />
        </div>
        <div class="lib-grid-wrap">
          <div v-if="loading" class="muted lib-state">检索中…</div>
          <div v-else-if="error" class="error-msg lib-state">{{ error }}</div>
          <div v-else-if="!kw.trim()" class="muted lib-state">输入描述或关键词后检索。</div>
          <div v-else-if="!rows.length" class="muted lib-state">素材库暂无匹配素材，换个描述/关键词试试。</div>
          <div v-else class="lib-grid">
            <button v-for="r in rows" :key="r.key" type="button"
              class="lib-card" :class="{ checked: selected && selected.key === r.key }"
              :title="`${r.name} · 点击选中并预览`" @click="pick(r)">
              <img v-if="r.thumb && !thumbFailed[r.key]" class="lib-thumb" :src="r.thumb" loading="lazy" alt="" @error="thumbFailed[r.key] = true" />
              <span v-else class="lib-thumb lib-thumb--ph">素材</span>
              <span class="lib-check" :class="{ on: !!selected && selected.key === r.key }">✓</span>
              <span v-if="r.hasRange" class="lib-range">{{ r.sub }}</span>
              <span class="lib-name">{{ r.name }}</span>
              <span v-if="!r.hasRange" class="lib-sub">{{ r.sub }}</span>
            </button>
          </div>
        </div>
      </div>
      <!-- 预览栏（点击结果即在右侧播放；带裁切范围项标注） -->
      <div class="ostock-preview">
        <template v-if="selected">
          <video class="ostock-pv-media" :src="selected.previewUrl" controls autoplay muted loop></video>
          <div class="ostock-pv-meta">{{ selected.name }}<template v-if="selected.hasRange"> · {{ selected.sub }}</template></div>
        </template>
        <div v-else class="ostock-pv-empty">
          <svg class="ostock-pv-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="5" width="18" height="14" rx="2" />
            <path d="M4 17l4.5-3.5 3.5 2.5 3-2 5 3" />
          </svg>
          <span>点击左侧素材预览并选中</span>
        </div>
      </div>
    </div>
    <div class="row between">
      <span class="muted">已选 {{ selected ? 1 : 0 }} 项（单选）<template v-if="isSemantic"> · 语义镜头检索</template></span>
      <div class="row">
        <TButton v-if="!isSemantic" label="上一页" variant="secondary" size="small" :disabled="page <= 1 || loading" @click="run(page - 1)" />
        <TButton v-if="!isSemantic" label="下一页" variant="secondary" size="small" :disabled="!hasMore || loading" @click="run(page + 1)" />
        <TButton :label="`确认并绑定到此分镜（${selected ? 1 : 0}）`" :disabled="!selected || !selected.pick" @click="add" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.material-lib-pick { display: flex; flex-direction: column; gap: 10px; height: 100%; min-height: 0; }
.ostock-cols { display: flex; gap: 12px; flex: 1 1 auto; min-height: 220px; }
.ostock-left { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 8px; min-height: 0; }
.material-lib-pick .lib-grid-wrap { flex: 1 1 auto; min-height: 160px; overflow-y: auto; overscroll-behavior: contain; }
.ostock-preview { flex: 0 0 600px; display: flex; flex-direction: column; gap: 6px; align-items: stretch; justify-content: center;
  background: #101010; border-radius: var(--radius-md); padding: 10px; min-height: 0; }
.ostock-pv-media { width: 100%; max-height: 430px; object-fit: contain; background: #000; border-radius: var(--radius-sm); }
.ostock-pv-meta { font-size: 12px; color: var(--foreground); text-align: center; }
.ostock-pv-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; color: var(--muted-foreground); height: 100%; }
.ostock-pv-icon { width: 34px; height: 34px; opacity: 0.5; }
.ostock-pv-empty span { font-size: 12px; }
.row { display: flex; align-items: center; gap: var(--space-3, 12px); flex-wrap: wrap; }
.row.between { justify-content: space-between; }
.input.grow { flex: 1 1 auto; min-width: 0; }
.mlp-mode { display: flex; gap: 4px; flex: none; }
.mlp-mode-btn { padding: 3px 10px; font-size: 12px; border: 1px solid var(--border); border-radius: 999px;
  background: transparent; color: var(--muted-foreground); cursor: pointer; }
.mlp-mode-btn.on { background: var(--primary); border-color: var(--primary); color: var(--primary-foreground); }
.lib-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; align-content: start; }
.lib-card {
  position: relative; display: flex; flex-direction: column; gap: 3px;
  padding: 6px; border: 1px solid var(--border); border-radius: var(--radius-md);
  background: var(--surface-container); text-align: left; cursor: pointer;
  transition: border-color var(--duration-fast), background var(--duration-fast);
}
.lib-card:hover { border-color: var(--primary); }
.lib-card.checked { border-color: var(--primary); background: var(--surface-container-high); }
.lib-check {
  position: absolute; top: 5px; right: 5px; width: 18px; height: 18px;
  display: flex; align-items: center; justify-content: center;
  border: 1px solid var(--border); border-radius: var(--radius-sm);
  background: rgba(255, 255, 255, 0.92); color: transparent; font-size: 11px; font-weight: 700;
}
.lib-check.on { background: var(--primary); border-color: var(--primary); color: var(--primary-foreground); }
.lib-thumb { width: 100%; aspect-ratio: 16 / 10; object-fit: cover; border-radius: var(--radius-sm); background: var(--surface-container-high); }
.lib-thumb--ph { display: flex; align-items: center; justify-content: center; font-size: 12px; color: var(--muted-foreground); }
.lib-name { font-size: 12px; color: var(--foreground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lib-sub { font-size: 11px; color: var(--muted-foreground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lib-range { position: absolute; left: 5px; bottom: 26px; padding: 1px 5px; border-radius: 999px; font-size: 10px;
  color: #fff; background: rgba(0, 0, 0, 0.62); border: 1px solid rgba(255, 255, 255, 0.22); }
.lib-state { padding: var(--space-5, 24px) var(--space-3, 12px); text-align: center; }
.muted { color: var(--muted-foreground); font-size: 12px; }
.error-msg { color: var(--danger, #e5484d); font-size: 12px; }
</style>
