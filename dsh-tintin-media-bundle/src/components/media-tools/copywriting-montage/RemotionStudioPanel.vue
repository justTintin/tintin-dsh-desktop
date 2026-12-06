<script setup lang="ts">
// RemotionStudioPanel.vue — Remotion 动效编辑器（2026-12-04 用户裁决：占位瓦片点击
// 进入，整屏弹窗）。左=场景推荐 + 模板列表（服务端 /mg/templates，推荐按分镜提取的
// 场景标签排序）；右=参数表单（模板 params schema + 从分镜提取的默认文案）+
// 单帧预览（/mg/preview 秒回 PNG）+ 生成（/mg/generate → 轮询 /mg/status → output_url
// 上抛宿主写 slots.remotion）。渲染在服务端，本面板零本地渲染依赖。
import { computed, onMounted, ref } from 'vue'
import { getTintin } from '@/composables/useSettingsConfig'
import { API_PATHS } from '@/types/server-api'
import { extractTaskObj, mapTaskStatus } from '@/composables/copywritingMontageCommonLogic'
import { errText } from '@/composables/copywritingMontage/context'
import {
  sceneHintsOf, matchTemplates, defaultParamsOf, defaultRequestOf,
  REMOTION_SCENE_HINTS, type RemotionTemplate,
} from '@/composables/remotionStudioLogic'
import { clientError } from '@/utils/clientLog'

const props = defineProps<{
  /** 画面描述（场景提取 + 默认标题） */
  visual?: string
  /** 旁白原文（默认 text） */
  audio?: string
  shotType?: string
  /** 镜标时长（秒）→ 生成 duration */
  durationSec?: number
  /** tab.layout（'vertical'|'horizontal'）→ 服务端 ratio */
  layout?: string
  /** 中文结构化提示词（场景提取文本源之一） */
  promptZh?: string
  /** 已绑定的动效产物（回显 + 防重复生成提示） */
  boundUrl?: string
}>()

const emit = defineEmits<{
  (e: 'bind', payload: { url: string; templateId: string; taskId: string; durSec: number }): void
}>()

const TAG = 'copywriting-montage'
const POLL_MS = 3_000
const GEN_BUDGET_MS = 300_000

// ── 场景提取（零 LLM，纯逻辑层） ──
const hintKeys = computed(() => sceneHintsOf({ audio: props.audio, visual: props.visual, promptZh: props.promptZh }))
const hintLabels = computed(() => hintKeys.value.map((k) => REMOTION_SCENE_HINTS.find((h) => h.key === k)?.label || k))

// ── 模板目录 ──
const templates = ref<RemotionTemplate[]>([])
const tplLoading = ref(false)
const tplError = ref('')
const selectedId = ref('')
const selected = computed(() => templates.value.find((t) => t.id === selectedId.value) || null)
const orderedTemplates = computed(() => matchTemplates(hintKeys.value, templates.value))

async function loadTemplates(): Promise<void> {
  const t = getTintin()
  if (!t?.server?.get) { tplError.value = '服务端不可达（OFFLINE），模板目录不可用。'; return }
  tplLoading.value = true
  tplError.value = ''
  try {
    const resp = await t.server.get(API_PATHS.mg.templates())
    const data = (resp && typeof resp === 'object' && (resp as Record<string, unknown>).data instanceof Object
      ? (resp as Record<string, unknown>).data
      : resp) as Record<string, unknown>
    const list = (Array.isArray(data) ? data : data.templates ?? data.items ?? []) as RemotionTemplate[]
    templates.value = list.filter((x) => x && typeof x.id === 'string')
    if (!templates.value.length) tplError.value = '服务端无可用 Remotion 模板（/mg/templates 为空）。'
  } catch (e) {
    tplError.value = `模板目录读取失败：${errText(e)}`
    clientError(TAG, 'Remotion 模板目录读取失败', e)
  } finally {
    tplLoading.value = false
  }
}

