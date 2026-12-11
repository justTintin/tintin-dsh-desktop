<script setup lang="ts">
// ═══════════════════════════════════════════════════════════════
// SmartMontageSourceStep — 智能混剪向导第 1 步「上传素材并拆解」。
// 2026-12-08 用户裁决：自 ImitationSourceStep.vue（仿爆款视频第 1 步）复制衍生，
// 智能混剪特有差异：
//   · 素材来源同时接受单个/多个视频——本地上传支持多选（拖入收全部视频文件、
//     对话框走宿主 openFiles multi），素材库/链接模式支持逗号/换行分隔多个来源；
//   · 提交=sm.submitDecompose（逐素材各走一次服务端拆解，分镜按选择顺序拼接进
//     同一脚本），逐素材状态行 part1Items 就地渲染；
//   · 拆解结果呈现=分镜脚本 + 对应口播（本次裁决措辞：逐镜行「口播：…」）。
// 自持状态：来源三态/画幅/保真/多文件清单/60s 校验 + 分镜脚本与反推提示词展示。
// 提交走 sm.submitDecompose；完成后的脚本回读由父级 watch(sm.part1Phase) 承担
// （本组件只发起到展示）。
// ═══════════════════════════════════════════════════════════════
import { computed, ref } from 'vue'
import TButton from '@/components/common/TButton.vue'
import type { useSmartMontage } from '@/composables/useSmartMontage'
import { clientError } from '@/utils/clientLog'
import { acceptFileDragOver } from '@/utils/fileUrl'
import { MAX_SOURCE_VIDEO_SEC, probeDurationSec } from '@/utils/videoDuration'
import { setPendingMediaTool } from '@/composables/pendingMediaTool'
import {
  enumLabel,
  shotsTotalDuration,
  type ImitationShot,
} from '@/composables/smartMontageLogic'
import type { DecomposeSourceItem } from '@/composables/useSmartMontage'

const props = defineProps<{
  iv: ReturnType<typeof useSmartMontage>
  shots: ImitationShot[]
  /** 整体提示词（meta.prompt_en，父级从脚本记录读取；多素材=拼接后整体） */
  overallPromptEn: string
}>()

const emit = defineEmits<{
  /** 拆解完成，请求进入第 2 步（父级切步） */
  (e: 'next'): void
}>()

type SourceMode = 'file' | 'material' | 'url'
const sourceMode = ref<SourceMode>('file')
const materialInput = ref('')
const urlInput = ref('')
const ratio = ref('9:16')
const fidelity = ref('off')  // 2026-10-09 用户裁决：默认不启用 FlashVSR（fidelity=off）

// ── 本地多文件清单（工程统一拖入控件：点击多选/拖拽收全部视频 + 120px dropzone，
//    2026-09-07 全程序统一裁决；对话框=宿主 openFiles multi，路径经宿主 /tintin/media
//    代理取回内容成 File，unlock 由本组件逐路径登记——同 useFilePicker.setFile 口径）──
const VIDEO_PICK_EXTS = ['mp4', 'mov', 'mkv', 'avi', 'webm', 'flv', 'm4v']
interface LocalSourceFile { file: File; name: string }
const sourceFiles = ref<LocalSourceFile[]>([])
const isDragging = ref(false)
const fileResolving = ref(false)
const pickError = ref('')

function isVideoName(name: string): boolean {
  const ext = name.split('.').pop()?.toLowerCase() || ''
  return VIDEO_PICK_EXTS.includes(ext)
}

/** 素材时长上限（沿用 2026-10-02 用户裁决：单素材 ≤60 秒，超限明确提示拦截） */
const MAX_SOURCE_SEC = MAX_SOURCE_VIDEO_SEC

/** 拆解耗时文案（2026-10-10 用户裁决：完成后稍明显展示全过程用时） */
const p1DurText = computed(() => {
  const sec = Math.max(0, Math.round(props.iv.part1ElapsedSec.value))
  return sec >= 60 ? `${Math.floor(sec / 60)} 分 ${sec % 60} 秒` : `${sec} 秒`
})

