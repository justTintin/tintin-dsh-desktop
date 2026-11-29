<script setup lang="ts">
// ArollPausePanel.vue — A-Roll 数字人组·停顿段制（2026-11-28 服务端接口修正后最终形态，实测
// 10.118.47.54:8000 openapi + 探针）：
// ①「拆分声音」=干跑切分预览 POST /digital-human/aroll/rhythm-preview {script_id}：只切分不生成
//    不写库，返回与派发同一算法同一数据源的真实段窗口任务列表（默认全选）。前置=服务端已有
//    这条口播；没有（克隆后口播上传未完成）则回落整条模式一次（需人物图）。
// ②「提交生成任务」先整条模式一次（人物图+整条口播+script_id → 切分派发，秒级；这份口播已
//    派发过则跳过），段任务随之由服务端自动排队；
// ③ 逐段 POST /digital-human/aroll/segment {script_id, arseq}（0-based）：已自动排队的段接入
//    在途跟踪、已回写产物的段直接取回、都没有才提交；completed → result.material_path 即该段文件
//    （2026-11-29 契约：生成的 A-roll 不入素材库，material_id 恒 null）。
// 防阻塞：runner 全异步（queued 不计时、每段固定 25 分钟超时、状态查询瞬态失败退避重试不断轮、
// 停止取消、失败原文透传可就地重试）；任务列表逐段显示执行时间。
import { computed, inject, ref, watch } from 'vue'
import TButton from '@/components/common/TButton.vue'
import { toFileUrl } from '@/utils/fileUrl'
import { copywritingMontageShellKey } from './copywritingMontageUiContext'
import { arollSegElapsedSec, AROLL_SEG_WINDOW_MS } from '@/composables/useShotMaterialGen'
import { fmtDur } from '@/composables/copywritingMontageStep3VoiceLogic'

const shell = inject(copywritingMontageShellKey)!
const { storyboards, activeStoryboardId, voiceBusy, arollSegs, arollSegsMsg, arollSegFlow, arollSegsBusy, arollSegClock, arollSegRunStart, shotArollSplit, shotArollGenerate, shotArollStop } = shell.s

/** 声音克隆完成才可提交（整段克隆口播=生成输入，同原门控口径） */
const voiceReady = computed(() => storyboards.value.some((t) => !!t.voiceWav))
const segs = arollSegs
const selectedCount = computed(() => segs.value.filter((x) => x.selected).length)
const doneCount = computed(() => segs.value.filter((x) => x.phase === 'done').length)
const failedCount = computed(() => segs.value.filter((x) => x.phase === 'failed').length)
const curIdx = computed(() => arollSegFlow.value.curIdx)
const segPhaseText = (p: string): string =>
  ({ pending: '待生成', submitting: '提交中', generating: '生成中', downloading: '下载中', done: '已生成', failed: '✗ 失败' } as Record<string, string>)[p] || p

/** 每段执行时间（2026-11-29 用户要求「任务列表显示执行时间」）：执行中随秒针实时跳、完成/失败定格耗时；
 *  未开跑（排队/待生成/服务端已有产物直接取回）不显示。口径=开跑起算，与 25 分钟超时窗口同锚。 */
function clockOf(seg: { phase: string; startedAt?: number; elapsedSec?: number }): string {
  const sec = arollSegElapsedSec(seg, Number(arollSegClock.value) || 0)
  return sec > 0 ? fmtDur(sec) : ''
}
/** 信息行「总时长」（2026-11-30 用户裁决：红框里显示整轮总时长，不是当前段）：
 *  运行中=now − 整轮起点实时跳；结束后=流程收口时定格的 elapsedSec；未开跑不显示 */
const totalElapsed = computed(() => {
  const runStart = Number(arollSegRunStart.value) || 0
  if (arollSegsBusy.value && runStart > 0) {
    return fmtDur(Math.max(0, Math.round((Number(arollSegClock.value) - runStart) / 1000)))
  }
  const sec = Math.max(0, Math.round(Number(arollSegFlow.value.elapsedSec) || 0))
  return sec > 0 ? fmtDur(sec) : ''
})
const windowText = fmtDur(AROLL_SEG_WINDOW_MS / 1000)

/** 数字人形象图（本地选图 → 宿主 server:uploadImage(product-upload) 落服务端路径。
 *  随激活 tab 留存（跨步骤跳转不丢——2026-11-28 用户报障修复）；预览固定高度居中 */
