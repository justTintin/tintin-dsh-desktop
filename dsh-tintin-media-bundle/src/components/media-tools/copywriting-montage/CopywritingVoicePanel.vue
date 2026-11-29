<script setup lang="ts">
// ═══════════════════════════════════════════════════════════════
// CopywritingVoicePanel.vue — 文案智剪「口播声音」组（2026-11-29 用户裁决步骤重排）
// 自 CopywritingStep3Panel 迁出：批量声音克隆（参考声音/参考文案/模型/设置/开始克隆/
// 只重试失败项/进度）+ A-Roll 数字人 + 上传新样本 + 两个弹窗（克隆范围选择/设置声音克隆）。
// 挂载位置=第 1 步「文案口播」文案与脚本标签下方——分镜时长按已克隆声音的真实时长生成，
// 所以克隆必须发生在「生成分镜脚本」之前。
// ═══════════════════════════════════════════════════════════════
import { ref, computed, inject } from 'vue'
import TButton from '@/components/common/TButton.vue'
import TSelect from '@/components/common/TSelect.vue'
import { useFilePicker } from '@/composables/useFilePicker'
import { acceptFileDragOver } from '@/utils/fileUrl'
import { copywritingMontageShellKey } from './copywritingMontageUiContext'
import ArollPausePanel from './ArollPausePanel.vue'

const shell = inject(copywritingMontageShellKey)!
const { step } = shell
const {
  refSamples, selectedRefSample, refText, selectRefAudio, refPreviewUrl,
  ttsEngine, cloneParamsDlg, openCloneParams, closeCloneParams, saveCloneParams,
  qwen3Speaker, qwen3Instruct, qwen3Voices, qwen3VoicesLoading,
  voiceBusy, voiceProgress, cloneStatusLine, lastCloneFailedIds, retryFailedClones,
  startSynthesizeVoice,
  nsFilePath, nsName, nsText, nsError, nsSuccess, nsBusy, nsTranscribing,
  transcribeNewSample, uploadNewSampleRef,
  pathBasename,
  storyboards, activeStoryboardId,
} = shell.s

/** 声音克隆完成对号=数据派生（组件随步骤重挂本地 ref 清零——从产物推导跨步不丢） */
const cloneOk = computed(() => storyboards.value.some((t) => !!t.voiceAudioId))
// ── 克隆范围选择弹窗（2026-11-28 用户裁决：克隆声音先弹「选择哪个脚本」，像选择
//    素材的智能分配一样——缺省只勾激活脚本，勾多个=多脚本各自克隆一条整段口播）──
const clonePickDlg = ref<{ show: boolean; checked: Record<string, boolean> }>({ show: false, checked: {} })
const cloneTabs = computed(() => storyboards.value.filter((t) => t.narrative.trim()))
function openClonePick(): void {
  const checked: Record<string, boolean> = {}
  // 缺省=仅激活脚本（用户报障：此前两脚本一起克隆，正确节奏被打乱）
  for (const t of cloneTabs.value) checked[t.id] = t.id === activeStoryboardId.value
  clonePickDlg.value = { show: true, checked }
}
const cloneCheckedIds = computed(() => cloneTabs.value.filter((t) => clonePickDlg.value.checked[t.id]).map((t) => t.id))
function confirmClonePick(): void {
  clonePickDlg.value.show = false
  void startSynthesizeVoice({ onlyTabIds: cloneCheckedIds.value })
}

/** TTS 引擎下拉选项（2026-09-20 服务端 TTS 统一入口上线：QwenTTS 启用，
 *  value 对齐契约 engine=qwen3；修正历史拼写 idexttts→indextts。
 *  2026-09-28 服务端恢复 VoxCPM2（engine=voxcpm），加为第三选项） */
const TTS_ENGINE_OPTIONS = [
  { label: 'QwenTTS（Qwen3-TTS）', value: 'qwen3' },
  { label: 'VoxCPM2', value: 'voxcpm' },
  { label: 'IndexTTS（快速/情感）', value: 'indextts' },
]
/** 情感预设选项（IndexTTS emo_text 常用值，同声音克隆页） */
const TTS_EMO_OPTIONS = [
  { label: '开心', value: '开心' }, { label: '悲伤', value: '悲伤' }, { label: '激动', value: '激动' },
  { label: '温柔', value: '温柔' }, { label: '愤怒', value: '愤怒' }, { label: '恐惧', value: '恐惧' },
  { label: '惊讶', value: '惊讶' }, { label: '厌恶', value: '厌恶' }, { label: '平静', value: '平静' },
]