/** 追加本地素材：逐个校验格式/时长（超限拒收该文件并明示，其余照收） */
async function addLocalFiles(files: File[]): Promise<void> {
  const rejected: string[] = []
  for (const f of files) {
    if (!isVideoName(f.name)) { rejected.push(`${f.name}（格式不支持）`); continue }
    const sec = await probeDurationSec(f)
    if (sec !== null && sec > MAX_SOURCE_SEC) {
      rejected.push(`${f.name}（${Math.round(sec)} 秒，超 ${MAX_SOURCE_SEC} 秒上限）`)
      clientError('smart-montage', `素材 ${f.name} 时长 ${Math.round(sec)} 秒超限（≤${MAX_SOURCE_SEC} 秒）`, { name: f.name, sec })
      continue
    }
    if (sourceFiles.value.some((x) => x.name === f.name && x.file.size === f.size)) continue // 同名同大小去重
    sourceFiles.value.push({ file: f, name: f.name })
  }
  pickError.value = rejected.length ? `以下素材未加入：${rejected.join('、')}（支持 ${VIDEO_PICK_EXTS.join(' / ')}，单素材 ≤ ${MAX_SOURCE_SEC} 秒）` : ''
}

/** 对话框路径 → File（宿主 /tintin/media 同源代理流式取回；失败显式报错不静默） */
function pushPickError(msg: string): void {
  pickError.value = pickError.value ? `${pickError.value}；${msg}` : msg
}
async function resolveFileFromPath(path: string): Promise<File | null> {
  if (!isVideoName(path)) {
    pushPickError(`${path}（格式不支持）`)
    return null
  }
  try {
    const res = await fetch(`/tintin/media?path=${encodeURIComponent(path)}`)
    if (!res.ok) {
      // 403 带宿主响应体（Path outside allowed media roots / Request rejected）——定位不靠裸状态码
      let detail = ''
      try { detail = (await res.text()).slice(0, 200) } catch { /* 响应体缺失保持裸状态码 */ }
      throw new Error(`HTTP ${res.status}${detail ? `：${detail}` : ''}`)
    }
    const blob = await res.blob()
    const name = path.split(/[\\/]/).pop() || 'source.mp4'
    return new File([blob], name, { type: blob.type || 'video/mp4' })
  } catch (err) {
    pushPickError(`读取 ${path} 失败：${(err as Error).message}`)
    clientError('smart-montage', `读取所选文件失败：${path}`, err)
    return null
  }
}

/** 多选对话框：宿主 openFiles multi → 逐路径 unlock+代理解析成 File 入清单 */
async function pickFiles(): Promise<void> {
  if (fileResolving.value) return
  pickError.value = ''
  let paths: string[] | null = null
  try {
    paths = (await window.tintin.dialog.openFiles({
      title: '选择素材视频（可多选）',
      filters: [{ name: '视频', extensions: VIDEO_PICK_EXTS }],
      multi: true,
    })) as string[] | null
  } catch (e) {
    pickError.value = `打开选择对话框失败：${(e as Error).message}`
    clientError('smart-montage', pickError.value, e)
    return
  }
  if (!paths?.length) return
  fileResolving.value = true
  try {
    const files: File[] = []
    for (const p of paths) {
      // 用户显式选择的文件可能在工作区白名单之外——先经宿主 media:unlock 登记（fire-and-forget，
      // 同 useFilePicker.setFile 口径；宿主侧存在性校验 + FIFO 上限），再代理取回内容
      void window.tintin?.media?.unlock?.(p)
      const f = await resolveFileFromPath(p)
      if (f) files.push(f)
    }
    await addLocalFiles(files)
  } finally {
    fileResolving.value = false
  }
}

/**
 * 拖入：Drop 事件的 dataTransfer 在处理器让出控制权后被清空——任何 await 之后再读
 * 就是空（2026-10-02 实机回归教训），同步段内先收齐 File 列表再异步做时长校验。
 */