const personRef = ref('')
const personLocal = ref('')
const personImgUrl = computed(() => (personLocal.value ? toFileUrl(personLocal.value) : ''))
const personUploading = ref(false)
const personError = ref('')
const activeTab = computed(() => storyboards.value.find((t) => t.id === activeStoryboardId.value) || storyboards.value[0] || null)
/** 进面板/切 tab：回读该 tab 已上传的形象（缺失则再解锁一次供预览；fire-and-forget） */
watch(() => activeStoryboardId.value, () => {
  const saved = activeTab.value?.arollImage
  personRef.value = saved?.serverPath || ''
  personLocal.value = saved?.localPath || ''
  if (saved?.localPath) void window.tintin.media.unlock(saved.localPath)
}, { immediate: true })
function savePersonToTab(): void {
  const live = activeTab.value
  if (live) live.arollImage = { serverPath: personRef.value, localPath: personLocal.value }
}
/** 拆分=干跑切分预览（不生成、不需人物图）——门控：已克隆口播 + 不在忙 */
const canSplit = computed(() => voiceReady.value && !arollSegsBusy.value)
const splitTitle = computed(() => {
  if (!voiceReady.value) return '先完成批量声音克隆，生成口播音频后才能拆分'
  return '服务端按自然停顿切分预览（只切分不生成），产出真实段窗口任务列表（默认全选）'
})

async function pickPersonImage(): Promise<void> {
  personError.value = ''
  const picked = await window.tintin.dialog.openFiles({
    title: '选择数字人形象图',
    filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
    multi: true,
  })
  const path = picked && picked[0]
  if (!path) return
  personUploading.value = true
  try {
    // 用户自选目录可能不在 /tintin/media 白名单——先登记解锁再做本地预览（fire-and-forget）
    void window.tintin.media.unlock(path)
    const res = await window.tintin.server.uploadImage(path)
    if (res && typeof res === 'object' && 'error' in res) throw new Error(String(res.error || '上传失败'))
    const serverPath = res && typeof res === 'object' && Array.isArray(res.paths) ? res.paths[0] : ''
    if (!serverPath) throw new Error('上传响应缺服务端路径')
    personRef.value = String(serverPath)
    personLocal.value = path
    savePersonToTab()
  } catch (e) {
    personError.value = e instanceof Error ? e.message : String(e)
  } finally { personUploading.value = false }
}

const canSubmit = computed(() => !!personRef.value && voiceReady.value && segs.value.length > 0 && selectedCount.value > 0 && !arollSegsBusy.value)

function split(): void {
  void shotArollSplit()
}
function submit(): void {
  // 契约②③：整条模式切分派发一次（已派发过则跳过）→ 在途段任务接入跟踪 / 已回写产物直接取回 / 都没有才提交
  void shotArollGenerate()
}
function stop(): void {
  shotArollStop()
}
</script>