// ─ 页尾上传新样本（VoiceClone 底部上传区同款同处理：dropzone 点击/拖拽选文件，
//   useFilePicker 统一拖拽；选中后名称自动带出（去扩展名））──
const nsDragging = ref(false)
const {
  fileName: nsFileName,
  pickFile: pickNsFile,
  onDrop: onNsDrop,
  onDragOver: onNsDragOver,
  onDragLeave: onNsDragLeave,
} = useFilePicker({
  dialogTitle: '选择音频文件上传为样本',
  filters: [{ name: '音频', extensions: ['mp3', 'wav', 'm4a', 'flac', 'aac', 'ogg'] }],
  onPicked: (p) => {
    nsFilePath.value = p
    const base = pathBasename(p).replace(/\.[^.]+$/, '')
    if (base && !nsName.value) nsName.value = base
  },
})

function onNsDropForward(e: DragEvent): void {
  onNsDrop(e)
  nsDragging.value = false
}
/** 上传按钮可用性（模板内不做 `.trim()`——服务端/测试壳可能给非字符串占位） */
const canUploadSample = computed(() => !!nsFilePath.value && String(nsName.value ?? '').trim().length > 0)

// 参考声音下拉（用户裁决 2026-09-03：声音样本从服务端取，GET /voice/samples 与 VoiceClone 页同源；
// 尾项保留本地上传；选中样本自动带出参考文案（selectSample 口径））
const refAudioOptions = computed(() => [
  ...refSamples.value.map((s) => ({ label: s.name, value: `sample:${s.id}` })),
  ...(refSamples.value.length ? [] : [{ label: '未找到预设声音样本', value: '' }]),
])
function onRefAudioChange(v: string | number): void { selectRefAudio(String(v)) }
</script>

