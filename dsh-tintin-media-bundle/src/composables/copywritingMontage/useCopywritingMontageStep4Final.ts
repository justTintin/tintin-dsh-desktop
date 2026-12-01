// ═══════════════════════════════════════════════════════════════
// useCopywritingMontageStep4Final.ts — 智能混剪 Step4 特效包装/BGM/剪映导出编排（铁律 10 拆分，2026-09-19）
// 自 useCopywritingMontage.ts 纯搬迁（IRON-02 五项 checklist；蓝图见
// docs/智能混剪拆分迁移映射_2026-09-18.md §五 Step4）。
// 跨步依赖经 ctx 注入：共享运行时 + Step2（assemblePlans/concatTransition/
//   sharedProductInfo）+ Step1 splitResolution + Step3 全套消费（voiceRows/
//   voiceDirInput/文字模板与花字字幕状态/runDubBatch/nextVoiceChannel 等）+
//   上提 ref（finalBusy/finalProgress/finalDone/finalVideoList/finalVideoPath/
//   step4Candidates）。
// ═══════════════════════════════════════════════════════════════
import { ref, computed, watch } from 'vue'
import type { Ref } from 'vue'
import { clientError } from '../../utils/clientLog'
import { readCacheDir } from '../useSettingsConfig'
import {
  buildBgmGenPayload, parseBgmGenResponse, resolveOutFinalDir, collectMixCandidates,
  srcDirName,
  buildFinalTasks, fmtBgmTime, inputNameFromFinalPath,
  pathBasename,
  resolveOutMontageDir, textFxStyleOf,
  type BgmGenPayload, type PrecomposePlan, type VoiceRow,
} from '../copywritingMontageLogic'
import { notify, unwrapIpc, errText, joinPath } from './context'
import { buildBoundaryTransitions } from '../copywritingMontageStep2ConcatLogic.ts'
import { applyVoiceCoverFit } from '../copywritingMontageStep4FxBgmLogic.ts'
import { useCopywritingMontageStep3Voice } from './useCopywritingMontageStep3Voice'
import { useCopywritingMontageBgmGen } from './useCopywritingMontageBgmGen'
import { useCopywritingMontageBgmPlayer } from './useCopywritingMontageBgmPlayer'
import { useCopywritingMontageStep4Openfilm } from './useCopywritingMontageStep4Openfilm'
import { createMaterialUsageReporter } from './usageReportLogic'

type CopywritingStep3Api = ReturnType<typeof useCopywritingMontageStep3Voice>

export interface MontageStep4Context {
  statusText: Ref<string>
  ensureServerUrl: () => Promise<string>
  toAbsolute: (url: string) => string
  assemblePlans: Ref<PrecomposePlan[]>
  concatTransition: Ref<string>
  sharedProductInfo: Ref<{ brand: string; product: string; model: string; extra: string }>
  /** 激活分镜的产品快照（2026-09-30 用户裁决：草稿名产品回退源——全局产品为空时用） */
  activeProductBrief: () => string
  splitResolution: Ref<string>
  voiceRows: Ref<VoiceRow[]>
  voiceDirInput: Ref<string>
  runDubBatch: CopywritingStep3Api["runDubBatch"]
  nextVoiceChannel: CopywritingStep3Api["nextVoiceChannel"]
  loadTextTemplates: CopywritingStep3Api["loadTextTemplates"]
  refreshTextFxTracks: CopywritingStep3Api["refreshTextFxTracks"]
  currentMatchTemplateIds: CopywritingStep3Api["currentMatchTemplateIds"]
  resolveKeywordHits: CopywritingStep3Api["resolveKeywordHits"]
  scanVoiceDir: CopywritingStep3Api["scanVoiceDir"]
  activeTextPool: CopywritingStep3Api["activeTextPool"]
  activeTextCount: CopywritingStep3Api["activeTextCount"]
  selectedFancyTemplate: CopywritingStep3Api["selectedFancyTemplate"]
  selectedSubtitlePreset: CopywritingStep3Api["selectedSubtitlePreset"]
  selectedFontFamily: CopywritingStep3Api["selectedFontFamily"]
  addSubtitles: Ref<boolean>
  subtitleStyleKey: Ref<string>
  subtitleBgOpacity: Ref<number>
  subtitleAnimKey: Ref<string>
  fancyEnabled: Ref<boolean>
  fancyStyle: Ref<string>
  fancyPosition: Ref<string>
  textFxEnabled: Ref<boolean>
  lutRestore: Ref<boolean>
  lutId: Ref<string>
  textTemplateId: Ref<string>
  textKeywordDensity: Ref<string>
  subtitleFontSize: Ref<number>
  clearVoiceProgressListener: CopywritingStep3Api["clearVoiceProgressListener"]
  finalBusy: Ref<boolean>
  finalProgress: Ref<number>
  finalDone: Ref<boolean>
  finalVideoList: Ref<Array<{ name: string; path: string }>>
  finalVideoPath: Ref<string>
  step4Candidates: Ref<string[]>
  /** 2026-09-22 用户裁决：候选↔分镜按 tabId 精确解析（方案携带 tabId）——原
   *  getTabVoiceWavs 过滤未生成 tab 与 getTabNarratives 不过滤口径不一致，
   *  候选按下标错位会拿错声音/旁白。返回结构化 tab（或 null）；
   *  2026-09-23 用户裁决：增每脚本视频设置（transition 供逐边界转场按 tab 消费） */
  getTabById: (id: string) => { voiceWav: string; narrative: string; transition?: string; shots: Array<{ sfxWavLocal?: string; sfxDurSec?: number }> } | null
}