<template>
  <div class="aroll-pause">
    <span class="aroll-title">A-Roll 数字人（按自然停顿整段生成）</span>
    <!-- 数字人形象=图片占位块（2026-11-28 用户裁决：点击上传/显图/再点重传） -->
    <div class="aroll-img-tile" :class="{ 'has-img': personImgUrl }"
      :title="personImgUrl ? '点击重新上传数字人形象' : '点击上传数字人形象（所有停顿段共用）'"
      @click="!personUploading && pickPersonImage()">
      <img v-if="personImgUrl" :src="personImgUrl" class="aroll-img" />
      <div v-else class="aroll-img-ph">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" />
        </svg>
        <span class="aroll-img-main">上传数字人</span>
        <span class="aroll-img-sub">点击选择图片</span>
      </div>
      <div v-if="personUploading" class="aroll-img-mask">上传中…</div>
    </div>
    <span v-if="personError" class="aroll-err">{{ personError }}</span>
    <!-- 拆分声音（2026-11-28 服务端接口修正③：干跑切分预览，只切分不生成，产出真实段窗口任务列表；
         服务端没有这条口播时回落整条模式一次——需上方数字人形象） -->
    <div class="aroll-row">
      <TButton class="aroll-split-btn" label="拆分声音（按自然停顿）" :loading="arollSegFlow.phase === 'splitting'"
        :disabled="!canSplit"
        :icon="segs.length ? 'check' : ''"
        :title="splitTitle"
        @click="split" />
    </div>
    <!-- 停顿段任务列表（默认全选；逐段状态就地回显） -->
    <div v-if="segs.length" class="aroll-seg-list">
      <label v-for="seg in segs" :key="seg.index" class="aroll-seg" :class="{ 'aroll-seg--cur': seg.index === curIdx, 'aroll-seg--failed': seg.phase === 'failed', 'aroll-seg--done': seg.phase === 'done' }">
        <input v-model="seg.selected" type="checkbox" :disabled="arollSegsBusy || seg.phase === 'done'" />
        <span class="aroll-seg-label" :title="`段 ${seg.index + 1}：${seg.startSec.toFixed(1)}s–${seg.endSec.toFixed(1)}s（${seg.durSec.toFixed(1)}s）`">
          #{{ seg.index + 1 }}（{{ seg.durSec.toFixed(1) }}s）
        </span>
        <span class="aroll-seg-state" :class="{ 'aroll-state-ok': seg.phase === 'done', 'aroll-state-err': seg.phase === 'failed' }">{{ segPhaseText(seg.phase) }}</span>
        <!-- 执行时间（2026-11-29 用户要求「任务列表显示执行时间」）：执行中实时跳、完成/失败定格耗时；未开跑不显示 -->
        <span v-if="clockOf(seg)" class="aroll-seg-clock" :class="{ 'is-running': seg.phase === 'generating' || seg.phase === 'downloading' }">{{ clockOf(seg) }}</span>
        <span v-if="seg.phase === 'failed' && seg.error" class="aroll-seg-err" :title="seg.error">{{ seg.msg }}</span>
        <!-- 2026-11-30 用户裁决：成功对号放到列表最右边（状态列不再带 ✓） -->
        <span v-if="seg.phase === 'done'" class="aroll-seg-check" title="该段已生成并取回">✓</span>
      </label>
    </div>
    <!-- 无段时：拆分中/拆分失败就地显示流程状态；否则显示引导 -->
    <div v-else-if="arollSegFlow.phase === 'splitting' || arollSegFlow.phase === 'failed'" class="aroll-status" :class="{ 'aroll-status-err': arollSegFlow.phase === 'failed' }">{{ arollSegFlow.msg }}</div>
    <div v-else class="aroll-hint">
      点「拆分声音（按自然停顿）」预览服务端切分的真实段窗口（只切分不生成，默认全选）；再上传上方数字人形象，点「提交生成任务」逐段生成并取回产物。
    </div>
    <!-- 信息行（2026-11-28 用户裁决「信息重复，只保留上面部分」：原拆分信息行+流程状态行两行常显
         同文、且重复「勾选后提交逐段生成」尾注——合并为一行=最新流程消息 · 已选 · 完成/失败） -->
    <div v-if="segs.length" class="aroll-info aroll-split-info" :class="{ 'aroll-status-err': arollSegFlow.phase === 'failed' }">
      {{ arollSegFlow.msg || arollSegsMsg }} · 已选 {{ selectedCount }}/{{ segs.length }} 段<template v-if="doneCount"> · 完成 {{ doneCount }}</template><template v-if="failedCount"> · 失败 {{ failedCount }}</template><template v-if="totalElapsed"> · 总时长 {{ totalElapsed }}（每段超时 {{ windowText }}）</template>
    </div>
    <div class="aroll-run-row">
      <TButton class="aroll-run" label="提交生成任务（逐段串行）" :loading="arollSegsBusy"
        :disabled="!canSubmit"
        :icon="segs.length && segs.every((x) => !x.selected || x.phase === 'done') ? 'check' : ''"
        :title="canSubmit
          ? '先整条模式切分派发一次（这份口播已派发过则跳过；段任务随之自动排队），再逐段生成：已自动排队的段直接接入跟踪不重复提交；失败段不传染；重试=再点提交自动续跑未完成段'
          : '先拆分声音、上传数字人形象并勾选停顿段'" @click="submit" />
      <TButton v-if="arollSegsBusy" label="停止" variant="secondary" size="small"
        title="停止：取消当前段，未启动段不再提交" @click="stop" />
    </div>
  </div>
</template>