<template>
  <!-- 批量声音克隆（2026-09-21 用户裁决：批量生成的所有脚本的声音克隆；
       2026-11-29 迁入第 1 步：声音定了，第 2 步分镜的时长才准） -->
  <section class="sb-side-g">
    <div class="sb-side-title">批量声音克隆（全部分镜脚本）</div>
    <div class="row ref-row">
      <label class="label">参考声音:</label>
      <TSelect :model-value="selectedRefSample ? `sample:${selectedRefSample.id}` : ''" :options="refAudioOptions" class="grow" @update:model-value="onRefAudioChange" />
    </div>
    <audio v-if="refPreviewUrl" :src="refPreviewUrl" controls preload="auto" class="ref-audio" />
    <div class="row">
      <label class="label">参考文案:</label>
      <textarea v-model="refText" rows="5" class="input grow ref-text" placeholder="可选，填入样本台词..."></textarea>
    </div>
    <div class="row">
      <label class="label">模型选择:</label>
      <TSelect v-model="ttsEngine" :options="TTS_ENGINE_OPTIONS" class="tts-engine-select" />
      <TButton label="设置声音克隆" variant="secondary" size="small" @click="openCloneParams" />
    </div>
    <div class="row clone-run-row">
      <TButton class="clone-run" label="开始声音克隆" :loading="voiceBusy" :icon="cloneOk ? 'check' : ''" title="选择要克隆的脚本后开始（缺省勾选当前脚本）" @click="openClonePick" />
      <TButton v-if="lastCloneFailedIds.length" label="只重试失败项" variant="secondary"
        :loading="voiceBusy" title="仅重新克隆上一轮失败的分镜声音（已成功的不重克）"
        @click="retryFailedClones" />
    </div>
    <template v-if="voiceBusy">
      <!-- 状态行两态：合成中 / 全部产物已落盘、主进程仍在做字幕对齐（文案见 cloneStatusLineOf） -->
      <div class="concat-status-line">{{ cloneStatusLine }}</div>
      <div class="clone-progress-bar"><div class="clone-progress-fill" :style="{ width: voiceProgress + '%' }"></div></div>
    </template>
  </section>

  <!-- A-Roll 数字人（2026-11-28 自视频素材步迁入；按自然停顿段制） -->
  <section class="sb-side-g">
    <ArollPausePanel />
  </section>

  <!-- 上传新样本（2026-11-28 用户裁决：放整界面底部全宽；无想要的声音样本时用） -->
  <section v-if="step === 0" class="ns-section">
    <div class="ns-title">没有想要的样本？上传音频创建新样本</div>
    <div
      class="dropzone"
      :class="{ 'is-active': nsDragging, 'has-file': !!nsFilePath }"
      @click="pickNsFile"
      @drop.prevent="onNsDropForward"
      @dragover.prevent="acceptFileDragOver($event); onNsDragOver(); nsDragging = true"
      @dragleave.prevent="onNsDragLeave(); nsDragging = false"
    >
      <div class="dropzone__text">
        <template v-if="!nsFilePath">
          <span class="dropzone__main">点击选择音频或拖拽到此处</span>
          <span class="dropzone__hint">支持 MP3 / WAV / M4A / FLAC</span>
        </template>
        <template v-else>
          <span class="dropzone__main">{{ nsFileName }}</span>
          <span class="dropzone__hint">点击重新选择</span>
        </template>
      </div>
    </div>
    <div v-if="nsFilePath" class="ns-fields">
      <div class="ns-field">
        <label class="ns-label">样本名称 *</label>
        <input v-model="nsName" class="input" placeholder="例：小美-温柔女声" />
      </div>
      <div class="ns-field">
        <div class="ns-field-head">
          <label class="ns-label">对应文字（可选）</label>
          <TButton label="识别参考文字" size="small" :loading="nsTranscribing" :disabled="!nsFilePath" @click="transcribeNewSample" />
        </div>
        <textarea v-model="nsText" class="input ns-textarea" rows="2" placeholder="与参考音频一致的文字；也可点击右侧按钮自动识别"></textarea>
      </div>
      <div class="ns-actions">
        <TButton label="上传为样本" icon="upload" :loading="nsBusy" :disabled="!canUploadSample" @click="uploadNewSampleRef" />
      </div>
      <div v-if="nsError" class="ns-msg ns-err">{{ nsError }}</div>
      <div v-if="nsSuccess" class="ns-msg ns-ok">{{ nsSuccess }}</div>
    </div>
  </section>

  <!-- 克隆范围选择（2026-11-28 用户裁决：克隆声音先选脚本——像选择素材的智能
       分配形态；缺省只勾激活脚本，勾多个=各自克隆一条整段口播） -->
  <div v-if="clonePickDlg.show" class="modal-mask" @click.self="clonePickDlg.show = false">
    <div class="modal clone-pick-modal">
      <span class="modal-title">选择要克隆声音的脚本</span>
      <span class="hint">勾选要克隆的分镜脚本（缺省勾选当前脚本）；每份脚本各自克隆一条整段口播。</span>
      <div class="clone-pick-list">
        <label v-for="t in cloneTabs" :key="t.id" class="clone-pick-row">
          <input v-model="clonePickDlg.checked[t.id]" type="checkbox" />
          <span class="clone-pick-name" :title="t.name">{{ t.name }}</span>
          <span class="clone-pick-info">{{ t.narrative.length }} 字<template v-if="t.voiceWav"> · 已有声</template><template v-if="t.id === activeStoryboardId"> · 当前</template></span>
        </label>
        <span v-if="!cloneTabs.length" class="muted">没有可克隆的旁白：请先在「文案编写」页生成文案。</span>
      </div>
      <div class="row between clone-pick-actions">
        <span class="muted">已选 {{ cloneCheckedIds.length }}/{{ cloneTabs.length }} 个脚本</span>
        <div class="row">
          <TButton label="取消" plain @click="clonePickDlg.show = false" />
          <TButton label="开始克隆" :loading="voiceBusy" :disabled="!cloneCheckedIds.length" @click="confirmClonePick" />
        </div>
      </div>
    </div>
  </div>

  <div v-if="cloneParamsDlg.show" class="modal-mask" @click.self="closeCloneParams">
    <div class="modal">
      <span class="modal-title">设置声音克隆</span>
      <span class="hint">以下参数在克隆声音时随每次 TTS 请求发送（当前引擎：{{ cloneParamsDlg.engine === 'qwen3' ? 'QwenTTS' : cloneParamsDlg.engine === 'voxcpm' ? 'VoxCPM2' : 'IndexTTS' }}）</span>
      <template v-if="cloneParamsDlg.engine === 'indextts'">
        <div class="cp-field">
          <div class="row between">
            <span class="label">语速（duration_factor）</span>
            <span class="cp-value">{{ cloneParamsDlg.factor.toFixed(1) }}x</span>
          </div>
          <input v-model.number="cloneParamsDlg.factor" type="range" min="0.5" max="2" step="0.1" class="grow" />
          <div class="row between cp-labels"><span>0.5x 慢</span><span>1.0x 正常</span><span>2.0x 快</span></div>
        </div>
        <div class="cp-field">
          <span class="label">情感选择（emo_text，可选）</span>
          <TSelect :model-value="cloneParamsDlg.emo" :options="TTS_EMO_OPTIONS" placeholder="不选择则使用样本默认情感" @update:model-value="(v: string | number) => (cloneParamsDlg.emo = String(v))" />
        </div>
        <div class="cp-field">
          <div class="row between">
            <span class="label">情感强度（emo_alpha）</span>
            <span class="cp-value">{{ cloneParamsDlg.alpha.toFixed(1) }}</span>
          </div>
          <input v-model.number="cloneParamsDlg.alpha" type="range" min="0" max="1" step="0.1" class="grow" />
        </div>
      </template>
      <template v-else-if="cloneParamsDlg.engine === 'qwen3'">
        <div class="cp-field">
          <span class="label">预置音色（speaker，可选）</span>
          <TSelect :model-value="qwen3Speaker" :options="qwen3Voices" :loading="qwen3VoicesLoading" placeholder="不选择则按参考样本克隆音色" @update:model-value="(v: string | number) => (qwen3Speaker = String(v))" />
        </div>
        <div class="cp-field">
          <span class="label">指令文本（instruct，可选）</span>
          <input v-model="qwen3Instruct" type="text" placeholder="用自然语言描述语气/语速，如：用轻快的语速说" />
          <span class="hint">QwenTTS 不支持语速/情感数值参数；语气与语速请用指令文本描述</span>
        </div>
      </template>
      <template v-else-if="cloneParamsDlg.engine === 'voxcpm'">
        <div class="cp-field">
          <span class="hint">VoxCPM2 克隆参数只有「样本参考文本」（ref_text，必填——由样本转写自动填充，右侧可编辑）。不支持 IndexTTS 的语速/情感数值参数，也不支持 QwenTTS 的预置音色/指令文本。合成时长契约无上限声明，长文案由宿主按句拆分拼接。</span>
        </div>
      </template>
      <div class="cp-field">
        <div class="row between">
          <span class="label">句间停顿（毫秒）</span>
          <span class="cp-value">{{ cloneParamsDlg.pause > 0 ? cloneParamsDlg.pause + 'ms' : '默认（无额外停顿）' }}</span>
        </div>
        <input v-model.number="cloneParamsDlg.pause" type="range" min="0" max="3000" step="100" class="grow" />
        <div class="row between cp-labels"><span>0 关</span><span>1500ms</span><span>3000ms</span></div>
        <span class="cp-tip">句间插入服务端停顿标记（((pause=毫秒))），精确控制停顿；每处标记将拆段分别合成，文案较长时耗时增加。2026-09-18：凑音频长度不再依赖停顿（变速拉满仍不足时客户端自动尾部补静音至视频时长）；设了停顿字幕也会精确对齐</span>
      </div>
      <div class="modal-actions">
        <TButton label="取消" plain @click="closeCloneParams" />
        <TButton label="保存" @click="saveCloneParams" />
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 组卡片（与 Step1/Step3 的 sb-side-g 同款；本组件自带作用域） */
.sb-side-g { display: flex; flex-direction: column; gap: 8px; padding: var(--space-5); background: var(--card); border: 1px solid var(--border); border-radius: var(--radius-lg); }
.sb-side-title { font-size: 13px; font-weight: 600; color: var(--foreground); }
.row { display: flex; align-items: center; gap: var(--space-3); flex-wrap: wrap; }
.row.between { justify-content: space-between; }
.label { white-space: nowrap; font-size: 13px; font-weight: 600; color: var(--foreground); }
.muted { color: var(--muted-foreground); font-size: 12px; }
.hint { color: var(--muted-foreground); font-size: 12px; }
.input { height: 32px; padding: 0 10px; background: var(--card); border: 1px solid var(--border); border-radius: var(--radius-md); color: var(--foreground); outline: none; font-size: 13px; }
.input:focus { border-color: var(--primary); }
.input.grow { flex: 1; min-width: 120px; }
.clone-run-row { display: flex; flex-wrap: wrap; gap: var(--space-3); width: 100%; }
.clone-run-row :deep(.t-button), .clone-run { flex: 1 1 100%; }
.ref-row :deep(.t-select) { flex: 1 1 0; width: auto; min-width: 0; }
.ref-audio { height: 32px; width: 100%; flex: 0 1 auto; }
.ref-text { height: auto; min-height: 132px; padding: 6px 10px; line-height: 1.5; font-family: inherit; resize: vertical; }
.concat-status-line { font-size: 11px; color: var(--primary); margin: 4px 0 2px; }
.clone-progress-bar { width: 100%; height: 8px; background: var(--surface-container); border-radius: 4px; overflow: hidden; }
.clone-progress-fill { height: 100%; background: var(--primary); border-radius: 4px; transition: width 0.3s; }
.tts-engine-select { width: 220px; flex: none; }
/* 上传新样本 */
.ns-section { display: flex; flex-direction: column; gap: var(--space-3); }
.ns-title { font-size: var(--font-size-lead); font-weight: var(--font-weight-semibold); color: var(--foreground); }
.dropzone { display: flex; align-items: center; gap: var(--space-3); min-height: 120px; padding: var(--space-5);
  background: color-mix(in srgb, var(--primary) 6%, var(--surface-container));
  border: 1.5px dashed color-mix(in srgb, var(--primary) 40%, var(--border));
  border-radius: var(--radius-lg); color: var(--muted-foreground); cursor: pointer;
  transition: border-color var(--duration-fast), background var(--duration-fast); }
