<script setup lang="ts">
// ═══════════════════════════════════════════════════════════════
// CopywritingStep3Panel.vue — 智能混剪 口播配音面板（2026-11-28 用户裁决左右布局重构）
// 左=分镜脚本（CopywritingStoryboard sidePanel 主列）；右=口播文案及声音/批量声音
// 克隆（含配置）/拆分声音（按自然停顿）/A-Roll 数字人（ArollPausePanel）/样本上传，
// 全部经 #side 槽注入（分割线可拖，与视频素材步同交互形态）。
// 2026-11-28 A-Roll 退役按镜制：原「拆分声音到分镜脚本」按钮与按镜拆分机械删除，
// 拆分改按自然停顿（服务端更新接口，落地前按钮禁用态）；A-Roll 组自视频素材步迁入。
// ═══════════════════════════════════════════════════════════════
import { ref, computed, inject } from 'vue'
import TButton from '@/components/common/TButton.vue'
import TSelect from '@/components/common/TSelect.vue'
import VdStepBar from '../VdStepBar.vue'
import { useFilePicker } from '@/composables/useFilePicker'
import { toFileUrl, acceptFileDragOver } from '@/utils/fileUrl'
import { copywritingMontageShellKey } from './copywritingMontageUiContext'
import CopywritingStoryboard from './CopywritingStoryboard.vue'
import ArollPausePanel from './ArollPausePanel.vue'