function selectTemplate(id: string): void {
  selectedId.value = id
  titleText.value = defaultRequestOf({
    templateId: id, visual: props.visual, audio: props.audio,
    shotType: props.shotType, duration: props.durationSec, layout: props.layout,
  }).title
  formParams.value = defaultParamsOf(selected.value)
}

// ── 参数表单（模板 params schema 驱动 + 分镜提取默认文案） ──
const titleText = ref('')
const textText = ref(props.audio || '')
const formParams = ref<Record<string, unknown>>({})
const paramRows = computed(() => {
  const rows: Array<{ name: string; label: string; value: unknown }> = []
  for (const p of Array.isArray(selected.value?.params) ? selected.value!.params! : []) {
    if (!p?.name) continue
    rows.push({ name: p.name, label: p.label || p.name, value: formParams.value[p.name] ?? p.default })
  }
  return rows
})
function setParam(name: string, v: unknown): void { formParams.value = { ...formParams.value, [name]: v } }

// ── 单帧预览（/mg/preview 秒回 PNG） ──
const previewSrc = ref('')
const previewBusy = ref(false)
const previewError = ref('')
function requestPayload(): Record<string, unknown> {
  return defaultRequestOf({
    templateId: selectedId.value, visual: props.visual, audio: textText.value || props.audio,
    shotType: props.shotType, duration: props.durationSec, layout: props.layout, params: formParams.value,
  })
}
async function runPreview(): Promise<void> {
  const t = getTintin()
  if (!t?.server?.post || !selectedId.value) return
  previewBusy.value = true
  previewError.value = ''
  try {
    const resp = await t.server.post(API_PATHS.mg.preview, { ...requestPayload(), scale: 0.5 }, undefined, 60_000)
    if (resp === null || resp === undefined) throw new Error('服务端不可达（OFFLINE）')
    if (typeof resp === 'object' && 'error' in (resp as Record<string, unknown>)) {
      throw new Error(String((resp as Record<string, unknown>).error || '预览失败'))
    }
    const o = (typeof resp === 'object' ? (resp as Record<string, unknown>) : {}) as Record<string, unknown>
    const data = (o.data && typeof o.data === 'object' ? o.data : o) as Record<string, unknown>
    const src = String(data.url ?? data.image ?? data.data_url ?? (typeof resp === 'string' ? resp : ''))
    if (!src) throw new Error(`预览响应无图片地址（实得字段：${Object.keys(data).join(',') || '空'}）`)
    previewSrc.value = src.startsWith('data:') || src.startsWith('http') ? src : src
  } catch (e) {
    previewError.value = `预览失败：${errText(e)}`
    clientError(TAG, 'Remotion 单帧预览失败', e)
  } finally {
    previewBusy.value = false
  }
}