.dropzone:hover, .dropzone.is-active { border-color: var(--primary); background: color-mix(in srgb, var(--primary) 12%, var(--surface-container)); }
.dropzone.has-file { border-style: solid; color: var(--foreground); }
.dropzone__text { display: flex; flex-direction: column; gap: 2px; }
.dropzone__main { font-size: var(--font-size-body); font-weight: var(--font-weight-medium); color: var(--foreground); }
.dropzone__hint { font-size: var(--font-size-caption); color: var(--muted-foreground); }
.ns-fields { display: flex; flex-direction: column; gap: var(--space-3); }
.ns-field { display: flex; flex-direction: column; gap: var(--space-2); }
.ns-label { font-size: var(--font-size-caption); font-weight: var(--font-weight-medium); color: var(--foreground-muted); }
.ns-field-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); }
.ns-textarea { min-height: 56px; resize: vertical; }
.ns-actions { display: flex; justify-content: flex-end; }
.ns-msg { font-size: var(--font-size-caption); }
.ns-err { color: var(--error, var(--destructive, #e5484d)); }
.ns-ok { color: var(--success, #2e9e5b); }
/* 弹窗 */
.modal-mask { position: fixed; inset: 0; z-index: 1002; display: flex; align-items: center; justify-content: center; background: rgba(0,0,0,.7); }
.modal { display: flex; flex-direction: column; gap: 12px; width: 440px; max-width: 90vw; max-height: 80vh; padding: 20px; background: var(--card); border: 1px solid var(--border); border-radius: var(--radius-lg); }
.modal-title { font-size: 15px; font-weight: 600; }
.modal-actions { display: flex; justify-content: flex-end; gap: 8px; }
.clone-pick-modal { width: 480px; }
.clone-pick-list { display: flex; flex-direction: column; gap: 4px; max-height: 300px; overflow-y: auto; padding: 6px 8px; background: var(--surface-container); border-radius: var(--radius-md, 6px); }
.clone-pick-row { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--foreground); cursor: pointer; min-width: 0; padding: 4px; border-radius: 4px; }
.clone-pick-row:hover { background: color-mix(in srgb, var(--primary) 8%, transparent); }
.clone-pick-name { flex: none; max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.clone-pick-info { flex: 1 1 auto; min-width: 0; text-align: right; color: var(--muted-foreground); font-size: 11px; }
.clone-pick-actions { margin-top: 4px; }
.cp-field { display: flex; flex-direction: column; gap: 6px; }
.cp-value { font-size: 13px; font-weight: 700; color: var(--primary); }
.cp-labels { font-size: 11px; color: var(--muted-foreground); }
.cp-tip { font-size: 11px; color: var(--muted-foreground); line-height: 1.5; }
</style>