const shell = inject(copywritingMontageShellKey)!
const { step, go, steps } = shell
const {
  activeNarrative,
  activeStoryboard,
  refSamples,
  selectedRefSample,
  refText,
  selectRefAudio,
  ttsSteps,
  ttsCfg,
  ttsSpeedMin,
  voiceProgress, cloneStatusLine, lastCloneFailedIds, retryFailedClones,
  ttsEngine, qwen3Speaker, qwen3Instruct, qwen3Voices, qwen3VoicesLoading,
  cloneParamsDlg,
  openCloneParams,
  closeCloneParams,
  saveCloneParams,
  voiceBusy,
  refPreviewUrl,
  nsFilePath,
  nsName,
  nsText,
  nsError,
  nsSuccess,
  nsBusy,
  nsTranscribing,
  transcribeNewSample,
  uploadNewSampleRef,
  startSynthesizeVoice,
  fmtDur,
  pathBasename,
  storyboards,
  activeStoryboardId,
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
// 2026-09-20 用户裁决：QwenTTS 为默认引擎，选项置顶
const TTS_ENGINE_OPTIONS = [
  { label: 'QwenTTS（Qwen3-TTS）', value: 'qwen3' },
  { label: 'VoxCPM2', value: 'voxcpm' },
  { label: 'IndexTTS（快速/情感）', value: 'indextts' },
]
/** 情感预设选项（IndexTTS emo_text 常用值，同声音克隆页） */
const TTS_EMO_OPTIONS = [
  { label: '开心', value: '开心' },
  { label: '悲伤', value: '悲伤' },
  { label: '激动', value: '激动' },
  { label: '温柔', value: '温柔' },
  { label: '愤怒', value: '愤怒' },
  { label: '恐惧', value: '恐惧' },
  { label: '惊讶', value: '惊讶' },
  { label: '厌恶', value: '厌恶' },
  { label: '平静', value: '平静' },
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


// 参考声音下拉（用户裁决 2026-09-03：声音样本从服务端取，GET /voice/samples 与 VoiceClone 页同源；
// 尾项保留本地上传；选中样本自动带出参考文案（selectSample 口径））
const refAudioOptions = computed(() => [
  ...refSamples.value.map((s) => ({ label: s.name, value: `sample:${s.id}` })),
  ...(refSamples.value.length ? [] : [{ label: '未找到预设声音样本', value: '' }]),
])
function onRefAudioChange(v: string | number): void { selectRefAudio(String(v)) }
</script>

<template>
      <!-- 2026-11-05 用户裁定：步骤条布局等级最高——显示在卡片框上面（与上一步/下一步同层） -->
      <VdStepBar :step="step" :steps="steps" @go="go" />
      <!-- 2026-11-28 用户裁决：口播配音改左右布局（同视频素材步形态）——左=分镜脚本，
           右=口播文案及声音/批量声音克隆/拆分声音/A-Roll 数字人/样本上传（#side 注入） -->
      <CopywritingStoryboard mode="voice" side-panel>
        <template #side>
          <!-- 口播文案及声音（2026-11-28：voice 态右栏自持全量文案框+播放条，
               不再顶置左列；与激活分镜绑定，随标签切换） -->
          <section class="sb-side-g s3-side-g">
            <div class="sb-side-title">口播文案及声音</div>
            <div v-if="activeNarrative.trim()" class="carry-copy">
              <textarea readonly rows="6" class="input carry-textarea">{{ activeNarrative }}</textarea>
            </div>
            <div v-else class="muted">先在「文案编写」页生成文案与分镜脚本，再点击「开始声音克隆」生成声音</div>
            <div v-if="activeStoryboard?.voiceWav" class="s3-voice-row">
              <span class="s3-voice-lbl">克隆声音</span>
              <audio :key="activeStoryboard.voiceWav" class="s3-voice-audio" controls preload="auto"
                :src="toFileUrl(activeStoryboard.voiceWav)"
                :title="`分镜「${activeStoryboard.name}」克隆声音（${activeStoryboard.voiceDurSec > 0 ? fmtDur(activeStoryboard.voiceDurSec) : '时长未知'}）`" />
              <span class="s3-voice-dur" :class="{ none: !activeStoryboard.voiceDurSec }">{{ activeStoryboard.voiceDurSec > 0 ? fmtDur(activeStoryboard.voiceDurSec) : '--:--' }}</span>
            </div>
          </section>

          <!-- 批量声音克隆（2026-09-21 用户裁决：批量生成的所有脚本的声音克隆；
               2026-11-28 迁入右栏，含「配置」=模型选择+设置声音克隆弹窗） -->
          <section class="sb-side-g s3-side-g">
            <div class="sb-side-title">批量声音克隆（全部分镜脚本）</div>
            <div class="row ref-row">
              <label class="label">参考声音:</label>
              <TSelect :model-value="selectedRefSample ? `sample:${selectedRefSample.id}` : ''" :options="refAudioOptions" class="grow" @update:model-value="onRefAudioChange" />
            </div>
            <!-- 2026-11-28 用户裁决：样本播放条换行独立整行（窄右栏不挤占选择框） -->
            <audio v-if="refPreviewUrl" :src="refPreviewUrl" controls preload="auto" class="ref-audio" />
            <div class="row">
              <label class="label">参考文案:</label>
              <!-- 2026-11-28 用户裁决：默认 5 行 -->
              <textarea v-model="refText" rows="5" class="input grow ref-text" placeholder="可选，填入样本台词..."></textarea>
            </div>
            <div class="row">
              <label class="label">模型选择:</label>
              <TSelect v-model="ttsEngine" :options="TTS_ENGINE_OPTIONS" class="tts-engine-select" />
              <TButton label="设置声音克隆" variant="secondary" size="small" @click="openCloneParams" />
            </div>
            <!-- 2026-11-28 用户裁决：开始声音克隆换行占整行（窄右栏不与模型选择挤排） -->
            <div class="row clone-run-row">
              <TButton class="clone-run" label="开始声音克隆" :loading="voiceBusy" :icon="cloneOk ? 'check' : ''" title="选择要克隆的脚本后开始（缺省勾选当前脚本）" @click="openClonePick" />
              <TButton v-if="lastCloneFailedIds.length" label="只重试失败项" variant="secondary"
                :loading="voiceBusy" title="仅重新克隆上一轮失败的分镜声音（已成功的不重克）"
                @click="retryFailedClones" />
            </div>
            <template v-if="voiceBusy">
              <!-- 状态行两态（2026-11-29 用户报障「声音克隆已经完成了，但按钮还在处理」）：合成中=「正在
                   克隆声音 k/n…」；全部产物 wav 已落盘、主进程仍在做字幕对齐=「声音已生成…正在对齐
                   字幕…」。批次返回即释放按钮，口播上传音频库+脚本同步转后台（文案见 cloneStatusLineOf） -->
              <div class="concat-status-line">{{ cloneStatusLine }}</div>
              <div class="clone-progress-bar"><div class="clone-progress-fill" :style="{ width: voiceProgress + '%' }"></div></div>
            </template>
          </section>

          <!-- A-Roll 数字人（2026-11-28 自视频素材步迁入；按自然停顿段制） -->
          <section class="sb-side-g s3-side-g">
            <ArollPausePanel />
          </section>

          <!-- 上传新样本区迁出右栏（2026-11-28 用户裁决：放整界面底部，见面板尾部） -->
        </template>
      </CopywritingStoryboard>

      <!-- 上传新样本（2026-11-28 用户裁决：原页尾区放整界面底部全宽；无想要的声音样本时用） -->
      <section v-if="step === 1" class="ns-section ns-section--bottom">
        <div class="ns-title">没有想要的样本？上传音频创建新样本</div>
            <div
              class="dropzone"
              :class="{ 'is-active': nsDragging, 'has-file': !!nsFilePath }"
              @click="pickNsFile"
              @drop.prevent="onNsDropForward"
              @dragover.prevent="acceptFileDragOver($event); onNsDragOver(); nsDragging = true"
              @dragleave.prevent="onNsDragLeave(); nsDragging = false"
            >
              <svg v-if="!nsFilePath" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" />
              </svg>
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
                <TButton label="上传为样本" icon="upload" :loading="nsBusy" :disabled="!nsFilePath || !nsName.trim()" @click="uploadNewSampleRef" />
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
          <!-- 2026-09-20 用户裁决：按引擎显示各自设置——语速/情感为 IndexTTS 专属（QwenTTS 忽略，曾致「变速不起作用」） -->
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
.card { display: flex; flex-direction: column; gap: var(--space-4); padding: var(--space-5); background: var(--card); border: 1px solid var(--border); border-radius: var(--radius-lg); }
/* 右栏注入组（#side 槽内容带本组件作用域——sb-side-g/sb-side-title 需本面板同款
   定义，与 CopywritingStoryboard 内右栏组样式保持一致，见 Step2Panel 同款先例） */
.s3-side-g { display: flex; flex-direction: column; gap: 8px; padding: var(--space-5); background: var(--card); border: 1px solid var(--border); border-radius: var(--radius-lg); }
.sb-side-title { font-size: 13px; font-weight: 600; color: var(--foreground); }
.row { display: flex; align-items: center; gap: var(--space-3); flex-wrap: wrap; }
.row.between { justify-content: space-between; }
/* 2026-11-28 用户裁决：label 不随窄列折字（竖排「模型/选/择」修正） */
.label { white-space: nowrap; }
/* 开始声音克隆整行占满（2026-11-28 用户裁决：布局占满）；只重试失败项同行续排 */
.clone-run-row { display: flex; flex-wrap: wrap; gap: var(--space-3); width: 100%; }
.clone-run-row :deep(.t-button), .clone-run { flex: 1 1 100%; }
.label { font-size: 13px; font-weight: 600; color: var(--foreground); }
.muted { color: var(--muted-foreground); font-size: 12px; }
.hint { color: var(--muted-foreground); font-size: 12px; }
.sb-info { font-size: 12px; color: var(--muted-foreground); }
.input { height: 32px; padding: 0 10px; background: var(--card); border: 1px solid var(--border); border-radius: var(--radius-md); color: var(--foreground); outline: none; font-size: 13px; }
.input:focus { border-color: var(--primary); }
.input.grow { flex: 1; min-width: 120px; }
/* 弹窗（设置声音克隆） */
.modal-mask {
  position: fixed; inset: 0; z-index: 1002; display: flex; align-items: center; justify-content: center;
  background: rgba(0,0,0,.7);
}
.modal {
  display: flex; flex-direction: column; gap: 12px; width: 440px; max-width: 90vw; max-height: 80vh;
  padding: 20px; background: var(--card); border: 1px solid var(--border); border-radius: var(--radius-lg);
}
.modal-title { font-size: 15px; font-weight: 600; }
.modal-actions { display: flex; justify-content: flex-end; gap: 8px; }
/* 参考声音行（播放条与样本下拉同行；TSelect 根默认 width:100% 曾把播放条挤下一行） */
.ref-row :deep(.t-select) { flex: 1 1 0; width: auto; min-width: 0; }
.ref-audio { height: 32px; width: 100%; flex: 0 1 auto; }
/* 参考文案（默认 5 行；可纵向拉伸；源序在 .input 之后覆盖其 height:32px） */
.ref-text {
  height: auto; min-height: 132px; padding: 6px 10px;
  line-height: 1.5; font-family: inherit; resize: vertical;
}
/* 克隆进度（确定性进度条，2026-11-05 用户报障原生 progress 暗色下不可见） */
.concat-status-line { font-size: 11px; color: var(--primary); margin: 4px 0 2px; }
.clone-progress-bar { width: 100%; height: 8px; background: var(--surface-container); border-radius: 4px; overflow: hidden; }
.clone-progress-fill { height: 100%; background: var(--primary); border-radius: 4px; transition: width 0.3s; }
.clone-row { align-items: center; flex-wrap: nowrap; }
.clone-row :deep(.t-button) { height: var(--size-input-height); }
/* 引擎选择+设置按钮同行不换行 */
.clone-eng-row { flex-wrap: nowrap; }
/* TTS 引擎下拉（不占满） */
.tts-engine-select { width: 220px; flex: none; }
/* 克隆范围选择弹窗（2026-11-28） */
.clone-pick-modal { width: 480px; }
.clone-pick-list { display: flex; flex-direction: column; gap: 4px; max-height: 300px; overflow-y: auto; padding: 6px 8px; background: var(--surface-container); border-radius: var(--radius-md, 6px); }
.clone-pick-row { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--foreground); cursor: pointer; min-width: 0; padding: 4px; border-radius: 4px; }
.clone-pick-row:hover { background: color-mix(in srgb, var(--primary) 8%, transparent); }
.clone-pick-name { flex: none; max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.clone-pick-info { flex: 1 1 auto; min-width: 0; text-align: right; color: var(--muted-foreground); font-size: 11px; }
.clone-pick-actions { margin-top: 4px; }
/* 设置声音克隆弹窗 */
.cp-field { display: flex; flex-direction: column; gap: 6px; }
.cp-value { font-size: 13px; font-weight: 700; color: var(--primary); }
.cp-labels { font-size: 11px; color: var(--muted-foreground); }
.cp-tip { font-size: 11px; color: var(--muted-foreground); line-height: 1.5; }
/* 口播文案带（右栏组内；确认合成后自动填入各行配音文案） */
.carry-copy { display: flex; flex-direction: column; gap: 6px; }
/* 内容区高度（2026-09-30 用户裁决：192px，rows 6 同步） */
.carry-textarea {
  height: auto; min-height: 192px; padding: 8px 10px;
  line-height: 1.6; font-family: inherit; resize: vertical;
}
/* 克隆声音播放条（右栏组内单行：名称定宽在左、时长在右，audio 吃中间剩余宽度） */
.s3-voice-row { display: flex; align-items: center; gap: 8px; }
.s3-voice-lbl { flex: none; font-size: 12px; font-weight: 600; color: var(--foreground); }
.s3-voice-audio { flex: 1 1 auto; width: auto; min-width: 0; height: 32px; }
.s3-voice-dur { flex: none; font-size: 11px; font-weight: 700; color: var(--success); }
.s3-voice-dur.none { color: var(--muted-foreground); font-weight: 400; }
/* 页尾上传新样本（VoiceClone upload-section 同款卡片 + dropzone 拖拽区） */
.ns-title {
  font-size: var(--font-size-lead); font-weight: var(--font-weight-semibold);
  color: var(--foreground);
}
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
</style>