function onVideoDrop(e: DragEvent): void {
  isDragging.value = false
  const list = Array.from(e.dataTransfer?.files ?? []).filter((f) => isVideoName(f.name))
  const dropped = list.length
  const all = Array.from(e.dataTransfer?.files ?? []).length
  pickError.value = ''
  if (all > dropped) {
    pickError.value = `${all - dropped} 个非视频文件已忽略（支持 ${VIDEO_PICK_EXTS.join(' / ')}）`
  }
  void addLocalFiles(list)
}

function removeLocalFile(idx: number): void {
  sourceFiles.value.splice(idx, 1)
}

// ── 素材库/链接模式：支持逗号/换行/分号分隔多个来源（逐行白空格切分）──
const materialIds = computed(() =>
  materialInput.value.split(/[\s,，;；]+/).map((s) => s.trim()).filter((s) => /^\d+$/.test(s)),
)
const urlList = computed(() =>
  urlInput.value.split(/[\s,，;；]+/).map((s) => s.trim()).filter((s) => /^https?:\/\//i.test(s)),
)

/** 本次将提交的素材清单（顺序=合并顺序） */
const sourceItems = computed<DecomposeSourceItem[]>(() => {
  if (sourceMode.value === 'file') {
    return sourceFiles.value.map((f) => ({ label: f.name, video: f.file }))
  }
  if (sourceMode.value === 'material') {
    return materialIds.value.map((id) => ({ label: `素材库 #${id}`, video: `material://${id}` }))
  }
  return urlList.value.map((u) => {
    let label = u
    try { label = new URL(u).host + new URL(u).pathname.slice(0, 40) } catch { /* 原样展示 */ }
    return { label, video: u }
  })
})

const canSubmitPart1 = computed(() => {
  if (props.iv.part1Phase.value === 'running') return false
  if (sourceMode.value === 'file') return sourceFiles.value.length > 0 && !fileResolving.value
  if (sourceMode.value === 'material') return materialIds.value.length > 0
  return urlList.value.length > 0
})

/** 时长展示格式化：一位小数、去尾零（浮点噪声修复 2026-10-03） */
function formatSec(v: unknown): string {
  const n = Number(v)
  if (!Number.isFinite(n)) return '—'
  return `${parseFloat(n.toFixed(2))}s`
}

/** 逐素材状态徽标（part1Items 与提交清单按序对齐） */
function itemStateText(st: string): string {
  if (st === 'pending') return '待处理'
  if (st === 'uploading') return '上传入库中'
  if (st === 'imitating') return '拆解中'
  if (st === 'done') return '完成'
  return '失败'
}
function itemStateClass(st: string): string {
  if (st === 'done') return 'iv-badge--ai'
  if (st === 'failed') return 'iv-badge--fail'
  return 'iv-badge--mat'
}

/** 反推提示词（随拆解返回，2026-10-02 服务端规范定稿）：result.shots[]=逐镜反推提示词
 *  （visual 中文 + scene_en/end_scene_en 英文提示词 + 运镜/时长）——无独立顶层字段；
 *  多素材=各素材 shots 顺序拼接后的整体 */
const rpShots = computed<Array<Record<string, unknown>>>(() => {
  const r = props.iv.part1Result.value || {}
  return Array.isArray(r.shots) ? (r.shots as Array<Record<string, unknown>>) : []
})
</script>

<template>
  <div class="iv-panel">
    <div class="row">
      <label class="iv-mode" :class="{ on: sourceMode === 'file' }"><input v-model="sourceMode" type="radio" value="file" />本地上传</label>
      <label class="iv-mode" :class="{ on: sourceMode === 'material' }"><input v-model="sourceMode" type="radio" value="material" />素材库</label>
      <label class="iv-mode" :class="{ on: sourceMode === 'url' }"><input v-model="sourceMode" type="radio" value="url" />链接</label>
      <!-- 行尾直达「视频去水印字幕」工具（素材含字幕时先去字再拆解；沿用 2026-10-09 裁决） -->
      <button type="button" class="iv-goto-vsr" title="打开「视频去水印字幕」工具" @click="setPendingMediaTool('subtitle-removal')">
        视频去字幕
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M12 5l7 7-7 7" /></svg>
      </button>
    </div>

    <div v-if="sourceMode === 'file'" class="iv-filepick">
      <div class="dropzone" :class="{ 'is-active': isDragging, 'has-file': sourceFiles.length > 0 }"
        @click="pickFiles"
        @drop.prevent="onVideoDrop"
        @dragover.prevent="acceptFileDragOver($event); isDragging = true"
        @dragleave.prevent="isDragging = false">
        <svg v-if="!sourceFiles.length" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" />
        </svg>
        <div class="dropzone__text">
          <template v-if="!sourceFiles.length">
            <span class="dropzone__main">点击选择素材或拖拽到此处（可多选）</span>
            <span class="dropzone__hint">{{ fileResolving ? '正在读取文件…' : `支持 MP4 / MOV / MKV / AVI / WEBM / FLV / M4V，单素材时长 ≤ ${MAX_SOURCE_SEC} 秒；多个素材逐个拆解后按顺序合并分镜` }}</span>
          </template>
          <template v-else>
            <span class="dropzone__main">已选 {{ sourceFiles.length }} 个素材 · 点击继续添加</span>
            <span class="dropzone__hint">{{ fileResolving ? '正在读取文件…' : '按下方清单顺序逐个拆解并合并' }}</span>
          </template>
        </div>
      </div>
      <!-- 素材清单（可单个移除；提交后逐项回显拆解状态） -->
      <div v-if="sourceFiles.length" class="src-list">
        <div v-for="(f, i) in sourceFiles" :key="f.name + i" class="src-row" :class="{ running: iv.part1Items.value[i]?.status === 'imitating' || iv.part1Items.value[i]?.status === 'uploading' }">
          <span class="src-no">{{ i + 1 }}</span>
          <span class="src-name" :title="f.name">{{ f.name }}</span>
          <span class="src-size">{{ (f.file.size / 1024 / 1024).toFixed(1) }} MB</span>
          <span v-if="iv.part1Items.value[i]" class="iv-badge" :class="itemStateClass(iv.part1Items.value[i]!.status)">{{ itemStateText(iv.part1Items.value[i]!.status) }}</span>
          <span v-if="iv.part1Items.value[i]?.note" class="muted src-note">{{ iv.part1Items.value[i]!.note }}</span>
          <span class="spacer"></span>
          <button v-if="iv.part1Phase.value !== 'running'" type="button" class="src-del" title="移除该素材" @click="removeLocalFile(i)">×</button>
        </div>
      </div>
      <div v-if="pickError" class="iv-err">{{ pickError }}</div>
    </div>
    <div v-else-if="sourceMode === 'material'" class="seg-field">
      <span class="lbl">素材库 ID（视频需已在服务端素材库；多个用逗号/换行分隔，按顺序合并）</span>
      <textarea v-model="materialInput" rows="2" class="input carry-textarea" placeholder="如 123, 456"></textarea>
    </div>
    <div v-else class="seg-field">
      <span class="lbl">视频链接（服务端下载；多个用换行分隔，按顺序合并）</span>
      <textarea v-model="urlInput" rows="2" class="input carry-textarea" placeholder="https://...&#10;https://..."></textarea>
    </div>

    <!-- 设置行（沿用 2026-10-03 用户裁决：提交拆解移本行右对齐） -->
    <div class="row">
      <label class="seg-field head-field"><span class="lbl">画幅</span>
        <select v-model="ratio" class="input w-ratio" title="生成目标画幅（枚举来自服务端 /comfygen/enums）">
          <option v-for="r in iv.enums.value?.ratios || []" :key="r.ratio" :value="r.ratio">
            {{ r.ratio }}（{{ r.width }}×{{ r.height }}）
          </option>
        </select>
      </label>
      <label class="seg-field head-field"><span class="lbl">保真档位</span>
        <select v-model="fidelity" class="input w-fidelity">
          <option v-for="f in iv.enums.value?.fidelity || []" :key="f.value" :value="f.value">{{ f.label }}</option>
        </select>
      </label>
      <label class="seg-field head-field"><span class="lbl">参考模式</span>
        <select v-model="iv.referenceMode.value" class="input w-fidelity"
          title="画面级还原=原片帧参考（构图/姿态以场景帧为准）；风格级相似=文字+产品图（现行为）">
          <option v-for="r in iv.enums.value?.referenceModes || []" :key="r.value" :value="r.value">{{ r.label }}</option>
        </select>
      </label>
      <span class="spacer"></span>
      <TButton label="提交拆解" :loading="iv.part1Phase.value === 'running'" :disabled="!canSubmitPart1" @click="iv.submitDecompose(sourceItems, { ratio, fidelity })" />
      <span v-if="iv.part1Note.value" class="muted">{{ iv.part1Note.value }}</span>
    </div>

    <div class="seg-field">
      <span class="lbl">A-roll 口播人像（可选，第 3 步配置）</span>
      <span class="muted">数字人 / 实拍上传在「3. 分镜头确认」中配置（数字人人物图上传通道待服务端契约，当前可先走实拍）</span>
    </div>
    <div v-if="iv.part1Phase.value === 'running'" class="iv-progress">
      <div class="row between">
        <span class="muted">分析进行中（已用时 {{ iv.part1ElapsedSec.value }} 秒）：逐素材拆镜头 → 运镜测量 → 转写文案 → 按顺序合并分镜…</span>
        <span v-if="iv.part1Progress.value >= 0" class="muted">{{ iv.part1Progress.value }}%</span>
      </div>
      <!-- 进度条（沿用 2026-10-03 用户裁决：拆解中必须有进度条）：多素材=已完成素材数
           折算+当前素材服务端百分比；未报进度走不定态滑动动画 -->
      <div class="iv-bar" :class="{ 'is-indeterminate': iv.part1Progress.value < 0 }">
        <div v-if="iv.part1Progress.value >= 0" class="iv-bar-fill" :style="{ width: iv.part1Progress.value + '%' }"></div>
      </div>
      <div v-if="iv.part1Message.value" class="muted">{{ iv.part1Message.value }}</div>
    </div>
    <div v-if="iv.part1Error.value" class="iv-err">{{ iv.part1Error.value }}</div>
    <div v-if="iv.enumsError.value" class="iv-err">枚举加载失败：{{ iv.enumsError.value }}（刷新重试：{{ ' ' }}<a class="iv-link" @click="iv.loadEnums">重试</a>）</div>

    <template v-if="iv.part1Phase.value === 'done' && shots.length">
      <div class="p1-dur">拆解完成，耗时 {{ p1DurText }}</div>
      <div class="iv-divider"></div>
      <div class="row between">
        <span class="lbl">分镜脚本（根据画面内容拆解·只读）——编辑与文案替换在第 2 步「生成脚本」</span>
        <span class="sb-info">共 {{ shots.length }} 镜 ｜ 总时长 {{ shotsTotalDuration(shots) }} 秒</span>
      </div>
      <div v-for="(shot, i) in shots" :key="i" class="seg-card">
        <div class="seg-head">
          <span class="seg-no">#{{ i + 1 }}</span>
          <span class="sb-info">{{ shot.shot_type || '未定镜别' }} ｜ {{ formatSec(shot.duration) }} ｜ {{ enumLabel(iv.enums.value?.cameras || [], shot.gen?.camera) }}</span>
        </div>
        <div v-if="shot.visual" class="sb-line">画面：{{ shot.visual }}</div>
        <div v-if="shot.orig_audio || shot.audio" class="sb-line iv-orig">口播：{{ shot.orig_audio || shot.audio }}</div>
      </div>

      <!-- 反推提示词（逐镜，随拆解 shots[] 返回——2026-10-02 服务端规范定稿：
           result.shots[]=name/visual/scene 四要素/scene_en/end_scene_en/camera/duration；
           整体方向卡=meta.prompt_en（服务端映射层生成，随脚本保存，2026-10-03 实证） -->
      <div class="seg-field">
        <span class="lbl">反推提示词（逐镜，随拆解返回）</span>
        <div v-if="overallPromptEn" class="seg-card iv-gen">
          <div class="row between"><span class="lbl">整体提示词（整片创作方向，随脚本保存）</span><span class="sb-info">meta.prompt_en</span></div>
          <div class="sb-line">{{ overallPromptEn }}</div>
        </div>
        <template v-if="rpShots.length">
          <div v-for="(s, i) in rpShots" :key="i" class="seg-card">
            <div class="seg-head">
              <span class="seg-no">#{{ i + 1 }}</span>
              <span class="sb-info">{{ formatSec(s.duration) }} ｜ {{ enumLabel(iv.enums.value?.cameras || [], s.camera) }}</span>
            </div>
            <div class="sb-line">{{ s.visual }}</div>
            <div v-if="s.scene_en" class="sb-line iv-orig">scene_en: {{ s.scene_en }}</div>
            <div v-if="s.end_scene_en" class="sb-line iv-orig">end_scene_en: {{ s.end_scene_en }}</div>
          </div>
        </template>
        <span v-else class="muted">拆解结果未含 shots 明细（旧版服务端）——升级后自动展示逐镜提示词</span>
      </div>

      <div class="row">
        <span class="muted">拆解完成——下一步在第 2 步替换文案并配新口播</span>
        <span class="spacer"></span>
        <TButton label="下一步：生成脚本" @click="emit('next')" />
      </div>
    </template>
  </div>
</template>

<style scoped>
.iv-panel { display: flex; flex-direction: column; gap: 10px; }
.row { display: flex; align-items: center; gap: var(--space-3); flex-wrap: wrap; }
.row.between { justify-content: space-between; }
.spacer { flex: 1; }
.muted { color: var(--muted-foreground); font-size: 12px; }
.sb-info { font-size: 12px; color: var(--muted-foreground); }
.sb-line { font-size: 12px; color: var(--foreground); line-height: 1.5; }
.iv-err { color: var(--danger, #e74c3c); font-size: 12px; }
.iv-link { color: var(--primary); cursor: pointer; text-decoration: underline; }
.iv-filepick { display: flex; flex-direction: column; gap: 6px; }
.iv-divider { height: 1px; background: var(--border); margin: 8px 0; }
.iv-orig { color: var(--muted-foreground); font-style: italic; }
.w-ratio { width: 168px; }
.w-fidelity { width: 178px; }

.iv-mode {
  display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 12px;
  background: var(--surface-container); border: 1px solid var(--border); border-radius: var(--radius-md);
  font-size: 12px; color: var(--muted-foreground); cursor: pointer;
}
.iv-mode.on { color: var(--primary); font-weight: 600; border-color: var(--primary); }

/* 行尾直达按钮（沿用 2026-10-09 裁决）：同 .iv-mode 芯片形态，主色描边区分动作属性 */
.iv-goto-vsr {
  margin-left: auto;
  display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 12px;
  background: color-mix(in srgb, var(--primary) 8%, var(--surface-container));
  border: 1px solid color-mix(in srgb, var(--primary) 45%, var(--border)); border-radius: var(--radius-md);
  font-size: 12px; color: var(--primary); cursor: pointer;
  transition: background var(--duration-fast) var(--easing-default);
}
.iv-goto-vsr:hover { background: color-mix(in srgb, var(--primary) 16%, var(--surface-container)); }

.seg-card { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px;
  background: var(--surface-container); border: 1px solid var(--border); border-radius: var(--radius-md); }
.seg-head { display: flex; align-items: center; gap: var(--space-3); flex-wrap: wrap; }
.seg-no { font-weight: 700; color: var(--primary); }
.seg-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; flex: 1 1 auto; }
.seg-field.head-field { flex: 0 0 auto; flex-direction: row; align-items: center; gap: 6px; }
.seg-field .lbl, .lbl { font-size: 12px; color: var(--muted-foreground); flex: none; }
.input { height: 32px; padding: 0 10px; background: var(--card); border: 1px solid var(--border);
  border-radius: var(--radius-md); color: var(--foreground); outline: none; font-size: 13px; }
.input:focus { border-color: var(--primary); }
.carry-textarea { height: auto; min-height: 72px; padding: 8px 10px; line-height: 1.6; font-family: inherit; resize: vertical; }
.iv-gen { display: flex; flex-direction: column; gap: 6px; padding: 8px 10px;
  background: color-mix(in srgb, var(--primary) 4%, var(--card)); border: 1px dashed var(--border); border-radius: var(--radius-md); }

/* 素材清单（智能混剪多素材特有） */
.src-list { display: flex; flex-direction: column; gap: 4px; }
.src-row { display: flex; align-items: center; gap: 8px; padding: 4px 8px; font-size: 12px;
  background: var(--surface-container); border: 1px solid var(--border); border-radius: var(--radius-sm); }
.src-row.running { border-color: color-mix(in srgb, var(--primary) 45%, var(--border)); }
.src-no { font-weight: 700; color: var(--primary); flex: none; }
.src-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--foreground); }
.src-size { color: var(--muted-foreground); flex: none; }
.src-note { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.src-del { width: 18px; height: 18px; padding: 0; line-height: 1; font-size: 12px; flex: none;
  background: transparent; color: var(--muted-foreground); border: none; border-radius: 50%; cursor: pointer; }
.src-del:hover { color: var(--danger, #e74c3c); }

.dropzone {
  display: flex; align-items: center; gap: var(--space-3); min-height: 120px; padding: var(--space-6);
  background: color-mix(in srgb, var(--primary) 6%, var(--surface-container));
  border: 1.5px dashed color-mix(in srgb, var(--primary) 40%, var(--border));
  border-radius: var(--radius-lg); color: var(--muted-foreground); cursor: pointer;
  transition: border-color var(--duration-fast) var(--easing-default),
    background var(--duration-fast) var(--easing-default);
}
.dropzone:hover, .dropzone.is-active { border-color: var(--primary);
  background: color-mix(in srgb, var(--primary) 12%, var(--surface-container)); }
.dropzone.has-file { border-style: solid; color: var(--foreground); }
.dropzone__text { display: flex; flex-direction: column; gap: 2px; }
.dropzone__main { font-size: var(--font-size-body); font-weight: var(--font-weight-medium); color: var(--foreground); }
.dropzone__hint { font-size: 12px; color: var(--muted-foreground); }

/* 拆解进度条（沿用 2026-10-03：定态=服务端/折算百分比；不定态=滑动动画） */
.iv-progress { display: flex; flex-direction: column; gap: 6px; }
.iv-bar {
  position: relative; height: 6px; overflow: hidden;
  background: var(--border); border-radius: 999px;
}
.iv-bar-fill { height: 100%; background: var(--primary); border-radius: 999px; transition: width 0.6s ease; }
.iv-bar.is-indeterminate::after {
  content: ''; position: absolute; inset: 0; width: 40%;
  background: var(--primary); border-radius: 999px;
  animation: iv-indeterminate 1.2s ease-in-out infinite;
}
@keyframes iv-indeterminate {
  0% { left: -40%; }
  100% { left: 100%; }
}

.p1-dur { font-size: 13px; font-weight: 600; color: var(--primary); }

/* 状态徽标（与仿视频步序徽标同款配色口径） */
.iv-badge { padding: 1px 8px; border-radius: var(--radius-sm); font-size: 11px; font-weight: 600; flex: none; }
.iv-badge--ai { color: #2ecc71; background: rgba(46, 204, 113, 0.12); }
.iv-badge--mat { color: var(--muted-foreground); background: var(--surface-container); }
.iv-badge--fail { color: #e74c3c; background: rgba(231, 76, 60, 0.12); }
</style>