export function useCopywritingMontageStep4Final(ctx: MontageStep4Context) {
  const {
    statusText, ensureServerUrl, toAbsolute, assemblePlans, concatTransition,
    sharedProductInfo, activeProductBrief, splitResolution, voiceRows, voiceDirInput, getTabById,
    runDubBatch, nextVoiceChannel, loadTextTemplates, refreshTextFxTracks,
    currentMatchTemplateIds, resolveKeywordHits,
    scanVoiceDir, activeTextPool,
    activeTextCount, selectedFancyTemplate, selectedSubtitlePreset, selectedFontFamily,
    addSubtitles, subtitleStyleKey, subtitleBgOpacity, subtitleAnimKey, fancyEnabled,
    fancyStyle, fancyPosition, textFxEnabled, lutRestore, lutId, textTemplateId,
    textKeywordDensity, subtitleFontSize, clearVoiceProgressListener,
    finalBusy, finalProgress, finalDone, finalVideoList, finalVideoPath, step4Candidates,
  } = ctx

  // 素材使用量上报器（2026-09-27 服务端交付对接）：剪映草稿导出成功后
  // fire-and-forget 上报本次使用的素材段（POST /material/usage/report）。
  // 失败只记日志、最多补重 2 次后静默——绝不阻断导出主流程（服务端规格）。
  const materialUsageReporter = createMaterialUsageReporter({
    post: async (payload) => {
      const post = window.tintin?.server?.post
      if (typeof post !== 'function') throw new Error('主进程桥不可用')
      const r = await post.call(window.tintin.server, '/material/usage/report', payload)
      if (r === null || r === undefined) throw new Error('主进程不可达')
      return r as { ok?: boolean; counted?: number; duplicate?: boolean; error?: string }
    },
    maxRetries: 2,
    delayMs: 2000,
    log: (...a: unknown[]) => clientError('material-usage', a.map(String).join(' ')),
  })

  // ══ Step4 特效包装（对照 step4_final_view.py 逐控件 + _start_final_mix/FinalMixWorker 一比一）══
  // BGM 选择持久化（2026-09-15 用户报障：会话级 ref 重启清空 → 导出时间轴缺 BGM 轨。
  // localStorage 跨会话记忆 bgmPath/bgmVolume，文件被删时导出侧 fs.existsSync 兜底跳过）
  const bgmPath = ref(localStorage.getItem('copywriting-montage.bgmPath') || '')
  const bgmName = ref('')
  // BGM 增益默认 30%（2026-09-30 用户裁决，原 09-15 定 35；localStorage 记忆用户调整，0=静音为合法值不回退）
  // 2026-09-20 修复（用户报障：全新安装增益为 0）——Number(null)=0 且 isFinite(0)=true，
  // 未存过键时被当成「用户设置过 0%」；改显式判 null/空串为未设置 → 回退默认 30
  const storedBgmVolumeRaw = localStorage.getItem('copywriting-montage.bgmVolume')
  const storedBgmVolume = storedBgmVolumeRaw === null || storedBgmVolumeRaw === '' ? NaN : Number(storedBgmVolumeRaw)
  const bgmVolume = ref(Number.isFinite(storedBgmVolume) ? storedBgmVolume : 30)
  watch([bgmPath, bgmVolume], () => {
    try {
      localStorage.setItem('copywriting-montage.bgmPath', bgmPath.value)
      localStorage.setItem('copywriting-montage.bgmVolume', String(bgmVolume.value))
    } catch (_) { /* 隐私模式等写失败忽略 */ }
  })
  // 2026-09-18 用户裁决：逐视频 BGM 指派（Step4 视频列表每行可单独选 BGM）。
  // 键=候选视频路径（step4Candidates 口径：配音产物 dubbedPath / outputs）；值={path,name}。
  // 未指派的行导出/合成时回退全局 bgmPath。会话级（不持久化：路径跨会话易失效）。
  const rowBgm = ref<Record<string, { path: string; name: string }>>({})
  const finalMode = ref<'' | 'server' | 'local'>('') // 进行中的链路（双按钮独立 loading）
  // 2026-09-16：导出剪映时间轴进度（独立于 finalBusy，导出期间禁用按钮+显示进度条）
  const exportBusy = ref(false)
  const exportProgress = ref(-1)   // 导出进度 0-100（-1=隐藏）
  const exportStage = ref('')      // 导出阶段文案
  // 2026-09-16：导出成功后记录草稿目录路径（供「打开草稿目录」按钮使用）
  const lastExportDraftPath = ref('')
  /** 逐轨检查清单（2026-10-13 用户裁决：导出区左侧显示每轨检查条目与检验结果） */
  const trackChecks = ref<Array<{ track: string; items: Array<{ label: string; ok: boolean }> }>>([])
  // 2026-09-18 用户裁决：导出完成提示行（仿声音克隆完成提示形态：状态行「完成：…」），
  // 「打开草稿目录」按钮内嵌该提示（自底部结果区移入）；重导时清空
  const exportDoneMsg = ref('')
  // 2026-09-24 用户裁决：缺少关键轨道时**不导出**——橙色提示先检查。非空 = 上次
  // 尝试被阻断（对应 UI 橙色警示行）
  const exportWarnMsg = ref('')
  const finalSelIdx = ref(-1)      // 列表选中项（原版 currentItem，默认取第一个）
  const finalPreviewUrl = ref('')  // 右侧内嵌预览（打包后 file:// 源直读本地文件）
  const finalPreviewTitle = ref(' 视频预览')

  // ── AI 生成 BGM（已迁 montage/useCopywritingMontageBgmGen.ts，铁律 10 纯搬迁）──
  const bgmGen = useCopywritingMontageBgmGen({ ensureServerUrl, toAbsolute, voiceDirInput, bgmPath, bgmName })
  const {
    bgmSource, bgmGenPrompt, bgmGenStyle, bgmGenDuration, bgmGenBusy, bgmGenError, bgmGenUrl, bgmGenMeta, bgmPreviewUrl, generateBgm, downloadLibraryBgm, applyLibraryBgm,
  } = bgmGen


  /** 选择背景音乐（_select_bgm L1522：标题「选择背景配乐」，mp3/wav/m4a/aac） */
  function pickBgm(): void {
    void (async () => {
      const res = await window.tintin.dialog.openFile({ title: '选择背景配乐', filters: [{ name: 'Audio Files', extensions: ['mp3', 'wav', 'm4a', 'aac'] }] })
      if (res) { bgmPath.value = String(res); bgmName.value = pathBasename(bgmPath.value) }
    })()
  }

  // ── 逐视频 BGM 指派（2026-09-18 用户裁决：Step4 视频列表每行独立选 BGM）──
  /** 该行已指派的 BGM 显示名（未指派返回空串→模板显示占位「跟随全局 BGM」） */
  function rowBgmName(videoPath: string): string {
    return rowBgm.value[videoPath]?.name || ''
  }
  /** 指派/更新某行 BGM（path 为空=清除） */
  function setRowBgm(videoPath: string, path: string, name = ''): void {
    if (!videoPath) return
    const next = { ...rowBgm.value }
    if (path) next[videoPath] = { path, name: name || pathBasename(path) }
    else delete next[videoPath]
    rowBgm.value = next
  }
  /** 清除某行 BGM（回退跟随全局） */
  function clearRowBgm(videoPath: string): void { setRowBgm(videoPath, '', '') }
  /** 逐行本地文件选择（同 pickBgm，落 rowBgm 而非全局） */
  function pickRowBgm(videoPath: string): void {
    void (async () => {
      const res = await window.tintin.dialog.openFile({ title: '选择背景配乐', filters: [{ name: 'Audio Files', extensions: ['mp3', 'wav', 'm4a', 'aac'] }] })
      if (res) setRowBgm(videoPath, String(res), pathBasename(String(res)))
    })()
  }
  /** 解析某候选视频路径的逐行 BGM 覆盖（仅行指派，不含全局回退；未指派返回空串）。
   *  服务端合成候选=源视频 r.path，而列表键=dubbedPath——经 voiceRows 双向映射兜住 */
  function rowBgmOverride(videoPath: string): string {
    const direct = rowBgm.value[videoPath]?.path
    if (direct) return direct
    const row = voiceRows.value.find((r) => r.path === videoPath || r.dubbedPath === videoPath)
    if (row) {
      const key = row.dubbedPath || row.path
      const p = rowBgm.value[key]?.path
      if (p) return p
    }
    return ''
  }
  /** 解析某候选视频路径的有效 BGM（逐行指派优先，回退全局） */
  function rowBgmForCandidate(videoPath: string): string {
    return rowBgmOverride(videoPath) || bgmPath.value || ''
  }

  // ── BGM 试听播放器（已迁 montage/useCopywritingMontageBgmPlayer.ts，铁律 10 纯搬迁）──
  const bgmPlayer = useCopywritingMontageBgmPlayer({ bgmPath, bgmVolume })
  const { bgmPlaying, bgmPosMs, bgmDurMs, toggleBgmPlay, stopBgmPlay, onBgmVolumeInput, seekBgm } = bgmPlayer


  // ── 候选收集 / 混音合成 / 剪映导出（_collect_mix_candidates/_start_final_mix/
  // _export_to_jianying_draft/_export_all_to_jianying_draft 一比一）──

  /** 收集待混音候选：优先第③步配音视频，回退扫描 outputs 排列视频（本端另含
   *  已确认合成的本地落盘产物，等价原版 outputs 目录扫描口径）。
   *  2026-09-11 voice 接线（统一合成契约提案③）：useSource=true（服务端链路）取
   *  源视频路径（有配音 wav 的行）——配音随 concat voice 轨上传，不再本地替换
   *  原声（无「先声音合成」中间态）；本地链路维持 dubbed 产物口径。 */
  /** 候选成片 → 所属分镜 tab（2026-09-22 用户裁决：按方案 tabId 精确解析；
   *  非确认产物/未知 tabId → null） */
  function tabForVideo(videoPath: string) {
    const plan = assemblePlans.value.find((p2) => p2.confirmed && p2.outputPath === videoPath)
    return plan?.tabId ? getTabById(plan.tabId) : null
  }
  /** 整体克隆旁白资产：候选所属分镜的整段克隆声音（wav + timing 时间轴 + 对齐字幕
   *  SRT 三件套齐全）；该分镜未克隆 → null */
  function scriptVoiceAsset(videoPath: string): { path: string; timingPath: string; srtPath: string; text: string } | null {
    const tab = tabForVideo(videoPath)
    if (!tab || !tab.voiceWav) return null
    return {
      path: tab.voiceWav,
      timingPath: tab.voiceWav + '.timing.json',
      srtPath: tab.voiceWav + '.aligned.srt',
      text: tab.narrative,
    }
  }

  async function collectCandidates(useSource = false): Promise<string[]> {
    const primary = useSource
      ? voiceRows.value.filter((r) => r.wavPath && r.path).map((r) => r.path)
      : voiceRows.value.map((r) => r.dubbedPath || '').filter(Boolean)
    let outputsFiles: string[] = assemblePlans.value
      .map((p) => (p.outputPath && p.confirmed ? p.outputPath : ''))
      .filter(Boolean)
    if (!primary.length && !outputsFiles.length) {
      const dirPath = voiceDirInput.value
      if (dirPath) {
        const res = await window.tintin?.server?.finalCollectOutputs?.({ dirPath })
        if (res && 'files' in res) outputsFiles = res.files || []
      }
    }
    return collectMixCandidates(primary, outputsFiles)
  }

  /** 切到第④步：待混音数量 stage 提示（_go_to_step index==3 L388-395 逐字） */
  async function enterStep4(): Promise<void> {
    statusText.value = ''
    finalProgress.value = -1
    // 2026-09-17 用户报障②③④：voiceRows 仅进 Step3/合成确认时扫描，重启后直进
    // 第四步为空会话态 → 字幕/文字模板/口播/音效轨全空；按需重扫（非空 no-op）
    await ensureVoiceRows()
    // 2026-09-09 裁决：特效配置迁入 Step4，进入时拉取服务端文字模板库（空库仅随机项）
    void loadTextTemplates()
    // 效果预览轨（2026-09-10 二次裁决）：进入时按合成候选刷新一次（候选列表独立于 voiceRows）；
    // 2026-09-15 用户裁决：词条=纯标记不渲染，进页无渲染请求
    void refreshTextFxTracks()
    try {
      const cands = await collectCandidates()
      step4Candidates.value = cands // 联动预览候选（不依赖 textFx 开关，进入即刷）
      // 2026-09-30 用户反馈：原状态行按候选数提示「暂无待合成视频，请先完成口播配音」
      // （原素材混剪 step4_final_view L388-395 逐字）——2026-09-22 虚拟时间轴架构下
      // 预合成 mp4 不再产出，该候选链结构性为空，提示无条件恒显且误导（服务端合成
      // 按钮同日裁决已禁用，真实出口=导出剪映草稿）。状态行改基于虚拟剪辑方案：
      // 方案齐备=可导出（附声音克隆进度）；缺方案=指引去上一页生成方案。
      const plans = assemblePlans.value.filter(
        (p): p is typeof p & { groups: NonNullable<typeof p.groups>; tabId: string } =>
          !!(p.confirmed && p.virtual && p.groups?.length && p.tabId),
      )
      const voiced = plans.filter((p) => getTabById(p.tabId)?.voiceWav).length
      statusText.value = plans.length
        ? `准备就绪：${plans.length} 个分镜方案（${voiced}/${plans.length} 已克隆声音），可点「导出到剪映时间轴」生成草稿`
        : '暂无剪辑方案：请先在「视频素材」页完成智能匹配并点「生成剪辑方案」'
    } catch (_) { /* 原版 except pass */ }
    // 历史成片恢复（2026-09-10 用户报障：刷新/重启后 finalDone=false 三按钮全禁用，
    // 「一键导出到剪映」点击无反应——按候选视频推导 final 目录回扫已合成产物）
    if (!finalVideoList.value.length) {
      try {
        const first = (await collectCandidates())[0]
        if (first) {
          const r = await window.tintin?.server?.finalListResults?.({ dirPath: resolveOutFinalDir(first) })
          const files = r && 'files' in r ? r.files : []
          if (files.length) {
            finalVideoList.value = files.map((p) => ({ name: pathBasename(p), path: p }))
            finalVideoPath.value = files[0]
            finalDone.value = true
            finalProgress.value = 100
            statusText.value = `已恢复上次合成结果（${files.length} 个成片），可直接导出剪映草稿或重新合成`
          }
        }
      } catch (_) { /* 恢复失败静默，不阻断进入 */ }
    }
  }

  /** 开始混音合成（_start_final_mix 一比一；FinalMixWorker 在主进程 final:mix）。
   *  2026-09-09 用户裁决：口播声音带到第四步统一合成处理——一键链=①给有声音未配音的
   *  视频替换原声 → ②特效烧制 → ③BGM 混音；无声音行沿用原视频直通 */
  /** 启动最终合成（2026-09-10 用户裁决双链路）：mode='server'（缺省）特效烧制与
   *  BGM 混音均走服务端，mode='local' 全本地 ffmpeg。
   *  2026-09-11 用户终裁：按钮决定链路，开启的特效只是参数全部随链路下发；
   *  服务端环节失败直接报错，不再静默回退本地（否则两按钮语义失真）。 */
  async function startFinalMix(mode: 'server' | 'local' = 'server'): Promise<void> {
    if (finalBusy.value) return
    finalBusy.value = true
    // 2026-09-10 用户裁决：双按钮同行独立转圈——记录本次链路，只让对应按钮 loading
    finalMode.value = mode
    finalDone.value = false
    finalVideoList.value = []
    finalVideoPath.value = ''
    finalProgress.value = 0
    stopBgmPlay()
    try {
      // ── 配音阶段（一键链第①段，仅本地链路）：本地替换原声需要 dubbed 产物；
      //    服务端链路配音改随 concat voice 轨一次合成（2026-09-11 统一合成契约
      //    提案③），直接用源视频 + voice 上传，不再本地预热——无配音的行不带
      //    voice 直通；无声音的行不配音，直接用原视频进后续特效/混音
      if (mode === 'local') {
        const needDub = voiceRows.value.filter((r) => r.wavPath && r.path && !r.dubbedPath).length
        if (needDub) {
          statusText.value = `正在替换口播原声 (${needDub} 个视频)...`
          await runDubBatch()
        }
      }
      // 服务端链路候选=源视频（voice 轨单独上传）；本地链路=dubbed 产物
      const candidates = await collectCandidates(mode === 'server')
      if (!candidates.length) {
        notify('无待合成视频', '未找到待合成的视频。\n请先完成第③步「口播配音」生成声音，或确认第②步的排列视频已生成。')
        return
      }
      const outFinalDir = resolveOutFinalDir(candidates[0])
      // 原版 src_name = 第①步素材目录名（folder_path_input basename）；本端取第③步视频输入目录名同语义
      // 2026-09-18 用户裁决：逐任务 BGM 覆盖（行指派优先；空串=跟随请求级全局 bgmPath）
      const tasks = buildFinalTasks(candidates, srcDirName(voiceDirInput.value), outFinalDir)
        .map((t) => ({ ...t, bgmPath: rowBgmOverride(t.videoPath) }))
      const channel = nextVoiceChannel()
      // 2026-09-09 裁决：特效配置迁 Step4，混音前统一烧制字幕/花字。
      // subtitleTexts 按候选视频映射 Step3 文案行：无对应行（如 outputs
      // 未配音排列视频）不烧字幕/花字，直通混音。
      // fxLines：关键词命中行（2026-09-19 架构：产品资料关联词客户端命中 +
      // LLM 兜底，resolveKeywordHits 产物；素材下载与 drawtext 兜底消费）。
      // matchId 已删除（2026-09-13 引入的 match 响应回执，随 /text_templates/match
      // 下线而作废；服务端 concat 无 match_id 时按其旧口径自行命中）
      // voicePath：配音 wav（2026-09-11 voice 接线：仅服务端链路消费，随 concat
      //   voice 轨上传；本地链路已由 dubVideos 替换进视频，不消费）
      const srtDirNow = await subtitleAssetDir()
      // 2026-09-21 用户裁决（方案A）：行级口播缺失时回退第二步整体克隆旁白——
      // 文案/口播轨/时间轴/对齐字幕全部来自纯文案克隆产物（scriptVoiceAsset）
      const subtitleTexts = candidates
        .map((c, ci) => {
          const sv = scriptVoiceAsset(c)
          // 服务端链路候选=源视频（r.path）；本地链路=配音产物（r.dubbedPath）
          const row = voiceRows.value.find((r) => (mode === 'server' ? r.path : r.dubbedPath) === c)
          const rowText = row?.text.trim() || ''
          const rowWav = row?.wavPath || ''
          if (!rowText && !rowWav && !sv) return null
          return {
            videoPath: c,
            text: rowText || (sv ? sv.text : ''),
            timingPath: rowWav ? `${rowWav}.timing.json` : (sv ? sv.timingPath : ''),
            voicePath: rowWav || (sv ? sv.path : ''),
            // 2026-09-18 用户裁决：字幕重切段后处理资产路径（克隆完成即生成）——
            // 主进程存在性校验命中则优先上传该 SRT，缺失回退 buildSrtFromTiming
            srtPath: rowWav
              ? joinPath(srtDirNow, pathBasename(c).replace(/\.[^.]+$/, '') + '.srt')
              : (sv ? sv.srtPath : joinPath(srtDirNow, pathBasename(c).replace(/\.[^.]+$/, '') + '.srt')),
            fxLines: [] as Array<{ text: string; start: number; end: number; keywords: string[]; templateId?: string }>,
          }
        })
        .filter((x): x is {
          videoPath: string; text: string; timingPath: string; voicePath: string; srtPath: string
          fxLines: Array<{ text: string; start: number; end: number; keywords: string[]; templateId?: string }>
        } => !!x)
      // 文字模板命中预取（2026-09-19 架构：/text_templates/match 删除，客户端不再调用——
      // 命中=产品资料关联关键词（客户端字幕行窗口命中），产品未关联词 → LLM 兜底提词）
      if (textFxEnabled.value && subtitleTexts.length) {
        statusText.value = '正在判定关键词命中...'
        const empty: string[] = []
        for (const st of subtitleTexts) {
          st.fxLines = await resolveKeywordHits(st.text, st.timingPath, st.videoPath)
          if (!st.fxLines.length) empty.push(pathBasename(st.videoPath))
        }
        if (empty.length) {
          // 如实透出（不静默产出无文字模板的成片）：零命中=产品未关联词且 LLM 兜底
          // 未提取到可用词，或命中词与文案无交集
          clientError('video-montage', '关键词零命中', `以下视频未命中任何关键词：${empty.join('、')}`)
          notify('文字模板未生效', `以下视频本次合成不含文字模板（无关键词命中：产品未关联关键词且 LLM 兜底未提取到词，或命中词与文案无交集）：\n${empty.join('\n')}`)
        }
      }
      const hasFx = addSubtitles.value || fancyEnabled.value || textFxEnabled.value
      // 2026-09-11 用户终裁：按钮决定链路，开了哪些特效、是否选 BGM 都只是参数——
      // 点「服务端合成」= 特效烧制 + BGM 混音整条交服务端一次 concat 完成（失败
      // 直接报错不回退本地）；点「本地合成」= 全部本地 ffmpeg。mixMode 是唯一
      // 开关（旧 serverFx 字段与它同义，已合并删除）。
      // 注：字幕动画（fade/rise/slide/pop）服务端无字段，服务端产物不生效。
      // 展开为纯对象：computed 从响应式数组 find 出的是 Proxy，直传 IPC 会报
      //   「An object could not be cloned」（同 scanVoiceDir selectedFiles 教训）
      const fxTpl = selectedFancyTemplate.value
      const fxTplPlain = fxTpl ? { ...fxTpl } : null
      // 2026-09-18 修复「An object could not be cloned」：computed 取出的 serverStyle
      //   是响应式 Proxy，直传 ipcRenderer.invoke 被结构化克隆拒绝（同 scanVoiceDir
      //   selectedFiles 教训）；JSON 往返展平为纯对象（样式对象为纯 JSON 形态）
      const subtitleStylePlain = plainJson(selectedSubtitlePreset.value?.serverStyle || null)
      const res = await window.tintin?.server?.finalMix?.({
        mixMode: mode,
        tasks,
        bgmPath: bgmPath.value,
        bgmVolume: bgmVolume.value,
        ...(hasFx ? {
          effects: {
            addSubtitles: addSubtitles.value,
            subtitleFont: addSubtitles.value ? selectedFontFamily() : '',
            subtitleStyle: subtitleStyleKey.value,
            subtitleStyleObj: subtitleStylePlain,
            subtitleBoxOpacity: subtitleBgOpacity.value,
            subtitleAnim: subtitleAnimKey.value,
            fancyText: fancyEnabled.value,
            fancyStyle: fancyStyle.value,
            fancyPosition: fancyPosition.value,
            fancyTemplate: fxTplPlain,
            // 文字模板随统一合成提交服务端（text_template_* 字段；2026-09-11 用户裁决：
            // 不再传本地提取词表（text_template_words）——关键词命中在合成请求内由
            // 服务端从随请求提交的字幕自行完成；random 模板→match_enabled + 模板池）
            textFxEnabled: textFxEnabled.value,
            // 2026-09-14：还原 LUT 开关随统一合成提交服务端（lut_restore，仅服务端链消费）
            lutRestore: lutRestore.value,
            lutId: lutRestore.value ? (lutId.value || '') : '',
            textTemplateId: textTemplateId.value,
            // match 模式必填（/guide text_template_match_ids）：每次合成从模板库随机
            // 取 N 个 id 作模板池，命中行从池中随机选一（与「随机数量」UI 语义一致）
            // 2026-09-13 对齐：兜底池与 match 预取同源（currentMatchTemplateIds），
            // 预取失败退回 concat 自行命中时也保持同一候选集
            textTemplateMatchIds: textTemplateId.value === 'random'
              ? currentMatchTemplateIds()
              : [],
            matchDensity: textKeywordDensity.value,
            // 本地烧制样式池（2026-09-10 用户二次裁决：传全量库+随机个数，每视频在烧制端
            // 确定性洗牌取子集，与效果预览同源；提炼主色/效果色/动画同预览口径）
            textFxStyles: activeTextPool.value.map((t) => textFxStyleOf(t)),
            textFxCount: activeTextCount.value,
          },
        } : {}),
        // 2026-09-11 voice 接线：subtitleTexts 在服务端链路无条件下发（其中 voicePath
        // 即 concat voice 轨来源，无特效纯配音任务也要带）；本地链路无特效不传（零开销直通）
        ...((hasFx || (mode === 'server' && subtitleTexts.length)) ? { subtitleTexts } : {}),
        progressChannel: channel,
      })
      if (!res) throw new Error('主进程不可达')
      if ('error' in res) throw new Error(res.error)
      // 记录各成片的合成任务 id（2026-09-15：from-task 时间轴导出用，持久化跨会话）
      // inputPath=该成片的合成输入源（2026-09-17 修复：时间轴导出按它回关联口播行/
      // 字幕 timing——合成产物路径匹配不到 voiceRows，曾致 SRT 空串导出失败）
      if (Array.isArray(res.taskIds) && res.taskIds.length) {
        lastComposeTasks.value = res.taskIds
          .map((tid, idx) => ({ taskId: String(tid), outputPath: String(res.results[idx] || ''), inputPath: String(candidates[idx] || '') }))
          .filter((p2) => p2.taskId && p2.outputPath)
        try { localStorage.setItem('copywriting-montage.lastComposeTasks', JSON.stringify(lastComposeTasks.value)) } catch (_) { /* 忽略 */ }
      }
      onMixFinished(res.results)
    } catch (e) {
      onMixError(errText(e))
    } finally {
      finalBusy.value = false
      finalMode.value = ''
    clearVoiceProgressListener()
      // 合成结束重刷效果预览（合成期间 refreshTextFxTracks 被 finalBusy 短路跳过；
      // setTimeout 让 finalBusy=false 先生效，2026-09-12）
      setTimeout(() => { void refreshTextFxTracks() }, 0)
    }
  }

  /** 混音完成（_on_mix_finished：三按钮启用 + 列表填充 + stage 文案逐字） */
  function onMixFinished(paths: string[]): void {
    finalDone.value = true
    finalProgress.value = 100
    statusText.value = '完成： 最终合成视频完成！'
    finalVideoList.value = (paths || []).map((p) => ({ name: pathBasename(p), path: p }))
    finalVideoPath.value = paths && paths.length ? paths[0] : ''
    finalSelIdx.value = -1
  }

  /** 混音失败（_on_mix_error：stage + 长错误弹窗） */
  function onMixError(err: string): void {
    finalProgress.value = 0
    statusText.value = '失败： 合成失败'
    clientError('video-montage', '混音合成失败', err)
    notify('合成错误', `处理过程中发生错误：\n${err}`)
  }

  /** 打开视频输出目录（_open_output_dir：startfile 成片目录） */
  function openFinalDir(): void {
    if (!finalVideoPath.value) return
    const dir = finalVideoPath.value.slice(0, Math.max(finalVideoPath.value.lastIndexOf('\\'), finalVideoPath.value.lastIndexOf('/')))
    try { window.tintin.shell.openItem(dir) } catch (e) { clientError('video-montage', '打开输出目录失败', e); notify('打开失败', errText(e)) }
  }

  /** 打开剪映草稿目录（2026-09-16：导出成功后供用户直接查看草稿文件） */
  function openExportDraftDir(): void {
    if (!lastExportDraftPath.value) return
    try { window.tintin.shell.openItem(lastExportDraftPath.value) } catch (e) { clientError('video-montage', '打开草稿目录失败', e); notify('打开失败', errText(e)) }
  }

  /** 导出全部到时间轴（2026-09-14 用户裁决：同轨道导出口径，带转场） */
async function exportAllToJianyingDraft(): Promise<void> {
    // 2026-09-18 用户裁决：导出进度条独立全程显示（不与服务端合成 finalBusy
    //   进度条混用）；渲染层分段驱动，完成后切换完成提示行
    exportBusy.value = true
    exportProgress.value = 5
    exportStage.value = '正在扫描候选素材...'
    exportDoneMsg.value = ''
    exportWarnMsg.value = ''
    try {
      await exportMontageTracksDraft('螺丝钉剪辑_轨道时间轴')
    } finally {
      exportBusy.value = false
    }
  }

  // ── 旧客户端自组装导出（无服务端合成任务时的 B 路径使用）──
  async function doJianyingExport(base: {
    mode: 'single' | 'multi'
    videoPath?: string
    videoPaths?: string[]
    /** 2026-11-26 四视频占位=四条剪映视频轨：逐段轨属（与 videoPaths 平行；
     *  aroll/material/gen/stock），导出器按此落四条命名视频轨；缺省=单素材轨 */
    videoTrackKinds?: string[]
    srtPath?: string
    srtPaths?: Array<string | null>
    /** 每条 SRT 的字幕窗口上限（µs，2026-09-24）：与 srtPaths 对齐；null=该段自身时长 */
    srtLimitUs?: Array<number | null>
    /** 逐边界转场（2026-09-22 虚拟时间轴：镜间=转场设置、镜内=none 硬切） */
    transitions?: string | string[]
    bgmPath?: string
    /** 2026-09-18 用户裁决：逐视频 BGM（与 videoPaths 平行；空串=该窗回退全局 bgmPath） */
    bgmPaths?: Array<string | null>
    bgmVolume?: number
    fxWords?: string[]
    fxKinds?: Array<'fancy' | 'tpl'>
    textAnim?: string
    fancyEffectId?: string
    tplEffectId?: string
    /** 2026-09-15：逐视频原生文字模板命中（match textfx_clips 权威指派）→ 导出器三件套轨 */
    textTemplateClips?: Array<Array<{ phrase: string; startUs: number; durUs: number; resourceId: string }>>
    /** 2026-09-19 用户裁决「统一」：花字轨词源=产品资料关联关键词（与文字模板同源
     *  resolveKeywordHits；产品未关联词时 LLM 兜底提词）——逐视频事件（词+时间点）原样落段 */
    fancyEvents?: Array<Array<{ word: string; startUs: number; durUs: number }>>
    /** 2026-09-15：逐视频口播 wav（音频三轨体系：口播轨独立，对应素材段静音） */
    voiceClips?: Array<Array<{ path: string; startUs: number; durUs: number }>>
    /** 2026-09-17：音效兜底来源（所选花字模板的本地 sound 声明；音效轨跟随文字模板
     *  命中位置——与花字轨无关）。2026-09-18 用户裁决：音效主来源=服务端音频库
     *  剪映音效库 <2s 条目（主进程下载落 sfxDestDir 后按命中循环指派） */
    fancyTemplate?: Record<string, unknown> | null
    /** 2026-09-18：音效池下载落盘目录（工程资产目录 sfx/；缺省回落临时目录） */
    sfxDestDir?: string
    /** 2026-09-22 虚拟时间轴：逐段源裁剪时长（微秒，与 videoPaths 对齐；缺省=ffprobe 全长） */
    videoDurations?: Array<number>
    /** 2026-11-06 用户裁定：段后黑场表（µs，与 videoPaths 对齐）——仅方案成片边界 5s */
    gapAfterUs?: number[]
    /** 2026-09-22 虚拟时间轴：视频段静音标记（true=全片静音走旁白轨；数组=逐段） */
    muteVideoAudio?: boolean | Array<boolean>
    /** 2026-09-22 用户裁决「音效包装对齐导出」：镜级 AI 音效显式指派（逐视频、与
     *  videoPaths 平行；有显式指派的视频音效池事件轨让位——导出器口径） */
    sfxClips?: Array<Array<{ path: string; startUs: number; durUs: number }>>
    /** 2026-09-27 素材使用上报标识（与 videoPaths 对齐）：优先 serverPath（含
     *  material://<id> 形态），服务端按此归属素材；缺省回落 videoPaths */
    usageClips?: string[]
    /** 2026-09-17 用户报障①：第四步选中的服务端字幕样式对象（/subtitle_styles 成员）
     *  + UI 背景不透明度百分比 → 主进程映射为草稿字幕轨文本样式 */
    subtitleStyle?: Record<string, unknown> | null
    subtitleBoxOpacity?: number | null
    /** 2026-09-18 用户裁决：字幕字号（缺省 10 号）→ 草稿 texts size */
    subtitleFontSize?: number | null
    draftName: string
    successBody: (name: string) => string
  }): Promise<boolean> {
    // 2026-09-12 缺陷修复（用户报「两导出按钮点击毫无反应」，日志仅一条
    // Error: An object could not be cloned.）：successBody 是渲染层本地回调，此前经
    // ...base 整体展开混入 IPC payload——结构化克隆无法序列化函数 → invoke 直接
    // reject → 链路无 catch → 无弹窗无日志的完全静默。解构剔除回调后 IPC 只收纯数据，
    // 并对 invoke 兜底 catch：任何异常都 clientError + 弹窗透出，不再「没反应」。
    const { successBody, ...ipcBase } = base
    // 2026-09-30 用户裁决：导出前自动补装本机缺失的文字模板包（服务端→本机剪映
    // Text_V2，幂等跳过已装）——消除"换机导出后文字模板退化为纯文本"。失败不阻断
    // 导出：缺模板时导出器仍有纯文本兜底段 + ⚠️ 诊断提示。
    const tplClipsArg = (ipcBase as { textTemplateClips?: Array<Array<{ resourceId?: unknown } | undefined>> }).textTemplateClips
    const tplRids = new Set<string>()
    for (const lane of tplClipsArg || []) {
      for (const hit of lane || []) {
        const rid = String((hit as { resourceId?: unknown } | undefined)?.resourceId ?? '').trim()
        if (rid) tplRids.add(rid)
      }
    }
    if (tplRids.size) {
      try { await window.tintin?.server?.jyTemplatesInstall?.({ ids: [...tplRids].map((rid) => `jy_${rid}`) }) }
      catch { /* 补装失败不阻断：导出兜底与 ⚠️ 提示仍在 */ }
    }
    let res: { success: boolean; message: string } | undefined
    try {
      res = await window.tintin?.server?.jianyingExport?.({
        ...ipcBase,
        bgmPath: bgmPath.value,
        bgmVolume: bgmVolume.value,
      })
    } catch (e) {
      clientError('video-montage', '导出剪映草稿失败', errText(e))
      notify('导出失败', `导出剪映草稿时发生错误：\n${errText(e)}`)
      return false
    }
    if (res && res.success) {
      // 2026-09-14 用户裁决：导出成功后自动拉起剪映（主进程 launchJianying），
      // 替代原「打开草稿文件夹」；拉起状态附在通知里
      const rx = res as unknown as { launched?: boolean; jianyingRunning?: boolean; bgmIncluded?: boolean; message?: string; conformance?: { checkedSegs?: number; warnings?: string[] }; missingMedia?: Array<{ name?: string; path?: string }> }
      let tail = rx.launched ? '（已拉起剪映）' : rx.jianyingRunning ? '（剪映已运行，草稿已在首页）' : ''
      // 2026-09-28 导出完整性回传（exporter missingMedia）：缺失媒体显性提示 +
      // clientError 落 harness.log（坏 path 原样回传——"[object Object]" 类注入点定位证据）
      const missingMedia = Array.isArray(rx.missingMedia) ? rx.missingMedia : []
      if (missingMedia.length) {
        const names = missingMedia.map((m) => m.name || m.path || '?').join('、')
        tail += `\n⚠️ ${missingMedia.length} 条媒体缺失（剪映内链接媒体后可导出）：${names}`
        clientError('jianying-export', '导出草稿存在缺失媒体', missingMedia.map((m) => JSON.stringify({ name: m.name, path: m.path })).join('\n'))
      }
      // 2026-09-16：记录草稿目录路径（供「打开草稿目录」按钮使用）
      if (rx.message) lastExportDraftPath.value = String(rx.message)
      // 2026-09-15 用户报障：BGM 未选/文件已删时静默产出无 BGM 轨草稿——据实附在通知里
      // （导出器回传 bgmIncluded：未选 BGM 或所选文件不存在时为 false）
      if (rx.bgmIncluded === false) {
        tail += '\n⚠️ 本次草稿未包含 BGM 轨（未选择 BGM 或所选文件不存在）'
      }
      // 2026-09-17 对齐收尾：符合性审计警告透出（本路径全走标准构造器，预期 0 警告；
      // 非 0 即构造器缺陷，必须可见——不得只回传字段无人消费）
      const cw = rx.conformance && Array.isArray(rx.conformance.warnings) ? rx.conformance.warnings : []
      if (cw.length) {
        tail += '\n⚠️ 格式符合性警告 ' + cw.length + ' 条（不影响打开，已记录日志）：' + cw.slice(0, 3).join('；') + (cw.length > 3 ? ' …' : '')
      }
      // 2026-09-19 模板轨诊断透出（导出器回传 textTpl* 三字段，用户报障「关键词不显示」）：
      // 关键词命中=服务端权威（词+时间点），模板只是渲染样式层——预设缺失时同一命中
      // 已落纯文本段兜底（kwFallbackSegs），只缺原生模板样式，据实告知
      const rxDiag = rx as unknown as { textTplExpected?: boolean; textTplAppended?: number; textTplKwFallbackSegs?: number }
      if (rxDiag.textTplExpected && !rxDiag.textTplAppended) {
        clientError('video-montage', '原生文字模板样式缺席', `预设库查不到命中模板（Text_V2）；纯文本兜底段数=${rxDiag.textTplKwFallbackSegs ?? 0}`)
        if (rxDiag.textTplKwFallbackSegs) {
          tail += '\n⚠️ 原生文字模板在本机剪映预设库（Text_V2）找不到，关键词已按纯色文本样式显示（词与时间点不变，仅模板样式缺席）'
        } else {
          tail += '\n⚠️ 文字模板轨整链缺席：本机剪映预设库（Text_V2）查不到命中模板，且命中窗口均无效'
        }
      }
      notify('草稿导出成功', successBody(base.draftName) + tail)
      // 素材使用量上报（2026-09-27 服务端交付对接）：导出成功后 fire-and-forget
      // 一条 POST /material/usage/report（kind=jianying_draft；task_id 每次导出
      // 唯一=幂等键；clips 优先 usageRef=serverPath/material://<id>，服务端解析
      // 归属素材）。失败只记日志、最多补重 2 次后静默——服务端未重启（404）也
      // 静默降级，绝不阻断导出主流程。
      const usageClips = base.usageClips?.length
        ? base.usageClips
        : (base.videoPaths?.length ? base.videoPaths : (base.videoPath ? [base.videoPath] : []))
      if (usageClips.length) {
        void materialUsageReporter.reportUsage(usageClips).then((out) => {
          if (!out.ok) clientError('material-usage', '使用量上报未落库', out.error ?? 'unknown')
        })
      }
      return true
    } else {
      clientError('video-montage', '导出剪映草稿失败', res ? res.message : '主进程不可达')
      notify('导出失败', `导出剪映草稿时发生错误：\n${res ? res.message : '主进程不可达'}`)
      return false
    }
  }

  function jianyingFxParams(): {
    fxKinds?: Array<'fancy' | 'tpl'>
    textAnim?: string
    fancyEffectId?: string
    tplEffectId?: string
    subAnim?: string
  } {
    const kinds: Array<'fancy' | 'tpl'> = []
    if (fancyEnabled.value) kinds.push('fancy')
    if (textFxEnabled.value) kinds.push('tpl')
    if (!kinds.length) {
      // 二期②：仅字幕动画（addSubtitles 开且选了非 fade 动画）也随导出
      const subAnim = subtitleAnimKey.value && subtitleAnimKey.value !== 'fade' ? subtitleAnimKey.value : ''
      return addSubtitles.value && subAnim ? { subAnim } : {}
    }
    // 2026-09-19 用户裁决：fxWords（本地词典提取）停发——词源统一=服务端 match
    // （LLM 兜底在服务端），导出链不再携带本地词表
    const subAnim = subtitleAnimKey.value && subtitleAnimKey.value !== 'fade' ? subtitleAnimKey.value : ''
    const out: { fxKinds?: Array<'fancy' | 'tpl'>; textAnim?: string; fancyEffectId?: string; tplEffectId?: string; subAnim?: string } = { fxKinds: kinds }
    if (subAnim) out.subAnim = subAnim
    if (subAnim) out.subAnim = subAnim
    const ftpl = selectedFancyTemplate.value as Record<string, unknown> | null
    if (fancyEnabled.value && ftpl) {
      const eff = String(ftpl.jy_effect_id || '').trim()
      const anim = String(ftpl.jy_intro_anim || '').trim()
      if (eff) out.fancyEffectId = eff
      if (anim) out.textAnim = anim
    }
    if (textFxEnabled.value && textTemplateId.value.startsWith('jy_')) {
      out.tplEffectId = textTemplateId.value.slice(3)
    }
    return out
  }

  /** 各成片合成任务 id（from-task 合并流数据源；随服务端合成回传并持久化跨会话）。
   *  inputPath 为 2026-09-17 修复新增：合成输入源（旧持久化数据无此字段→undefined）。 */
  const lastComposeTasks = ref<Array<{ taskId: string; outputPath: string; inputPath?: string }>>((
    () => {
      try { return JSON.parse(localStorage.getItem('copywriting-montage.lastComposeTasks') || '[]') } catch (_) { return [] }
    }
  )())

  /** 响应式对象 → 纯 JSON 对象（ipcRenderer.invoke 结构化克隆不接受 Proxy；
   *  2026-09-18 合成报「An object could not be cloned」的根因修复 helper） */
  function plainJson<T>(o: T): T {
    if (o === null || o === undefined) return o
    try { return JSON.parse(JSON.stringify(o)) as T } catch (_) { return o }
  }

  /** 草稿命名：日期(分钟)+品牌产品型号+分辨率+音频索引
   *  （2026-09-30 用户裁决：日期在前精确到分钟、去「轨道时间轴」后缀；原 09-16 为
   *  品牌在前+秒级+固定后缀。产品回退链=全局产品 → 激活分镜 productBrief → 「混剪」） */
  function timelineDraftName(): string {
    const brand = String(sharedProductInfo.value.brand || '').trim()
    const product = String(sharedProductInfo.value.product || '').trim()
    const model = String(sharedProductInfo.value.model || '').trim()
    let bp = brand + product + model
    if (!bp) {
      // 全局产品为空（重启后未重选等）→ 激活分镜的产品快照（随 storyboards 持久化）；
      // productBrief 形如「品牌 / 产品 / 型号」，文件名剥分隔符与空白
      bp = activeProductBrief().replace(/[/\s]+/g, '')
    }
    if (!bp) bp = '混剪'
    // 日期时间：YYYYMMDD_HHmm（分钟精度，2026-09-30 用户裁决：不需要秒）
    const d = new Date()
    const ymd = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0')
    const hm = String(d.getHours()).padStart(2, '0') + String(d.getMinutes()).padStart(2, '0')
    // 分辨率（splitResolution 格式 "1080x1920"，无则兜底「未知分辨率」）
    const resolution = splitResolution.value || '未知分辨率'
    // 音频索引
    const idxs = voiceRows.value
      .map((r) => {
        const base = (r.wavPath || '').split('/').pop() || ''
        const m = base.match(/voice_(\d+)\.wav/i)
        return m ? Number(m[1]) : 0
      })
      .filter((n) => n > 0)
      .sort((a, b) => a - b)
    let audioPart = ''
    if (idxs.length) {
      audioPart = (idxs[idxs.length - 1] - idxs[0] === idxs.length - 1)
        ? '音频' + idxs[0] + '-' + idxs[idxs.length - 1]
        : '音频' + idxs.join(',')
    }
    return ymd + '_' + hm + '_' + bp + '_' + resolution + (audioPart ? '_' + audioPart : '')
  }

  /** 口播行会话态恢复（2026-09-17 用户报障②③④）：voiceRows 仅在进 Step3/合成确认时
   *  扫描，重启后直进第四步或导出即为空数组 → 字幕/文字模板/口播/音效轨全空（草稿
   *  只剩视频+BGM）。空时按持久化记录回推扫描目录重扫：已确认合成产物目录（与
   *  enterStepVoice 同源）→ 合成记录 inputPath → 当前 voiceDirInput。不做旧产物清理
   *  （keepFiles 不传，导出不得删文件）。 */
  async function ensureVoiceRows(): Promise<void> {
    if (voiceRows.value.length) return
    const dirs: string[] = []
    const push = (d: string) => { if (d && !dirs.includes(d)) dirs.push(d) }
    const dirOf = (p: string) => String(p || '').slice(0, Math.max(String(p || '').lastIndexOf('\\'), String(p || '').lastIndexOf('/')))
    for (const p of assemblePlans.value) {
      if (p.confirmed && p.outputPath) push(dirOf(p.outputPath))
    }
    for (const t of lastComposeTasks.value) {
      if (t.inputPath) push(dirOf(t.inputPath))
    }
    if (voiceDirInput.value) push(voiceDirInput.value)
    if (!dirs.length) return
    await scanVoiceDir({ dirs })
  }

  /** 字幕资产目录（2026-09-18 用户裁决：srt/ 与 dubbed//bgm_ai/ 同级；
   *  克隆后后处理/导出/合成三处同源，提取复用） */
  async function subtitleAssetDir(): Promise<string> {
    return voiceDirInput.value
      ? joinPath(resolveOutMontageDir(voiceDirInput.value), 'srt')
      : joinPath(await readCacheDir(), 'montage_cache', 'srt')
  }

  /** 字幕资产（2026-09-19 用户裁决：**字幕单一来源=服务端**）——
   *  声音克隆时主进程已把服务端 whisperx 按文案强制对齐的 SRT 落为
   *  <wav>.aligned.srt；本函数只做资产定位：①服务端对齐 SRT 优先；
   *  ②旧重切段资产缓存；③都没有返回空串（下游回退 buildSrtFromTiming 旧口径）。
   *  客户端不再 LLM 切段/映射/切行（责任界限：字幕由服务端提供）。 */
  async function ensureProcessedSrt(text: string, wavPath: string, candidate: string): Promise<string> {
    try {
      if (!text || !candidate) return ''
      const aligned = wavPath ? wavPath + '.aligned.srt' : ''
      if (aligned) {
        const ex = await window.tintin?.liveclip?.fileExists?.({ path: aligned })
        if (ex?.exists) return aligned
      }
      const dir = await subtitleAssetDir()
      const stem = pathBasename(candidate).replace(/\.[^.]+$/, '')
      const nmIn = inputNameFromFinalPath(candidate)
      for (const nm of [stem, nmIn]) {
        if (!nm) continue
        const hit = joinPath(dir, nm + '.srt')
        const ex = await window.tintin?.liveclip?.fileExists?.({ path: hit })
        if (ex?.exists) return hit
      }
      clientError('copywriting-montage', '字幕资产未找到',
        `aligned=${aligned || '(空)'} 与 srt 目录候选均不存在（srtKey=${candidate}，text 长度=${String(text || '').length}）`)
      return ''
    } catch (_) {
      return ''
    }
  }

  /** 导出到剪映时间轴（2026-09-15 用户裁决双路径）：
   *  A) 有服务端合成任务 → from-task 合并流：素材/字幕/口播/BGM 由服务端清单出
   *     （assets 逐个下载落草稿目录），客户端对齐追加文字模板三件套/花字/音效轨；
   *  B) 无任务 → 客户端自组装流：候选素材 + 口播 wav 轨 + 字幕 + 文字模板三件套 + BGM。
   *  两路径草稿命名一致：品牌产品+日期+音频索引+轨道时间轴。 */
  async function exportMontageTracksDraft(draftName: string): Promise<void> {
    // 2026-09-17 用户裁决「一个按钮一条路」：本按钮=纯本地组装——本地视频/本地口播 wav/
    // 本地 timing 生成 SRT/本地文字模板命中/本地 BGM → exportMultiToDraft。
    // 不调服务端清单、不下载资产（原「有任务走服务端清单」分流整段删除）；
    // 服务端包走「导入服务端草稿包」按钮（editor:exportJianyingPackage）。
    // 2026-09-17 用户报障③④二次修正：候选恒取当前口播行（配音产物/确认合成产物，
    //  即「预合成、无烧制字幕、无混音」的视频），不再优先 lastComposeTasks 合成产物——
    //  合成产物自带混音（与口播轨/BGM 轨双重发声）且烧制字幕/花字与轨道双重绘制；
    //  跨会话持久化的合成记录与当前 voiceRows 失配时还会致全轨落空（草稿只剩视频+BGM）。
    // 2026-09-22 用户裁决（架构·虚拟时间轴）：导出直接消费「剪辑方案」——
    //  视频轨=方案逐镜逐片段（本机文件 + useDurs 源裁剪），预合成 mp4 不再是中间产物。
    //  候选键=plan:{tabId}（BGM 指派/字幕/花字/音效按分镜对齐）
    const vPlans = assemblePlans.value.filter(
      (p): p is typeof p & { groups: NonNullable<typeof p.groups>; tabId: string } =>
        !!(p.confirmed && p.virtual && p.groups?.length && p.tabId),
    )
    if (!vPlans.length) {
      notify('没有剪辑方案', '请先在「视频素材」页完成智能匹配并点「生成剪辑方案」。')
      return
    }
    exportProgress.value = 5
    exportStage.value = '正在准备剪辑方案素材...'
    // 片段本机文件保障：未落盘（素材库条目）按 clipUrl 下载到 groups 目录
    for (const p of vPlans) {
      for (const g of p.groups) {
        for (const s of g.scenes) {
          if (!s.clipLocalPath && s.clipUrl) {
            try {
              const dir = joinPath(await readCacheDir(), 'montage_cache', 'groups')
              const local = joinPath(dir, `${s.idx}_${pathBasename(s.name)}`)
              await window.tintin.server.downloadResult(toAbsolute(s.clipUrl), local)
              s.clipLocalPath = local
            } catch (_) { /* 缺失片段在下方显式报错 */ }
          }
        }
      }
    }
    interface SegMeta {
      path: string; durSec: number; c0: number; c1: number
      planIdx: number; planFirst: boolean; shotFirst: boolean; planKey: string
      text: string; timingPath: string; voicePath: string; srtKey: string
      sfxWavLocal?: string; sfxDurSec?: number; shotLen: number
      /** 素材使用上报标识（2026-09-27）：优先 serverPath（服务端可解析，含
       *  material://<id> 形态），回落 clipUrl/clipLocalPath */
      usageRef?: string
      /** 2026-11-26 四视频占位=四条剪映视频轨：该段轨属（aroll/material/gen/stock），
       *  导出器据此落四条命名视频轨 */
      trackKind: string
    }
    const segs: SegMeta[] = []
    const planHits: Array<Array<{ text: string; start: number; end: number; keywords: string[]; templateId?: string }>> = []
    // 2026-11-27 三轨对齐/口型保护裁决：A-Roll 槽位=视频内在时长（probe 实测——
    // 下载产物实测无音轨，口型同步完全依赖时长一致，任何裁剪/慢放=渐错）；B-roll
    // 槽位仍走方案 useDurs。带声 A-Roll（probeHasAudio 实测有音轨）→ 该方案整段
    // 克隆旁白静音、A-Roll 段放自带口型音轨（音轨即该镜旁白权威源，2026-11-27
    // 用户裁决）；混合方案（带声 aroll 与素材镜并存）暂不切换（整段旁白要覆盖
    // 素材镜，双重人声风险 > 静音收益），记 warnNote。
    const arollAudioPlans = new Set<number>()
    const arollMuteNotes: string[] = []
    const alignNotes: string[] = [] // Σ槽位=旁白拟合的告警（aroll 总长超旁白=服务端切窗漂移信号）
    /** 带声 aroll 声波实测登记（§16.80 补记⑥ 方案1 裁切接线）：抽音轨→NCC 对齐
     *  整段旁白→实测窗覆盖内在时长（生成偏移消除）。休眠至服务端 mux 落地——
     *  产物无音轨时 probeHasAudio=false 整段跳过，现行口径不受影响 */
    const measureTasks: Array<{ planIdx: number; path: string; seg: SegMeta; estStartSec: number; estDurSec: number; wavPath?: string }> = []
    const pureArollAudio = new Set<number>()
    for (const [planIdx, p] of vPlans.entries()) {
      const tab = getTabById(p.tabId)
      if (!tab) continue
      let c0 = 0
      for (const [gi, g] of p.groups.entries()) {
        const shotLen = g.useDurs.reduce((a, b) => a + (Number(b) || 0), 0)
        for (const [si, s] of g.scenes.entries()) {
          // 2026-11-26 四视频占位=四条剪映视频轨：轨属源自合成行标记
          // （轨道产物行 serverPath='track:<轨>'；素材池行=material）
          const sp = String(s.serverPath || '')
          const trackKind = sp.startsWith('track:aroll') ? 'aroll'
            : sp.startsWith('track:gen') ? 'gen'
            : sp.startsWith('track:stock') ? 'stock'
            : 'material'
          const planDur = Math.max(0.1, Number(g.useDurs[si]) || Math.max(0.1, Number(s.duration) || 0.1))
          let durSec = planDur
          let hasAudio = false
          if (trackKind === 'aroll' && s.clipLocalPath) {
            const real = Number(await window.tintin.ffmpeg.probeDuration(s.clipLocalPath).catch(() => 0)) || 0
            if (real > 0.1) durSec = real // 口型保护：内在时长锁死（生成偏移下 best-effort 防二次错位）
            if (await window.tintin.ffmpeg.probeHasAudio(s.clipLocalPath).catch(() => false)) {
              hasAudio = true
              arollAudioPlans.add(planIdx)
            }
          }
          segs.push({
            path: s.clipLocalPath || '',
            durSec,
            c0, c1: c0 + durSec,
            planIdx, planFirst: gi === 0 && si === 0, shotFirst: si === 0,
            planKey: `plan:${p.tabId}`,
            text: tab.narrative,
            timingPath: tab.voiceWav ? tab.voiceWav + '.timing.json' : '',
            voicePath: tab.voiceWav,
            srtKey: `plan${planIdx}`,
            sfxWavLocal: tab.shots[gi]?.sfxWavLocal,
            sfxDurSec: tab.shots[gi]?.sfxDurSec,
            shotLen,
            usageRef: s.serverPath || s.clipUrl || s.clipLocalPath || '',
            trackKind,
          })
          // 带声 aroll：登记声波实测（estStart=旁白时间轴估算起点，作 NCC 搜索先验）
          if (hasAudio && s.clipLocalPath) {
            measureTasks.push({ planIdx, path: s.clipLocalPath, seg: segs[segs.length - 1]!, estStartSec: c0, estDurSec: durSec })
          }
          c0 += durSec
        }
      }
    }
    // 带声 aroll 方案的音频源切换仅限「全部内容段均 aroll」——混合方案整段旁白要
    // 覆盖素材镜，切换会让素材镜静音（见上方裁决注）
    for (const pi of arollAudioPlans) {
      const kinds = segs.filter((m) => m.planIdx === pi).map((m) => m.trackKind)
      if (kinds.length && kinds.every((k) => k === 'aroll')) pureArollAudio.add(pi)
      else if (kinds.some((k) => k === 'aroll')) arollMuteNotes.push(`分镜方案 ${pi + 1} 含带声 A-Roll 与素材镜混合——暂以整段旁白覆盖（A-Roll 段静音）`)
    }
    // 带声 aroll 声波实测（§16.80 补记⑥ 方案1 裁切接线；休眠至服务端 mux 落地——
    // 产物无音轨时 probeHasAudio=false 整段跳过，现行口径不受影响）：抽音轨 →
    // NCC 对齐整段旁白 → 实测时长覆盖内在时长（生成偏移消除，Σ槽位=旁白精确成立）；
    // 未匹配（score 低于阈值/抽轨失败）回退内在时长
    {
      const audioDir = await readCacheDir()
      const byPlan = new Map<number, Array<{ path: string; estStartSec: number; estDurSec: number; seg: SegMeta }>>()
      for (const t of measureTasks) {
        const mTab = getTabById(vPlans[t.planIdx]?.tabId)
        if (!mTab?.voiceWav) continue // 无整段旁白可对齐=无从实测
        const list = byPlan.get(t.planIdx) ?? []
        const wavPath = joinPath(audioDir, `aroll_p${t.planIdx}_${t.seg.c0.toFixed(3)}.wav`)
        list.push({ path: wavPath, estStartSec: t.estStartSec, estDurSec: t.estDurSec, seg: t.seg })
        t.wavPath = wavPath
      }
      for (const [planIdx, products] of byPlan) {
        const mTab = getTabById(vPlans[planIdx]?.tabId)
        if (!mTab?.voiceWav) continue
        for (const pr of products) {
          try { await window.tintin.ffmpeg.extractAudio(pr.seg.path, pr.path, 'wav') } catch (_) { /* 抽轨失败→该段回退内在时长 */ }
        }
        const res = await window.tintin.ffmpeg.arollAlign({
          narrationWav: mTab.voiceWav,
          arollProducts: products.map(({ path, estStartSec, estDurSec }) => ({ path, estStartSec, estDurSec })),
        }).catch(() => null)
        ;(res?.results ?? []).forEach((r, ri) => {
          const ref = products[ri]
          if (r.matched && r.durSec > 0.1) ref.seg.durSec = r.durSec // 实测窗覆盖内在时长
        })
      }
    }
    // 逐分镜关键词命中（与剪映导出同一取数函数；串行——2026-09-12 并发 500 教训）
    for (let pi = 0; pi < vPlans.length; pi++) {
      const tab = getTabById(vPlans[pi].tabId)
      if (!tab) continue
      if (textFxEnabled.value || fancyEnabled.value) {
        exportStage.value = `关键词命中判定（分镜 ${pi + 1}/${vPlans.length}）...`
        planHits.push(await resolveKeywordHits(tab.narrative, tab.voiceWav ? tab.voiceWav + '.timing.json' : '', vPlans[pi].outputPath))
      } else {
        planHits.push([])
      }
    }
    // 逐分镜声音时长（口播轨段长；探测失败回退镜标累计）
    const voiceDurByPlan = new Map<number, number>()
    for (let pi = 0; pi < vPlans.length; pi++) {
      const vw = getTabById(vPlans[pi].tabId)?.voiceWav || ''
      const d = vw ? Number(await window.tintin.ffmpeg.probeDuration(vw).catch(() => 0)) || 0 : 0
      voiceDurByPlan.set(pi, d)
    }
    // 2026-11-27 对齐方向裁决（Σ视频槽位 = 旁白时长，精确相等；语音不动做主轨）：
    // aroll 内在时长锁死（生成偏移下的 best-effort：防客户端二次错位；根治=服务端
    // mux 切窗音频进产物，见 §16.80 补记④），非 aroll 段整体缩放到
    // (旁白时长 - aroll 总长)——升=慢放/图片垫底承接，降=裁素材；aroll 总长已超
    // 旁白时 b-roll 压下限并记告警（服务端切窗漂移信号）
    for (const [planIdx] of vPlans.entries()) {
      const segsOfPlan = segs.filter((m) => m.planIdx === planIdx)
      if (!segsOfPlan.length) continue
      const voiceDur = voiceDurByPlan.get(planIdx) || 0
      const fit = applyVoiceCoverFit(
        segsOfPlan.map((m) => ({ durSec: m.durSec, trackKind: m.trackKind })),
        voiceDur,
      )
      let c0 = 0
      segsOfPlan.forEach((m, i) => { m.durSec = fit.durs[i] ?? m.durSec; m.c0 = c0; m.c1 = c0 + m.durSec; c0 += m.durSec })
      if (fit.arollOverVoice) {
        const arollSum = segsOfPlan.filter((m) => m.trackKind === 'aroll').reduce((a, m) => a + m.durSec, 0)
        alignNotes.push(`分镜方案 ${planIdx + 1} 的 A-Roll 总长（${arollSum.toFixed(1)}s）已超旁白（${voiceDur.toFixed(1)}s）——素材镜已压至下限，请检查服务端 A-Roll 切窗与旁白是否同源`)
      }
    }
    const segsReady = segs.filter((s) => !!s.path)
    if (!segsReady.length) {
      notify('没有剪辑方案', '方案内没有可用片段：请重新智能匹配。')
      return
    }
    const cands = segsReady.map((s) => s.path)
    const videoDurations = segsReady.map((s) => Math.round(s.durSec * 1e6))
    // 2026-11-06 用户裁定：5s 黑场只加方案成片之间（方案内镜头紧密保转场）——
    // 曾误加每镜头之间，方案被拉长、口播随方案起点隔开一分多钟
    const gapAfterUs = cands.map((_, i) => (segsReady[i + 1] && segsReady[i + 1].planIdx !== segsReady[i]?.planIdx) ? 5e6 : 0)
    // 逐边界转场（2026-09-22 用户裁决：转场随机——镜间从三种转场随机、镜内硬切；
    //  mode=固定值时镜间用该固定转场。2026-09-23 用户裁决：视频设置按 tab 绑定——
    //  镜间转场逐段取该段所属分镜自己的 transition（回退全局 concatTransition））
    const transitionsArr = buildBoundaryTransitions(segsReady, concatTransition.value, Math.random, (seg) => {
      const tabId = String(seg.planKey || '').replace(/^plan:/, '')
      return getTabById(tabId)?.transition || ''
    })
    exportProgress.value = 10
    exportStage.value = `剪辑方案共 ${vPlans.length} 条虚拟时间轴 / ${segsReady.length} 个片段，生成字幕资产...`
    const srtPaths: Array<string | null> = []
    const textTemplateClips: Array<Array<{ phrase: string; startUs: number; durUs: number; resourceId: string }>> = []
    const voiceClips: Array<Array<{ path: string; startUs: number; durUs: number }>> = []
    const fancyEvents: Array<Array<{ word: string; startUs: number; durUs: number }>> = []
    const sfxClips: Array<Array<{ path: string; startUs: number; durUs: number }>> = []
    // 各方案总时长（µs）：整段旁白 SRT 的字幕窗口（2026-09-24 修复：曾限首段时长致 4s 后字幕全丢）
    const planDurUsByPlanIdx = new Map<number, number>()
    for (const m of segs) {
      planDurUsByPlanIdx.set(m.planIdx, Math.max(planDurUsByPlanIdx.get(m.planIdx) || 0, m.c1))
    }
    const srtLimitUs: Array<number | null> = []
    // 口播挂载登记（2026-09-23 用户裁决：口播=每分镜一条整段旁白挂分镜首片段——
    //  其余片段共享该旁白属设计，完成提示改按「分镜」口径提示缺失，不再按段误报）
    const planVoiceOk = new Set<number>()
    for (let i = 0; i < segsReady.length; i++) {
      const m = segsReady[i]
      exportStage.value = `生成字幕资产（${i + 1}/${segsReady.length}）...`
      exportProgress.value = 10 + Math.round((70 * i) / segsReady.length)
      // 字幕 SRT：仅每分镜首片段携带（SRT=该分镜旁白整段时间轴，2026-09-18 后处理资产口径）
      {
        const srtFile = m.planFirst && m.text ? await ensureProcessedSrt(m.text, m.voicePath, m.srtKey) : ''
        if (srtFile) {
          srtPaths.push(srtFile)
          // 2026-11-27 对齐裁决：字幕窗口=旁白实际时长（原=方案视频时长——语音更长
          // 时尾部旁白被截掉字幕，三轨错位来源之一）；与视频时长取大者兜底
          const limSec = Math.max(planDurUsByPlanIdx.get(m.planIdx) || 0, voiceDurByPlan.get(m.planIdx) || 0)
          srtLimitUs.push(Math.round(limSec * 1e6))
        } else {
          srtPaths.push(null)
          srtLimitUs.push(null)
        }
      }
      const hits = planHits[m.planIdx] || []
      // 命中按本片段时间窗重定位（片段=镜时间轴的 [c0,c1) 区间）
      const rebased = hits
        .filter((h) => h.end > m.c0 && h.start < m.c1)
        .map((h) => ({ ...h, start: Math.max(h.start, m.c0), end: Math.min(h.end, m.c1) }))
      if (textFxEnabled.value) {
        textTemplateClips.push(rebased
          .filter((h) => h.templateId && h.end > h.start)
          .map((h) => ({
            phrase: h.text,
            startUs: Math.round((h.start - m.c0) * 1e6),
            durUs: Math.round((h.end - h.start) * 1e6),
            resourceId: String(h.templateId),
          })))
      } else {
        textTemplateClips.push([])
      }
      // 口播轨（每分镜一段整条克隆声音，挂在该分镜首片段上）。2026-11-27 带声
      // A-Roll 裁决：纯 aroll 且带声的方案不挂整段旁白（A-Roll 自带口型音轨即
      // 该镜旁白），计入口播完整口径
      const voiceDurUs = Math.round((voiceDurByPlan.get(m.planIdx) || 0) * 1e6)
      if (m.planFirst && (!m.text || !m.voicePath)) {
        clientError('copywriting-montage', '口播首片段缺文案/声音', `text 长度=${String(m.text || '').length}，voicePath=${m.voicePath || '(空)'}——该分镜将无字幕轨`)
      }
      if (m.planFirst && m.voicePath && voiceDurUs > 0 && !pureArollAudio.has(m.planIdx)) {
        voiceClips.push([{ path: m.voicePath, startUs: 0, durUs: voiceDurUs }])
        planVoiceOk.add(m.planIdx)
      } else {
        if (m.planFirst && pureArollAudio.has(m.planIdx)) planVoiceOk.add(m.planIdx) // 带声 A-Roll=旁白由视频自带
        voiceClips.push([])
      }
      if (fancyEnabled.value) {
        fancyEvents.push(rebased
          .filter((h) => h.end > h.start)
          .map((h) => ({
            word: h.text,
            startUs: Math.round((h.start - m.c0) * 1e6),
            durUs: Math.round((h.end - h.start) * 1e6),
          })))
      } else {
        fancyEvents.push([])
      }
      // 音效包装产物：挂在该镜首片段（音效轨独立，可跨入镜内后续片段——导出器按
      //  音效素材时长落段，limitEnd 只封全片末尾）
      if (m.shotFirst && m.sfxWavLocal) {
        const sfxDur = Number(m.sfxDurSec) || 0
        sfxClips.push([{ path: m.sfxWavLocal, startUs: 0, durUs: Math.round(Math.max(0.05, Math.min(sfxDur || m.shotLen, m.shotLen)) * 1e6) }])
      } else {
        sfxClips.push([])
      }
    }
    // 防御性提示（2026-09-19 用户报障「关键词轨静默变空」）：花字/关键词词源统一=
    // 服务端 match（LLM 兜底在服务端，本地词典兜底已停用）。全空=服务端无命中或
    // match 不可达 → 据实告知不再静默；文字模板命中全空 → 命中判定结果告知
    if (fancyEnabled.value && cands.length && fancyEvents.every((t) => !t.length)) {
      clientError('video-montage', '导出花字轨为空', `候选 ${cands.length} 段均无关键词命中（服务端 match 无命中或不可达）`)
      notify('花字轨无命中', '本次导出花字轨为空：服务端关键词无命中或 match 接口不可达（LLM 兜底在服务端；本地词典兜底已停用）。')
    } else if (textFxEnabled.value && cands.length && textTemplateClips.every((t) => !t.length)) {
      const reason = activeTextPool.value.length
        ? '关键词与文案无命中（可调高「关键词密度」或更换模板池后重试）'
        : '文字模板库为空（进第四步时会自动拉取，若持续为空请检查服务端 /text_templates/templates）'
      clientError('video-montage', '导出关键词轨为空', `候选 ${cands.length} 段均未命中文字模板`)
      notify('无关键词特效', `本次导出未包含关键词/文字模板轨：\n${reason}`)
    }
    const transition = concatTransition.value || 'fade'
    const finalName = timelineDraftName()
    // 导出前轨道完整性门禁（2026-09-24 用户裁决：有缺少时**不导出**，橙色提示
    // 先检查——此前是导出完成后事后 ⚠ 提示，草稿已落盘才发现缺轨）
    const preVoiced = voiceClips.filter((v) => v.length > 0).length
    const preSrt = srtPaths.filter(Boolean).length
    const preMissing: string[] = []
    // 带声 A-Roll 方案的旁白由视频自带音轨承载（2026-11-27 裁决），计入口播完整口径
    if (!preVoiced && !pureArollAudio.size) preMissing.push('口播')
    if (!preSrt) preMissing.push('字幕')
    if (preMissing.length) {
      exportWarnMsg.value = `⚠ 未导出：缺少${preMissing.join('、')}轨——请检查声音克隆与字幕资产后再导出`
      clientError('copywriting-montage', '导出阻断：缺少关键轨道', preMissing.join('、'))
      notify('未导出：缺少关键轨道', `缺少：${preMissing.join('、')}。请检查声音克隆与字幕资产后重新导出。`)
      exportBusy.value = false
      exportProgress.value = -1
      exportStage.value = ''
      return
    }
    // 缺口播的分镜清单（2026-09-23 用户裁决：按分镜口径提示，替代旧按段误报）
    const missingPlanNote = vPlans
      .map((pl, pi) => ({ pl, pi, ok: planVoiceOk.has(pi) }))
      .filter((x) => !x.ok)
      .map((x) => `第 ${x.pi + 1} 条分镜「${x.pl.outputName || '未命名'}」未生成口播——回第三步克隆后重新导出`)
      .join('；')
    const arollAudioNote = [...arollMuteNotes, ...alignNotes].join('；')
    exportStage.value = '组装剪映时间轴草稿（转场/口播/字幕/BGM 各轨）...'
    exportProgress.value = 85
    exportStage.value = '组装剪映时间轴草稿（转场/口播/字幕/BGM 各轨）...'
    exportProgress.value = 85
    // 镜级 AI 音效（2026-09-22 用户裁决「音效包装对齐导出」）：按片段所属分镜挂显式
    // 音效段（sfxClips 已在虚拟时间轴展平时构建，见上方循环）
    // 2026-09-28 [object Object] 事故防回归：口播/音效路径必须是绝对路径，
    // 坏路径直接终止导出并指认（不再生成剪映缺媒体草稿）
    const badMedia = [...voiceClips.flat(), ...sfxClips.flat()]
      .filter((c) => c.path && !/^[A-Za-z]:[\\/]/.test(c.path))
    if (badMedia.length) {
      exportStage.value = '导出终止'
      notify('导出终止', '检测到异常媒体路径（' + badMedia[0].path.slice(0, 60) + '…，共 ' + badMedia.length + ' 条）。请重新生成口播/音效后重试；反复出现请重启应用。')
      return
    }
    const ok = await doJianyingExport({
      mode: 'multi',
      videoPaths: cands,
      // 2026-11-26 四视频占位=四条剪映视频轨：逐段轨属（与 cands 平行），
      // 导出器按轨属落四条命名视频轨（A-Roll→素材→AI生成→在线搜索）
      videoTrackKinds: segsReady.map((sg) => sg.trackKind),
      // 2026-09-22 虚拟时间轴：逐段源裁剪时长（微秒）+ 视频段静音（旁白轨覆盖）。
      // 2026-11-27 带声 A-Roll 裁决：静音改逐段——纯 aroll 带声方案的 aroll 段不静音
      // （放自带口型音轨），其余段/方案维持静音
      videoDurations,
      gapAfterUs,
      muteVideoAudio: segsReady.map((sg) => !(pureArollAudio.has(sg.planIdx) && sg.trackKind === 'aroll')),
      srtPaths,
      srtLimitUs,
      // 逐边界转场：镜间=转场设置、镜内=硬切（导出器 normalizeTransitions 数组口径）
      transitions: transitionsArr,
      ...jianyingFxParams(),
      fancyTemplate: selectedFancyTemplate.value ? ({ ...selectedFancyTemplate.value } as Record<string, unknown>) : null,
      subtitleStyle: plainJson(selectedSubtitlePreset.value?.serverStyle || null) as Record<string, unknown> | null,
      subtitleBoxOpacity: subtitleBgOpacity.value,
      subtitleFontSize: subtitleFontSize.value,
      textTemplateClips,
      // 2026-09-19 用户裁决「统一」：花字轨词源=服务端命中（与文字模板同源），逐视频
      // 事件（词+时间点）随导出下发——导出器按事件落段，不再 fxWords×SRT 重匹配
      fancyEvents,
      voiceClips,
      // 2026-09-22 用户裁决「音效包装对齐导出」：镜级 AI 音效显式指派（逐视频，与 cands 平行）
      sfxClips,
      bgmPath: bgmPath.value,
      // 2026-09-18 用户裁决：逐视频 BGM（与 cands 平行；未指派的行=空串→导出器回退全局 bgmPath）
      // 逐视频 BGM：虚拟时间轴下候选=分镜方案键（plan:{tabId}，与 BGM 指派 UI 同键）
      bgmPaths: cands.map((c, ci) => rowBgmForCandidate(segsReady[ci]?.planKey || c)),
      bgmVolume: bgmVolume.value,
      // 音效下载落盘目录：工程资产目录 sfx/（与 srt//jy_pkg/ 同级；无输入目录
      // 回落 cacheDir/montage_cache/sfx，同 SRT 口径）
      sfxDestDir: voiceDirInput.value
        ? joinPath(resolveOutMontageDir(voiceDirInput.value), 'sfx')
        : joinPath(await readCacheDir(), 'montage_cache', 'sfx'),
      draftName: finalName,
      successBody: (name: string) => '已按原始轨道结构导出 ' + cands.length + ' 段候选视频（转场：' + transition + '，含口播/字幕/关键词/BGM 轨）！\n项目名称：' + name + (missingPlanNote ? '\n（注：' + missingPlanNote + '）' : '') + (arollAudioNote ? '\n（注：' + arollAudioNote + '）' : ''),
      // 素材使用上报标识（§usage：serverPath/material://<id>，服务端解析归属）
      usageClips: segsReady.map((s) => s.usageRef).filter((x): x is string => !!x),
    })
    if (ok) {
      exportProgress.value = 100
      exportStage.value = '导出完成'
      // 2026-09-22 用户裁决：导出完成后逐轨完整性校验——让用户一眼确认哪些轨有了
      const trackReport: string[] = []
      const voicedN = voiceClips.filter((v) => v.length > 0).length
      const srtN = srtPaths.filter(Boolean).length
      const tplN = textTemplateClips.filter((t) => t.length > 0).length
      const fancyN = fancyEvents.filter((f) => f.length > 0).length
      const sfxN = sfxClips.filter((s) => s.length > 0).length
      trackReport.push(`视频轨 ${cands.length} 段`)
      if (voicedN) trackReport.push(`口播轨 ${voicedN} 段`)
      trackReport.push(`字幕轨 ${srtN} 条`)
      if (tplN) trackReport.push(`文字模板轨 ${tplN} 段`)
      if (fancyN) trackReport.push(`花字轨 ${fancyN} 词条`)
      if (bgmPath.value) trackReport.push(`BGM ✓`)
      // 缺失轨警告
      const missing: string[] = []
      if (!voicedN && !srtN) missing.push('口播')
      if (!srtN) missing.push('字幕')
      if (missing.length) trackReport.push(`⚠ 缺少：${missing.join('、')}`)
      // 逐轨检查清单（2026-10-13 用户裁决：结构化数据供导出区左侧面板渲染；
      // 含旁白 vs 视频轨时长核对——旁白更长时末段已由导出器慢速延长铺满）
      const videoTotalSec = videoDurations.reduce((a, b) => a + Number(b || 0), 0) / 1e6
      const voiceMaxSec = voiceClips.flat().reduce((m, c) => Math.max(m, Number(c.durUs || 0) / 1e6), 0)
      trackChecks.value = [
        { track: '视频轨', items: [
          { label: `候选视频 ${cands.length} 段全部就绪`, ok: cands.length > 0 },
          { label: `时间轴合计 ${videoTotalSec.toFixed(2)}s`, ok: videoTotalSec > 0 },
        ] },
        { track: '口播轨', items: voicedN
          ? [
              { label: `口播挂载 ${voicedN}/${cands.length} 分镜（整段旁白 ${voiceMaxSec.toFixed(2)}s）`, ok: true },
              { label: voiceMaxSec > videoTotalSec + 0.05
                  ? `旁白长于视频轨 ${(voiceMaxSec - videoTotalSec).toFixed(2)}s——末段已慢速延长铺满`
                  : '旁白与视频轨时长匹配', ok: true },
            ]
          : [{ label: '无口播挂载——回第 2/3 步生成配音', ok: false }] },
        { track: '字幕轨', items: [
          { label: `SRT ${srtN} 条（按所选样式渲染）`, ok: srtN > 0 },
        ] },
        { track: '文字模板轨', items: [
          { label: tplN ? `命中模板 ${tplN} 段` : '未启用/未命中', ok: true },
        ] },
        { track: '花字轨', items: [
          { label: fancyN ? `关键词 ${fancyN} 词条` : '未启用/未命中', ok: true },
        ] },
        { track: 'BGM', items: [
          bgmPath.value
            ? { label: 'BGM 文件已挂载', ok: true }
            : { label: '未选择 BGM（成片无背景音乐）', ok: true },
        ] },
      ]
      // 2026-09-18 用户裁决：完成提示仿声音克隆生成完成提示形态（状态行「完成：…」+ OS 弹窗）；
      // 「打开草稿目录」按钮内嵌该提示行（自底部结果区移入）；2026-09-20（用户反馈）：带草稿名
      exportDoneMsg.value = '完成： 剪映时间轴草稿导出完成！项目名称：' + finalName
        + '\n轨道校验：' + trackReport.join(' / ')
        + (missingPlanNote ? '\n（注：' + missingPlanNote + '）' : '')
      statusText.value = exportDoneMsg.value
    } else {
      statusText.value = '注意： 剪映时间轴导出失败（详见弹窗通知）'
    }
  }

  /** 双击成片项内嵌预览（_preview_final_video：标题换文件名并播放） */
  function previewFinalVideo(i: number): void {
    const it = finalVideoList.value[i]
    if (!it?.path) return
    finalPreviewTitle.value = `  ${it.name}`
    finalPreviewUrl.value = 'file:///' + encodeURI(it.path.replace(/\\/g, '/')).replace(/#/g, '%23')
  }

  const { ofBusy, ofStage, ofProject, ofProgress, ofChecks, exportToEditingProject, openEditingProject, filmPlugin, ofRendered, ofRendering, renderExportedProject } =
    useCopywritingMontageStep4Openfilm({ assemblePlans, getTabById, toAbsolute, readCacheDir, joinPath, pathBasename, notify, bgmPath, bgmVolume, exportDoneMsg, getVoiceSrt: ensureProcessedSrt })
  return {
    ofBusy, ofStage, ofProject, ofProgress, ofChecks, exportToEditingProject, openEditingProject, filmPlugin, ofRendered, ofRendering, renderExportedProject,
    bgmPath, bgmName, bgmVolume, rowBgm, finalMode, exportBusy, exportProgress, exportStage,
    lastExportDraftPath, exportDoneMsg, exportWarnMsg, trackChecks, finalSelIdx, finalPreviewUrl, finalPreviewTitle,
    bgmSource, bgmGenPrompt, bgmGenStyle, bgmGenDuration, bgmGenBusy, bgmGenError, bgmGenUrl,
    bgmGenMeta, bgmPreviewUrl, bgmPlaying, bgmPosMs, bgmDurMs, lastComposeTasks,
    generateBgm, downloadLibraryBgm, applyLibraryBgm, pickBgm, rowBgmName, setRowBgm,
    clearRowBgm, pickRowBgm, rowBgmForCandidate, collectCandidates, ensureProcessedSrt,
    enterStep4, startFinalMix, openFinalDir, openExportDraftDir,
    exportAllToJianyingDraft, toggleBgmPlay, stopBgmPlay, onBgmVolumeInput, seekBgm,
    previewFinalVideo,
  }
}