<style scoped>
.aroll-pause { display: flex; flex-direction: column; gap: 8px; }
.aroll-title { font-size: 13px; font-weight: 600; color: var(--foreground); }
.aroll-err { font-size: 12px; color: var(--error, var(--destructive, #e5484d)); }
.aroll-error-box { line-height: 1.5; word-break: break-all; padding: 6px 8px; background: color-mix(in srgb, var(--error, #e5484d) 8%, transparent); border-radius: var(--radius-md, 6px); }
/* 数字人形象图片占位块（2026-11-28 用户裁决：点击上传/显图/再点重传；
   高度加大 1.5 倍、图片居中完整显示） */
.aroll-img-tile { position: relative; width: 200px; height: 132px; margin: 0 auto; border: 1.5px dashed color-mix(in srgb, var(--primary) 40%, var(--border)); border-radius: var(--radius-md, 8px); overflow: hidden; cursor: pointer; background: color-mix(in srgb, var(--primary) 4%, var(--surface-container)); transition: border-color var(--duration-fast), background var(--duration-fast); }
.aroll-img-tile:hover { border-color: var(--primary); background: color-mix(in srgb, var(--primary) 10%, var(--surface-container)); }
.aroll-img-tile.has-img { border-style: solid; }
.aroll-img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; margin: auto; }
.aroll-img-ph { position: absolute; inset: 0; display: flex; flex-direction: column; justify-content: center; align-items: center; gap: 4px; color: var(--muted-foreground); padding: 8px; }
.aroll-img-main { font-size: 12px; font-weight: 600; color: var(--foreground); }
.aroll-img-sub { font-size: 11px; color: var(--muted-foreground); }
.aroll-img-mask { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: rgba(0,0,0,.55); color: #fff; font-size: 12px; }
.aroll-hint { font-size: 12px; color: var(--muted-foreground); line-height: 1.5; }
.aroll-seg-list { display: flex; flex-direction: column; gap: 4px; max-height: 280px; overflow-y: auto; padding: 6px 8px; background: var(--surface-container); border-radius: var(--radius-md, 6px); }
.aroll-seg { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--foreground); cursor: pointer; min-width: 0; padding: 2px 4px; border-radius: 4px; }
.aroll-seg--cur { background: color-mix(in srgb, var(--primary) 10%, transparent); }
.aroll-seg--done { opacity: 0.75; }
.aroll-seg--failed { background: color-mix(in srgb, var(--error, #e5484d) 8%, transparent); }
.aroll-seg-label { flex: none; }
.aroll-seg-state { flex: none; font-size: 11px; color: var(--muted-foreground); }
/* 执行时间（2026-11-29 用户要求）：等宽数字防秒跳抖动；执行中主色 */
.aroll-seg-clock { flex: none; font-size: 11px; color: var(--muted-foreground); font-variant-numeric: tabular-nums; }
.aroll-seg-clock.is-running { color: var(--primary); font-weight: 600; }
/* 成功对号钉在行最右端（2026-11-30 用户裁决） */
.aroll-seg-check { margin-left: auto; flex: none; color: var(--success, #2e9e5b); font-weight: 700; }
.aroll-state-ok { color: var(--success, #2e9e5b); font-weight: 600; }
.aroll-state-err { color: var(--error, var(--destructive, #e5484d)); font-weight: 600; }
.aroll-seg-err { flex: 1 1 auto; min-width: 0; font-size: 11px; color: var(--error, var(--destructive, #e5484d)); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.aroll-split-info { line-height: 1.6; }
/* 拆分声音按钮整行占满（2026-11-28 用户裁决：与下方「提交生成任务」同宽同高）。
   前几轮只改了按钮自身不生效的根因：.aroll-row 一直是默认 block 容器，按钮上的
   flex:1 1 100% 在非 flex 父级里是空操作——行容器必须自己是 flex（.aroll-run-row
   正因如此能铺满）；width:100% 双保险=行容器即使被改回 block 也照常占满 */
.aroll-row { display: flex; align-items: center; gap: var(--space-3, 12px); }
.aroll-split-btn { flex: 1 1 100%; width: 100%; height: var(--size-input-height, 36px); }
.aroll-seg-bar { width: 100%; height: 8px; background: var(--surface-container); border-radius: 4px; overflow: hidden; }
.aroll-seg-fill { height: 100%; background: var(--primary); border-radius: 4px; transition: width 0.3s; }
.aroll-info { font-size: 11px; color: var(--muted-foreground); }
.aroll-log { display: flex; flex-direction: column; gap: 2px; max-height: 140px; overflow-y: auto; padding: 6px 8px; background: var(--surface-container); border-radius: var(--radius-md, 6px); }
.aroll-log-line { font-size: 11px; color: var(--muted-foreground); word-break: break-all; line-height: 1.4; }
.aroll-ok { font-size: 12px; color: var(--success, #2e9e5b); }
.aroll-status { font-size: 12px; color: var(--primary); }
.aroll-status-err { color: var(--error, var(--destructive, #e5484d)); }
.aroll-row :deep(.t-button), .aroll-run-row :deep(.t-button) { flex: 1 1 100%; height: var(--size-input-height, 36px); }
.aroll-run-row { display: flex; align-items: center; gap: var(--space-3, 12px); flex-wrap: wrap; }
.aroll-run { flex: 1 1 100%; }
</style>