// ── 生成（异步任务 + 轮询 output_url） ──
const genBusy = ref(false)
const genMsg = ref('')
const genError = ref('')
async function runGenerate(): Promise<void> {
  const t = getTintin()
  if (!t?.server?.post || !t?.server?.get || !selectedId.value) return
  genBusy.value = true
  genError.value = ''
  genMsg.value = '提交渲染任务…'
  const deadline = Date.now() + GEN_BUDGET_MS
  try {
    const submit = await t.server.post(API_PATHS.mg.generate, requestPayload(), undefined, 60_000)
    if (submit === null || submit === undefined) throw new Error('服务端不可达（OFFLINE），渲染任务未提交')
    if (typeof submit === 'object' && 'error' in (submit as Record<string, unknown>)) {
      throw new Error(String((submit as Record<string, unknown>).error || '渲染任务提交失败'))
    }
    const wrap = (typeof submit === 'object' && (submit as Record<string, unknown>).data instanceof Object
      ? (submit as Record<string, unknown>).data
      : submit) as Record<string, unknown>
    const taskId = String(wrap.task_id ?? wrap.taskId ?? '').trim()
    if (!taskId) throw new Error(`渲染任务提交成功但缺 task_id（实得字段：${Object.keys(wrap).join(',') || '空'}）`)
    genMsg.value = '渲染中…'
    let outputUrl = ''
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, POLL_MS))
      let resp: unknown
      try {
        resp = await t.server.get(API_PATHS.mg.status(taskId))
      } catch (e) {
        clientError(TAG, `Remotion 渲染轮询瞬时异常 task=${taskId}`, e)
        continue
      }
      const task = extractTaskObj(resp)
      const info = mapTaskStatus(task.status ?? task.state, task)
      if (info.phase === 'running') { genMsg.value = `渲染中… ${String(task.last_message ?? '')}`.trim(); continue }
      if (info.phase === 'failed') throw new Error(info.error || `渲染任务失败（task=${taskId}）`)
      const result = (task.result ?? {}) as Record<string, unknown>
      outputUrl = String(result.output_url ?? result.url ?? '')
      break
    }
    if (!outputUrl) throw new Error(`渲染超时（预算 ${Math.round(GEN_BUDGET_MS / 1000)} 秒，task=${taskId}）`)
    genMsg.value = '渲染完成'
    emit('bind', { url: outputUrl, templateId: selectedId.value, taskId, durSec: Number(props.durationSec) || 0 })
  } catch (e) {
    genError.value = `生成失败：${errText(e)}`
    clientError(TAG, 'Remotion 动效生成失败', e)
  } finally {
    genBusy.value = false
  }
}

onMounted(() => {
  // 默认文案：title/text 从分镜提取一次（模板选中后再按模板刷 title）
  titleText.value = defaultRequestOf({
    templateId: '', visual: props.visual, audio: props.audio,
    shotType: props.shotType, duration: props.durationSec, layout: props.layout,
  }).title
  void loadTemplates()
})
</script>

<template>
  <div class="rs-panel">
    <!-- 场景推荐 chips（从当前分镜提取的 Remotion 擅长场景） -->
    <div class="rs-hints">
      <span class="rs-hints-lbl">本镜适用场景：</span>
      <span v-for="h in hintLabels" :key="h" class="rs-hint-chip">{{ h }}</span>
      <span v-if="boundUrl" class="rs-hint-chip rs-bound">已绑定动效产物</span>
    </div>
    <div class="rs-cols">
      <!-- 左：模板列表 -->
      <div class="rs-left">
        <div class="rs-sec-title">模板（推荐按场景排序）</div>
        <div class="rs-tpl-list">
          <div v-if="tplLoading" class="rs-info">模板目录读取中…</div>
          <div v-else-if="tplError" class="rs-error">{{ tplError }}</div>
          <template v-else>
            <button v-for="(t, idx) in orderedTemplates" :key="t.id" type="button"
              class="rs-tpl" :class="{ on: selectedId === t.id }"
              :title="`${t.backend || ''} ${t.duration ? t.duration + 's' : ''}`"
              @click="selectTemplate(t.id)">
              <span class="rs-tpl-name">{{ t.name || t.id }}<span v-if="idx < hintLabels.length" class="rs-tpl-rec">推荐</span></span>
              <span class="rs-tpl-meta">{{ t.backend || '' }}<template v-if="t.duration"> · {{ t.duration }}s</template></span>
            </button>
            <div v-if="!orderedTemplates.length" class="rs-info">暂无模板</div>
          </template>
        </div>
      </div>
      <!-- 右：参数 + 预览 + 生成 -->
      <div class="rs-right">
        <div class="rs-sec-title">文案与参数</div>
        <label class="rs-field"><span class="lbl">标题</span>
          <input v-model="titleText" class="input" placeholder="默认从镜别+画面描述提取，可改" />
        </label>
        <label class="rs-field"><span class="lbl">文案（旁白原文）</span>
          <textarea v-model="textText" rows="3" class="input" placeholder="默认取该镜旁白原文"></textarea>
        </label>
        <label v-for="row in paramRows" :key="row.name" class="rs-field"><span class="lbl">{{ row.label }}</span>
          <input class="input" :value="String(row.value ?? '')" @change="setParam(row.name, ($event.target as HTMLInputElement).value)" />
        </label>
        <div class="rs-actions">
          <button type="button" class="rs-btn" :disabled="!selectedId || previewBusy" @click="runPreview">
            {{ previewBusy ? '预览生成中…' : '单帧预览' }}
          </button>
          <button type="button" class="rs-btn rs-btn--primary" :disabled="!selectedId || genBusy" @click="runGenerate">
            {{ genBusy ? '渲染中…' : (boundUrl ? '重新生成动效' : '生成动效并绑定') }}
          </button>
        </div>
        <div v-if="genMsg && genBusy" class="rs-info">{{ genMsg }}</div>
        <div v-if="genError" class="rs-error">{{ genError }}</div>
        <div v-if="previewSrc" class="rs-preview">
          <img :src="previewSrc" class="rs-preview-img" alt="Remotion 单帧预览" />
        </div>
        <div v-else class="rs-preview rs-preview--empty">
          <span class="rs-info">选模板后点「单帧预览」看构图；「生成动效并绑定」渲染产物并默认绑定到该镜独立 Remotion 轨（自动勾选，参与合成/导出）</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.rs-panel { display: flex; flex-direction: column; gap: 10px; height: 100%; min-height: 0; padding: 10px; }
.rs-hints { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.rs-hints-lbl { font-size: 12px; color: var(--muted-foreground); }
.rs-hint-chip { padding: 2px 10px; font-size: 12px; border-radius: 999px; border: 1px solid var(--primary); color: var(--primary); }
.rs-hint-chip.rs-bound { border-color: var(--success, #2ea043); color: var(--success, #2ea043); }
.rs-cols { display: flex; gap: 12px; flex: 1 1 auto; min-height: 0; }
.rs-left { flex: 0 0 320px; display: flex; flex-direction: column; gap: 6px; min-height: 0; }
.rs-right { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 8px; min-height: 0; overflow-y: auto; }
.rs-sec-title { font-size: 13px; color: var(--foreground); font-weight: 600; }
.rs-tpl-list { flex: 1 1 auto; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; min-height: 0; }
.rs-tpl { display: flex; flex-direction: column; gap: 2px; padding: 8px 10px; text-align: left;
  border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--surface-container); cursor: pointer; }
.rs-tpl:hover { border-color: var(--primary); }
.rs-tpl.on { border-color: var(--primary); background: var(--surface-container-high); }
.rs-tpl-name { font-size: 13px; color: var(--foreground); display: flex; align-items: center; gap: 6px; }
.rs-tpl-rec { font-size: 10px; padding: 0 6px; border-radius: 999px; background: var(--primary); color: var(--primary-foreground); }
.rs-tpl-meta { font-size: 11px; color: var(--muted-foreground); }
.rs-field { display: flex; flex-direction: column; gap: 4px; }
.rs-field .lbl { font-size: 12px; color: var(--muted-foreground); }
.rs-field .input { width: 100%; }
.rs-actions { display: flex; gap: 8px; }
.rs-btn { padding: 6px 16px; border: 1px solid var(--border); border-radius: var(--radius-sm);
  background: transparent; color: var(--foreground); cursor: pointer; }
.rs-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.rs-btn--primary { background: var(--primary); border-color: var(--primary); color: var(--primary-foreground); }
.rs-info { font-size: 12px; color: var(--muted-foreground); }
.rs-error { font-size: 12px; color: var(--danger, #e5484d); word-break: break-all; }
.rs-preview { display: flex; justify-content: center; background: #101010; border-radius: var(--radius-md); padding: 10px; min-height: 120px; align-items: center; }
.rs-preview--empty { min-height: 80px; }
.rs-preview-img { max-width: 100%; max-height: 380px; object-fit: contain; }
</style>
